"""DynamoDB single-table access for WarmRoute.

Key design (one table):
  Need     PK=CITY#<city>#GEO#<geohash5>  SK=NEED#<id>     GSI1PK=CITY#<city>#NEED#<status>   GSI1SK=<100-urgency>#<id>
  Offer    PK=CITY#<city>#GEO#<geohash5>  SK=OFFER#<id>    GSI1PK=CITY#<city>#OFFER#<status>  GSI1SK=<createdAt>#<id>
  Shelter  PK=CITY#<city>#GEO#<geohash5>  SK=SHELTER#<id>  GSI1PK=CITY#<city>#SHELTER          GSI1SK=<id>
  Match    PK=MATCH#<id>                  SK=META          GSI1PK=CITY#<city>#MATCH            GSI1SK=<createdAt>#<id>
  Rate     PK=RATE#<ip>                   SK=<10-min bucket>  (expiresAt TTL)

Needs and offers carry a version number "ver". Every change to their items or status is a
conditional write on that version, so two matchers can never hand out the same blankets twice.
"""
DUP_KM = 0.2           # a report this close to an open one...
DUP_HOURS = 2          # ...and this recent is merged into it instead of saved again
EXPIRE_HOURS = 48      # an open need seen by only one reporter expires after this
RATE_LIMIT = 30        # reports per device (IP) per 10 minutes
import calendar
import json
import os
import time
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import geo

_table = None


def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
    return _table


def new_id() -> str:
    # time-ordered id: milliseconds + random suffix
    return f"{int(time.time() * 1000):013d}{uuid.uuid4().hex[:6]}"


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def to_ddb(obj):
    """Convert floats to Decimal recursively (DynamoDB rejects floats)."""
    return json.loads(json.dumps(obj), parse_float=Decimal)


def from_ddb(obj):
    if isinstance(obj, list):
        return [from_ddb(x) for x in obj]
    if isinstance(obj, dict):
        return {k: from_ddb(v) for k, v in obj.items()}
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    return obj


def hours_since(iso: str | None) -> float:
    if not iso:
        return 0.0
    try:
        t = calendar.timegm(time.strptime(iso, "%Y-%m-%dT%H:%M:%SZ"))
    except ValueError:
        return 0.0
    return max(0.0, (time.time() - t) / 3600)


def urgency_breakdown(people: int, has_children: bool, has_elderly: bool, temp_c: float | None = None,
                      waited_h: float = 0.0) -> tuple[int, list[dict]]:
    """0 to 100, plus the reasons behind it so a volunteer can see why one report outranks another."""
    why = [{"k": "people", "v": int(people), "pts": min(int(people), 20) * 3}]
    if has_children:
        why.append({"k": "children", "pts": 15})
    if has_elderly:
        why.append({"k": "elderly", "pts": 15})
    if temp_c is not None and temp_c < 8:
        why.append({"k": "cold", "v": round(float(temp_c)), "pts": min(int((8 - temp_c) * 3), 20)})
    if waited_h >= 1:
        why.append({"k": "waiting", "v": int(waited_h), "pts": min(int(waited_h) * 2, 10)})
    return max(0, min(sum(w["pts"] for w in why), 100)), why


def urgency_score(people: int, has_children: bool, has_elderly: bool, temp_c: float | None = None,
                  waited_h: float = 0.0) -> int:
    return urgency_breakdown(people, has_children, has_elderly, temp_c, waited_h)[0]


def _geo_pk(city: str, lat: float, lng: float) -> tuple[str, str]:
    gh = geo.encode(lat, lng)
    return f"CITY#{city}#GEO#{gh}", gh


def _tonight_low(city: str) -> float | None:
    weather = get_weather(city)
    return weather.get("lowC") if weather else None


def find_duplicate(city: str, gh: str, lat: float, lng: float) -> dict | None:
    """An open need within DUP_KM and DUP_HOURS of this spot, if any."""
    best = None
    for n in nearby(city, gh, "NEED#"):
        if n.get("status") != "open" or hours_since(n.get("createdAt")) > DUP_HOURS:
            continue
        d = geo.distance_km(lat, lng, n["lat"], n["lng"])
        if d <= DUP_KM and (best is None or d < best[0]):
            best = (d, n)
    return best[1] if best else None


