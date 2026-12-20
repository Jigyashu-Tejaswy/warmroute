"""End-to-end test against a mocked DynamoDB (moto). Bedrock is not called: the parser falls back to rules.

Run:  pip install boto3 "moto[dynamodb]" pytest && pytest -q
"""
import json
import os
import sys

import boto3
import pytest
from moto import mock_aws

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
os.environ.update(AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x",
                  TABLE_NAME="warmroute-test")


@pytest.fixture()
def app(monkeypatch):
    with mock_aws():
        boto3.client("dynamodb").create_table(
            TableName="warmroute-test", BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[{"AttributeName": n, "AttributeType": "S"} for n in ("PK", "SK", "GSI1PK", "GSI1SK")],
            KeySchema=[{"AttributeName": "PK", "KeyType": "HASH"}, {"AttributeName": "SK", "KeyType": "RANGE"}],
            GlobalSecondaryIndexes=[{
                "IndexName": "status-urgency",
                "KeySchema": [{"AttributeName": "GSI1PK", "KeyType": "HASH"}, {"AttributeName": "GSI1SK", "KeyType": "RANGE"}],
                "Projection": {"ProjectionType": "ALL"},
            }],
        )
        import api, db, matcher, report_parser
        db._table = None
        monkeypatch.setattr(report_parser, "parse_with_bedrock", lambda t: (_ for _ in ()).throw(RuntimeError("offline")))
        monkeypatch.setattr(report_parser, "_bedrock", lambda: (_ for _ in ()).throw(RuntimeError("offline")))
        yield api, db, matcher


def call(api, method, path, body=None, qs=None):
    event = {"requestContext": {"http": {"method": method}}, "rawPath": path,
             "body": json.dumps(body) if body else None, "queryStringParameters": qs}
    resp = api.handler(event, None)
    return resp["statusCode"], json.loads(resp["body"])


def test_geohash_neighbours():
    import geo
    gh = geo.encode(28.5677, 77.2433)
    cells = geo.neighbours(gh)
    assert len(gh) == 5 and gh in cells and len(cells) == 9


def test_rules_parser():
    import report_parser
    need = report_parser.parse_with_rules("6 people under Moolchand flyover, 2 kids, need blankets")
    assert need["kind"] == "need" and need["people"] == 6 and need["hasChildren"]
    assert need["items"]["blanket"] >= 6
    offer = report_parser.parse_with_rules("I have 20 blankets in Lajpat Nagar, can drop by 9 pm")
    assert offer["kind"] == "offer" and offer["items"]["blanket"] == 20 and offer["availableUntil"] == "21:00"


def test_need_offer_match(app):
    api, db, matcher = app
    s, need = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340,
                                            "text": "6 people under Moolchand flyover, 2 kids, need blankets"})
    assert s == 201 and need["urgency"] > 0
    s, offer = call(api, "POST", "/offers", {"city": "delhi", "lat": 28.5677, "lng": 77.2433,
                                             "donorName": "Rohit", "text": "I have 20 blankets, can drop by 9 pm"})
    assert s == 201

    # simulate the stream firing for the new offer
    item = db.from_ddb(db.table().get_item(Key={"PK": f"CITY#delhi#GEO#{offer['geohash']}", "SK": f"OFFER#{offer['id']}"})["Item"])
    made = matcher.handle_item(item)
    assert len(made) == 1 and made[0]["items"]["blanket"] == 6 and made[0]["distanceKm"] < 2

    s, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert s == 200
    assert m["needs"] == [] and len(m["matchedNeeds"]) == 1
    assert m["offers"][0]["items"]["blanket"] == 14  # 20 - 6 left for the next need
    assert len(m["matches"]) == 1 and "km" in m["matches"][0]["reason"]

    s, d = call(api, "POST", f"/matches/{made[0]['id']}/deliver")
    assert s == 200 and d["status"] == "delivered" and d["deliveredItems"] == {"blanket": 6}
    s, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert m["matchedNeeds"] == [] and m["matches"][0]["status"] == "delivered"


