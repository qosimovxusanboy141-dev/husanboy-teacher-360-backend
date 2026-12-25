/**
 * Click (SHOP-API). Kabinetda: Prepare URL = https://<server>/api/pay/click/prepare, Complete URL = https://<server>/api/pay/click/complete
 * Server sozlamasi: CLICK_SERVICE_ID, CLICK_MERCHANT_ID, CLICK_SECRET_KEY
 */
const crypto = require('crypto');
const { PayTx } = require('../../models/PayOrder');
const Orders = require('./orders');

const id = 'click', name = 'Click', env = process.env, need = ['CLICK_SERVICE_ID', 'CLICK_MERCHANT_ID', 'CLICK_SECRET_KEY'];
const missing = () => need.filter((k) => !env[k]);
const ready = () => !missing().length;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const NOTE = { 0: 'Success', '-1': 'SIGN CHECK FAILED!', '-2': 'Incorrect parameter amount', '-3': 'Action not found', '-4': 'Already paid', '-5': 'User does not exist', '-6': 'Transaction does not exist', '-7': 'Failed to update user', '-8': 'Error in request from click', '-9': 'Transaction cancelled' };

async function handle(b, action) {
  const base = { click_trans_id: Number(b.click_trans_id) || b.click_trans_id, merchant_trans_id: b.merchant_trans_id }, res = (error, x = {}) => ({ ...base, ...x, error, error_note: NOTE[error] });
  for (const k of ['click_trans_id', 'service_id', 'merchant_trans_id', 'amount', 'action', 'sign_time', 'sign_string', ...(action ? ['merchant_prepare_id', 'error'] : [])]) if (b[k] === undefined || b[k] === '') return res(-8);
  if (!ready() || String(b.service_id) !== String(env.CLICK_SERVICE_ID)) return res(-1);
  const sign = md5([b.click_trans_id, b.service_id, env.CLICK_SECRET_KEY, b.merchant_trans_id, ...(action ? [b.merchant_prepare_id] : []), b.amount, b.action, b.sign_time].join(''));
  const got = Buffer.from(String(b.sign_string).toLowerCase()), want = Buffer.from(sign); if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return res(-1);
  if (Number(b.action) !== action) return res(-3);
  const key = { provider: id, ext_id: String(b.click_trans_id) }, sum = (o) => Math.abs(Number(b.amount) - o.amount) < 0.01;

  if (!action) { // Prepare: buyurtma va summa to'g'rimi
    const { order, why } = await Orders.check(b.merchant_trans_id);
    if (why === 'paid') return res(-4); if (why === 'old') return res(-9); if (why) return res(-5); if (!sum(order)) return res(-2);
    const now = Date.now(), t = await PayTx.findOneAndUpdate(key, { $setOnInsert: { order: order.no, amount: order.amount, state: 1, create_time: now, time: now } }, { upsert: true, returnDocument: 'after' }).lean();
    if (t.state === 2) return res(-4); if (t.state < 0) return res(-9);
    return res(0, { merchant_prepare_id: order.no });
  }
  // Complete: pul yechildi (error >= 0) yoki yechilmadi (error < 0)
  const t = await PayTx.findOne(key).lean(); if (!t || String(t.order) !== String(b.merchant_prepare_id) || String(t.order) !== String(b.merchant_trans_id)) return res(-6);
  const ok = { merchant_confirm_id: t.order };
  if (!sum(t)) return res(-2); if (t.state === 2) return res(-4, ok); if (t.state < 0) return res(-9, ok);
  if (Number(b.error) < 0) { await PayTx.updateOne({ _id: t._id, state: 1 }, { $set: { state: -1, cancel_time: Date.now(), reason: Number(b.error) } }); return res(-9, ok); }
  // Shu orada boshqa tizim orqali to'langan yoki eskirgan bo'lsa: Click pulni qaytaradi
  const { why } = await Orders.check(t.order); if (why) { await PayTx.updateOne({ _id: t._id, state: 1 }, { $set: { state: -1, cancel_time: Date.now(), reason: -9 } }); return res(why === 'paid' ? -4 : -9, ok); }
  const r = await PayTx.findOneAndUpdate({ _id: t._id, state: 1 }, { $set: { state: 2, perform_time: Date.now() } }).lean(); if (!r) return res(-4, ok);
  await Orders.paid(t.order, id);
  return res(0, ok);
}
const hook = (action) => async (req, res) => { try { res.status(200).json(await handle(req.body || {}, action)); } catch (e) { console.error('click xatosi:', e); res.status(200).json({ error: -7, error_note: NOTE['-7'] }); } };
const link = (o, back) => `https://my.click.uz/services/pay?${new URLSearchParams({ service_id: env.CLICK_SERVICE_ID, merchant_id: env.CLICK_MERCHANT_ID, amount: o.amount.toFixed(2), transaction_param: String(o.no), return_url: back })}`;
module.exports = { id, name, ready, missing, prepare: hook(0), complete: hook(1), link };
