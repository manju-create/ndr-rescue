import { Event } from '../models/index.js';

export const addEvent = (tenant, awb, type, detail = '', actor = 'system') =>
  Event.create({ tenant, awb, type, detail, actor });

// The first entry of a shipment's story, dated when the courier failed, not when we saw it.
// Upsert, so starting a second conversation does not repeat it.
export const addDeliveryFailed = (tenant, ndr) =>
  Event.updateOne(
    { tenant, awb: ndr.awb, type: 'DELIVERY_FAILED', createdAt: ndr.attemptedAt },
    { $setOnInsert: { detail: `${ndr.courierRemark ?? ndr.reasonCode} (attempt ${ndr.attemptNo})`, actor: 'courier', updatedAt: ndr.attemptedAt } },
    { upsert: true, timestamps: false },
  );
