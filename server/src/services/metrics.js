import { Conversation, Ndr, Message } from '../models/index.js';

const RESCUE = ['reattempt', 'address', 'prepaid'];
// Price assumptions, set in env so finance can change them.
const price = (name, fallback) => Number(process.env[name] ?? fallback);

export async function metrics(filter = {}) {
  const convs = await Conversation.find(filter).lean();
  const contacted = convs.filter((c) => c.lastOutboundAt);
  const rescued = contacted.filter((c) => RESCUE.includes(c.outcome?.action));
  const times = contacted
    .filter((c) => c.resolvedAt)
    .map((c) => (c.resolvedAt - c.createdAt) / 60_000)
    .sort((a, b) => a - b);
  const median = times.length ? (times[Math.floor((times.length - 1) / 2)] + times[Math.ceil((times.length - 1) / 2)]) / 2 : null;

  const tokens = convs.reduce((s, c) => ({ in: s.in + (c.llm?.inputTokens ?? 0), out: s.out + (c.llm?.outputTokens ?? 0) }), { in: 0, out: 0 });
  const llmCost = (tokens.in * price('LLM_INR_PER_M_INPUT', 0) + tokens.out * price('LLM_INR_PER_M_OUTPUT', 0)) / 1e6;
  const botMessages = await Message.countDocuments({ conversationId: { $in: contacted.map((c) => c._id) }, from: 'bot' });
  // WhatsApp charges for business-initiated templates (first message, reminder), not for replies.
  const templates = contacted.length + contacted.filter((c) => c.reminderSentAt).length;
  const channelCost = templates * price('WHATSAPP_INR_PER_TEMPLATE', 0.12);
  const count = (fn) => contacted.filter(fn).length;
  const pct = (n) => (contacted.length ? Math.round((1000 * n) / contacted.length) / 10 : 0);

  return {
    openNdrs: await Ndr.countDocuments(filter.tenant ? { tenant: filter.tenant } : {}),
    contacted: contacted.length,
    replied: count((c) => c.firstReplyAt),
    resolved: count((c) => c.status === 'resolved'),
    rescued: rescued.length,
    rescuedPct: pct(rescued.length),
    rto: count((c) => c.outcome?.action === 'rto'),
    handoff: count((c) => c.status === 'handoff'),
    optedOut: count((c) => c.status === 'opted_out'),
    medianMinutesToResolve: median === null ? null : Math.round(median * 10) / 10,
    botMessages,
    llmCostInr: Math.round(llmCost * 100) / 100,
    channelCostInr: Math.round(channelCost * 100) / 100,
    costPerRescuedInr: rescued.length ? Math.round(((llmCost + channelCost) / rescued.length) * 100) / 100 : null,
  };
}
