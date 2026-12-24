# Discovery note: Dellivery NDR rescue

## The problem in one line
About 18% of cash-on-delivery (COD) shipments fail on the first attempt. A 40-person desk phones customers from a spreadsheet, reaches about 35% of them, often after the courier has already marked the parcel for return, and each return (RTO) costs the brand ₹150 to ₹200.

## Users

| User | What they need |
|---|---|
| End customer | Fix the delivery in a minute, in their own language, and be able to say no or stop |
| NDR desk (lead: Fatima) | Only the cases that need a person, with the history in front of them |
| Ops head (Ritu) | How many were rescued, how fast, at what cost |
| Brand | Fewer returns, and no promises made in its name |
| TMS team (Karan) | No load spikes and no double-booked re-attempts |

## Today's process
1. The courier marks a delivery failed with a reason.
2. The desk works a spreadsheet and phones the customer, hours later.
3. About 65% are never reached. For the rest, the desk notes the fix and enters it in the TMS by hand.
4. Unfixed parcels go back to the seller.

The sandbox sample (2,000 NDRs) splits as: customer not reachable 38%, address problem 23%, future delivery requested 14%, refused at door 13%, cash not ready 12%. All are COD. About 87% (everything except refusals) look fixable by a new slot, address or payment mode. That is a hypothesis to test, not a finding.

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

The console's "rescued" counts fixes written to the TMS. It is a leading indicator only: delivery confirmation must come from the TMS before claiming an RTO saved.

## Scope (5 days)
- Poll plus webhook intake, de-duplicated; a TMS client that respects 30 requests a minute and never double-books.
- Chat in English, Hinglish, Hindi and Tamil: new slot, new address with pincode check and landmark, switch to prepaid, RTO confirmation, opt-out, one reminder, hand-off.
- Write-back, per-shipment timeline, ops console with filters, takeover, metrics, per-brand tone, actions and languages.

## Not in scope, and why
| Left out | Reason |
|---|---|
| Real WhatsApp Business API | Needs business verification and approved templates, longer than the placement. A web chat stands in. |
| Free-form LLM replies | A generated sentence can promise a discount. Replies are reviewed templates. |
| Discounts, refunds, fee waivers | Forbidden by the brief. |
| Delivery-outcome tracking and courier performance | The sandbox exposes no delivery result. |
| Prepaid payment collection and status | The TMS sends the link; we do not handle money. |
| Single sign-on, roles, multiple servers | Pilot size. One desk password and one instance. |

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| TMS applies a write but the reply is lost | Courier gets the parcel twice | Idempotency-Key saved before sending, reused on every retry, checked against the timeline |
| TMS accepts a re-attempt after RTO, or a write after opt-out (seen in the sandbox) | Returned parcel goes out again | We check shipment status before writing and keep our own opt-out list |
| 30 requests a minute | A conversation costs about 4 calls, so one key handles only a few conversations a minute | Chat calls jump ahead of polling; ask the TMS team for a higher limit before scaling |
| Agent misreads a message | Wrong slot or address | Nothing is written without a yes; unclear messages are re-asked, then handed to the desk |
| Customer types personal data into chat | Legal breach if it reaches an AI provider | Address messages are parsed in code; other text is masked |
| "Not ordered" is really a family member's order | Avoidable return | One polite check, then respect the answer |
| Messages at night or to the wrong person | Complaints, brand damage | Agree quiet hours and a consent basis with Dellivery before going live (not built) |
| Low reply rate | Targets missed | One reminder, then the desk. Measure reply rate by hour and language in week 1 |

## Open questions for Dellivery
1. What is the real daily NDR volume for the pilot brands?
2. Until when can a re-attempt still be booked before the courier returns the parcel?
3. Can the TMS report delivery results, so re-attempt success can be measured?
4. Who approves the message wording for each brand and language?
5. May the bot change the city when the new pincode belongs to another one?

## Week 1 of a real rollout
Measure, per language and reason: messages delivered, reply rate, share resolved without a person, re-attempts that actually delivered, wrong writes (read 50 transcripts a day), opt-outs and complaints, and TMS errors and rate-limit waits.