def test_far_offer_not_matched(app):
    api, db, matcher = app
    call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 3}, "people": 3})
    s, offer = call(api, "POST", "/offers", {"city": "delhi", "lat": 28.75, "lng": 77.05, "items": {"blanket": 10}})
    item = db.from_ddb(db.table().get_item(Key={"PK": f"CITY#delhi#GEO#{offer['geohash']}", "SK": f"OFFER#{offer['id']}"})["Item"])
    assert matcher.handle_item(item) == []


def test_bad_request(app):
    api, _, _ = app
    s, body = call(api, "POST", "/needs", {"city": "delhi"})
    assert s == 400


def test_cold_night_rescore(app):
    api, db, _ = app
    import weather
    _, need = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.57, "lng": 77.24,
                                           "text": "6 log flyover ke neeche, 2 bachche, kambal chahiye"})
    mild = need["urgency"]
    out = weather.run_city("delhi", {"nowC": 7.0, "lowC": 3.0})
    assert out["coldAlert"] is True and out["rescored"] == 1
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert m["weather"]["lowC"] == 3 and m["needs"][0]["urgency"] > mild
    # new reports on a cold night get the boost straight away
    _, need2 = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.58, "lng": 77.25,
                                            "text": "6 log flyover ke neeche, 2 bachche, kambal chahiye"})
    assert need2["urgency"] == m["needs"][0]["urgency"]


def test_urgency_is_explained(app):
    import db
    a, _ = db.urgency_breakdown(4, False, False, 5.0)
    b, why = db.urgency_breakdown(4, True, True, 5.0)
    assert b > a
    assert [w["k"] for w in why] == ["people", "children", "elderly", "cold"]
    assert sum(w["pts"] for w in why) == b
    later, why2 = db.urgency_breakdown(4, True, True, 5.0, waited_h=3)
    assert later == b + 6 and why2[-1] == {"k": "waiting", "v": 3, "pts": 6}


def test_duplicate_report_is_merged(app):
    api, db, _ = app
    s1, a = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 4}, "people": 4})
    s2, b = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5645, "lng": 77.2342,
                                         "items": {"blanket": 6}, "people": 6, "hasChildren": True})
    assert s1 == 201 and s2 == 200 and b["merged"] and b["id"] == a["id"]
    assert b["reports"] == 2 and b["people"] == 6 and b["items"]["blanket"] == 6 and b["hasChildren"]
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert len(m["needs"]) == 1


def test_stock_never_double_allocated(app):
    """Two matchers read the same offer at the same time; only one may take its blankets."""
    api, db, matcher = app
    _, n1 = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 10}, "people": 10})
    _, n2 = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5700, "lng": 77.2400, "items": {"blanket": 10}, "people": 10})
    _, o = call(api, "POST", "/offers", {"city": "delhi", "lat": 28.5677, "lng": 77.2433, "items": {"blanket": 10}})
    get = lambda x, kind: db.get_item({"PK": f"CITY#delhi#GEO#{x['geohash']}", "SK": f"{kind}#{x['id']}"})
    offer_a, offer_b = get(o, "OFFER"), get(o, "OFFER")          # both read 10 blankets
    _, _, m1 = matcher._pair(get(n1, "NEED"), offer_a)
    _, offer_after, m2 = matcher._pair(get(n2, "NEED"), offer_b)  # stale copy: must re-read and find nothing
    assert m1 and m1["items"] == {"blanket": 10} and m2 is None
    assert get(o, "OFFER")["status"] == "matched" and get(o, "OFFER")["items"] == {}
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert sum(x["items"]["blanket"] for x in m["matches"]) == 10


