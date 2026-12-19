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
        "people": max(0, min(int(d.get("people") or 0), MAX_PEOPLE)),
        "hasChildren": bool(d.get("hasChildren")),
        "hasElderly": bool(d.get("hasElderly")),
        "placeText": str(d.get("placeText") or ""),
        "availableUntil": str(d.get("availableUntil") or ""),
        "summary": str(d.get("summary") or ""),
        "evidence": list(d.get("evidence") or [])[:12],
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


MAX_PEOPLE = 200  # anything above this is almost certainly a typo or a prank

# Words that mean "someone may be dying". Matched on the raw text, in English, Hinglish and Hindi.
EMERGENCY_PATTERNS = [
    r"behosh", r"बेहोश", r"unconscious", r"unresponsive", r"not responding", r"not moving", r"hil nahi", r"हिल नहीं",
    r"saans nahi", r"saans nhi", r"सांस नहीं", r"साँस नहीं", r"not breathing", r"can'?t breathe", r"cannot breathe", r"no pulse",
    r"bleeding", r"khoon", r"खून", r"\bfits?\b", r"seizure", r"daura", r"दौरा",
    r"hypothermi", r"shivering (badly|hard|a lot)", r"kaanp (raha|rahi|rahe)", r"कांप (रहा|रही|रहे)",
    r"dying", r"mar raha", r"mar rahi", r"mar rahe", r"मर रहा", r"मर रही", r"मर रहे", r"\bdead\b", r"mar gaya", r"मर गया",
    r"heart attack", r"dil ka daura", r"chest pain", r"bachcha akela", r"child alone", r"baby alone",
]
NEED_CUES = ("need", "chahiye", "chahie", "चाहिए", "thand", "thanda", "ठंड", "cold", "freezing", "sleeping", "so rahe",
             "so raha", "so rahi", "सो रहे", "सो रहा", "bhookh", "hungry", "भूख", "bina", "without", "no blanket", "nahi hai", "नहीं है",
             "help", "madad", "मदद", "stuck", "outside", "footpath", "flyover", "bus stop", "station")
OFF_TOPIC = ("liquor", "alcohol", "whisky", "whiskey", "vodka", "rum ", "beer", "daaru", "daru", "sharab", "शराब", "दारू",
             "cigarette", "bidi", "gutka", "tobacco", "ganja", "weed", "drugs", "charas", "smack", "cash", "paisa", "paise", "money", "phone", "iphone", "laptop")
STRONG_CUES = tuple(c for c in NEED_CUES if c not in ("need", "help", "madad", "मदद", "chahiye", "chahie", "चाहिए", "outside", "station"))
COLD_WORDS = ("thand", "thanda", "ठंड", "cold", "freezing", "kaanp", "shiver")
ROLE_RE = re.compile(
    r"(?:(\d+|ek|one|a|an)\s+)?(?:(?:budhi|budha|bujurg|buzurg|old|elderly|bimar|sick|chhota|chhoti|small|young)\s+)?"
    r"(bachch\w*|bachh\w*|kids?|child(?:ren)?|babies|baby|aurat\w*|women|woman|men|man|aadmi|admi|budh\w*|buzurg|elder\w*|"
    r"amma|baba|दादी|दादा|बच्च\w*|औरत\w*|आदमी|बुज़ुर्ग|बुजुर्ग|बूढ़\w*|अम्मा|बाबा)", re.I)


def is_emergency(text: str) -> bool:
    t = text.lower()
    return any(re.search(p, t) for p in EMERGENCY_PATTERNS)


def _count_roles(t: str) -> int:
    """'2 bachche aur ek budhi amma' -> 3. Used only when no explicit 'N log' is given."""
    total = 0
    for m in ROLE_RE.finditer(t):
        n = m.group(1)
        total += int(n) if n and n.isdigit() else 1
    return total


