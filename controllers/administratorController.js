/**
 * Administrator (qabulxona xodimi): to'lov va muhlat kiritadi, kunlik kassani ko'radi.
 * Tahlil, KPI, ustozlar, sozlamalar va oylik hisobot faqat rahbarda.
 *  POST   /api/staff/administrators   { full_name, phone, password }   (rahbar)
 *  GET    /api/staff/administrators                                     (rahbar)
 *  DELETE /api/staff/administrators/:id                                 (rahbar)
 */
const bcrypt = require('bcryptjs');
const User = require('../models/User');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('administrator xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };

const create = wrap(async (req, res) => {
  const b = req.body || {};
  const full_name = String(b.full_name || '').trim(), password = String(b.password || '');
  const phone = b.phone ? User.normPhone(b.phone) : null;
  if (!full_name || password.length < 6) return res.status(400).json({ message: 'Ism va kamida 6 belgili parol kerak' });
  if (!phone) return res.status(400).json({ message: 'Telefon raqam kerak (kirish shu raqam bilan)' });
  if (await User.exists({ phone })) return res.status(409).json({ message: 'Bu telefon band' });
  const u = await User.create({ full_name, phone, password_hash: await bcrypt.hash(password, 10), role: 'administrator' });
  res.status(201).json({ administrator: { id: String(u._id), full_name: u.full_name, phone: u.phone } });
});

const list = wrap(async (req, res) => {
  const rows = await User.find({ role: 'administrator' }).select('full_name phone last_seen status').sort({ full_name: 1 }).lean();
  res.status(200).json({ administrators: rows.map((x) => ({ id: String(x._id), full_name: x.full_name, phone: x.phone || null, last_seen: x.last_seen || null, blocked: x.status === 'blocked' })) });
});

const remove = wrap(async (req, res) => {
  const r = await User.deleteOne({ _id: req.params.id, role: 'administrator' }).catch(() => ({ deletedCount: 0 }));
  res.status(r.deletedCount ? 200 : 404).json({ ok: !!r.deletedCount });
});

/** Administrator PIN ni unutsa: rahbar tozalaydi, keyingi kirishda yangisini o'rnatadi */
const resetPin = wrap(async (req, res) => {
  const r = await User.updateOne({ _id: req.params.id, role: 'administrator' }, { $set: { pin_hash: null, pin_fail: 0, pin_lock_until: null } }).catch(() => ({ matchedCount: 0 }));
  res.status(r.matchedCount ? 200 : 404).json({ ok: !!r.matchedCount });
});

module.exports = { create, list, remove, resetPin };
