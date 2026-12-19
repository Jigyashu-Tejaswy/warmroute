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
    return db.get_item(item)


def _pair(need: dict, offer: dict, tries: int = 3) -> tuple[dict, dict, dict | None]:
    """Reserve stock from offer for need. Returns updated (need, offer, match).

    The reservation is one all-or-nothing DynamoDB transaction guarded by version numbers.
    If another matcher changed either side first, we re-read both and try again, so stock
    can never go below zero and the same blankets are never promised to two families.
    """
    for _ in range(tries):
        if need.get("status") != "open" or offer.get("status") != "open":
            break
        give = _overlap(need["items"], offer["items"])
        if not give:
            break
        km = geo.distance_km(need["lat"], need["lng"], offer["lat"], offer["lng"])
        reason = parser.explain_match(need, offer, give, km)
        need_left = _subtract(need["items"], give)
        offer_left = _subtract(offer["items"], give)
        match = db.commit_match(offer, need, give, km, reason, need_left, offer_left)
        if match:
            need = dict(need, items=need_left, status="open" if need_left else "matched", ver=need.get("ver", 0) + 1)
            offer = dict(offer, items=offer_left, status="open" if offer_left else "matched", ver=offer.get("ver", 0) + 1)
            return need, offer, match
        need, offer = _fresh(need) or {}, _fresh(offer) or {}
        if not need or not offer:
            break
    return need, offer, None


def match_offer(offer: dict) -> list[dict]:
    needs = [n for n in db.nearby(offer["city"], offer["geohash"], "NEED#", rings=2) if n["status"] == "open"]
    for n in needs:
        n["_km"] = geo.distance_km(n["lat"], n["lng"], offer["lat"], offer["lng"])
    needs = sorted((n for n in needs if n["_km"] <= MAX_KM), key=lambda n: (-n["urgency"], n["_km"]))
    matches = []
    for need in needs:
        if offer.get("status") != "open" or not offer.get("items"):
            break
        need.pop("_km", None)
        need, offer, m = _pair(need, offer)
        if m:
            matches.append(m)
    return matches


def match_need(need: dict) -> list[dict]:
    offers = [o for o in db.nearby(need["city"], need["geohash"], "OFFER#", rings=2) if o["status"] == "open"]
    for o in offers:
        o["_km"] = geo.distance_km(o["lat"], o["lng"], need["lat"], need["lng"])
    offers = sorted((o for o in offers if o["_km"] <= MAX_KM), key=lambda o: o["_km"])
    matches = []
    for offer in offers:
        if need.get("status") != "open" or not need.get("items"):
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
