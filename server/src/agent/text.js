// Shared text helpers.
const DEVANAGARI_ZERO = 0x0966;
const TAMIL_ZERO = 0x0be6;

export const normalizeDigits = (text) =>
  String(text).replace(/[०-९௦-௯]/g, (d) => {
    const c = d.charCodeAt(0);
    return String(c - (c >= TAMIL_ZERO ? TAMIL_ZERO : DEVANAGARI_ZERO));
  });

const HINGLISH =
  /\b(hai|hain|nahi|nahin|nhi|kal|haan|haa|karo|kardo|kar|bhej|bhejo|chahiye|paas|theek|thik|sahi|ghar|kya|tha|thi|mein|subah|shaam|sham|dopahar|parso|parson|aaj|lunga|lungi|batao|hoon|mat|bhaiya|kyun|wapas|abhi|sakta|sakti|bekaar|bekar|pagal|maine|mera|meri|mujhe|bolo|dena|aana|aao|accha|acha|paise|galat|pata|bhai|tum|aap)\b/i;

// Returns null when the message is too short to tell (e.g. "STOP", "400021").
export function detectLanguage(text) {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (HINGLISH.test(text)) return 'hinglish';
  const words = String(text).match(/[a-z]{2,}/gi) ?? [];
  return words.length >= 2 ? 'en' : null;
}
