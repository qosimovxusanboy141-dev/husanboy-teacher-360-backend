/**
 * O'quvchi hisoblari (rahbar va administrator):
 *  POST /api/staff/students/new                 { full_name, group, level } → { id, uid, full_name, password, parent_code }
 *  POST /api/staff/students/:id/reset-password  → { uid, password }  (yangi parol, eski parol ishlamaydi)
 *  POST /api/staff/students/:id/new-parent-code → { code }
 */
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const G = require('../lib/groups');
const { createStudentAccount, newParentCode, genPassword } = require('../lib/students');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); console.error('hisob xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const findStudent = async (id) => (isId(id) ? User.findOne({ _id: id, role: 'student' }) : null);

const create = wrap(async (req, res) => {
  const b = req.body || {};
  const full_name = String(b.full_name || '').trim().replace(/\s+/g, ' ');
  if (full_name.length < 3 || !/\s/.test(full_name)) return res.status(400).json({ message: 'Ism va familiyani yozing' });
  if (!(await G.isValidGroup(String(b.group || '')))) return res.status(400).json({ message: 'Guruhni tanlang' });
  const { user, password, parent_code } = await createStudentAccount({ full_name, group: String(b.group), level: b.level, by: req.user });
  res.status(201).json({ id: String(user._id), uid: user.uid, full_name: user.full_name, group: user.group_name, password, parent_code });
});

const resetPassword = wrap(async (req, res) => {
  const s = await findStudent(req.params.id);
  if (!s) return res.status(404).json({ message: "O'quvchi topilmadi" });
  const password = genPassword();
  s.password_hash = await bcrypt.hash(password, 10);
  await s.save();
  res.status(200).json({ uid: s.uid, full_name: s.full_name, password });
});

const parentCode = wrap(async (req, res) => {
  const s = await findStudent(req.params.id);
  if (!s) return res.status(404).json({ message: "O'quvchi topilmadi" });
  const code = await newParentCode(s._id, req.user._id);
  if (!code) return res.status(500).json({ message: 'Kod yaratib bo\'lmadi, qayta urining' });
  res.status(201).json({ uid: s.uid, code, expires_in_days: 7 });
});

module.exports = { create, resetPassword, parentCode };
