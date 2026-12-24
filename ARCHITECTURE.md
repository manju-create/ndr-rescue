# Architecture

## Components

```mermaid
flowchart LR
  subgraph TMSbox [Dellivery TMS]
    TMS[(Shipments and NDRs)]
  end
  subgraph Server [One Node/Express server]
    Intake[Poller and webhook]
    Jobs[Reminder and pending-write retry]
    Engine[Conversation engine]
    Class[Classifier: code, DeepSeek, rules]
    Write[Write-back]
    Client[TMS client: rate limit, retry]
  end
  Customer[Customer web chat] <--> Engine
  Ops[Ops console] <--> Server
  Graders[Eval hooks] --> Engine
  Intake --> Client
  Engine --> Class
  Class -- masked text --> DeepSeek[DeepSeek API]
  Engine --> Write --> Client <--> TMS
  Jobs --> Write
  Server <--> DB[(MongoDB Atlas)]
```

## One customer "yes"

```mermaid
sequenceDiagram
  participant C as Customer
  participant E as Engine
  participant D as MongoDB
  participant T as TMS
  C->>E: yes
  E->>T: GET shipment (refuse to re-book a return)
  E->>D: save write intent and Idempotency-Key
  E->>T: POST reattempt with the key
  T--xE: response lost
  E->>T: POST again, same key
  T-->>E: 200 (applied once)
  E->>D: intent done, timeline entry
  E-->>C: confirmation from a template
```

If every try fails, the shipment timeline is checked. If the write is not there, the intent stays `pending`, the customer is told it will be updated shortly, and a background job retries with the same key.

## Data model

`tenant` is a hash of the TMS key, so shipments from different keys never mix.

| Collection | Main fields | Unique on |
|---|---|---|
| `ndrs` | tenant, ndrId, awb, brand, reasonCode, customer, address, codAmount | tenant + ndrId |
| `conversations` | tenant, awb, token, language, status, stage, pending, outcome, takenOver, llm usage, encrypted TMS key | token |
| `messages` | conversationId, from (customer, bot, ops), text | |
| `events` | tenant, awb, type, detail, actor (the shipment timeline) | |
| `writes` | key, awb, ndrId, action, payload, status, attempts, encrypted TMS key | key |
| `optouts` | tenant, phoneHash | tenant + phoneHash |
| `brands` | name, tone, allowedActions, languages | name |

A conversation's `status` is `open`, `resolved`, `closed`, `opted_out` or `handoff`. `stage` says what the bot is waiting for: nothing, a yes/no (`confirm`) or more of an address (`address`).

## Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| A state machine decides; the model only labels | Predictable writes, testable, no invented promises | Less natural conversation; new situations need code |
| Reply templates in four languages | Nothing to talk into a discount; no generation cost | Stiffer wording; every new message needs four translations |
| Address parsing in code, never by the model | Addresses stay out of third-party logs | Unusual phrasing can leave extra words in a line; the customer sees it before confirming |
| DeepSeek, with keyword rules behind it | Low cost per call; still works if it is down | Masked text goes to another provider; the rules understand far less |
| Confirm before every write (STOP excepted) | A misread message does not move a parcel | One extra turn; some customers will not answer it |
| Polling as well as webhook | The webhook drops events | A full poll uses about 40 of the 30-per-minute budget, so it runs at low priority |
| One server, locks and rate limiter in memory | Simple to run and explain | Cannot run two instances without moving them to a shared store |
| Web chat instead of WhatsApp | Buildable in the time, no business verification | Template approval and delivery rules are untested |
| One shared console password | Enough for a pilot desk | No per-person audit of who took over |

## Code map
[engine.js](server/src/agent/engine.js) decides, [classify/](server/src/agent/classify/) reads messages, [mask.js](server/src/agent/mask.js) removes personal data, [writeback.js](server/src/services/writeback.js) handles idempotency, [client.js](server/src/tms/client.js) talks to the TMS.
