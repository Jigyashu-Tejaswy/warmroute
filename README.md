# ❄️ WarmRoute

**Winter relief, matched and routed before the coldest hours.**

WarmRoute connects the people who *see* someone sleeping out in the cold with the people who *have* blankets, food and tea, and gives volunteers a short delivery run that reaches the most urgent people first.

- **Live app:** https://main.d3ajb2txbisviy.amplifyapp.com
- **Live API:** [GET /map?city=delhi](https://zczilzh5m9.execute-api.ap-south-1.amazonaws.com/map?city=delhi) returns tonight's open needs, offers, shelters, matches and weather as JSON. Base URL: `https://zczilzh5m9.execute-api.ap-south-1.amazonaws.com` (the bare URL has no page of its own; see [API](#api) for every route).
- **Demo video (3 min):** https://youtu.be/iZQQOOEdhV0
- Built for **WeMakeDevs Winter Hacks × AWS Builder Center** (Dec 2026)

### Screenshots

| Report (Hinglish in, chips out) | Emergency wording puts 112 first |
| --- | --- |
| ![Report tab: Hinglish text parsed into editable chips](docs/report.png) | ![Emergency card with Call 112 now](docs/emergency.png) |

![Runs tab: ranked deliveries, combined route, impact panel](docs/runs.png)

### Highlights

- **Report in any language.** Hinglish, Hindi or English text (or voice in the browser). The app shows what it understood, and the reporter can fix any count with one tap.
- **Safety first.** Emergency wording ("behosh", "saans nahi", "not breathing") puts a one-tap **Call 112** first.
- **Matches itself.** A DynamoDB Stream triggers a matcher Lambda; every match is a single transaction, so stock is never promised twice.
- **Runs, not lists.** Volunteers get a ranked pick-up and drop-off with a Google Maps route, "I'm on it", "Couldn't deliver", and a combined route when drops share a pickup.
- **Cold-night autopilot.** An hourly Lambda reads the forecast and raises urgency as the night gets colder.
- **Honest by design.** Demo data is labelled SAMPLE, shelter counts say when they were last confirmed, and the AI limitation is stated below.
- **Hindi and English** throughout, phone and tablet layouts, keyboard and screen-reader support.

### Try it in 60 seconds

Open the [live app](https://main.d3ajb2txbisviy.amplifyapp.com), keep Delhi selected and:

1. **Report:** search `Moolchand flyover`, pick the result, type `6 log flyover ke neeche, 2 bachche, kambal chahiye`, and press *Report need*.
2. **Emergency:** type `ek aadmi behosh pada hai, saans nahi le raha` and watch the red *Call 112 now* card appear (don't submit it).
3. **Give help:** open *Give help*, search `Hauz Khas`, type `20 blankets and 10 food packets, tonight till 11 pm`, and press *Offer help*.
4. **Runs:** open *Runs*. The new run is on top with a Google Maps route. Press *Mark delivered* and watch *Impact so far* update.

The Delhi data you start with is sample data, labelled as such. Anything you report yourself is real in the database, so please use test wording.

## One person, one winter night

Shabnam runs a tea stall next to the Moolchand flyover in Delhi. Every winter night she sees the same family under the flyover: six people, two of them children, one thin blanket between them. She has WhatsApp and five minutes, but no idea who to call.

On the other side of the city, a Hauz Khas resident welfare association has 15 spare quilts in a storeroom. They want to give them tonight, but don't know where they're needed.

Delhi has help: DUSIB runs around 197 night shelters and about 250 tents, and hospital-side shelters fill up on the coldest nights. **The gap isn't stock. It's coordination.** Blankets pile up where donors live, not where people sleep.

WarmRoute closes that gap in under a minute:

1. Shabnam types *"6 log flyover ke neeche, 2 bachche, kambal chahiye"* and drops a pin.
2. The RWA types *"15 razai, aaj raat 11 baje tak"* and drops their pin.
3. WarmRoute matches them automatically, ranks by urgency (children, elderly, temperature) and distance, and shows a volunteer the run: pick up here, drop there, Google Maps route, *Mark delivered*.

### How a night works

```mermaid
flowchart LR
  A[Reporter<br/>sees a family in the cold] -->|types in Hinglish, drops a pin| B[Need<br/>urgency scored]
  C[Donor<br/>has blankets and food] -->|offers items and a time| D[Offer]
  B --> E{Matcher<br/>within 8 km}
  D --> E
  E -->|one transaction| F[Run<br/>pick up, drop, route]
  F -->|I'm on it| G[Volunteer on the way]
  G -->|Mark delivered| H[Delivered<br/>impact updates]
  G -->|Couldn't deliver| I[Stock returned,<br/>need reopens]
```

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

Prerequisites: AWS CLI, AWS SAM CLI, Python 3.12, Node 20+. Deploy to `ap-south-1` (Mumbai) or any region where DynamoDB Streams and HTTP APIs are available.

```bash
sam build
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

## What is real and what is sample

| | Status |
| --- | --- |
| Backend (API, matcher, autopilot, transactions, rate limits) | Deployed on AWS and used by the live app |
| Weather and tonight's low | Real, from Open-Meteo, refreshed hourly |
| Shelter names | Real DUSIB names; bed counts are approximate and marked *unconfirmed* |
| Delhi needs, offers and the first deliveries | **Sample data**, labelled SAMPLE in the app |
| Needs you report yourself | Stored for real in DynamoDB |
| Parsing | Rules-based Hinglish and Hindi parser (Bedrock Nova is wired in but blocked on our account) |
| Lucknow, Patna, Chandigarh | Forecast and autopilot work; no demo data or shelter list yet |

## Known limitations

- **No login yet.** Volunteer actions (*I'm on it*, *Mark delivered*) are rate-limited but anonymous. The next step is Amazon Cognito with volunteer and shelter-caretaker roles.
- **Bedrock is off in the demo.** The rules parser handles common spellings of Hinglish words but can't cover every variant, which is why every report shows an editable "We understood" box. Bedrock Nova would handle unseen spellings.
- **Reports are not verified.** Duplicate merging, expiry, rate limits and the 8 km distance rule reduce noise, and a failed run returns the stock, but a volunteer is still the final check.
- **Map data is exact.** Volunteers need the real pin, so public coordinates are not rounded. Donor phone numbers are never returned.
- **Not a replacement for emergency services.** The app tells people to call 112 first.

## Project layout

```
src/           Lambda code: api.py, matcher.py, report_parser.py, db.py, weather.py, geo.py
web/           React + Vite + Leaflet app (web/src: App, ReportForm, RunList, MapView, i18n)
scripts/       seed.py: loads shelters, sample needs, offers and runs
tests/         end-to-end tests with DynamoDB mocked by moto (30 tests)
template.yaml  AWS SAM template: API, Lambdas, table, stream, schedule
```

## Roadmap

- **Amazon Cognito login** for volunteers and shelter caretakers (replaces anonymous run actions)
- **Voice reports** in Hindi with Amazon Transcribe, for reporters who can't type easily
- **Volunteer alerts:** SNS / WhatsApp push when the autopilot raises a cold-night alert
- **Shelter caretaker confirmations** of bed counts each evening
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
