// Removes personal data from text before it is logged or sent to an LLM.
const PHONE = /(?:\+?91[\s-]?)?[6-9](?:[\s-]?\d){9}/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const LONG_NUMBER = /(?<![A-Za-z0-9])\d{5,}/g; // pincodes, account numbers (not the digits inside an AWB)
const ADDRESS_WORD =
  /\b(flat|house|plot|door|floor|block|lane|cross|street|road|nagar|colony|sector|apartments?|society|layout|extension|near|opposite|behind|landmark|pin\s?code|gali|makan|mohalla)\b|मकान|गली|नगर|के पास|पिनकोड|வீடு|தெரு|நகர்|அருகில்|பின்கோடு/i;

export const looksLikeAddress = (text) => ADDRESS_WORD.test(text) || /\b\d{6}\b/.test(text);

export function maskPII(text, { names = [] } = {}) {
  let out = String(text).replace(EMAIL, '[EMAIL]').replace(PHONE, '[PHONE]').replace(LONG_NUMBER, '[NUMBER]');
  for (const name of names.filter(Boolean)) {
    for (const part of name.split(/\s+/).filter((p) => p.length > 2)) {
      out = out.replace(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[NAME]');
    }
  }
  return out;
}

export const maskPhone = (phone) => (phone ? `XXXXXX${String(phone).slice(-4)}` : '');
