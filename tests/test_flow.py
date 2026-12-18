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
    assert s == 200 and d["status"] == "delivered"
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
