# Dellivery NDR Rescue

Reaches customers whose cash-on-delivery parcel failed, on a WhatsApp-style chat in English, Hinglish, Hindi or Tamil, fixes the problem and writes the result back to the transport system (TMS).

Discovery note: [docs/discovery.md](docs/discovery.md)

## Architecture

```mermaid
flowchart LR
  TMS[(TMS)] -- poll + webhook --> Intake[NDR intake, de-dup by ndr_id]
  Intake --> Agent[Conversation engine]
  Chat[Customer web chat] <--> Agent
  Agent --> WB[Write-back with idempotency keys]
  WB --> TMS
  Agent --> DB[(MongoDB)]
  Console[Ops console] <--> DB
```

| Folder | What is in it |
|---|---|
| `server/src/tms` | TMS client: rate limiter, retries, pagination |
| `server/src/agent` | Classifier, address extraction, state machine, reply templates |
| `server/src/services` | Conversations, write-back, reminders, polling, metrics |
| `server/src/routes` | Eval hooks, customer chat, ops API, webhook |
| `client/src` | Ops console and customer chat (React) |

## Run it

Needs Node 20+ and MongoDB.

```bash
cp .env.example .env          # fill TMS_API_KEY, OPS_PASSWORD, APP_SECRET
cd client && npm ci && npm run build
cd ../server && npm ci && npm start   # http://localhost:4000
```

`npm test` (in `server/`) runs unit and end-to-end tests against a fake TMS that returns 500s, 429s, timeouts and lost responses. It needs MongoDB on `127.0.0.1:27017`.

Deploy: [render.yaml](render.yaml) is a Render blueprint. Set `MONGODB_URI`, `TMS_API_KEY` and `OPS_PASSWORD` in the dashboard.

## Test hooks
Enabled with `ENABLE_EVAL_HOOKS=true`.

```
POST /api/eval/conversations                 {"awb","tms_api_key"} -> {"conversation_id","messages":[{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}              -> {"messages":[{"text"}]}
```

## Decisions

**The classifier only reports what the customer meant; code decides what to do.** `engine.js` is a small state machine. Every write needs an explicit yes (opt-out and a repeated "I never ordered this" are the exceptions).

**Replies are templates.** No generated text reaches a customer, so there is nothing to talk into a discount. A test checks every template.

**No double booking.** Before a write is sent, its intent is saved with a key derived from tenant, AWB, NDR, action, payload and a sequence number. Retries reuse the key. The sequence number makes "Friday, then Saturday, then Friday again" three real writes instead of the third being swallowed as a repeat. If every response is lost we read the shipment timeline, and otherwise a background job retries with the same key. The bot says "will be updated shortly", never "done", until the TMS confirms.

**Rate limit per key.** 28 calls in any 60 seconds (2 spare), chat ahead of background polling, `Retry-After` honoured.

**Polling is the source of truth.** The webhook drops events. Only the AWB is taken from a webhook call; the event is re-read from the TMS.

**Personal data.** Address messages are parsed in code. Logs pass through a mask. The console shows masked phone numbers. TMS keys are stored encrypted.

## Accuracy and cost

`npm run eval` replays the 300 sample conversations through the real engine and scores the writes and final state against the gold outcomes.

| Set | Rules classifier |
|---|---|
| 300 samples | 300 / 300 |
| 41 new phrasings (`server/eval/heldout.jsonl`), first run | 28 / 41 (68%) |
| Same 41, after fixing opt-out and address parsing | 31 / 41 (76%) |

Read the first row with care: the samples repeat about 120 templated messages and the keyword rules were written after reading them. The held-out rows are the honest estimate for real customers, and the 76% is no longer fully held out. Misses in that set ask the customer to clarify or keep extra words in an address line, which the customer sees in the confirmation.

Cost with the rules classifier is channel cost only: about ₹0.12 per conversation under the assumed WhatsApp template price (`WHATSAPP_INR_PER_TEMPLATE`), against a bar of ₹10 per rescued shipment. Verify the price before quoting it.

## Known limits
- One server instance: rate limiter and per-shipment locks are in memory.
- One shared desk password, no roles.
- Keyword classifier is weak on phrasing it has not seen.
- The city is not changed when a new pincode belongs to another city.
- No quiet hours.
- Free hosting sleeps when idle, which pauses reminders and polling.
- Console metrics combine all TMS tenants, including test runs.

## Use of AI tools
Claude Code wrote the code, tests and documents from the client brief and my design constraints, and checked them against the live TMS sandbox. No AI model is called at runtime yet.
