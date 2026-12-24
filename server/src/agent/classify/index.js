// Single entry point. Code handles STOP, plain yes/no and anything that looks like
// an address; the LLM reads everything else; the rules take over if it fails.
import { classifyWithRules } from './rules.js';
import { classifyWithLlm, llmEnabled } from './llm.js';
import { looksLikeAddress, maskPII } from '../mask.js';
import { log } from '../../logger.js';

const CONFIRM_WORDS = new Set(('yes yeah yep ok okay sure correct right confirm confirmed please pls thanks done haan han ha ji sahi hai theek thik '
  + 'sari seri aama no nope nahi हाँ हां जी सही है ठीक बिल्कुल नहीं ஆம் ஆமா ஆமாம் சரி இல்லை 👍').split(' '));
const isPlainReply = (text) => {
  const tokens = text.toLowerCase().split(/[\s,.!।]+/).filter(Boolean);
  return tokens.length > 0 && tokens.length <= 4 && tokens.every((t) => CONFIRM_WORDS.has(t));
};

const WAITING_FOR = {
  reattempt: 'to confirm a delivery day and time',
  rto: 'to confirm returning the parcel to the seller',
  prepaid: 'to confirm switching to online payment',
};

// The only place that builds text for the LLM. null = do not send this message at all.
export function textForLlm(text, { conv, ndr } = {}) {
  if (conv?.stage === 'address' || looksLikeAddress(text)) return null;
  return maskPII(text, {
    names: [ndr?.customer?.name],
    places: [ndr?.address?.line1, ndr?.address?.landmark],
  }).slice(0, 500);
}

export async function classify(text, context = {}) {
  const rules = { ...classifyWithRules(text), source: 'rules' };
  if (!llmEnabled() || rules.intent === 'stop' || isPlainReply(text)) return rules;
  const safe = textForLlm(text, context);
  if (safe === null) return rules;

  const { conv, ndr } = context;
  try {
    const llm = await classifyWithLlm(safe, {
      reason: ndr?.reasonCode,
      waitingFor: (conv?.stage === 'confirm' && WAITING_FOR[conv.pending?.action]) || 'what they would like to do',
    });
    // Use the rules' day or time only where the LLM gave none.
    const when = {};
    const hasDay = (x) => x.dayOffset !== undefined || x.weekday !== undefined || x.dayOfMonth !== undefined;
    const day = hasDay(llm) ? llm : rules;
    for (const k of ['dayOffset', 'weekday', 'dayOfMonth']) if (day[k] !== undefined) when[k] = day[k];
    if (llm.slot ?? rules.slot) when.slot = llm.slot ?? rules.slot;
    return { intent: llm.intent, ...(llm.intent === 'reschedule' ? when : {}), language: llm.language, usage: llm.usage, source: 'llm' };
  } catch (err) {
    log.warn('llm failed, using rules', { error: err.message });
    return { ...rules, usage: err.usage, source: 'rules-fallback' };
  }
}
