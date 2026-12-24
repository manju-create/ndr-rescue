import { classifyWithRules } from './rules.js';

// Single entry point. An LLM classifier can be plugged in here; the rules stay
// as the fallback and keep the last word on STOP and addresses.
export async function classify(text) {
  return { ...classifyWithRules(text), source: 'rules' };
}
