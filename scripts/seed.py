"""Seed demo data around South and Central Delhi.

Usage:  python scripts/seed.py https://<api-id>.execute-api.us-east-1.amazonaws.com
Shelters first, then needs, then offers (so the matcher has needs to give to).
Needs and offers are marked "sample" so the app labels them as demo data.
Shelter names are real (bed counts are illustrative and shown as unconfirmed).
Moolchand flyover (Shabnam's report) and the Hauz Khas RWA offer are left out on purpose:
type them live in the demo video so judges see a match happen.
"""
import json
import sys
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
    {"lat": 28.5685, "lng": 77.2190, "items": {"blanket": 10, "food": 10}, "people": 10, "hasElderly": True,
     "note": "Patients' families outside AIIMS gate 2"},
    {"lat": 28.5830, "lng": 77.2470, "items": {"blanket": 4, "jacket": 2}, "people": 4, "hasChildren": True,
     "note": "Family near Nizamuddin railway station exit"},
    {"lat": 28.5510, "lng": 77.2510, "text": "3 old men near Kalkaji mandir bus stop, need razai and chai"},
    {"lat": 28.6328, "lng": 77.2197, "items": {"blanket": 8}, "people": 8, "note": "Rickshaw pullers at Connaught Place outer circle"},
    {"lat": 28.6420, "lng": 77.2190, "items": {"blanket": 5, "food": 5}, "people": 5, "note": "Under Minto Bridge"},
    {"lat": 28.5733, "lng": 77.2600, "items": {"socks": 12, "cap": 12}, "people": 12, "hasChildren": True,
     "note": "Construction workers' camp, Okhla road"},
    {"lat": 28.5920, "lng": 77.2270, "items": {"blanket": 2}, "people": 2, "hasElderly": True, "note": "Elderly couple, Jangpura footpath"},
]

OFFERS = [
    {"lat": 28.6300, "lng": 77.2170, "donorName": "CP Traders Association", "items": {"blanket": 10, "food": 10}},
    {"lat": 28.5810, "lng": 77.2400, "donorName": "Ananya", "items": {"socks": 30, "cap": 20, "jacket": 5}},
]


def post(base: str, path: str, body: dict) -> dict:
    req = urllib.request.Request(base.rstrip("/") + path, data=json.dumps({"city": "delhi", **body}).encode(),
                                 headers={"content-type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    base = sys.argv[1]
    for s in SHELTERS:
        print("shelter", post(base, "/shelters", s)["name"])
    for n in NEEDS:
        r = post(base, "/needs", {**n, "sample": True})
        print("need   ", r["items"], "urgency", r["urgency"])
    time.sleep(2)
    for o in OFFERS:
        r = post(base, "/offers", {**o, "sample": True})
        print("offer  ", r["items"], r.get("donorName", ""))
    time.sleep(5)
    with urllib.request.urlopen(base.rstrip("/") + "/matches?city=delhi", timeout=30) as r:
        for m in json.loads(r.read()):
            print("match  ", m["items"], f"{m['distanceKm']} km:", m["reason"])


if __name__ == "__main__":
    main()
