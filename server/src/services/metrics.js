import { Conversation, Ndr, Message } from '../models/index.js';
import { llmCostInr, templateCostInr } from '../agent/cost.js';

const RESCUE = ['reattempt', 'address', 'prepaid'];

export async function metrics(filter = {}) {
  const convs = await Conversation.find(filter).lean();
  const contacted = convs.filter((c) => c.lastOutboundAt);
  const rescued = contacted.filter((c) => RESCUE.includes(c.outcome?.action));
  const times = contacted
    .filter((c) => c.resolvedAt)
    .map((c) => (c.resolvedAt - c.createdAt) / 60_000)
    .sort((a, b) => a - b);
  const median = times.length ? (times[Math.floor((times.length - 1) / 2)] + times[Math.ceil((times.length - 1) / 2)]) / 2 : null;

  const llmCost = convs.reduce((sum, c) => sum + llmCostInr(c.llm ?? {}), 0);
  const botMessages = await Message.countDocuments({ conversationId: { $in: contacted.map((c) => c._id) }, from: 'bot' });
  const templates = contacted.length + contacted.filter((c) => c.reminderSentAt).length;
  const channelCost = templateCostInr(templates);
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
