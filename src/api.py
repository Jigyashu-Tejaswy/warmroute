"""HTTP API for WarmRoute (API Gateway HTTP API, payload v2).

POST /parse     {"text": "..."}                              -> structured need/offer preview (no save)
POST /needs     {"city","lat","lng", "text"? | structured}  -> saved need
POST /offers    {"city","lat","lng", "text"? | structured}  -> saved offer
POST /shelters  {"city","lat","lng","name","bedsTotal","bedsFree","stock"}
GET  /map?city=delhi                                          -> open needs, open offers, shelters, recent matches
GET  /matches?city=delhi                                      -> recent matches (volunteer runs)
POST /matches/{id}/deliver  {"items"?, "volunteer"?}         -> volunteer records a drop (quantity + time)
POST /matches/{id}/start    {"volunteer"?}                     -> volunteer claims the run ("I'm on it")
POST /matches/{id}/fail     {"reason"?, "volunteer"?}          -> could not deliver: stock goes back, need reopens
(POST /shelters is not on the public API; the seed script loads shelters by invoking the Lambda directly.)

Anonymous reports are rate limited per device (IP) and a second report of the same spot within
2 hours is merged into the first ("reports" goes up) instead of creating a duplicate.
"""
import json

import db
import geo
import report_parser as parser
from weather import CITIES

HEADERS = {"content-type": "application/json", "access-control-allow-origin": "*"}


def _resp(status: int, body) -> dict:
    return {"statusCode": status, "headers": HEADERS, "body": json.dumps(body, default=str)}


PRIVATE = ("PK", "SK", "GSI1PK", "GSI1SK", "donorContact")  # never sent to the public map


def _clean(item: dict) -> dict:
    return {k: v for k, v in db.from_ddb(item).items() if k not in PRIVATE}


def _body(event) -> dict:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        import base64
        raw = base64.b64decode(raw).decode()
    return json.loads(raw)


RUN_ACTION_LIMIT = 15  # deliver / start / fail calls per device per 10 minutes
MAX_CITY_KM = 40  # a report must be near the city it is filed under


class NotUnderstood(Exception):
    """The free text had no item, no head count and no need cue, so we refuse to invent a request."""


def _city(value) -> str:
    city = str(value or "delhi").lower().strip()
    if city not in CITIES:
        raise ValueError(f"unknown city '{city[:20]}'")
    return city


def _location(body: dict) -> tuple[str, float, float]:
    city = _city(body.get("city"))
    lat, lng = float(body["lat"]), float(body["lng"])
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise ValueError("lat/lng out of range")
    if geo.distance_km(lat, lng, *CITIES[city]) > MAX_CITY_KM:
        raise ValueError(f"that point is not in {city.title()}; pick the right city or move the pin")
    return city, lat, lng


def _merge_parsed(body: dict) -> dict:
    """If free text is given, let the parser fill any fields the client did not send."""
    data = dict(body)
    if body.get("text"):
        parsed = parser.parse(body["text"])
        if parsed.get("tooMany"):
            raise NotUnderstood("That's more than 200 people. Please check the number.")
        if not parsed.get("understood") and not body.get("items"):
            raise NotUnderstood("I couldn't tell what is needed. Please add what and how many, for example "
                                "'6 people, 2 children, blankets'.")
        data.setdefault("emergency", parsed.get("emergency", False))
        data.setdefault("items", parsed["items"])
        data.setdefault("people", parsed["people"])
        data.setdefault("hasChildren", parsed["hasChildren"])
        data.setdefault("hasElderly", parsed["hasElderly"])
        data.setdefault("availableUntil", parsed["availableUntil"])
        data.setdefault("note", "")  # place label only; the free text is kept separately as rawText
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

        if route in ("POST /needs", "POST /offers") and \
                not db.allow_report(event["requestContext"]["http"].get("sourceIp", "")):
            return _resp(429, {"error": "Too many reports from this device. Please wait a few minutes."})

        if route == "POST /needs":
            body = _body(event)
            city, lat, lng = _location(body)
            data = _merge_parsed(body) | {"lat": lat, "lng": lng}
            need = db.put_need(city, data)
            return _resp(200 if need.get("merged") else 201, _clean(need))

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
            city = _city((event.get("queryStringParameters") or {}).get("city"))
            return _resp(200, {
                "city": city,
                "needs": [_clean(i) for i in db.by_gsi(f"CITY#{city}#NEED#open")],
                "matchedNeeds": [_clean(i) for i in db.by_gsi(f"CITY#{city}#NEED#matched")],
                "offers": [_clean(i) for i in db.by_gsi(f"CITY#{city}#OFFER#open")],
                "shelters": [_clean(i) for i in db.by_gsi(f"CITY#{city}#SHELTER")],
                "matches": [_clean(i) for i in db.by_gsi(f"CITY#{city}#MATCH", limit=50, ascending=False)],
                "weather": _clean(db.get_weather(city) or {}) or None,
            })

        if route == "GET /matches":
            city = _city((event.get("queryStringParameters") or {}).get("city"))
            return _resp(200, [_clean(i) for i in db.by_gsi(f"CITY#{city}#MATCH", limit=50, ascending=False)])

        if event["requestContext"]["http"]["method"] == "POST" and event["rawPath"].startswith("/matches/"):
            parts = event["rawPath"].split("/")  # ["", "matches", "<id>", "deliver|start|fail"]
            action = parts[3] if len(parts) == 4 else ""
            if action in ("deliver", "start", "fail"):
                # One person cannot sweep every run: real volunteer login (Amazon Cognito) is the next step.
                if not db.allow_report(event["requestContext"]["http"].get("sourceIp", ""), "run", RUN_ACTION_LIMIT):
                    return _resp(429, {"error": "Too many actions from this device. Please wait a few minutes."})
                body = _body(event)
                if action == "deliver":
                    items = body.get("items") if isinstance(body.get("items"), dict) else None
                    match = db.deliver_match(parts[2], items, str(body.get("volunteer", "")), int(body.get("agoMinutes") or 0))
                elif action == "start":
                    match = db.start_match(parts[2], str(body.get("volunteer", "")))
                else:
                    match = db.fail_match(parts[2], str(body.get("reason", "")), str(body.get("volunteer", "")))
                if not match:
                    return _resp(404, {"error": "match not found"})
                return _resp(200, _clean(match))

        return _resp(404, {"error": f"no route {route}"})
    except NotUnderstood as exc:
        return _resp(422, {"error": str(exc), "understood": False})
    except (KeyError, ValueError, json.JSONDecodeError) as exc:
        return _resp(400, {"error": f"bad request: {exc}"})
