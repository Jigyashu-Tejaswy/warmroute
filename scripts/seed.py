"""Seed demo data around South and Central Delhi.

Usage:  python3 scripts/seed.py https://<api-id>.execute-api.ap-south-1.amazonaws.com [region] [stack]
Shelters first, then needs, then offers (so the matcher has needs to give to).
Shelters are loaded by invoking the API Lambda directly (needs the AWS CLI and your AWS login), because the
public API has no shelter route. Afterwards two runs are marked delivered and one is claimed, so the demo
opens on a believable evening. All of it is labelled "sample" in the app.
Needs and offers are marked "sample" so the app labels them as demo data.
Shelter names are real (bed counts are illustrative and shown as unconfirmed).
Moolchand flyover (Shabnam's report) and the Hauz Khas RWA offer are left out on purpose:
type them live in the demo video so judges see a match happen.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

SHELTERS = [
    # Names from DUSIB coverage (Deccan Herald 1 Jan 2026, ThePrint/PTI 21 Jan 2026); coordinates approximate.
    {"name": "DUSIB shelter, Sarai Kale Khan", "lat": 28.5884, "lng": 77.2580, "bedsTotal": 60, "bedsFree": 8, "stock": {"blanket": 30}},
    {"name": "DUSIB shelters near AIIMS (16 units)", "lat": 28.5672, "lng": 77.2100, "bedsTotal": 350, "bedsFree": 20, "stock": {"blanket": 40}},
    {"name": "Patient-family shelter, RML Hospital", "lat": 28.6261, "lng": 77.2006, "bedsTotal": 200, "bedsFree": 35, "stock": {"blanket": 25}},
    {"name": "Patient-family shelter, Lady Hardinge", "lat": 28.6345, "lng": 77.2096, "bedsTotal": 200, "bedsFree": 18, "stock": {"blanket": 12}},
    {"name": "DUSIB shelter, Nizamuddin", "lat": 28.5893, "lng": 77.2507, "bedsTotal": 60, "bedsFree": 12, "stock": {"blanket": 4}},
    {"name": "DUSIB shelter, Kashmere Gate", "lat": 28.6675, "lng": 77.2280, "bedsTotal": 120, "bedsFree": 40, "stock": {"blanket": 15}},
]

NEEDS = [
    {"ageMinutes": 170, "lat": 28.5685, "lng": 77.2190, "items": {"blanket": 10, "food": 10}, "people": 10, "hasElderly": True,
     "note": "Patients' families outside AIIMS gate 2"},
    {"ageMinutes": 140, "lat": 28.5830, "lng": 77.2470, "items": {"blanket": 4, "jacket": 2}, "people": 4, "hasChildren": True,
     "note": "Family near Nizamuddin railway station exit"},
    {"ageMinutes": 95, "lat": 28.5510, "lng": 77.2510, "text": "3 old men near Kalkaji mandir bus stop, need razai and chai"},
    {"ageMinutes": 60, "lat": 28.6328, "lng": 77.2197, "items": {"blanket": 8}, "people": 8, "note": "Rickshaw pullers at Connaught Place outer circle"},
    {"ageMinutes": 35, "lat": 28.6420, "lng": 77.2190, "items": {"blanket": 5, "food": 5}, "people": 5, "note": "Under Minto Bridge"},
    {"ageMinutes": 20, "lat": 28.5733, "lng": 77.2600, "items": {"socks": 12, "cap": 12}, "people": 12, "hasChildren": True,
     "note": "Construction workers' camp, Okhla road"},
    {"ageMinutes": 10, "lat": 28.5920, "lng": 77.2270, "items": {"blanket": 2}, "people": 2, "hasElderly": True, "note": "Elderly couple, Jangpura footpath"},
]

OFFERS = [
    {"ageMinutes": 45, "lat": 28.6300, "lng": 77.2170, "donorName": "CP Traders Association", "items": {"blanket": 10, "food": 10}},
    {"ageMinutes": 25, "lat": 28.5810, "lng": 77.2400, "donorName": "Ananya", "items": {"socks": 30, "cap": 20, "jacket": 5}},
]


def post(base: str, path: str, body: dict) -> dict:
    req = urllib.request.Request(base.rstrip("/") + path, data=json.dumps({"city": "delhi", **body}).encode(),
                                 headers={"content-type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def load_shelter(shelter: dict, region: str, stack: str):
    """Invoke the API Lambda with a hand-made API Gateway event (the public API has no /shelters route)."""
    fn = subprocess.run(["aws", "cloudformation", "describe-stack-resource", "--stack-name", stack, "--logical-resource-id",
                         "ApiFunction", "--region", region, "--query", "StackResourceDetail.PhysicalResourceId",
                         "--output", "text"], capture_output=True, text=True, check=True).stdout.strip()
    event = {"requestContext": {"http": {"method": "POST", "sourceIp": ""}}, "rawPath": "/shelters",
             "body": json.dumps({"city": "delhi", **shelter})}
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "out.json")
        subprocess.run(["aws", "lambda", "invoke", "--function-name", fn, "--region", region, "--cli-binary-format",
                        "raw-in-base64-out", "--payload", json.dumps(event), out], capture_output=True, check=True)
        res = json.load(open(out))
    if res.get("statusCode") != 201:
        sys.exit(f"shelter failed: {res}")
    return json.loads(res["body"])


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    base = sys.argv[1]
    region = sys.argv[2] if len(sys.argv) > 2 else "ap-south-1"
    stack = sys.argv[3] if len(sys.argv) > 3 else "warmroute"
    for s in SHELTERS:
        print("shelter", load_shelter(s, region, stack)["name"])
    for n in NEEDS:
        r = post(base, "/needs", {**n, "sample": True})
        print("need   ", r["items"], "urgency", r["urgency"])
    time.sleep(2)
    for o in OFFERS:
        r = post(base, "/offers", {**o, "sample": True})
        print("offer  ", r["items"], r.get("donorName", ""))
    time.sleep(6)
    with urllib.request.urlopen(base.rstrip("/") + "/matches?city=delhi", timeout=30) as r:
        matches = json.loads(r.read())
    for m in matches:
        print("match  ", m["items"], f"{m['distanceKm']} km:", m["reason"])
    # A believable evening: up to two runs already delivered (earlier tonight, by named sample volunteers),
    # one claimed by a volunteer, and always at least two still open so the routing can be shown.
    n_done = max(0, min(2, len(matches) - 3))
    for m, who, ago in list(zip(matches[:n_done], ["Sample: Ravi, Lajpat Nagar RWA", "Sample: Asha, Hauz Khas group"], [95, 40])):
        post(base, f"/matches/{m['id']}/deliver", {"volunteer": who, "agoMinutes": ago})
        print("delivered (sample)", m["items"])
    if len(matches) > n_done:
        post(base, f"/matches/{matches[n_done]['id']}/start", {"volunteer": "Sample: Meera, DUSIB night run"})
        print("claimed (sample)  ", matches[n_done]["items"])
    print("open runs left:", max(0, len(matches) - n_done - 1))

if __name__ == "__main__":
    main()
