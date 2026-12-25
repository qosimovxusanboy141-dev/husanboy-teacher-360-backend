const express = require('express');
const { protect } = require('../middleware/auth');
const User = require('../models/User');
const { enabled } = require('../lib/push');
const r = express.Router();
const ok = (t) => typeof t === 'string' && t.length >= 20 && t.length <= 4096 && /^[\w:.-]+$/.test(t);
/** POST /api/push/token { token } — telefon tokenini saqlash (bitta foydalanuvchida ko'pi bilan 5 ta qurilma). */
r.post('/token', protect, async (req, res) => {
  const t = String((req.body || {}).token || '');
  if (!ok(t)) return res.status(400).json({ message: "Token noto'g'ri" });
  // keep: shu telefonda saqlangan boshqa profillar (bola va ota-ona bitta telefonda). Qolgan hisoblardan token olib tashlanadi.
  const keep = (Array.isArray((req.body || {}).keep) ? req.body.keep : []).map(String).filter((x) => /^[a-f0-9]{24}$/i.test(x)).slice(0, 8);
  await User.updateMany({ push_tokens: t, _id: { $nin: [req.user._id, ...keep] } }, { $pull: { push_tokens: t } });
  await User.updateOne({ _id: req.user._id }, { $pull: { push_tokens: t } });
  await User.updateOne({ _id: req.user._id }, { $push: { push_tokens: { $each: [t], $slice: -5 } } });
  res.status(200).json({ ok: true, enabled: enabled() });
});
/** DELETE /api/push/token { token } — chiqishda */
r.delete('/token', protect, async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $pull: { push_tokens: String((req.body || {}).token || '') } });
  res.status(200).json({ ok: true });
});
module.exports = r;
