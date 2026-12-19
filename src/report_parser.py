"""Turn a messy WhatsApp-style message into a structured need or offer using Amazon Bedrock.

Falls back to simple keyword rules if Bedrock is unavailable, so the demo never breaks.
"""
import json
import os
import re

import boto3

ITEMS = ["blanket", "jacket", "sweater", "food", "tea", "socks", "cap", "shoes", "medicine", "mattress"]

SYSTEM_PROMPT = f"""You read short messages about winter relief in India, in English, Hindi or Hinglish.
Decide whether the message is a NEED (people who need help) or an OFFER (someone giving items).
Return ONLY one JSON object, no prose, with these keys:
  "kind": "need" or "offer"
  "items": object mapping item to count, using only these item names: {", ".join(ITEMS)}
           (map razai/kambal to blanket, khana to food, chai to tea; guess a sensible count if unstated)
  "people": integer number of people in need (0 for an offer)
  "hasChildren": true or false
  "hasElderly": true or false
  "placeText": the place or landmark mentioned, or ""
  "availableUntil": for offers, a time like "21:00" if mentioned, else ""
  "summary": one short English sentence describing the request
"""

_client = None


def _bedrock():
    global _client
    if _client is None:
        _client = boto3.client("bedrock-runtime", region_name=os.environ.get("BEDROCK_REGION", "us-east-1"))
    return _client


def _extract_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        raise ValueError("no JSON in model output")
    return json.loads(match.group(0))


def _normalise(d: dict) -> dict:
    items = {}
    for k, v in (d.get("items") or {}).items():
        k = str(k).lower().strip()
        if k not in ITEMS and k.rstrip("s") in ITEMS:
            k = k.rstrip("s")
        if k in ITEMS:
            try:
                items[k] = max(1, int(v))
            except (TypeError, ValueError):
                items[k] = 1
    return {
        "kind": "offer" if str(d.get("kind", "")).lower() == "offer" else "need",
        "items": items,
        "people": int(d.get("people") or 0),
        "hasChildren": bool(d.get("hasChildren")),
        "hasElderly": bool(d.get("hasElderly")),
        "placeText": str(d.get("placeText") or ""),
        "availableUntil": str(d.get("availableUntil") or ""),
        "summary": str(d.get("summary") or ""),
    }


def parse_with_bedrock(text: str) -> dict:
    resp = _bedrock().converse(
        modelId=os.environ.get("BEDROCK_MODEL_ID", "amazon.nova-lite-v1:0"),
        system=[{"text": SYSTEM_PROMPT}],
        messages=[{"role": "user", "content": [{"text": text}]}],
        inferenceConfig={"maxTokens": 400, "temperature": 0},
    )
    out = resp["output"]["message"]["content"][0]["text"]
    return _normalise(_extract_json(out))


def parse_with_rules(text: str) -> dict:
    t = text.lower()
    offer_words = ("i have", "can donate", "donate", "giving", "can drop", "available", "mere paas")
    kind = "offer" if any(w in t for w in offer_words) else "need"
    synonyms = {"razai": "blanket", "kambal": "blanket", "khana": "food", "chai": "tea", "jacket": "jacket"}
    items = {}
    for word in ITEMS + list(synonyms):
        name = synonyms.get(word, word)
        m = re.search(rf"(\d+)\s*{word}", t)
        if m:
            items[name] = items.get(name, 0) + int(m.group(1))
        elif word in t and name not in items:
            items[name] = 1
    people_m = re.search(r"(\d+)\s*(people|log|persons|men|women|families)", t)
    people = int(people_m.group(1)) if people_m else (0 if kind == "offer" else 1)
    if kind == "need":
        for k in list(items):
            items[k] = max(items[k], people)
    time_m = re.search(r"(\d{1,2})\s*(pm|am)", t)
    until = ""
    if time_m:
        h = int(time_m.group(1)) % 12 + (12 if time_m.group(2) == "pm" else 0)
        until = f"{h:02d}:00"
    return _normalise({
        "kind": kind, "items": items or {"blanket": max(people, 1)}, "people": people,
        "hasChildren": any(w in t for w in ("kid", "child", "bachch", "baby")),
        "hasElderly": any(w in t for w in ("old", "elder", "budh", "senior")),
        "placeText": "", "availableUntil": until, "summary": text[:120],
    })


def parse(text: str) -> dict:
    try:
        result = parse_with_bedrock(text)
        result["parsedBy"] = "bedrock"
    except Exception as exc:  # noqa: BLE001 - any Bedrock failure falls back to rules
        print(f"bedrock parse failed, using rules: {exc}")
        result = parse_with_rules(text)
        result["parsedBy"] = "rules"
    return result


def explain_match(need: dict, offer: dict, give: dict, km: float) -> str:
    """One-line human reason for a match. Uses Bedrock, falls back to a template."""
    fallback = (
        f"{', '.join(f'{v} {k}' for k, v in give.items())} from {offer.get('donorName') or 'a donor'} "
        f"{km:.1f} km away to {need.get('people', 1)} people"
        + (" including children" if need.get("hasChildren") else "")
        + (" and elderly" if need.get("hasElderly") else "")
        + f" (urgency {need.get('urgency', 0)})."
    )
    try:
        prompt = (
            "Write one short sentence (max 25 words) explaining to a volunteer why this delivery was chosen. "
            f"Need: {json.dumps(need.get('items'))} for {need.get('people')} people, children={need.get('hasChildren')}, "
            f"elderly={need.get('hasElderly')}, urgency={need.get('urgency')}/100, note={need.get('note', '')!r}. "
            f"Offer: {json.dumps(give)} from {offer.get('donorName') or 'a donor'}, {km:.1f} km away."
        )
        resp = _bedrock().converse(
            modelId=os.environ.get("BEDROCK_MODEL_ID", "amazon.nova-lite-v1:0"),
            messages=[{"role": "user", "content": [{"text": prompt}]}],
            inferenceConfig={"maxTokens": 80, "temperature": 0.2},
        )
        return resp["output"]["message"]["content"][0]["text"].strip()
    except Exception as exc:  # noqa: BLE001
        print(f"bedrock explain failed: {exc}")
        return fallback
