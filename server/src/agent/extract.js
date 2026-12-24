// Pulls an address out of a chat message in code, so it never has to go to an LLM.
import { normalizeDigits } from './text.js';

const CITIES = ['Mumbai', 'Pune', 'Delhi', 'Lucknow', 'Hyderabad', 'Bengaluru', 'Bangalore', 'Chennai',
  'Coimbatore', 'Patna', 'Jaipur', 'Kolkata', 'Ahmedabad', 'Gurugram', 'Noida'];

const COMPLAINT = /\b(wrong|missing|incorrect|galat|change)\b|गलत|தவறு/i;
const LEAD_IN =
  /^\s*(?:(?:sorry|actually|ok|okay|haan|yes|no)[,.]?\s+)?(?:(?:it\s+is|it'?s|this\s+is|please\s+deliver\s+to|deliver\s+to|the\s+address\s+is|(?:(?:my|mera|hamara)\s+)?(?:full|new|correct|sahi|naya)\s+address(?:\s+is|\s+hai)?|(?:(?:my|mera|hamara)\s+)?address(?:\s+is|\s+hai)?|मेरा पता|என் முகவரி|सही पता|नया पता|पता|சரியான முகவரி|முகவரி)\s*[:\-–]?\s+)+/i;
// "Please use this instead:", "naya pata likho:" - words before a colon with no number in them.
const COLON_LEAD = /^[^:\d,]{0,60}(?:address|use|send|deliver|pata|पता|முகவரி)[^:\d,]{0,30}:\s*/i;
// A piece that only asks for the change: "address change karo", "पता बदलिए".
const CHANGE_REQUEST = /\b(?:(?:address|pata)\s+(?:change|update|bada?l)\w*|(?:change|update)\s+(?:the\s+|my\s+)?address)\b|^(?:change|update|bada?l)\w*(?:\s+(?:karo|kardo|kar do|kijiye|karein))?$|^(?:पता\s+)?बदल\S*$|^(?:முகவரி(?:யை)?\s+)?மாற்ற\S*$|पता\s+बदल|முகவரி(?:யை)?\s+மாற்ற/i;
const PIN_WORD = /(?:pin\s*code|pincode|pin|पिन\s*कोड|பின்\s*கோடு)\s*(?:is|hai|:|-)?\s*/gi;
const LANDMARK_BEFORE = /(?:^|\s)(?:landmark\s*(?:is|hai|:|-)?|near(?:by)?|opp(?:osite|\.)?|behind|next to|beside)\s+(.+)$/i;
const LANDMARK_AFTER = /^(.+?)\s*(?:ke\s+pa+s{1,2}|ke\s+saamne|ke\s+samne|ke\s+peeche|के\s+पास|के\s+सामने|के\s+पीछे|அருகில்|அருகே|பக்கத்தில்|எதிரில்|pakkath(?:ula|il)|arugil)\s*$/i;

// 6 digits = a pincode. 4, 5 or 7 digits where a pincode is expected = a mistyped one.
export function findPincode(text) {
  const t = normalizeDigits(text).replace(/(?<!\d)(\d{3})[\s-](\d{3})(?!\d)/g, '$1$2');
  const runs = t.match(/(?<![\d-])\d{4,7}(?!\d)/g) ?? [];
  const good = runs.filter((r) => r.length === 6 && r[0] !== '0');
  if (good.length) return { pincode: good.at(-1) };
  return runs.length ? { badPincode: runs.at(-1) } : {};
}

const tidy = (s) => s.replace(/^[\s,.:;\-–।]+|[\s,.:;\-–।]+$/g, '').trim();

export function extractAddress(raw) {
  let text = normalizeDigits(raw)
    .replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{9}(?!\d)/g, '') // phone numbers are not part of an address
    .replace(/(?<!\d)(\d{3})\s(\d{3})(?!\d)/g, '$1$2');
  const found = findPincode(text);

  // Drop sentences that only complain ("The address is wrong.").
  text = text
    .split(/(?<=[.!?।])\s+/)
    .filter((s) => !(COMPLAINT.test(s) && !/[,\d]/.test(s)))
    .join(' ')
    .replace(COLON_LEAD, '')
    .replace(LEAD_IN, '');

  const digits = found.pincode ?? found.badPincode;
  const out = { ...found, line1: '', landmark: '', city: '' };
  const lines = [];
  for (let part of text.split(/[,;\n]+/)) {
    part = part.replace(PIN_WORD, '');
    if (digits) part = part.replace(new RegExp(`(?<!\\d)${digits}(?!\\d)`), '').replace(/\s+(hai|है)\s*$/i, '');
    part = tidy(part);
    if (!part || (CHANGE_REQUEST.test(part) && !/\d/.test(part))) continue;
    const city = CITIES.find((c) => c.toLowerCase() === part.toLowerCase());
    if (city) {
      out.city = city;
      continue;
    }
    const before = part.match(LANDMARK_BEFORE);
    const after = part.match(LANDMARK_AFTER);
    if (after) out.landmark = tidy(after[1]);
    else if (before) {
      out.landmark = tidy(before[1]);
      const rest = tidy(part.slice(0, before.index));
      if (rest) lines.push(rest);
    } else lines.push(part);
  }
  out.line1 = lines.join(', ');
  return out;
}

const ADDRESS_PARTS =
  /\b(flat|house|h\.?\s?no|plot|door|floor|block|lane|cross|street|road|nagar|colony|sector|apartments?|society|layout|extension|enclave|vihar|gali|makan|mohalla|phase|tower)\b|मकान|गली|नगर|फ्लैट|வீடு|தெரு|நகர்/i;

// Is this message giving an address (not just mentioning one)?
export function isAddressMessage(text) {
  const t = normalizeDigits(text);
  const { pincode, badPincode } = findPincode(t);
  if (pincode || badPincode) return true;
  return ADDRESS_PARTS.test(t) && /\d|,/.test(t);
}
