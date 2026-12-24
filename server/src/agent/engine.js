// The conversation state machine. The classifier says what the customer meant;
// only this file decides what to do about it.
import { detectLanguage } from './text.js';
import { extractAddress, findPincode, isAddressMessage } from './extract.js';
import { isBookable, nearestBookable, resolveDate, prettyDate } from './dates.js';
import { render, SLOT_NAMES } from './templates.js';

const ACTIONABLE = ['address', 'address_wrong', 'reschedule', 'prepaid', 'refuse', 'not_ordered', 'wants_delivery', 'no_cash'];

// deps: classify(text), write(action, payload), checkPincode(pin), shipmentStatus(), optOut(), note(type, detail)
export async function respond({ conv, ndr, brand, text, deps, now = new Date() }) {
  if (conv.takenOver || conv.status === 'opted_out') return [];

  const allowed = brand?.languages?.length ? brand.languages : null;
  const heard = await deps.classify(text, { stage: conv.stage });
  const { intent } = heard;
  // The script decides Hindi and Tamil. For Latin letters the LLM can tell
  // English from Hinglish or romanised Tamil better than a word list.
  let detected = detectLanguage(text);
  if (detected !== 'hi' && detected !== 'ta' && heard.language) detected = heard.language === 'hi' ? 'hinglish' : heard.language;
  if (detected && (!allowed || allowed.includes(detected))) conv.language = detected;
  await deps.note('INTENT', `${intent} (${heard.source ?? 'rules'})`);

  const say = (key, vars) => [render(key, conv.language, vars)];
  const amount = ndr.codAmount;
  const may = (action) => !brand?.allowedActions?.length || brand.allowedActions.includes(action);

  if (intent === 'stop') {
    await deps.optOut();
    conv.status = 'opted_out';
    conv.stage = null;
    conv.pending = null;
    return say('optedOut');
  }

  // After an abusive exchange we stay quiet unless the customer asks for something real.
  if (conv.status === 'closed' && !ACTIONABLE.includes(intent) && !(intent === 'yes' && conv.stage === 'confirm')) return [];

  if (intent === 'abuse') {
    conv.status = 'closed';
    conv.closeReason = 'abuse';
    conv.stage = null;
    conv.pending = null;
    return say('abuseClose');
  }
  if (intent === 'human') return handoff('customer asked for a person');
  if (intent === 'discount') return say('noPromise');

  // 1. Waiting for a yes/no on something we proposed.
  if (conv.stage === 'confirm' && conv.pending) {
    if (intent === 'yes') return execute(conv.pending);
    if (intent === 'no') {
      reset();
      return say('askWhat');
    }
    // "Deliver it" / "ok" style repeats of the same request also count as a yes.
    if (intent === 'not_ordered' && conv.pending.action === 'rto') return execute(conv.pending); // they insist
    if (intent === 'refuse' && conv.pending.action === 'rto') return execute(conv.pending);
    if (intent === 'prepaid' && conv.pending.action === 'prepaid') return execute(conv.pending);
  }

  // 2. Half way through collecting an address.
  if (conv.stage === 'address' && !['not_ordered', 'refuse', 'prepaid', 'offtopic', 'reschedule'].includes(intent)) {
    if (intent === 'address_wrong') return say('askAddress');
    return collectAddress();
  }

  // 3. A new request.
  switch (intent) {
    case 'address':
      return collectAddress();
    case 'address_wrong':
      reset('address');
      conv.pending = { action: 'address' };
      return say('askAddress');
    case 'reschedule':
      return reschedule(heard);
    case 'prepaid':
      if (!may('prepaid') || ndr.paymentMode !== 'COD') return handoff('prepaid not available');
      return propose({ action: 'prepaid' }, 'confirmPrepaid', { amount });
    case 'no_cash':
      reset();
      return may('prepaid') ? say('askCod') : say('askDay');
    case 'refuse':
      if (!may('rto')) return handoff('customer refused');
      return propose({ action: 'rto', reason: 'Customer refused delivery' }, 'confirmRto');
    case 'not_ordered':
      if (!may('rto')) return handoff('customer says not ordered');
      return propose({ action: 'rto', reason: 'Customer says not ordered' }, 'confirmNotOrdered');
    case 'wants_delivery':
      conv.status = 'open';
      return say(conv.pending?.date ? 'askSlot' : 'askDay', { date: conv.pending?.date && prettyDate(conv.pending.date, conv.language) });
    case 'offtopic':
      return say('redirect');
    case 'yes':
      return conv.status === 'resolved' ? say('alreadyDone') : say('askWhat');
    case 'no':
      return say('askWhat');
    default:
      conv.unclearCount += 1;
      if (conv.unclearCount >= 3) return handoff('could not understand the customer');
      return say('clarify');
  }

  function reset(stage = null) {
    conv.stage = stage;
    conv.pending = null;
  }

  function propose(pending, template, vars) {
    conv.status = 'open';
    conv.stage = 'confirm';
    conv.pending = pending;
    conv.unclearCount = 0;
    return say(template, vars);
  }

  async function handoff(reason) {
    conv.status = 'handoff';
    conv.closeReason = reason;
    reset();
    await deps.note('HANDOFF', reason);
    return say('handoff');
  }

  function reschedule(heardNow) {
    if (!may('reattempt')) return handoff('re-attempt not allowed for this brand');
    // Fill gaps from what we already know: "evening instead" keeps the date.
    const before = conv.pending?.action === 'reattempt' ? conv.pending
      : conv.outcome?.action === 'reattempt' ? conv.outcome : {};
    const date = resolveDate(heardNow, now) ?? before.date;
    const slot = heardNow.slot ?? before.slot;
    conv.status = 'open';
    conv.unclearCount = 0;
    if (!date || !slot) {
      conv.stage = null;
      conv.pending = { action: 'reattempt', date, slot };
      return date ? say('askSlot', { date: prettyDate(date, conv.language) }) : say('askDay');
    }
    const ok = isBookable(date, slot, now);
    const bookable = ok ? date : nearestBookable(date, slot, now);
    return propose(
      { action: 'reattempt', date: bookable, slot },
      ok ? 'confirmReattempt' : 'dateNotPossible',
      { date: prettyDate(bookable, conv.language), slot: SLOT_NAMES[conv.language][slot] },
    );
  }

  async function collectAddress() {
    if (!may('address')) return handoff('address change not allowed for this brand');
    const before = conv.pending?.action === 'address' ? conv.pending : { action: 'address' };
    const skip = intent === 'no' || intent === 'yes';
    let got = {};
    if (!skip) {
      if (before.awaiting === 'landmark' && !isAddressMessage(text)) {
        got = { landmark: extractAddress(text).landmark || text.trim().slice(0, 80) };
      } else if (before.awaiting === 'pincode') {
        got = findPincode(text);
      } else {
        got = extractAddress(text);
      }
    }
    const next = { ...before };
    for (const k of ['line1', 'landmark', 'city', 'pincode']) if (got[k]) next[k] = got[k];
    if (got.badPincode) delete next.pincode;
    conv.pending = next;
    conv.stage = 'address';
    conv.status = 'open';

    const ask = (awaiting, key) => {
      next.awaiting = awaiting;
      next.asked = { ...next.asked, [awaiting]: true };
      return say(key);
    };

    if (got.badPincode) return ask('pincode', 'badPincode');
    if (next.pincode && got.pincode) {
      const check = await deps.checkPincode(next.pincode).catch(() => null);
      if (check && !(check.valid && check.serviceable)) {
        await deps.note('PINCODE_REJECTED', check.valid ? 'not serviceable' : 'invalid');
        delete next.pincode;
        return ask('pincode', 'notServiceable');
      }
    }
    if (!next.line1) return ask('line1', 'askAddress');
    if (!/\d/.test(next.line1) && !next.asked?.house) {
      const reply = ask('house', 'askHouse');
      next.line1Partial = next.line1;
      return reply;
    }
    if (!next.pincode) return ask('pincode', 'askPincode');
    if (!next.landmark && !next.asked?.landmark) return ask('landmark', 'askLandmark');

    const address = [next.line1, next.landmark, next.city || ndr.address?.city, next.pincode].filter(Boolean).join(', ');
    return propose(
      { action: 'address', line1: next.line1, landmark: next.landmark || '', city: next.city || ndr.address?.city || '', pincode: next.pincode },
      'confirmAddress',
      { address },
    );
  }

  async function execute(pending) {
    const { action, ...payload } = pending;
    if (action === 'reattempt') {
      // The yes may arrive a day later.
      if (!isBookable(payload.date, payload.slot, now)) return reschedule({ date: payload.date, slot: payload.slot });
      payload.note = 'booked by customer on chat';
    }
    // The TMS would happily re-book a returned shipment, so we check first.
    const shipment = await deps.shipmentStatus().catch(() => null);
    if (shipment?.status === 'RTO_CONFIRMED' && action !== 'rto') return handoff('shipment already marked for return');

    const res = await deps.write(action, payload);
    if (res.status === 'failed') return handoff('the TMS rejected the update');

    conv.status = 'resolved';
    conv.stage = null;
    conv.pending = null;
    conv.outcome = { action, ...(action === 'address' ? {} : payload) };
    conv.resolvedAt ??= now;
    if (res.status === 'pending') return say('pendingWrite');

    if (action === 'reattempt') return say('doneReattempt', { date: prettyDate(payload.date, conv.language), slot: SLOT_NAMES[conv.language][payload.slot] });
    if (action === 'address') return say('doneAddress');
    if (action === 'prepaid') return say('donePrepaid', { link: res.result?.payment_link });
    return say('doneRto');
  }
}
