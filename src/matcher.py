"""Matcher: runs on the DynamoDB stream whenever a new need or offer is saved.

Greedy and explainable:
  * a new OFFER is given to the most urgent open needs nearby (urgency first, then distance)
  * a new NEED pulls from the closest open offers nearby
Each pairing becomes a Match item with a one-line reason a volunteer can read.
"""
from boto3.dynamodb.types import TypeDeserializer

import db
import geo
import report_parser as parser

MAX_KM = 8.0
_deser = TypeDeserializer()


def _overlap(need_items: dict, offer_items: dict) -> dict:
    give = {}
    for item, wanted in need_items.items():
        have = offer_items.get(item, 0)
        if wanted > 0 and have > 0:
            give[item] = min(wanted, have)
    return give


def _subtract(a: dict, b: dict) -> dict:
    return {k: v - b.get(k, 0) for k, v in a.items() if v - b.get(k, 0) > 0}


def _fresh(item: dict) -> dict | None:
    resp = db.table().get_item(Key={"PK": item["PK"], "SK": item["SK"]})
    found = resp.get("Item")
    return db.from_ddb(found) if found else None


def _pair(need: dict, offer: dict) -> tuple[dict, dict, dict | None]:
    """Create one match between need and offer. Returns updated (need, offer, match)."""
    give = _overlap(need["items"], offer["items"])
    if not give:
        return need, offer, None
    km = geo.distance_km(need["lat"], need["lng"], offer["lat"], offer["lng"])
    reason = parser.explain_match(need, offer, give, km)
    match = db.put_match(need["city"], offer, need, give, km, reason)

    need_left = _subtract(need["items"], give)
    offer_left = _subtract(offer["items"], give)
    db.update_status(need, "matched" if not need_left else "open", need_left)
    db.update_status(offer, "matched" if not offer_left else "open", offer_left)
    need, offer = dict(need, items=need_left), dict(offer, items=offer_left)
    return need, offer, match


def match_offer(offer: dict) -> list[dict]:
    needs = [n for n in db.nearby(offer["city"], offer["geohash"], "NEED#") if n["status"] == "open"]
    for n in needs:
        n["_km"] = geo.distance_km(n["lat"], n["lng"], offer["lat"], offer["lng"])
    needs = sorted((n for n in needs if n["_km"] <= MAX_KM), key=lambda n: (-n["urgency"], n["_km"]))
    matches = []
    for need in needs:
        if not offer["items"]:
            break
        need.pop("_km", None)
        need, offer, m = _pair(need, offer)
        if m:
            matches.append(m)
    return matches


def match_need(need: dict) -> list[dict]:
    offers = [o for o in db.nearby(need["city"], need["geohash"], "OFFER#") if o["status"] == "open"]
    for o in offers:
        o["_km"] = geo.distance_km(o["lat"], o["lng"], need["lat"], need["lng"])
    offers = sorted((o for o in offers if o["_km"] <= MAX_KM), key=lambda o: o["_km"])
    matches = []
    for offer in offers:
        if not need["items"]:
            break
        offer.pop("_km", None)
        need, offer, m = _pair(need, offer)
        if m:
            matches.append(m)
    return matches


def handle_item(item: dict) -> list[dict]:
    current = _fresh(item)
    if not current or current.get("status") != "open":
        return []
    if current["type"] == "OFFER":
        return match_offer(current)
    if current["type"] == "NEED":
        return match_need(current)
    return []


def handler(event, context):
    created = 0
    for record in event.get("Records", []):
        if record.get("eventName") != "INSERT":
            continue
        image = record["dynamodb"].get("NewImage")
        if not image:
            continue
        item = db.from_ddb({k: _deser.deserialize(v) for k, v in image.items()})
        created += len(handle_item(item))
    print(f"matcher created {created} matches")
    return {"matches": created}
