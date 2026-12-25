/**
 * Payme (Merchant API, JSON-RPC). Kabinetda: Endpoint = https://<server>/api/pay/payme, hisob maydoni (account) = order
 * Server sozlamasi: PAYME_MERCHANT_ID, PAYME_KEY (test kassasi uchun PAYME_TEST=1)
 * Chek (fiskal) uchun ixtiyoriy: PAY_MXIK, PAY_PACKAGE, PAY_VAT
 */
const crypto = require('crypto');
const { PayTx } = require('../../models/PayOrder');
const Orders = require('./orders');

const id = 'payme', name = 'Payme', TIMEOUT = 43200000; // 12 soat
const env = process.env, need = ['PAYME_MERCHANT_ID', 'PAYME_KEY'];
const missing = () => need.filter((k) => !env[k]);
const ready = () => !missing().length;
const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
const msg = (uz, ru, en) => ({ uz, ru, en });
const err = (code, message, data) => Object.assign(new Error('payme'), { rpc: { code, message, ...(data ? { data } : {}) } });
const E = {
  auth: () => err(-32504, msg("Ruxsat yo'q", 'Недостаточно привилегий', 'Insufficient privileges')),
  amount: () => err(-31001, msg("Summa noto'g'ri", 'Неверная сумма', 'Incorrect amount')),
  tx: () => err(-31003, msg('Tranzaksiya topilmadi', 'Транзакция не найдена', 'Transaction not found')),
  cancel: () => err(-31007, msg("Buyurtma bajarilgan, bekor qilib bo'lmaydi", 'Заказ выполнен, отмена невозможна', 'Order is completed and cannot be cancelled')),
  perform: () => err(-31008, msg("Amalni bajarib bo'lmaydi", 'Невозможно выполнить операцию', 'Unable to perform operation')),
  order: (why) => (why === 'paid' ? err(-31051, msg("Buyurtma to'langan", 'Заказ уже оплачен', 'Order is already paid'), 'order') : why === 'busy' ? err(-31052, msg("Bu buyurtma bo'yicha to'lov boshlangan", 'По этому заказу уже идёт оплата', 'Payment for this order is in progress'), 'order') : err(-31050, msg('Buyurtma topilmadi yoki eskirgan', 'Заказ не найден или устарел', 'Order not found or expired'), 'order')),
};
async function valid(p) {
  const { order, why } = await Orders.check(p && p.account && p.account.order); if (why) throw E.order(why);
  if (Number(p.amount) !== order.amount * 100) throw E.amount(); // Payme tiyinda yuboradi
  return order;
}
const out = (t) => ({ create_time: t.create_time, perform_time: t.perform_time, cancel_time: t.cancel_time, transaction: String(t._id), state: t.state, reason: t.reason });
const expired = (t) => Date.now() - t.create_time > TIMEOUT;
const expire = (t) => PayTx.updateOne({ _id: t._id, state: 1 }, { $set: { state: -1, reason: 4, cancel_time: Date.now() } });

