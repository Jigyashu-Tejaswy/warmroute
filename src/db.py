"""DynamoDB single-table access for WarmRoute.

Key design (one table):
  Need     PK=CITY#<city>#GEO#<geohash5>  SK=NEED#<id>     GSI1PK=CITY#<city>#NEED#<status>   GSI1SK=<100-urgency>#<id>
  Offer    PK=CITY#<city>#GEO#<geohash5>  SK=OFFER#<id>    GSI1PK=CITY#<city>#OFFER#<status>  GSI1SK=<createdAt>#<id>
  Shelter  PK=CITY#<city>#GEO#<geohash5>  SK=SHELTER#<id>  GSI1PK=CITY#<city>#SHELTER          GSI1SK=<id>
  Match    PK=MATCH#<id>                  SK=META          GSI1PK=CITY#<city>#MATCH            GSI1SK=<createdAt>#<id>
"""
import json
import os
import time
import uuid
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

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


def urgency_score(people: int, has_children: bool, has_elderly: bool, temp_c: float | None = None) -> int:
    """0 to 100. More people, children, elderly and colder nights mean more urgent."""
    score = min(people, 20) * 3  # up to 60
    score += 15 if has_children else 0
    score += 15 if has_elderly else 0
    if temp_c is not None and temp_c < 8:
        score += min(int((8 - temp_c) * 3), 20)
    return max(0, min(score, 100))


def _geo_pk(city: str, lat: float, lng: float) -> tuple[str, str]:
    gh = geo.encode(lat, lng)
    return f"CITY#{city}#GEO#{gh}", gh


def put_need(city: str, data: dict) -> dict:
    nid = new_id()
    pk, gh = _geo_pk(city, data["lat"], data["lng"])
    urgency = urgency_score(data.get("people", 1), data.get("hasChildren", False), data.get("hasElderly", False))
    item = {
        "PK": pk, "SK": f"NEED#{nid}", "type": "NEED", "id": nid, "city": city, "geohash": gh,
        "lat": data["lat"], "lng": data["lng"], "items": data.get("items", {}),
        "people": data.get("people", 1), "hasChildren": data.get("hasChildren", False),
        "hasElderly": data.get("hasElderly", False), "note": data.get("note", ""),
        "rawText": data.get("rawText", ""), "urgency": urgency, "status": "open", "createdAt": now_iso(),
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
        "rawText": data.get("rawText", ""), "status": "open", "createdAt": created,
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
        "GSI1PK": f"CITY#{city}#SHELTER", "GSI1SK": sid,
    }
    table().put_item(Item=to_ddb(item))
    return item


def put_match(city: str, offer: dict, need: dict, give: dict, km: float, reason: str) -> dict:
    mid = new_id()
    created = now_iso()
    item = {
        "PK": f"MATCH#{mid}", "SK": "META", "type": "MATCH", "id": mid, "city": city,
        "offerId": offer["id"], "needId": need["id"], "items": give, "distanceKm": round(km, 2),
        "pickup": {"lat": offer["lat"], "lng": offer["lng"], "donorName": offer.get("donorName", "")},
        "drop": {"lat": need["lat"], "lng": need["lng"], "note": need.get("note", "")},
        "reason": reason, "status": "assigned", "createdAt": created,
        "GSI1PK": f"CITY#{city}#MATCH", "GSI1SK": f"{created}#{mid}",
    }
    table().put_item(Item=to_ddb(item))
    return item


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


def deliver_match(match_id: str) -> dict | None:
    """Mark a match delivered; mark its need delivered once it has nothing left to receive."""
    resp = table().get_item(Key={"PK": f"MATCH#{match_id}", "SK": "META"})
    match = resp.get("Item")
    if not match:
        return None
    match = from_ddb(match)
    table().update_item(
        Key={"PK": match["PK"], "SK": "META"},
        UpdateExpression="SET #s = :s, deliveredAt = :t",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":s": "delivered", ":t": now_iso()},
    )
    match["status"] = "delivered"
    gh = geo.encode(match["drop"]["lat"], match["drop"]["lng"])
    need_resp = table().get_item(Key={"PK": f"CITY#{match['city']}#GEO#{gh}", "SK": f"NEED#{match['needId']}"})
    need = need_resp.get("Item")
    if need and need.get("status") == "matched":
        update_status(from_ddb(need), "delivered")
    return match