DEVANAGARI_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
# Number words, only unambiguous ones (no "do"/"ek", which are common words).
NUM_WORDS = {
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8,
    "नौ": 9, "दस": 10, "बारह": 12, "पंद्रह": 15, "बीस": 20, "पच्चीस": 25, "तीस": 30, "पचास": 50,
    "teen": 3, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6, "chhah": 6, "saat": 7, "aath": 8,
    "das": 10, "barah": 12, "pandrah": 15, "bees": 20, "pachees": 25, "tees": 30, "pachaas": 50,
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "twenty": 20, "fifty": 50,
}
SYNONYMS = {
    "razai": "blanket", "rajai": "blanket", "kambal": "blanket", "quilt": "blanket",
    "कंबल": "blanket", "कम्बल": "blanket", "रजाई": "blanket",
    "khana": "food", "khaana": "food", "roti": "food", "खाना": "food", "भोजन": "food",
    "chai": "tea", "चाय": "tea",
    "जैकेट": "jacket", "swetar": "sweater", "स्वेटर": "sweater",
    "moze": "socks", "moje": "socks", "मोज़े": "socks", "मोजे": "socks",
    "topi": "cap", "टोपी": "cap", "joote": "shoes", "joota": "shoes", "जूते": "shoes", "chappal": "shoes",
    "dawai": "medicine", "dawa": "medicine", "दवाई": "medicine", "दवा": "medicine",
    "gadda": "mattress", "गद्दा": "mattress", "गद्दे": "mattress",
}
OFFER_WORDS = ("i have", "we have", "can donate", "donate", "giving", "can give", "can drop", "available", "spare",
               "mere paas", "hamare paas", "humare paas", "de sakte", "de sakta", "de sakti", "dena hai", "daan",
               "मेरे पास", "हमारे पास", "दे सकते", "दे सकता", "दे सकती", "देना है", "दान")
PEOPLE_WORDS = r"(people|persons|log|logon|logo|men|women|families|parivar|लोग|लोगों|व्यक्ति|परिवार)"
CHILD_WORDS = ("kid", "child", "bachch", "bachh", "bacche", "bache", "baby", "bachha", "बच्च", "बच्चा", "शिशु")
ELDER_WORDS = ("old", "elder", "budh", "buddh", "buzurg", "bujurg", "bujhurg", "senior", "बुज़ुर्ग", "बुजुर्ग", "बूढ़", "बुड्ढ")
NIGHT_WORDS = ("raat", "rat ", "tonight", "रात", "shaam", "शाम")


def _normalise_numbers(t: str) -> str:
    t = t.translate(DEVANAGARI_DIGITS)
    for word, n in NUM_WORDS.items():
        t = re.sub(rf"(?<![\w]){re.escape(word)}(?![\w])", str(n), t)
    return t