const M = {
  async CheckPerformTransaction(p) {
    const o = await valid(p);
    return { allow: true, ...(env.PAY_MXIK ? { detail: { receipt_type: 0, items: [{ title: o.title, price: o.amount * 100, count: 1, code: env.PAY_MXIK, vat_percent: Number(env.PAY_VAT || 0), package_code: env.PAY_PACKAGE || '' }] } } : {}) };
  },
  async CreateTransaction(p) {
    const old = await PayTx.findOne({ provider: id, ext_id: String(p.id) }).lean();
    if (old) { if (old.state !== 1) throw E.perform(); if (expired(old)) { await expire(old); throw E.perform(); } return { create_time: old.create_time, transaction: String(old._id), state: 1 }; }
    const o = await valid(p);
    // Bitta buyurtmaga bir vaqtda bitta to'lov: eskisi 12 soatdan oshgan bo'lsa bekor qilinadi
    for (const t of await PayTx.find({ order: o.no, state: 1 }).lean()) { if (expired(t)) await expire(t); else throw E.order('busy'); }
    try { const t = await PayTx.create({ provider: id, ext_id: String(p.id), order: o.no, amount: o.amount, time: Number(p.time) || 0, create_time: Date.now() }); return { create_time: t.create_time, transaction: String(t._id), state: 1 }; } catch (e) { if (e.code !== 11000) throw e; return M.CreateTransaction(p); }
  },
  async PerformTransaction(p) {
    const t = await PayTx.findOne({ provider: id, ext_id: String(p.id) }).lean(); if (!t) throw E.tx();
    if (t.state === 2) return { transaction: String(t._id), perform_time: t.perform_time, state: 2 };
    if (t.state !== 1) throw E.perform(); if (expired(t)) { await expire(t); throw E.perform(); }
    // Shu orada boshqa tizim orqali to'langan yoki eskirgan bo'lsa pul yechilmaydi
    if ((await Orders.check(t.order)).why) { await PayTx.updateOne({ _id: t._id, state: 1 }, { $set: { state: -1, reason: 3, cancel_time: Date.now() } }); throw E.perform(); }
    const r = await PayTx.findOneAndUpdate({ _id: t._id, state: 1 }, { $set: { state: 2, perform_time: Date.now() } }, { returnDocument: 'after' }).lean();
    if (!r) return M.PerformTransaction(p); // shu lahzada boshqa so'rov o'zgartirdi
    await Orders.paid(t.order, id);
    return { transaction: String(r._id), perform_time: r.perform_time, state: 2 };
  },
  async CancelTransaction(p) {
    const t = await PayTx.findOne({ provider: id, ext_id: String(p.id) }).lean(); if (!t) throw E.tx();
    if (t.state < 0) return { transaction: String(t._id), cancel_time: t.cancel_time, state: t.state };
    if (t.state === 2 && !(await Orders.refund(t.order))) throw E.cancel();
    const r = await PayTx.findOneAndUpdate({ _id: t._id, state: t.state }, { $set: { state: -t.state, cancel_time: Date.now(), reason: Number(p.reason) || null } }, { returnDocument: 'after' }).lean();
    if (!r) return M.CancelTransaction(p);
    return { transaction: String(r._id), cancel_time: r.cancel_time, state: r.state };
  },
  async CheckTransaction(p) { const t = await PayTx.findOne({ provider: id, ext_id: String(p.id) }).lean(); if (!t) throw E.tx(); return out(t); },
  async GetStatement(p) {
    const l = await PayTx.find({ provider: id, time: { $gte: Number(p.from) || 0, $lte: Number(p.to) || Date.now() } }).sort({ time: 1 }).limit(5000).lean();
    return { transactions: l.map((t) => ({ id: t.ext_id, time: t.time, amount: t.amount * 100, account: { order: String(t.order) }, ...out(t) })) };
  },
};
/** POST /api/pay/payme — javob har doim 200 (JSON-RPC) */
async function webhook(req, res) {
  const b = req.body || {}, rid = b.id ?? null;
  try {
    const [, key] = Buffer.from(String(req.get('authorization') || '').replace(/^Basic\s+/i, ''), 'base64').toString('utf8').split(/:(.*)/s);
    if (!ready() || !key || !same(key, env.PAYME_KEY)) throw E.auth();
    if (!Object.prototype.hasOwnProperty.call(M, b.method)) throw err(-32601, msg('Usul topilmadi', 'Метод не найден', 'Method not found'), String(b.method || ''));
    res.status(200).json({ jsonrpc: '2.0', id: rid, result: await M[b.method](b.params || {}) });
  } catch (e) {
    if (!e.rpc) console.error('payme xatosi:', e);
    res.status(200).json({ jsonrpc: '2.0', id: rid, error: e.rpc || { code: -32400, message: msg('Tizim xatosi', 'Системная ошибка', 'System error') } });
  }
}
/** To'lov oynasi havolasi */
const link = (o, back) => `${env.PAYME_TEST === '1' ? 'https://test.paycom.uz' : 'https://checkout.paycom.uz'}/${Buffer.from(`m=${env.PAYME_MERCHANT_ID};ac.order=${o.no};a=${o.amount * 100};l=uz;c=${back}`).toString('base64')}`;
module.exports = { id, name, ready, missing, webhook, link };