def test_delivery_records_quantity_once(app):
    api, db, matcher = app
    call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 6}, "people": 6})
    _, o = call(api, "POST", "/offers", {"city": "delhi", "lat": 28.5677, "lng": 77.2433, "items": {"blanket": 6}})
    made = matcher.handle_item(db.get_item({"PK": f"CITY#delhi#GEO#{o['geohash']}", "SK": f"OFFER#{o['id']}"}))
    assert made[0]["status"] == "reserved"
    s, d = call(api, "POST", f"/matches/{made[0]['id']}/deliver", {"items": {"blanket": 5}, "volunteer": "Aman"})
    assert s == 200 and d["deliveredItems"] == {"blanket": 5} and d["deliveredBy"] == "Aman" and d["deliveredAt"]
    s, again = call(api, "POST", f"/matches/{made[0]['id']}/deliver", {"items": {"blanket": 6}})
    assert again["deliveredItems"] == {"blanket": 5}


def test_stale_single_report_expires(app):
    api, db, _ = app
    _, n = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 2}, "people": 2})
    db.table().update_item(Key={"PK": f"CITY#delhi#GEO#{n['geohash']}", "SK": f"NEED#{n['id']}"},
                           UpdateExpression="SET createdAt = :t, lastSeenAt = :t", ExpressionAttributeValues={":t": "2020-01-01T00:00:00Z"})
    db.rescore_open_needs("delhi", None)
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert m["needs"] == []


def test_sample_demo_needs_do_not_expire(app):
    api, db, _ = app
    _, n = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 2}, "people": 2, "sample": True})
    db.table().update_item(Key={"PK": f"CITY#delhi#GEO#{n['geohash']}", "SK": f"NEED#{n['id']}"},
                           UpdateExpression="SET createdAt = :t, lastSeenAt = :t", ExpressionAttributeValues={":t": "2020-01-01T00:00:00Z"})
    db.rescore_open_needs("delhi", None)
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert len(m["needs"]) == 1


def test_rate_limit(app):
    api, db, _ = app
    assert all(db.allow_report("1.2.3.4") for _ in range(db.RATE_LIMIT))
    assert not db.allow_report("1.2.3.4") and db.allow_report("5.6.7.8")


def test_autopilot_covers_every_city(app, monkeypatch):
    api, db, _ = app
    import weather
    monkeypatch.setattr(weather, "fetch_forecast", lambda lat, lng: {"nowC": 6.0, "lowC": 4.0})
    out = weather.handler({}, None)
    assert set(out) == {"delhi", "lucknow", "patna", "chandigarh"}
    call(api, "POST", "/needs", {"city": "lucknow", "lat": 26.85, "lng": 80.95, "items": {"blanket": 3}, "people": 3})
    _, m = call(api, "GET", "/map", qs={"city": "lucknow"})
    assert m["weather"]["coldAlert"] and len(m["needs"]) == 1
    _, d = call(api, "GET", "/map", qs={"city": "delhi"})
    assert d["needs"] == []


def test_emergency_is_flagged_and_critical(app):
    api, db, _ = app
    import report_parser
    for text in ("ek aadmi behosh pada hai, saans nahi le raha", "एक आदमी बेहोश है", "man unconscious not breathing"):
        assert report_parser.parse_rules(text) if hasattr(report_parser,"parse_rules") else report_parser.parse(text)["emergency"] is True
    s, need = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.56, "lng": 77.23,
                                            "text": "ek aadmi behosh pada hai, saans nahi le raha"})
    assert s == 201 and need["emergency"] is True and need["urgency"] >= 45
    assert any(w["k"] == "emergency" for w in need["urgencyWhy"])
    assert report_parser.parse("6 log flyover ke neeche, kambal chahiye")["emergency"] is False