def parse_with_rules(text: str) -> dict:
    t = _normalise_numbers(text.lower())
    kind = "offer" if any(w in t for w in OFFER_WORDS) else "need"
    items = {}
    evidence = []  # what the parser saw, so a person can check it: [{"said": "2 bachche", "means": "children"}]
    rest = t  # matched words are blanked out so "dawai" isn't also counted as "dawa"
    for word in sorted(ITEMS + list(SYNONYMS), key=len, reverse=True):
        name = SYNONYMS.get(word, word)
        pat = rf"(\d+)\s*(?:(?:pairs?|packets?|pieces?|sets?)\s+of\s+)?{re.escape(word)}"
        counts = [int(n) for n in re.findall(pat, rest)]
        if counts:
            items[name] = items.get(name, 0) + sum(counts)
            m_say = re.search(pat, rest)
            evidence.append({"said": m_say.group(0).strip() if m_say else word, "means": f"item:{name}"})
            rest = re.sub(pat, " ", rest)
        if word in rest:
            if name not in items:
                evidence.append({"said": word, "means": f"item:{name}"})
            items.setdefault(name, 1)
            rest = rest.replace(word, " ")
    people_m = re.search(rf"(\d+)\s*(?:[^\s\d,]+\s+){{0,2}}?{PEOPLE_WORDS}", t)
    if people_m:
        people = int(people_m.group(1))
        evidence.append({"said": people_m.group(0).strip(), "means": f"people:{people}"})
    elif kind == "offer":
        people = 0
    else:
        people = _count_roles(t) or 1
    too_many = people > MAX_PEOPLE
    people = min(people, MAX_PEOPLE)
    off_topic = any(w in (t + " ") for w in OFF_TOPIC) and not items
    understood = (not too_many) and (not off_topic) and (bool(items) or bool(people_m) or any(w in t for w in STRONG_CUES) or (kind == "need" and _count_roles(t) > 0))
    if kind == "need":
        if "blanket" not in items and any(w in t for w in COLD_WORDS):
            items["blanket"] = max(people, 1)  # "bahut thand" with no item named means blankets
        for k in list(items):
            items[k] = max(items[k], people)
    until = ""
    time_m = re.search(r"(\d{1,2})\s*(pm|am|baje|बजे)", t)
    if time_m:
        h = int(time_m.group(1)) % 24
        suffix = time_m.group(2)
        if suffix == "pm" or (suffix in ("baje", "बजे") and h < 12 and any(w in t for w in NIGHT_WORDS)):
            h = h % 12 + 12
        until = f"{h:02d}:00"
    for means, words in (("children", CHILD_WORDS), ("elderly", ELDER_WORDS)):
        tok = next((x for x in t.split() if any(w in x for w in words)), None)
        if tok:
            evidence.append({"said": tok.strip(",.;"), "means": means})
    return _normalise({
        "kind": kind, "items": items or {"blanket": max(people, 1)}, "people": people, "evidence": evidence,
        "hasChildren": any(w in t for w in CHILD_WORDS),
        "hasElderly": any(w in t for w in ELDER_WORDS),
        "placeText": "", "availableUntil": until, "summary": text[:120],
    }) | {"understood": understood, "tooMany": too_many, "guessedItems": not items}


def parse(text: str) -> dict:
    try:
        result = parse_with_bedrock(text)
        result["parsedBy"] = "bedrock"
    except Exception as exc:  # noqa: BLE001 - any Bedrock failure falls back to rules
        print(f"bedrock parse failed, using rules: {exc}")
        result = parse_with_rules(text)
        result["parsedBy"] = "rules"
    result.setdefault("understood", bool(result["items"]) or result["people"] > 0)
    if any(w in (text.lower() + " ") for w in OFF_TOPIC) and not any(k in result["items"] for k in ("blanket", "food", "tea", "jacket", "sweater", "shoes", "socks")):
        result["understood"] = False
    result["emergency"] = is_emergency(text)
    if result["emergency"]:
        result["understood"] = True
    # Never invent a blanket: with nothing named, or an emergency, the default item is dropped.
    if result.get("guessedItems") and (result["emergency"] or not result["understood"]):
        result["items"] = {}
    result.pop("guessedItems", None)
    return result


def priority_word(u: int) -> str:
    """Plain-language level shown to people; the 0-100 score stays internal for sorting."""
    return "critical" if u >= 45 else "high" if u >= 25 else "moderate"


def _plural_item(k: str, v: int) -> str:
    unit = {"food": "food packet", "tea": "cup of tea", "socks": "pair of socks"}.get(k, k)
    if v == 1:
        return f"1 {unit}"
    return f"{v} " + {"cup of tea": "cups of tea", "pair of socks": "pairs of socks"}.get(unit, unit + "s")


def explain_match(need: dict, offer: dict, give: dict, km: float) -> str:
    """One-line human reason for a match. Uses Bedrock, falls back to a template."""
    n = need.get("people", 1)
    fallback = (
        f"{', '.join(_plural_item(k, v) for k, v in give.items())} from {(offer.get('donorName') or '').strip() or 'a donor'}, "
        f"{km:.1f} km away, for {n} {'person' if n == 1 else 'people'}"
        + (" including children" if need.get("hasChildren") else "")
        + (" and elderly" if need.get("hasElderly") else "")
        + f" (priority: {priority_word(need.get('urgency', 0))})."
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
