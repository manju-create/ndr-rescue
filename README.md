# Dellivery NDR Rescue

Reaches customers whose cash-on-delivery parcel failed, on a WhatsApp-style chat in English, Hinglish, Hindi or Tamil, fixes the problem and writes the result back to the transport system (TMS).

| | |
|---|---|
| Live app | https://ndr-rescue-6t4e.onrender.com (free plan: if it has been asleep, the first request can take about a minute) |
| Discovery note | [docs/discovery.md](docs/discovery.md) |
| Architecture, data model, trade-offs | [ARCHITECTURE.md](ARCHITECTURE.md) |

## Test login

**Ops console:** https://ndr-rescue-6t4e.onrender.com

| Username | Password |
|---|---|
| not needed | `dellivery-demo` |

1. Open the link and enter the password.
2. To try the customer side, open any conversation and click **Open customer chat**. The chat needs no login.

This is a demo password for sandbox data. To change it, set `OPS_PASSWORD` on the server.

## Feature status

| Requirement | Status |
|---|---|
| M1 Discovery note | Done |
| M2 TMS client: retries, rate limit, pagination, idempotent writes | Done |
| M3 Conversation agent, 4 languages, reminder, refusal and abuse | Done |
| M4 Write-back and per-shipment timeline | Done |
| M5 Ops console: filters, conversation view, takeover, metrics | Done |
| M6 PII masking, no promises, STOP opt-out | Done, with the masking limit noted below |
| G1 Eval harness and cost per rescued shipment | Done |
| G2 Per-brand tone, actions, languages | Done (tone changes the greeting only) |
| Bonus: replies in Hindi and Tamil script | Built |
| Bonus: pincode serviceability check | Built |
| Bonus: outbound voice call | Not built |
| Deployment | Live on Render |

## Architecture

```mermaid
flowchart LR
  TMS[(TMS)] -- poll + webhook --> Intake[NDR intake, de-dup by ndr_id]
  Intake --> Agent[Conversation engine]
  Agent -- masked text --> LLM[DeepSeek: labels intent]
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
cp .env.example .env          # fill TMS_API_KEY, OPS_PASSWORD, APP_SECRET, LLM_API_KEY
cd client && npm ci && npm run build
cd ../server && npm ci && npm start   # http://localhost:4000
```

`npm test` (in `server/`) runs unit and end-to-end tests against a fake TMS that returns 500s, 429s, timeouts and lost responses. It needs MongoDB on `127.0.0.1:27017`. The 300-sample eval reads `pack/sample_conversations.jsonl`; the pilot pack is not committed, so put it in `pack/` first. `npm run eval eval/test.jsonl` runs without it.

Deploy: [render.yaml](render.yaml) is a Render blueprint. Set `MONGODB_URI`, `TMS_API_KEY`, `LLM_API_KEY` and `OPS_PASSWORD` in the dashboard.

## Test hooks
Enabled with `ENABLE_EVAL_HOOKS=true`.

```
POST /api/eval/conversations                 {"awb","tms_api_key"} -> {"conversation_id","messages":[{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}              -> {"messages":[{"text"}]}
```

## Decisions

**The model only reports what the customer meant; code decides what to do.** DeepSeek (`deepseek-flash`, thinking off) returns a label such as `reschedule` with a day and slot. `engine.js`, a small state machine, acts on it. Every write needs an explicit yes (opt-out and a repeated "I never ordered this" are the exceptions).

**Replies are templates.** No generated text reaches a customer, so there is nothing to talk into a discount. A test checks every template.

**No double booking.** Before a write is sent, its intent is saved with a key derived from tenant, AWB, NDR, action, payload and a sequence number. Retries reuse the key. The sequence number makes "Friday, then Saturday, then Friday again" three real writes instead of the third being swallowed as a repeat. If every response is lost we read the shipment timeline, and otherwise a background job retries with the same key. The bot says "will be updated shortly", never "done", until the TMS confirms.

**Rate limit per key.** 28 calls in any 60 seconds (2 spare), chat ahead of background polling, `Retry-After` honoured.

**Starting chats.** With `AUTO_OUTREACH=true`, each poll (and each webhook call) opens chats for new NDRs, newest failure first, `OUTREACH_PER_CYCLE` at a time. `OUTREACH_LIMIT` stops the demo deployment at 20 chats in total.

**Polling is the source of truth.** The webhook drops events. Only the AWB is taken from a webhook call; the event is re-read from the TMS.