def test_gibberish_is_not_saved_and_people_are_capped(app):
    api, db, _ = app
    s, body = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.56, "lng": 77.23, "text": "hello"})
    assert s == 422 and body["understood"] is False
    s, _ = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.56, "lng": 77.23, "text": "1000000 log, kambal chahiye"})
    assert s == 422
    s, body = call(api, "POST", "/parse", {"text": "50 log kambal chahiye"})
    assert s == 200 and body["understood"] is True and body["people"] == 50


def test_city_and_bounds_are_checked_on_the_server(app):
    api, db, _ = app
    s, _ = call(api, "POST", "/offers", {"city": "delhi", "lat": 25.55, "lng": 84.67, "text": "10 blankets"})
    assert s == 400  # a Bihar point filed under Delhi
    s, _ = call(api, "POST", "/offers", {"city": "<script>", "lat": 28.56, "lng": 77.23, "text": "10 blankets"})
    assert s == 400
    s, _ = call(api, "GET", "/map", qs={"city": "<script>"})
    assert s == 400


def test_donor_phone_is_never_public(app):
    api, db, _ = app
    s, _ = call(api, "POST", "/offers", {"city": "delhi", "lat": 28.56, "lng": 77.23, "donorName": "Ananya",
                                         "donorContact": "9999999999", "text": "10 blankets"})
    assert s == 201
    s, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert m["offers"] and all("donorContact" not in o for o in m["offers"])


def test_tonight_low_is_the_next_12_hours():
    import weather
    times = ["2026-12-19T05:00", "2026-12-19T22:00", "2026-12-19T23:00", "2026-12-20T05:00", "2026-12-20T13:00"]
    temps = [9.0, 12.5, 12.0, 10.8, 20.0]
    assert weather.next_12h_low("2026-12-19T23:30", times, temps) == 10.8  # not this morning's 9.0


def test_indian_phrasing_counts_people_and_pairs():
    import report_parser
    r = report_parser.parse_with_rules("2 bachche aur ek budhi amma, bahut thand, khana bhi nahi")
    assert r["people"] == 3 and r["items"]["food"] >= 3 and "blanket" in r["items"]
    r = report_parser.parse_with_rules("I can give 10 sweaters and 5 pairs of shoes till 10pm")
    assert r["items"] == {"sweater": 10, "shoes": 5}


def _reserved_run(api, db, matcher):
    call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 5}, "people": 5})
    _, offer = call(api, "POST", "/offers", {"city": "delhi", "lat": 28.5677, "lng": 77.2433, "donorName": "Rohit",
                                             "items": {"blanket": 8}})
    item = db.from_ddb(db.table().get_item(Key={"PK": f"CITY#delhi#GEO#{offer['geohash']}", "SK": f"OFFER#{offer['id']}"})["Item"])
    return matcher.handle_item(item)[0], offer


def test_volunteer_claims_a_run_and_can_report_failure(app):
    api, db, matcher = app
    run, offer = _reserved_run(api, db, matcher)
    s, r = call(api, "POST", f"/matches/{run['id']}/start", {"volunteer": "Aman"})
    assert s == 200 and r["status"] == "in_progress" and r["startedBy"] == "Aman"
    _, second = call(api, "POST", f"/matches/{run['id']}/start", {"volunteer": "Zoya"})
    assert second["startedBy"] == "Aman"  # already claimed: the second volunteer sees who has it
    s, failed = call(api, "POST", f"/matches/{run['id']}/fail", {"reason": "people moved", "volunteer": "Aman"})
    assert s == 200 and failed["status"] == "failed"
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert m["needs"] and m["needs"][0]["items"] == {"blanket": 5}  # need reopened with its stock
    assert m["offers"] and m["offers"][0]["items"] == {"blanket": 8}  # blankets are back on the offer
    s, done = call(api, "POST", f"/matches/{run['id']}/deliver", {})
    assert done["status"] == "failed"  # a failed run can't be marked delivered afterwards


def test_run_actions_are_rate_limited(app):
    api, db, _ = app
    assert all(db.allow_report("9.9.9.9", "run", 3) for _ in range(3))
    assert not db.allow_report("9.9.9.9", "run", 3) and db.allow_report("9.9.9.9")  # reports have their own bucket


