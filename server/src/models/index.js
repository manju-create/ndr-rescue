import mongoose from 'mongoose';
const { Schema } = mongoose;

// A tenant is one TMS key. We never store the key itself in this collection,
// only a hash, so data from different keys (different tenants) never mixes.
const ndrSchema = new Schema(
  {
    tenant: { type: String, required: true },
    ndrId: { type: String, required: true },
    awb: { type: String, required: true },
    brand: String,
    reasonCode: String,
    courierRemark: String,
    attemptNo: Number,
    attemptedAt: Date,
    paymentMode: String,
    codAmount: Number,
    customer: { name: String, phone: String, preferredLanguage: String },
    address: { line1: String, landmark: String, city: String, pincode: String },
    items: [{ _id: false, sku: String, name: String, qty: Number }],
  },
  { timestamps: true },
);
ndrSchema.index({ tenant: 1, ndrId: 1 }, { unique: true }); // webhook + polling de-dup
ndrSchema.index({ tenant: 1, awb: 1 });

const conversationSchema = new Schema(
  {
    tenant: { type: String, required: true },
    apiKeyEnc: { type: String, required: true, select: false },
    token: { type: String, required: true, unique: true }, // customer chat link
    ndrId: String,
    awb: String,
    brand: String,
    reasonCode: String,
    language: { type: String, default: 'en' },
    // open | resolved | closed | opted_out | handoff
    status: { type: String, default: 'open' },
    // what the bot is waiting for: null | confirm | address
    stage: String,
    pending: Schema.Types.Mixed, // proposed action or half-collected address
    outcome: Schema.Types.Mixed, // last thing written to the TMS
    closeReason: String,
    takenOver: { type: Boolean, default: false },
    unclearCount: { type: Number, default: 0 },
    firstReplyAt: Date,
    resolvedAt: Date,
    lastOutboundAt: Date,
    lastCustomerAt: Date,
    reminderSentAt: Date,
    llm: { calls: { type: Number, default: 0 }, inputTokens: { type: Number, default: 0 }, cachedTokens: { type: Number, default: 0 }, outputTokens: { type: Number, default: 0 } },
  },
  { timestamps: true },
);
conversationSchema.index({ tenant: 1, awb: 1 });
conversationSchema.index({ status: 1, lastOutboundAt: 1 });

const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, required: true, index: true },
    from: { type: String, enum: ['customer', 'bot', 'ops'], required: true },
    text: { type: String, required: true },
  },
  { timestamps: true },
);

const eventSchema = new Schema(
  {
    tenant: { type: String, required: true },
    awb: { type: String, required: true },
    type: { type: String, required: true },
    detail: String,
    actor: { type: String, default: 'system' },
  },
  { timestamps: true },
);
eventSchema.index({ tenant: 1, awb: 1, createdAt: 1 });

// Saved BEFORE a write is sent, so a crash or a lost response can be retried
// with the same Idempotency-Key.
const writeSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    tenant: String,
    apiKeyEnc: { type: String, select: false },
    awb: String,
    ndrId: String,
    action: String,
    payload: Schema.Types.Mixed,
    payloadHash: String,
    conversationId: Schema.Types.ObjectId,
    status: { type: String, default: 'pending' }, // pending | done | failed
    attempts: { type: Number, default: 0 },
    error: String,
    result: Schema.Types.Mixed,
  },
  { timestamps: true },
);
writeSchema.index({ tenant: 1, awb: 1, action: 1, createdAt: -1 });
writeSchema.index({ status: 1 });

const optOutSchema = new Schema({ tenant: String, phoneHash: String, awb: String }, { timestamps: true });
optOutSchema.index({ tenant: 1, phoneHash: 1 }, { unique: true });

const brandSchema = new Schema({
  name: { type: String, required: true, unique: true },
  tone: { type: String, enum: ['formal', 'friendly'], default: 'friendly' },
  allowedActions: { type: [String], default: ['reattempt', 'address', 'prepaid', 'rto'] },
  languages: { type: [String], default: ['en', 'hi', 'hinglish', 'ta'] },
});

export const Ndr = mongoose.model('Ndr', ndrSchema);
export const Conversation = mongoose.model('Conversation', conversationSchema);
export const Message = mongoose.model('Message', messageSchema);
export const Event = mongoose.model('Event', eventSchema);
export const Write = mongoose.model('Write', writeSchema);
export const OptOut = mongoose.model('OptOut', optOutSchema);
export const Brand = mongoose.model('Brand', brandSchema);
