"""HTTP API for WarmRoute (API Gateway HTTP API, payload v2).

POST /parse     {"text": "..."}                              -> structured need/offer preview (no save)
POST /needs     {"city","lat","lng", "text"? | structured}  -> saved need
POST /offers    {"city","lat","lng", "text"? | structured}  -> saved offer
POST /shelters  {"city","lat","lng","name","bedsTotal","bedsFree","stock"}
GET  /map?city=delhi                                          -> open needs, open offers, shelters, recent matches
GET  /matches?city=delhi                                      -> recent matches (volunteer runs)
POST /matches/{id}/deliver                                    -> volunteer marks a drop delivered
"""
import json

import db
import report_parser as parser

HEADERS = {"content-type": "application/json", "access-control-allow-origin": "*"}


def _resp(status: int, body) -> dict:
    return {"statusCode": status, "headers": HEADERS, "body": json.dumps(body, default=str)}


def _clean(item: dict) -> dict:
    return {k: v for k, v in db.from_ddb(item).items() if k not in ("PK", "SK", "GSI1PK", "GSI1SK")}


def _body(event) -> dict:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        import base64
        raw = base64.b64decode(raw).decode()
    return json.loads(raw)


def _location(body: dict) -> tuple[str, float, float]:
    city = str(body.get("city", "delhi")).lower().strip()
    lat, lng = float(body["lat"]), float(body["lng"])
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise ValueError("lat/lng out of range")
    return city, lat, lng


def _merge_parsed(body: dict) -> dict:
    """If free text is given, let the parser fill any fields the client did not send."""
    data = dict(body)
    if body.get("text"):
        parsed = parser.parse(body["text"])
        data.setdefault("items", parsed["items"])
        data.setdefault("people", parsed["people"])
        data.setdefault("hasChildren", parsed["hasChildren"])
        data.setdefault("hasElderly", parsed["hasElderly"])
        data.setdefault("availableUntil", parsed["availableUntil"])
        data.setdefault("note", parsed["summary"])
        data["rawText"] = body["text"]
    return data


def handler(event, context):
    route = f"{event['requestContext']['http']['method']} {event['rawPath']}"
    try:
        if route == "POST /parse":
            text = _body(event).get("text", "").strip()
            if not text:
                return _resp(400, {"error": "text is required"})
            return _resp(200, parser.parse(text))

        if route == "POST /needs":
            body = _body(event)
            city, lat, lng = _location(body)
            data = _merge_parsed(body) | {"lat": lat, "lng": lng}
            return _resp(201, _clean(db.put_need(city, data)))

        if route == "POST /offers":
            body = _body(event)
            city, lat, lng = _location(body)
            data = _merge_parsed(body) | {"lat": lat, "lng": lng}
            return _resp(201, _clean(db.put_offer(city, data)))

        if route == "POST /shelters":
            body = _body(event)
            city, lat, lng = _location(body)
            return _resp(201, _clean(db.put_shelter(city, body | {"lat": lat, "lng": lng})))

        if route == "GET /map":
            city = ((event.get("queryStringParameters") or {}).get("city") or "delhi").lower()
            return _resp(200, {
                "city": city,
                "needs": [_clean(i) for i in db.by_gsi(f"CITY#{city}#NEED#open")],
                "matchedNeeds": [_clean(i) for i in db.by_gsi(f"CITY#{city}#NEED#matched")],
                "offers": [_clean(i) for i in db.by_gsi(f"CITY#{city}#OFFER#open")],
                "shelters": [_clean(i) for i in db.by_gsi(f"CITY#{city}#SHELTER")],
                "matches": [_clean(i) for i in db.by_gsi(f"CITY#{city}#MATCH", limit=50, ascending=False)],
            })

        if route == "GET /matches":
            city = ((event.get("queryStringParameters") or {}).get("city") or "delhi").lower()
            return _resp(200, [_clean(i) for i in db.by_gsi(f"CITY#{city}#MATCH", limit=50, ascending=False)])

        if event["requestContext"]["http"]["method"] == "POST" and event["rawPath"].startswith("/matches/") \
                and event["rawPath"].endswith("/deliver"):
            match_id = event["rawPath"].split("/")[2]
            match = db.deliver_match(match_id)
            if not match:
                return _resp(404, {"error": "match not found"})
            return _resp(200, _clean(match))

        return _resp(404, {"error": f"no route {route}"})
    except (KeyError, ValueError, json.JSONDecodeError) as exc:
        return _resp(400, {"error": f"bad request: {exc}"})