def test_second_report_keeps_a_need_alive(app):
    api, db, _ = app
    _, n = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 2}, "people": 2})
    key = {"PK": f"CITY#delhi#GEO#{n['geohash']}", "SK": f"NEED#{n['id']}"}
    db.table().update_item(Key=key, UpdateExpression="SET lastSeenAt = :t", ExpressionAttributeValues={":t": db.ago_iso(300)})  # quiet for 5 h
    call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 2}, "people": 2,
                                  "confirm": True})  # "still there"
    db.rescore_open_needs("delhi", None)
    _, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert len(m["needs"]) == 1 and m["needs"][0]["reports"] == 2


def test_match_radius_really_is_8_km(app):
    import geo
    gh = geo.encode(28.6, 77.2)
    one, two = geo.neighbours(gh), geo.neighbours(gh, 2)
    assert len(one) == 9 and len(two) == 25
    # a point 7 km due east is outside the 1-ring cells but inside the 2-ring cells
    east = geo.encode(28.6, 77.2 + 7 / 97.7)
    assert east in two


def test_sample_data_can_be_backdated_but_real_reports_cannot(app):
    api, db, _ = app
    _, sample = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.5640, "lng": 77.2340, "items": {"blanket": 2},
                                              "people": 2, "sample": True, "ageMinutes": 150})
    assert db.hours_since(sample["createdAt"]) > 2
    _, real = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.6, "lng": 77.3, "items": {"blanket": 2},
                                            "people": 2, "ageMinutes": 150})
    assert db.hours_since(real["createdAt"]) < 0.1


def test_public_api_has_no_shelter_route():
    template = open(os.path.join(os.path.dirname(__file__), "..", "template.yaml")).read()
    assert "Path: /shelters" not in template and "/matches/{id}/start" in template


def test_shelters_load_through_a_direct_lambda_event(app):
    api, db, _ = app
    event = {"requestContext": {"http": {"method": "POST", "sourceIp": ""}}, "rawPath": "/shelters",
             "body": json.dumps({"city": "delhi", "name": "Test shelter", "lat": 28.6, "lng": 77.2, "bedsTotal": 50, "bedsFree": 10})}
    resp = api.handler(event, None)
    assert resp["statusCode"] == 201
    s, m = call(api, "GET", "/map", qs={"city": "delhi"})
    assert [x["name"] for x in m["shelters"]] == ["Test shelter"]


def test_hinglish_children_and_elderly_spellings():
    import report_parser
    for text in ("bachhe aur budhe sadak pe, bahut thand", "bacche aur bujurg sadak pe", "bachche aur buddhe log thand mein"):
        p = report_parser.parse_rules(text) if hasattr(report_parser,"parse_rules") else report_parser.parse(text)
        assert p["hasChildren"] and p["hasElderly"], text


def test_off_topic_requests_are_not_understood():
    import report_parser
    for text in ("I need a liquor bottle here", "need whisky", "iphone chahiye", "hello"):
        assert not report_parser.parse_with_rules(text)["understood"], text
    assert report_parser.parse_with_rules("6 people need blankets, send me daaru")["understood"]


def test_emergency_and_unclear_reports_get_no_invented_blanket():
    import report_parser
    em = report_parser.parse("ek aadmi behosh pada hai, saans nahi le raha")
    assert em["emergency"] and em["items"] == {}
    assert report_parser.parse("hello")["items"] == {}
    assert report_parser.parse("2 bachche thand mein")["items"].get("blanket")


def test_too_many_people_has_its_own_message(app):
    api, db, matcher = app
    code, body = call(api, "POST", "/needs", {"city": "delhi", "lat": 28.58, "lng": 77.25, "text": "1000000 log kambal chahiye"})
    assert code == 422 and "200" in body["error"]
