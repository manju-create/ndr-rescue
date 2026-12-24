# Discovery note: Dellivery NDR rescue

## The problem in one line
About 18% of cash-on-delivery (COD) shipments fail on the first attempt. A 40-person desk phones customers from a spreadsheet, reaches about 35% of them, often after the courier has already marked the parcel for return, and each return (RTO) costs the brand ₹150 to ₹200.

## Users
- **End customer:** fix the delivery quickly in their own language, and be able to say no or stop.
- **NDR desk (Fatima):** only the cases that need a person, with their history.
- **Ops head (Ritu):** how many were rescued, how fast, at what cost.
- **Brands:** fewer returns, no promises in their name. **TMS team (Karan):** no load spikes, no double bookings.

## Today's process
The courier marks a delivery failed with a reason; the desk works a spreadsheet and phones hours later; about 65% are never reached; fixes are typed into the TMS by hand; the rest go back to the seller.

In the 2,000 sandbox NDRs (all COD): not reachable 38%, address problem 23%, wants a later date 14%, refused 13%, cash not ready 12%. About 87% (all but refusals) look fixable by a new slot, address or payment mode. That is a hypothesis to test.

## Success metrics

| Metric | Definition | Baseline | 4-week target |
|---|---|---|---|
| RTO rate | RTO shipments / COD shipments dispatched, pilot brands | 31% | below 24% |
| Re-attempt success | Delivered / re-attempts scheduled by the agent | unknown, measure in week 1 | above 70% |
| Time to resolve | Median from failed attempt to TMS write | hours | under 2 hours |
| Reach time | Share of NDRs messaged within 30 minutes of the failed attempt | not met | 90% |
| Cost per rescued shipment | (LLM + channel cost) / rescued | manual calling | ₹10 or less |

**Guardrails (any breach pauses the rollout):** zero double-booked re-attempts, zero messages after STOP, zero phone numbers or addresses sent to a third-party AI, zero money promises.

**Proof:** hold back 20% of NDRs for the desk's current process and compare RTO rates. Without a control group, seasonality and courier changes would get the credit or the blame.

The console's "rescued" counts fixes written to the TMS: a leading indicator, not proof of delivery.

## Scope (5 days)
- Poll plus webhook intake, de-duplicated; a TMS client that respects 30 requests a minute and never double-books.
- Chat in English, Hinglish, Hindi and Tamil: new slot, new address with pincode check and landmark, switch to prepaid, RTO confirmation, opt-out, one reminder, hand-off.
- Write-back, per-shipment timeline, ops console with filters, takeover, metrics, per-brand tone, actions and languages.

## Not in scope, and why
- **Real WhatsApp Business API:** needs business verification and approved templates. A web chat stands in.
- **Free-form AI replies, discounts, refunds:** a generated sentence can make a promise the brief forbids.
- **Delivery results and courier performance:** the sandbox exposes none.
- **Collecting or tracking payments:** the TMS sends the link.
- **Single sign-on, roles, multiple servers:** pilot size.

## Risks
| Risk | Mitigation |
|---|---|
| Write applied but reply lost: parcel booked twice | Idempotency-Key saved before sending, reused on retry, checked against the timeline |
| TMS accepts writes after RTO or opt-out (seen in sandbox) | Status checked before writing; own opt-out list |
| 30 requests a minute, about 4 per conversation | Chat goes ahead of polling; ask for a higher limit before scaling |
| Message misread | No write without a yes; unclear cases are re-asked, then go to the desk |
| Customer types personal data that reaches an AI provider | Addresses parsed in code; other text masked |
| "Not ordered" was a family member's order | One polite check, then respect the answer |
| Night-time or wrong-person messages | Agree quiet hours and consent basis before go-live (not built) |
| Low reply rate | One reminder, then the desk; track by hour and language |

## Open questions for Dellivery
1. Daily NDR volume for the pilot brands?
2. How late can a re-attempt be booked before the parcel starts back?
3. Can the TMS report delivery results, to measure re-attempt success?
4. Who approves message wording per brand and language?
5. May the bot change the city when a new pincode belongs elsewhere?

## Week 1 of a real rollout
Measure, per language and reason: messages delivered, reply rate, share resolved without a person, re-attempts that actually delivered, wrong writes (read 50 transcripts a day), opt-outs and complaints, and TMS errors and rate-limit waits.
