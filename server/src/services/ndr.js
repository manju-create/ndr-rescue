import { Ndr } from '../models/index.js';

const fromTms = (n) => ({
  ndrId: n.ndr_id, awb: n.awb, brand: n.brand, reasonCode: n.reason_code, courierRemark: n.courier_remark,
  attemptNo: n.attempt_no, attemptedAt: n.attempted_at, paymentMode: n.payment_mode, codAmount: n.cod_amount,
  customer: { name: n.customer?.name, phone: n.customer?.phone, preferredLanguage: n.customer?.preferred_language },
  address: n.address, items: n.items,
});

// Upsert by (tenant, ndr_id): the webhook and the poller can both deliver the same event.
export async function saveNdr(tenant, raw) {
  const data = fromTms(raw);
  const res = await Ndr.findOneAndUpdate(
    { tenant, ndrId: data.ndrId },
    { $set: data },
    { upsert: true, returnDocument: 'after', lean: true },
  );
  return res;
}
