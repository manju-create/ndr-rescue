// Removes personal data from text before it is logged or sent to an LLM.
import { normalizeDigits } from './text.js';

const EMAIL_OR_UPI = /[\w.+-]+@[\w-]+(?:\.[\w.]+)?/g;
// 7+ digits, however they are spaced. Digits glued to letters (an AWB) are left alone.
const PHONE = /(?<![A-Za-z0-9])\+?\d(?:[\s().-]{0,2}\d){6,}/g;
const LONG_NUMBER = /(?<![A-Za-z0-9])\d{5,}/g; // pincodes, account numbers
// "my name is X": catches names we do not already know, in any script.
const NAME_INTRO = /(my name is|i am called|mera naam|naam hai|मेरा नाम|என் பெயர்)\s+[^\s,.!।]+(?:\s+[^\s,.!।]+)?/gi;

// Deliberately broad. A false alarm only means the keyword rules handle that
// message; a miss would send an address to a third party.
const ADDRESS_WORD =
  /\b(flat|house|h\.?\s?no|plot|door no|floor|block|lane|cross|street|road|marg|salai|nagar|colony|sector|phase|apartments?|society|residency|towers?|villa|enclave|vihar|layout|extension|chawl|wadi|peth|puram|near|opposite|opp|behind|beside|next to|landmark|pin\s?code|address is|gali|makan|mohalla|chowk|bazaa?r|temple|mandir|station|ke pa+s|ke saamne|ke peeche|pakkathula)\b|मकान|गली|नगर|मोहल्ला|चौक|बाज़ार|मंदिर|के पास|के सामने|के पीछे|पिनकोड|வீட்டு எண்|தெரு|நகர்|சாலை|அருகில்|அருகே|பக்கத்தில்|எதிரில்|பின்கோடு/i;

export const looksLikeAddress = (text) => {
  const t = normalizeDigits(text);
  return ADDRESS_WORD.test(t) || /(?<!\d)\d{3}\s?\d{3}(?!\d)/.test(t) || (/\d/.test(t) && (t.match(/,/g)?.length ?? 0) >= 2);
};

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// names and places are what we already know about this customer from the NDR.
export function maskPII(text, { names = [], places = [] } = {}) {
  let out = normalizeDigits(text)
    .replace(EMAIL_OR_UPI, '[ID]')
    .replace(PHONE, '[PHONE]')
    .replace(LONG_NUMBER, '[NUMBER]')
    .replace(NAME_INTRO, '$1 [NAME]');
  const hide = (values, label) => {
    for (const value of values.filter(Boolean)) {
      for (const part of String(value).split(/[\s,]+/).filter((p) => p.length > 2 && /\p{L}/u.test(p))) {
        out = out.replace(new RegExp(escape(part), 'gi'), label);
      }
    }
  };
  hide(names, '[NAME]');
  hide(places, '[PLACE]');
  return out;
}

export const maskPhone = (phone) => (phone ? `XXXXXX${String(phone).slice(-4)}` : '');