def merge_need(existing: dict, data: dict) -> dict | None:
    """Fold a second report of the same spot into the first. Returns None if it changed under us."""
    items = dict(existing.get("items", {}))
    for k, v in (data.get("items") or {}).items():
        items[k] = max(items.get(k, 0), v)
    people = max(existing.get("people", 1), data.get("people", 1))
    kids = existing.get("hasChildren", False) or bool(data.get("hasChildren"))
    old = existing.get("hasElderly", False) or bool(data.get("hasElderly"))
    u, why = urgency_breakdown(people, kids, old, _tonight_low(existing["city"]), hours_since(existing.get("createdAt")))
    ver = existing.get("ver", 0)
    try:
        resp = table().update_item(
            Key={"PK": existing["PK"], "SK": existing["SK"]},
            UpdateExpression="SET #i = :i, people = :p, hasChildren = :c, hasElderly = :e, urgency = :u, "
                             "urgencyWhy = :w, GSI1SK = :g, reports = if_not_exists(reports, :one) + :one, ver = :nv",
            ConditionExpression="#s = :open AND (attribute_not_exists(ver) OR ver = :ov)",
            ExpressionAttributeNames={"#i": "items", "#s": "status"},
            ExpressionAttributeValues=to_ddb({":i": items, ":p": people, ":c": kids, ":e": old, ":u": u, ":w": why,
                                              ":g": f"{100 - u:03d}#{existing['id']}", ":one": 1, ":open": "open",
                                              ":ov": ver, ":nv": ver + 1}),
            ReturnValues="ALL_NEW",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise
    return from_ddb(resp["Attributes"]) | {"merged": True}


def put_need(city: str, data: dict) -> dict:
    pk, gh = _geo_pk(city, data["lat"], data["lng"])
    dup = find_duplicate(city, gh, data["lat"], data["lng"])
    if dup:
        merged = merge_need(dup, data)
        if merged:
            return merged
    nid = new_id()
    urgency, why = urgency_breakdown(data.get("people", 1), data.get("hasChildren", False),
                                     data.get("hasElderly", False), _tonight_low(city))
    item = {
        "PK": pk, "SK": f"NEED#{nid}", "type": "NEED", "id": nid, "city": city, "geohash": gh,
        "lat": data["lat"], "lng": data["lng"], "items": data.get("items", {}),
        "people": data.get("people", 1), "hasChildren": data.get("hasChildren", False),
        "hasElderly": data.get("hasElderly", False), "note": data.get("note", ""),
        "rawText": data.get("rawText", ""), "urgency": urgency, "urgencyWhy": why, "reports": 1, "ver": 0,
        "sample": bool(data.get("sample", False)),  # seeded demo data, labelled as such in the app
        "status": "open", "createdAt": now_iso(),
        "GSI1PK": f"CITY#{city}#NEED#open", "GSI1SK": f"{100 - urgency:03d}#{nid}",
    }
    table().put_item(Item=to_ddb(item))
    return item


def put_offer(city: str, data: dict) -> dict:
    oid = new_id()
    pk, gh = _geo_pk(city, data["lat"], data["lng"])
    created = now_iso()
    item = {
        "PK": pk, "SK": f"OFFER#{oid}", "type": "OFFER", "id": oid, "city": city, "geohash": gh,
        "lat": data["lat"], "lng": data["lng"], "items": data.get("items", {}),
        "donorName": data.get("donorName", ""), "donorContact": data.get("donorContact", ""),
        "availableUntil": data.get("availableUntil", ""), "note": data.get("note", ""),
        "rawText": data.get("rawText", ""), "status": "open", "createdAt": created, "ver": 0,
        "sample": bool(data.get("sample", False)),
        "GSI1PK": f"CITY#{city}#OFFER#open", "GSI1SK": f"{created}#{oid}",
    }
    table().put_item(Item=to_ddb(item))
    return item


def put_shelter(city: str, data: dict) -> dict:
    sid = data.get("id") or new_id()
    pk, gh = _geo_pk(city, data["lat"], data["lng"])
    item = {
        "PK": pk, "SK": f"SHELTER#{sid}", "type": "SHELTER", "id": sid, "city": city, "geohash": gh,
        "name": data.get("name", "Shelter"), "lat": data["lat"], "lng": data["lng"],
        "bedsTotal": data.get("bedsTotal", 0), "bedsFree": data.get("bedsFree", 0),
        "stock": data.get("stock", {}), "updatedAt": now_iso(),
        # True only when the shelter itself (or a volunteer who called it) reported the bed count.
        "bedsConfirmed": bool(data.get("bedsConfirmed", False)), "phone": str(data.get("phone", ""))[:20],
        "GSI1PK": f"CITY#{city}#SHELTER", "GSI1SK": sid,
    }
    table().put_item(Item=to_ddb(item))
    return item


def _version_update(item: dict, items_left: dict) -> dict:
    """Transaction step: write what is left, only if nobody changed this need/offer since we read it."""
    status = "open" if items_left else "matched"
    ver = item.get("ver", 0)
    return {"Update": {
        "TableName": table().name,
        "Key": {"PK": item["PK"], "SK": item["SK"]},
        "UpdateExpression": "SET #i = :i, #s = :s, GSI1PK = :g, ver = :nv",
        "ConditionExpression": "#s = :open AND (attribute_not_exists(ver) OR ver = :ov)",
        "ExpressionAttributeNames": {"#i": "items", "#s": "status"},
        "ExpressionAttributeValues": to_ddb({":i": items_left, ":s": status, ":open": "open",
                                             ":g": f"CITY#{item['city']}#{item['type']}#{status}",
                                             ":ov": ver, ":nv": ver + 1}),
    }}


def commit_match(offer: dict, need: dict, give: dict, km: float, reason: str,
                 need_left: dict, offer_left: dict) -> dict | None:
    """Reserve `give` from the offer for the need, all or nothing.

    One DynamoDB transaction writes the match and decrements both sides. If either side changed
    since it was read (another match got there first), nothing is written and None is returned.
    """
    mid = new_id()
    created = now_iso()
    city = need["city"]
    item = {
        "PK": f"MATCH#{mid}", "SK": "META", "type": "MATCH", "id": mid, "city": city,
        "offerId": offer["id"], "needId": need["id"], "items": give, "distanceKm": round(km, 2),
        "pickup": {"lat": offer["lat"], "lng": offer["lng"], "donorName": offer.get("donorName", "")},
        "drop": {"lat": need["lat"], "lng": need["lng"], "note": need.get("note", "")},
        "reason": reason, "status": "reserved", "createdAt": created,
        "sample": bool(need.get("sample") or offer.get("sample")),
        "GSI1PK": f"CITY#{city}#MATCH", "GSI1SK": f"{created}#{mid}",
    }
    try:
        table().meta.client.transact_write_items(TransactItems=[
            {"Put": {"TableName": table().name, "Item": to_ddb(item), "ConditionExpression": "attribute_not_exists(PK)"}},
            _version_update(offer, offer_left),
            _version_update(need, need_left),
        ])
    except ClientError as exc:
        if exc.response["Error"]["Code"] in ("TransactionCanceledException", "ConditionalCheckFailedException"):
            return None
        raise
    return item


def get_item(item: dict) -> dict | None:
    found = table().get_item(Key={"PK": item["PK"], "SK": item["SK"]}).get("Item")
    return from_ddb(found) if found else None


def by_gsi(gsi1pk: str, limit: int = 200, ascending: bool = True) -> list[dict]:
    resp = table().query(
        IndexName="status-urgency",
        KeyConditionExpression=Key("GSI1PK").eq(gsi1pk),
        Limit=limit,
        ScanIndexForward=ascending,
    )
    return from_ddb(resp.get("Items", []))


def nearby(city: str, gh: str, sk_prefix: str) -> list[dict]:
    """Items of one type in a geohash cell and its 8 neighbours."""
    out = []
    for cell in geo.neighbours(gh):
        resp = table().query(
            KeyConditionExpression=Key("PK").eq(f"CITY#{city}#GEO#{cell}") & Key("SK").begins_with(sk_prefix)
        )
        out.extend(resp.get("Items", []))
    return from_ddb(out)


def update_status(item: dict, status: str, items_left: dict | None = None):
    """Move a need or offer to a new status and keep the GSI key in step."""
    kind = item["type"]
    names = {"#s": "status", "#g": "GSI1PK"}
    values = {":s": status, ":g": f"CITY#{item['city']}#{kind}#{status}"}
    expr = "SET #s = :s, #g = :g"
    if items_left is not None:
        names["#i"] = "items"
        values[":i"] = to_ddb(items_left)
        expr += ", #i = :i"
    table().update_item(
        Key={"PK": item["PK"], "SK": item["SK"]},
        UpdateExpression=expr,
        ExpressionAttributeNames=names,
        ExpressionAttributeValues=values,
    )


def deliver_match(match_id: str, delivered: dict | None = None, volunteer: str = "") -> dict | None:
    """Record a drop: what was actually handed over, by whom, and when. Can only happen once.

    No photos on purpose: the people receiving help are vulnerable and should not be photographed.
    """
    resp = table().get_item(Key={"PK": f"MATCH#{match_id}", "SK": "META"})
    match = resp.get("Item")
    if not match:
        return None
    match = from_ddb(match)
    if match.get("status") == "delivered":
        return match
    promised = match.get("items", {})
    given = {k: max(0, min(int(v), promised[k])) for k, v in (delivered or {}).items() if k in promised} or promised
    when = now_iso()
    try:
        table().update_item(
            Key={"PK": match["PK"], "SK": "META"},
            UpdateExpression="SET #s = :s, deliveredAt = :t, deliveredItems = :d, deliveredBy = :v",
            ConditionExpression="#s <> :s",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues=to_ddb({":s": "delivered", ":t": when, ":d": given, ":v": volunteer[:40]}),
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return from_ddb(table().get_item(Key={"PK": match["PK"], "SK": "META"})["Item"])
        raise
    match.update(status="delivered", deliveredAt=when, deliveredItems=given, deliveredBy=volunteer[:40])
    gh = geo.encode(match["drop"]["lat"], match["drop"]["lng"])
    need_resp = table().get_item(Key={"PK": f"CITY#{match['city']}#GEO#{gh}", "SK": f"NEED#{match['needId']}"})
    need = need_resp.get("Item")
    if need and need.get("status") == "matched":
        update_status(from_ddb(need), "delivered")
    return match


def allow_report(ip: str) -> bool:
    """Simple per-device rate limit for anonymous reports (RATE_LIMIT per 10 minutes)."""
    if not ip:
        return True
    bucket = int(time.time() // 600)
    try:
        table().update_item(
            Key={"PK": f"RATE#{ip}", "SK": str(bucket)},
            UpdateExpression="SET expiresAt = :exp ADD n :one",
            ConditionExpression="attribute_not_exists(n) OR n < :lim",
            ExpressionAttributeValues={":one": 1, ":lim": RATE_LIMIT, ":exp": (bucket + 2) * 600},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise
    return True


def put_weather(city: str, now_c: float, low_c: float, cold_alert: bool) -> dict:
    item = {"PK": f"WEATHER#{city}", "SK": "META", "type": "WEATHER", "city": city,
            "nowC": now_c, "lowC": low_c, "coldAlert": cold_alert, "updatedAt": now_iso()}
    table().put_item(Item=to_ddb(item))
    return {k: v for k, v in item.items() if k not in ("PK", "SK")}


def get_weather(city: str) -> dict | None:
    item = table().get_item(Key={"PK": f"WEATHER#{city}", "SK": "META"}).get("Item")
    return from_ddb(item) if item else None


def rescore_open_needs(city: str, low_c: float | None) -> int:
    """Hourly: recompute urgency of every open need for tonight's low and time waited; expire stale ones."""
    changed = 0
    for need in by_gsi(f"CITY#{city}#NEED#open", limit=1000):
        waited = hours_since(need.get("createdAt"))
        if waited >= EXPIRE_HOURS and need.get("reports", 1) <= 1:
            try:
                ver = need.get("ver", 0)
                table().update_item(
                    Key={"PK": need["PK"], "SK": need["SK"]},
                    UpdateExpression="SET #s = :x, GSI1PK = :g, ver = :nv",
                    ConditionExpression="#s = :open AND (attribute_not_exists(ver) OR ver = :ov)",
                    ExpressionAttributeNames={"#s": "status"},
                    ExpressionAttributeValues={":x": "expired", ":open": "open", ":ov": ver, ":nv": ver + 1,
                                               ":g": f"CITY#{city}#NEED#expired"},
                )
                changed += 1
            except ClientError as exc:
                if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                    raise
            continue
        u, why = urgency_breakdown(need.get("people", 1), need.get("hasChildren", False),
                                   need.get("hasElderly", False), low_c, waited)
        if u == need.get("urgency") and why == need.get("urgencyWhy"):
            continue
        table().update_item(
            Key={"PK": need["PK"], "SK": need["SK"]},
            UpdateExpression="SET urgency = :u, urgencyWhy = :w, GSI1SK = :g",
            ExpressionAttributeValues=to_ddb({":u": u, ":w": why, ":g": f"{100 - u:03d}#{need['id']}"}),
        )
        changed += 1
    return changed
