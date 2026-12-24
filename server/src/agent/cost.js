// Rupee cost of LLM tokens. Defaults are DeepSeek flash PEAK prices in USD per
// million tokens (off-peak is half), converted at an assumed exchange rate.
const env = (name, fallback) => Number(process.env[name] || fallback);

export function llmCostInr({ inputTokens = 0, cachedTokens = 0, outputTokens = 0 }) {
  const usd = (inputTokens - cachedTokens) * env('LLM_USD_PER_M_INPUT', 0.3)
    + cachedTokens * env('LLM_USD_PER_M_CACHED', 0.006)
    + outputTokens * env('LLM_USD_PER_M_OUTPUT', 1.2);
  return (usd / 1e6) * env('USD_INR', 90);
}

// WhatsApp charges for business-initiated templates (first message, reminder).
export const templateCostInr = (count) => count * env('WHATSAPP_INR_PER_TEMPLATE', 0.12);