**When the model is not called.** STOP, plain yes/no and anything that looks like an address are handled in code. If the call errors, times out (6s, one retry) or returns something unexpected, the keyword rules take over and the timeline records `rules-fallback`.

**Personal data.** Address messages are never sent to the model. Other text is masked first: the customer's name and known address from the NDR, phone numbers in any script, pincodes, emails, UPI ids and "my name is X". `test/pii.test.js` captures the real request bodies and searches them. Limit: a third person's name with no introduction, or an address with no digit, comma or address word, can get through. Logs pass through the same mask. The console shows masked phone numbers. TMS keys are stored encrypted.

## Accuracy and cost

`npm run eval [file]` replays conversations through the real engine and scores the TMS writes and final state. Add `-- --rules` to score without the model.

**Sealed set** (`server/eval/test.jsonl`, 80 conversations, 20 per language), committed before the prompt was written and scored once before any change:

| | Rules only | With DeepSeek |
|---|---|---|
| **First run (the honest number)** | 29 / 80 (36%) | **73 / 80 (91%)** |
| After fixing the 7 misses (no longer unseen) | 35 / 80 (44%) | 80 / 80 |

The 7 misses were in code, not the model: address lead-ins such as "please use this instead" left in the address line, and romanised Tamil "sari" not read as yes.

**Tuning sets** (used to adjust prompt and rules, so these are not evidence of quality):

| Set | Rules only | With DeepSeek |
|---|---|---|
| 300 samples from the pack | 300 / 300 | 300 / 300 |
| 41 phrasings (`server/eval/heldout.jsonl`) | 31 / 41 | 40 or 41 / 41 (varies between runs) |

The 300 samples repeat about 120 messages and the rules were written from them. The sealed set was written by the same author as the prompt (an AI assistant), so real customer messages will likely score lower than 91%.

**Cost per rescued shipment** (all spend on all conversations / shipments rescued), on the 300 samples:

| Part | ₹ per rescued shipment |
|---|---|
| DeepSeek | 0.01 |
| WhatsApp templates (assumed ₹0.12 each) | 0.21 |
| **Total** | **0.22** (bar: ₹10) |

On the sealed set the total is ₹0.26. Assumptions: DeepSeek peak price as of 24 Dec 2026 ($0.30 / $0.006 cached / $1.20 per million tokens in / cached / out), ₹90 per dollar, and the template price, which needs checking against Meta's current rate card. Hosting and desk time are not included. About 61% of sample conversations end in a rescue; a lower real rate raises the figure in proportion.

## Known limits
- One server instance: rate limiter and per-shipment locks are in memory.
- One shared desk password, no roles.
- If DeepSeek is down, the keyword rules understand much less (44% on the sealed set); they mostly ask again rather than write something wrong.
- The city is not changed when a new pincode belongs to another city.
- No quiet hours.
- Free hosting sleeps when idle, which would pause reminders and polling. The server calls itself every 10 minutes to prevent that; after a crash or platform restart it may stay asleep until the next request.
- Console metrics combine all TMS tenants, including test runs.

## Use of AI tools
Claude Code wrote the code, tests, evaluation sets and documents from the client brief and my design constraints, and checked them against the live TMS sandbox. At runtime, DeepSeek labels customer messages; it never writes a reply or chooses a write.

### AI usage log

| Date | My direction | What the AI did | Problems found, and fixed |
|---|---|---|---|
| 24 Dec | Design constraints: stack, build order, rate limits, idempotency, PII and reply rules | TMS client with fake-TMS tests, write-back, agent with keyword rules, eval hooks | Keyword rules scored 68% on new phrasings; the sandbox accepts writes after RTO, so a status check was added |
| 24 Dec | Build the console | Ops console and customer chat | Express 5 rejected the catch-all route; opening a chat blanked the page in current Chrome |
| 24 Dec | Add DeepSeek with masking and fallback; write a sealed test set before changing prompts | Classifier, PII tests, 80-message sealed set | DeepSeek read "do not bother me" plus insults as opt-out; address lead-ins stayed in the address line |
| 24 Dec | Publish with a noreply author email and no secrets | Rewrote author email, scanned history, created the repo | A test used a sample name and phone from the pack; replaced in history |
| 24 Dec | Check the requirements and close gaps | Delivery-failed timeline entry, brand filter, capped automatic chats, these documents | |
| 25 Dec | Deploy to Render and test the live site | Ran conversations through the live test hooks and confirmed the writes in the TMS sandbox | I created the Render service |
