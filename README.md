# WarmRoute

Match blankets, warm clothes and food from donors to the people and night shelters that need them tonight, and route volunteers to deliver them before the coldest hours.

Built for WeMakeDevs Winter Hacks (AWS Builder Center).

## How it works

1. Anyone reports a need or an offer in plain language ("6 people under Moolchand flyover, 2 kids, need blankets") and drops a pin.
2. **Amazon Bedrock** (Nova Lite) turns the message into structured data: items, counts, children, elderly.
3. The item is saved in **DynamoDB**, keyed by city and a 5-character geohash (about 5 km cells).
4. A **DynamoDB Stream** triggers the matcher **Lambda**, which pairs offers with the most urgent needs within 8 km and asks Bedrock for a one-line reason a volunteer can read.
5. The web app shows open needs, offers, shelters and matches on a live map.

## AWS services

| Service | Used for |
| --- | --- |
| API Gateway (HTTP API) | REST endpoints |
| Lambda (Python 3.12, arm64) | API and matcher |
| DynamoDB + Streams | Single-table storage, triggers matching |
| Bedrock (Amazon Nova Lite) | Parsing free-text reports, explaining matches |
| SAM / CloudFormation | Infrastructure as code |
| Amplify Hosting | Frontend hosting |
| EventBridge + SNS (coming) | Cold-night alerts to volunteers |

## API

| Method | Path | Body or query |
| --- | --- | --- |
| POST | `/parse` | `{"text": "..."}` previews what Bedrock extracts, saves nothing |
| POST | `/needs` | `{"city","lat","lng","text"}` or structured `items`, `people`, `hasChildren`, `hasElderly` |
| POST | `/offers` | `{"city","lat","lng","text"}` or structured `items`, `donorName`, `availableUntil` |
| POST | `/shelters` | `{"city","lat","lng","name","bedsTotal","bedsFree","stock"}` |
| GET | `/map?city=delhi` | open needs, matched needs, offers, shelters, recent matches |
| GET | `/matches?city=delhi` | recent matches for volunteers |
| POST | `/matches/{id}/deliver` | volunteer marks a drop delivered |

## Run it

Prerequisites: AWS CLI configured for `us-east-1`, AWS SAM CLI, Python 3.12.

```bash
sam build
sam deploy --guided          # first time: stack name warmroute, region us-east-1, accept defaults
# copy ApiUrl from the outputs, then:
curl -X POST "$API/parse" -H 'content-type: application/json' \
  -d '{"text":"6 people under Moolchand flyover, 2 kids, need blankets"}'
python scripts/seed.py "$API"
curl "$API/map?city=delhi"
```

Tests (DynamoDB mocked with moto, no AWS needed):

```bash
pip install boto3 "moto[dynamodb]" pytest
pytest -q
```

## Web app (`web/`)

React + Vite + Leaflet. Report a need or offer in plain language, see it on the live map, and work through volunteer runs.

```bash
cd web
npm install
npm run dev            # demo mode: runs fully in the browser, no AWS needed
```

To use the real backend, create `web/.env` with `VITE_API_URL=<ApiUrl from sam deploy>` and restart `npm run dev`.

Deploy to **AWS Amplify Hosting**: `npm run build`, zip the contents of `web/dist`, then in the Amplify console choose *Deploy without Git* and upload the zip.

## Data model

One DynamoDB table. Needs, offers and shelters live under `PK = CITY#<city>#GEO#<geohash5>`, so a nearby search is 9 queries (the cell and its 8 neighbours) and each city scales independently. A GSI `status-urgency` returns "open needs in Delhi, most urgent first" in one query.

## License

MIT
