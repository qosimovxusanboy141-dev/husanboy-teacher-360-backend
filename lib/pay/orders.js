/** Buyurtma: yaratish, tekshirish, to'langanda ochish, qaytarilganda oldingi holatga keltirish. Hamma to'lov tizimi shu yerdan foydalanadi. */
const crypto = require('crypto');
const mongoose = require('mongoose');
const O = require('../org');
const P = require('../platform');
const B = require('../orgBilling');
const Org = require('../../models/Org');
const OrgPay = require('../../models/OrgPay');
const User = require('../../models/User');
const { PayOrder } = require('../../models/PayOrder');
const { emit } = require('../events');
const Promo = require('../bookPromo');

const TTL = 3 * 864e5, START = 1000;
async function nextNo() {
  const C = mongoose.models.Counter || (require('../uid'), mongoose.models.Counter);
  await C.updateOne({ _id: 'pay_order' }, { $setOnInsert: { seq: START } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
  return (await C.findOneAndUpdate({ _id: 'pay_order' }, { $inc: { seq: 1 } }, { returnDocument: 'after' })).seq;
}
const make = async (x) => PayOrder.create({ ...x, no: await nextNo(), token: crypto.randomBytes(18).toString('base64url'), expires_at: new Date(Date.now() + TTL) });

/** Markaz uchun: { mode, seats, days } */
async function forOrg(id, b) {
  const org = await Org.findById(id).lean(); if (!org || P.free(org)) throw P.bad(404, 'Mijoz topilmadi');
  if (org.closed) throw P.bad(409, "Markaz yopilgan. Avval egasi bilan bog'laning.");
  const q = B.quote(org, b); if (!(q.amount > 0)) throw P.bad(400, "Summa 0 so'm: onlayn to'lov shart emas");
  return make({ kind: 'org', org: org._id, mode: q.mode, seats: q.mode === 'seats' ? q.add : q.seats, days: q.days, amount: q.amount, title: q.mode === 'seats' ? `${org.name}: yana ${q.add} ta joy` : `${org.name}: ${q.seats} ta joy, ${q.days} kun` });
}
/** Mustaqil o'quvchi uchun: 30 yoki 90 kun. Kitobdagi QR orqali kelgan bo'lsa birinchi oy arzon */
async function forSolo(user, days) {
  const cheap = days === Promo.DAYS ? await Promo.priceFor(user) : null, amount = cheap ?? B.soloPrice(days); if (!(amount > 0)) throw P.bad(400, 'Muddatni tanlang: 30 yoki 90 kun');
  return make({ kind: 'solo', org: P.SOLO, user: user._id, days, amount, promo: cheap !== null, title: `Husanboy Teacher: ${days} kun${cheap !== null ? ', kitob chegirmasi' : ''}` });
}

/** Buyurtmani hozir to'lasa bo'ladimi: { order } yoki { why: 'none'|'paid'|'old' } */
async function check(no) {
  const n = Number(no); if (!Number.isInteger(n) || n < 1) return { why: 'none' };
  const order = await PayOrder.findOne({ no: n }).lean(); if (!order) return { why: 'none' };
  if (order.state === 'paid') return { why: 'paid', order };
  if (order.state === 'cancelled' || order.expires_at < new Date()) return { why: 'old', order };
  if (order.kind === 'org') { // shu orada narx, joy yoki muddat o'zgargan bo'lsa, eski buyurtma bilan pul olinmaydi
    const org = await Org.findById(order.org).lean(); let q = null; try { q = org && !org.closed && B.quote(org, { mode: order.mode, seats: order.seats, days: order.days }); } catch (e) { q = null; }
    if (!q || q.amount !== order.amount) return { why: 'old', order };
  }
  if (order.promo && !(await Promo.has(await O.run(P.SOLO, () => User.findById(order.user).select('phone').lean())))) return { why: 'old', order }; // chegirma bir marta: ikkinchi arzon buyurtma o'tmaydi
  return { order };
}
const owners = () => O.run(O.MAIN, () => User.find({ role: 'admin', owner: true }).select('_id').lean());
const tellOwner = async (title, body, severity = 'info') => { const to = (await owners()).map((o) => o._id); await O.run(O.MAIN, () => emit({ type: 'org_pay', severity, to, title, body })); };

/** Pul tushdi: bir marta ochiladi (takror chaqirilsa zarar yo'q) */
async function paid(no, provider) {
  const order = await PayOrder.findOneAndUpdate({ no, state: { $ne: 'paid' } }, { $set: { state: 'paid', provider, paid_at: new Date() } }, { returnDocument: 'after' }).lean();
  if (!order) return PayOrder.findOne({ no }).lean();
  try {
    if (order.kind === 'org') await B.pay(order.org, { mode: order.mode, seats: order.seats, days: order.days, amount: order.amount, method: 'online', by: "Onlayn to'lov", order: no, provider });
    else await B.addSoloDays(order.user, order.days, { method: 'online', amount: order.amount, by: "Onlayn to'lov", order: no, provider, promo: order.promo });
    await PayOrder.updateOne({ no }, { $set: { applied: true } });
    await tellOwner(`Onlayn to'lov: ${B.money(order.amount)} so'm`, `${order.title} (${provider}).`);
    return { ...order, applied: true };
  } catch (e) {
    console.error("to'lov ochilmadi:", no, e.message);
    await tellOwner(`To'lov keldi, lekin ochilmadi: №${no}`, `${order.title}, ${B.money(order.amount)} so'm (${provider}). Bosh panelda qo'lda oching. Sabab: ${e.message}`, 'critical');
    return order;
  }
}
/** Pul qaytarildi (to'lov tizimi bekor qildi). Shu mijozning oxirgi to'lovi bo'lsa muddat oldingi holatiga qaytadi; bo'lmasa false */
async function refund(no) {
  const p = await OrgPay.findOne({ order: no, cancelled: false }).lean(); if (!p) { await PayOrder.updateOne({ no }, { $set: { state: 'cancelled' } }); return true; }
  const last = await OrgPay.findOne({ org: p.org, user: p.user, cancelled: false }).sort({ createdAt: -1 }).select('_id').lean();
  if (String(last._id) !== String(p._id)) return false;
  const r = await OrgPay.findOneAndUpdate({ _id: p._id, cancelled: false }, { $set: { cancelled: true, cancelled_at: new Date(), note: "Pul qaytarildi" } }); if (!r) return true;
  if (p.user) { await O.run(P.SOLO, () => User.updateOne({ _id: p.user }, { $set: p.prev || {} })); if (p.promo) await Promo.giveBack(p.user); } else { await Org.updateOne({ _id: p.org }, { $set: p.prev || {} }); P.forget(p.org); }
  await PayOrder.updateOne({ no }, { $set: { state: 'cancelled' } });
  await tellOwner(`Pul qaytarildi: ${B.money(p.amount)} so'm`, `${p.org_name}${p.user_name ? `, ${p.user_name}` : ''}. Muddat oldingi holatiga qaytdi.`, 'warn');
  return true;
}
module.exports = { forOrg, forSolo, check, paid, refund, TTL };
