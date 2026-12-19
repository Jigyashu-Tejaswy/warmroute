# ❄️ WarmRoute

**Winter relief, matched and routed before the coldest hours.**

WarmRoute connects the people who *see* someone sleeping out in the cold with the people who *have* blankets, food and tea, and gives volunteers a short delivery run that reaches the most urgent people first.

- **Live app:** https://main.d3ajb2txbisviy.amplifyapp.com
- **Live API:** [GET /map?city=delhi](https://zczilzh5m9.execute-api.ap-south-1.amazonaws.com/map?city=delhi) returns tonight's open needs, offers, shelters, matches and weather as JSON. Base URL: `https://zczilzh5m9.execute-api.ap-south-1.amazonaws.com` (the bare URL has no page of its own; see [API](#api) for every route).
- Built for **WeMakeDevs Winter Hacks × AWS Builder Center** (Dec 2026)

## One person, one winter night

Shabnam runs a tea stall next to the Moolchand flyover in Delhi. Every winter night she sees the same family under the flyover: six people, two of them children, one thin blanket between them. She has WhatsApp and five minutes, but no idea who to call.

On the other side of the city, a Hauz Khas resident welfare association has 15 spare quilts in a storeroom. They want to give them tonight, but don't know where they're needed.

Delhi has help: DUSIB runs around 197 night shelters and about 250 tents, and hospital-side shelters fill up on the coldest nights. **The gap isn't stock. It's coordination.** Blankets pile up where donors live, not where people sleep.

WarmRoute closes that gap in under a minute:

1. Shabnam types *"6 log flyover ke neeche, 2 bachche, kambal chahiye"* and drops a pin.
2. The RWA types *"15 razai, aaj raat 11 baje tak"* and drops their pin.
3. WarmRoute matches them automatically, ranks by urgency (children, elderly, temperature) and distance, and shows a volunteer the run: pick up here, drop there, Google Maps route, *Mark delivered*.

### Who uses it

The person in the cold **never has to touch an app**. WarmRoute is used by the people around them:

| Role | Who | What they do |
| --- | --- | --- |
| Reporter | Tea-stall owners, auto drivers, guards, shopkeepers | Report a need in any language |
| Donor | RWAs, colleges, gurudwaras, temples, individuals | Offer items with a pickup time |
| Volunteer | NGO and student groups on night runs | Follow runs, mark deliveries |

## Architecture

```mermaid
flowchart LR
  U[Web app<br/>React + Leaflet<br/>Amplify Hosting] -->|HTTPS| G[API Gateway<br/>HTTP API]
  G --> A[Lambda: API]
  A -->|parse free text| B[Amazon Bedrock<br/>Nova]
  A -->|rules fallback| R[Hinglish rules parser]
  A --> D[(DynamoDB<br/>single table + GSI)]
  D -->|Streams: new NEED / OFFER| M[Lambda: matcher]
  M -->|one transaction per reservation| D
  E[EventBridge Scheduler<br/>every hour] --> W[Lambda: cold-night autopilot]
  W -->|Open-Meteo forecast| W
  W -->|re-score urgency, expire stale| D
```

- **Single-table DynamoDB.** Needs, offers and shelters live under `PK = CITY#<city>#GEO#<geohash5>` (cells of about 5 km). A nearby search is 25 queries: the cell and two rings of neighbours, which covers the 8 km match radius. A GSI `status-urgency` returns "open needs in Delhi, most urgent first" in one query. Each city scales independently.
- **Event-driven matching.** A DynamoDB Stream (filtered to new needs and offers) triggers the matcher Lambda. A new offer goes to the most urgent open needs within 8 km. A new need pulls from the nearest open offers. Every match carries a one-line reason a volunteer can read.
- **Explainable urgency.** People (capped), children, elderly, tonight's low below 8°C and hours waited each add points, capped at 100. Every need stores its reasons (`urgencyWhy`), and the map shows them as chips like *4 people +12 · children +15 · 5°C tonight +9*, so nobody has to trust a black box.
- **Cold-night autopilot.** An EventBridge schedule runs a Lambda every hour. It reads Delhi's forecast, re-scores every open need for tonight's low and the time it has waited, and turns on a cold-night alert below 8°C. Nobody has to raise urgency by hand.
- **Stock is never promised twice.** Needs and offers carry a version number. A match is one DynamoDB transaction: write the match and decrement both sides, only if neither changed since it was read. If two matchers race for the same 10 blankets, one wins and the other re-reads and moves on (tested in `test_stock_never_double_allocated`). Inventory goes *available → reserved → delivered*.
- **Safeguards for anonymous reports.** A second report within 200 m and 2 hours is merged into the first ("reported by 2 people") instead of duplicated. A need expires after 12 quiet hours; a "Still there" tap on the map keeps it alive and a new report within 12 hours of a confirmation is merged. Each device can send 30 reports per 10 minutes (DynamoDB counter with TTL), with API Gateway throttling on top.
- **Safety first.** Reports are scanned for emergency words in English, Hinglish and Hindi (*behosh, saans nahi, unconscious, not breathing*). The form turns red with a one-tap **Call 112 now**, and the need is saved as critical. Text that names no item and no head count is refused instead of turned into an invented request, and head counts are capped.
- **The public map is not a contact list.** The API never returns donor phone numbers, a report must fall within 40 km of its city, and unknown cities are rejected.
- **Delivery records without photos.** A volunteer records how many items were handed over, the time, and optionally their name. We deliberately never ask for photos of the people receiving help.
- **Four cities, one switch.** Delhi, Lucknow, Patna and Chandigarh, the cities hit hardest by cold waves. Each has its own live forecast and hourly autopilot. Adding a city is one line in `src/weather.py` and one in `web/src/cities.js`; the table is already partitioned by city. Only Delhi carries demo data; the others start empty rather than with made-up reports.
- **One map, three lenses.** The map changes with the task: reporters see needs and the nearest shelter with beds, donors see where people are waiting and their own 8 km reach, volunteers see only numbered runs. Markers group into counted bubbles when zoomed out.
- **Honest shelter data.** Each shelter shows when its bed count was last updated. Counts not confirmed by the shelter in the last 24 hours say so, and Delhi shelters point to the DUSIB toll-free line (14461).
- **AI that never blocks the field.** Free-text reports go to Amazon Bedrock (Amazon Nova) for structured extraction. If Bedrock is unavailable, a rules parser that understands Hinglish (*log, bachche, kambal, razai, chai*) takes over, so a report never fails. *(During the hackathon, Bedrock invocation was restricted on our AWS account, so the live demo runs on the rules fallback. The Bedrock path is in `src/report_parser.py` and switches on with no code change once access is enabled.)*

## AWS services

| Service | Used for |
| --- | --- |
| API Gateway (HTTP API) | REST endpoints |
| Lambda (Python 3.12, arm64) | API, stream matcher, cold-night autopilot |
| EventBridge Scheduler | Hourly forecast check that re-scores urgency |
| DynamoDB + Streams + transactions + TTL | Single-table storage, event-driven matching, safe stock reservation, rate-limit counters |
| Amazon Bedrock (Nova) | Parsing free-text reports, explaining matches |
| SAM / CloudFormation | Infrastructure as code |
| Amplify Hosting | Frontend hosting |

## API

| Method | Path | Body or query |
| --- | --- | --- |
| POST | `/parse` | `{"text": "..."}` previews what the parser extracts, saves nothing |
| POST | `/needs` | `{"city","lat","lng","text"}` or structured `items`, `people`, `hasChildren`, `hasElderly` |
| POST | `/offers` | `{"city","lat","lng","text"}` or structured `items`, `donorName`, `availableUntil` |
| GET | `/map?city=delhi` | open needs, matched needs, offers, shelters, recent matches, tonight's weather |
| GET | `/matches?city=delhi` | recent matches for volunteers |
| POST | `/matches/{id}/start` | `{"volunteer"?}` volunteer is on the way (reserved → in progress) |
| POST | `/matches/{id}/deliver` | `{"items"?, "volunteer"?}` records what was handed over and when |
| POST | `/matches/{id}/fail` | `{"reason"?}` couldn't deliver: stock is returned and both sides reopen |

Shelters are loaded by the seed script (and, later, a caretaker login); there is no public shelter-write route. Run actions are rate-limited but have no login yet. That is the known next step (Cognito).

## Run it yourself

Prerequisites: AWS CLI, AWS SAM CLI.

```bash
sam deploy --region ap-south-1 --stack-name warmroute --resolve-s3 \
  --capabilities CAPABILITY_IAM --parameter-overrides BedrockModelId=amazon.nova-lite-v1:0
python3 scripts/seed.py <ApiUrl>          # real DUSIB shelter names, sample needs and offers (needs the AWS CLI; loads shelters through the Lambda)
```

Bedrock calls go to `us-east-1` by default (set `BEDROCK_REGION` to change).

Tests (DynamoDB mocked with moto, no AWS needed):

```bash
pip install boto3 "moto[dynamodb]" pytest
python -m pytest -q
```

### Web app (`web/`)

React + Vite + Leaflet.

```bash
cd web && npm install
npm run dev                 # demo mode: runs fully in the browser, no AWS needed
echo "VITE_API_URL=<ApiUrl>" > .env && npm run build   # build against the live API
```

Deploy `web/dist` to Amplify Hosting (*Deploy without Git*).

## Roadmap

- **Voice reports** in Hindi with Amazon Transcribe, for reporters who can't type easily
- **Volunteer alerts:** SNS / WhatsApp push when the autopilot raises a cold-night alert
- **Shelter caretaker login** to confirm bed counts each evening
- **Volunteer verification** of anonymous reports, and a "picked up" step between reserved and delivered
- **Bengaluru and Hyderabad** in a monsoon / flood-relief mode (same matching, different triggers)
- Partner pilot with a Delhi night-run volunteer group

## Credits and tools

- **AI coding tools:** built with help from Claude (Anthropic) as a coding assistant, as the hackathon rules ask us to disclose.
- **Map:** [Leaflet](https://leafletjs.com) (BSD-2) and react-leaflet; basemap tiles © Esri, HERE, Garmin and © OpenStreetMap contributors; place search by OpenStreetMap Nominatim.
- **Weather:** [Open-Meteo](https://open-meteo.com) forecast API (CC BY 4.0).
- **Icons:** paths from [Lucide](https://lucide.dev) (ISC licence).
- **Shelter names and helpline 14461:** Delhi Urban Shelter Improvement Board, [delhishelterboard.in](https://delhishelterboard.in). Needs and offers in the Delhi demo are sample data and are labelled as such in the app.

## License

MIT
