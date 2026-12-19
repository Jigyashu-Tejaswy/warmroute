"""Cold-night autopilot. Runs every hour from an EventBridge schedule.

1. Reads tonight's forecast for each city from Open-Meteo (free, no key).
2. Saves it as the city's WEATHER record (the web app shows it as the Tonight card).
3. Re-scores every open need with the night's low temperature, so on a severe night
   children, elderly and big groups rise to the top of volunteer lists automatically.
"""
import json
import urllib.request

import db

# Cities with severe winter nights. Adding a city = one line here + one in web/src/cities.js.
CITIES = {
    "delhi": (28.61, 77.21),
    "lucknow": (26.85, 80.95),
    "patna": (25.59, 85.14),
    "chandigarh": (30.73, 76.78),
}
COLD_C = 8  # below this, urgency gets a cold boost


def next_12h_low(current_time: str, times: list, temps: list) -> float:
    """Lowest temperature from this hour to 12 hours ahead (not the calendar day's minimum, which may be this morning's)."""
    start = current_time[:13]  # "2026-12-19T23"
    window = [t for ts, t in zip(times, temps) if ts[:13] >= start and t is not None][:13]
    return min(window)


def fetch_forecast(lat: float, lng: float) -> dict:
    url = ("https://api.open-meteo.com/v1/forecast"
           f"?latitude={lat}&longitude={lng}&current=temperature_2m"
           "&hourly=temperature_2m&timezone=Asia%2FKolkata&forecast_days=2")
    with urllib.request.urlopen(url, timeout=10) as r:
        d = json.loads(r.read())
    low = next_12h_low(d["current"]["time"], d["hourly"]["time"], d["hourly"]["temperature_2m"])
    return {"nowC": round(d["current"]["temperature_2m"], 1), "lowC": round(low, 1)}


def run_city(city: str, forecast: dict) -> dict:
    weather = db.put_weather(city, forecast["nowC"], forecast["lowC"], forecast["lowC"] < COLD_C)
    weather["rescored"] = db.rescore_open_needs(city, forecast["lowC"])
    return weather


def handler(event, context):
    out = {}
    for city, (lat, lng) in CITIES.items():
        try:
            out[city] = run_city(city, fetch_forecast(lat, lng))
        except Exception as exc:  # noqa: BLE001 - one city failing must not stop the others
            print(f"weather update failed for {city}: {exc}")
            out[city] = {"error": str(exc)}
    print(json.dumps(out, default=str))
    return out
