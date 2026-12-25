/**
 * Birinchi sozlash va rahbar/administrator PIN kodi.
 *  GET  /api/auth/setup-status          -> { needed }  (rahbar hali yo'q bo'lsa true)
 *  POST /api/auth/setup  { code, full_name, password, phone? }
 *       Faqat rahbar hisobi yo'q paytda va faqat Render'dagi SETUP_CODE bilan. Rahbar yaratilgach yo'l butunlay yopiladi.
 *  GET  /api/auth/me                     -> foydalanuvchi + pin_set
 *  POST /api/auth/pin/set    { pin, old_pin? }   PIN o'rnatish (yoki o'zgartirish)
 *  POST /api/auth/pin/verify { pin }             PIN tasdiqlash -> pin: true bo'lgan yangi token
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { publicUser, fullUser } = require('./authController');

const PIN_ROLES = new Set(['admin', 'administrator']);
const token = (id, extra = {}) => jwt.sign({ id, ...extra }, process.env.JWT_SECRET, { expiresIn: '30d' });
const pinOk = (p) => /^\d{4,6}$/.test(String(p || ''));
const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('setup xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const setupStatus = wrap(async (req, res) => res.status(200).json({ needed: !(await User.exists({ role: 'admin' })), allow_register: process.env.ALLOW_SELF_REGISTER === '1', web: require('../lib/webApp').present(), site: String(process.env.PUBLIC_URL || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') })); // web — saytdagi ilova joylanganmi (profildagi QR skaner shunda chiqadi), site — ekranda yoziladigan manzil

const setup = wrap(async (req, res) => {
  if (await User.exists({ role: 'admin' })) return res.status(410).json({ message: 'Rahbar hisobi allaqachon yaratilgan' });
  const code = process.env.SETUP_CODE;
  if (!code || code.length < 8) return res.status(503).json({ message: "Serverda SETUP_CODE o'rnatilmagan (kamida 8 belgi)" });
  const b = req.body || {};
  if (!same(b.code || '', code)) return res.status(403).json({ message: "Sozlash kodi noto'g'ri" });
  const full_name = String(b.full_name || '').trim().slice(0, 60), password = String(b.password || '');
  if (!full_name || password.length < 8) return res.status(400).json({ message: 'Ism va kamida 8 belgili parol kerak' });
  const phone = b.phone ? User.normPhone(b.phone) : null;
  if (b.phone && !phone) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });
  const u = await User.create({ full_name, password_hash: await bcrypt.hash(password, 10), role: 'admin', owner: true, ...(phone ? { phone } : {}) }); // tizimning birinchi rahbari — egasi
  res.status(201).json({ token: token(u._id, { pin: false }), user: { ...publicUser(u), pin_set: false }, pin_required: true });
});

const me = wrap(async (req, res) => {
  res.status(200).json({ user: { ...(await fullUser(req.user)), pin_set: !!req.user.pin_hash, pin_ok: req.tokenClaims ? req.tokenClaims.pin === true : false } });
});

const pinSet = wrap(async (req, res) => {
  const u = await User.findById(req.user._id);
  if (!PIN_ROLES.has(u.role)) return res.status(403).json({ message: 'PIN faqat rahbar va administrator uchun' });
  const b = req.body || {};
  if (!pinOk(b.pin)) return res.status(400).json({ message: "PIN 4–6 ta raqam bo'lsin" });
  if (u.pin_hash) {
    // o'zgartirish: eski PIN yoki tasdiqlangan seans kerak
    const verified = req.tokenClaims && req.tokenClaims.pin === true;
    if (!verified && !(b.old_pin && (await bcrypt.compare(String(b.old_pin), u.pin_hash)))) return res.status(403).json({ message: 'Eski PIN kerak' });
  }
  u.pin_hash = await bcrypt.hash(String(b.pin), 10); u.pin_fail = 0; u.pin_lock_until = null;
  await u.save();
  res.status(200).json({ token: token(u._id, { pin: true }), ok: true });
});

const pinVerify = wrap(async (req, res) => {
  const u = await User.findById(req.user._id);
  if (!PIN_ROLES.has(u.role)) return res.status(403).json({ message: 'PIN faqat rahbar va administrator uchun' });
  if (!u.pin_hash) return res.status(400).json({ message: "Avval PIN o'rnating", pin_set: false });
  if (u.pin_lock_until && u.pin_lock_until > new Date()) return res.status(429).json({ message: `Ko'p xato. ${Math.ceil((u.pin_lock_until - Date.now()) / 60000)} daqiqadan keyin urinib ko'ring` });
  if (!(await bcrypt.compare(String((req.body && req.body.pin) || ''), u.pin_hash))) {
    u.pin_fail = (u.pin_fail || 0) + 1;
    if (u.pin_fail >= 5) { u.pin_lock_until = new Date(Date.now() + 15 * 60000); u.pin_fail = 0; }
    await u.save();
    return res.status(401).json({ message: u.pin_lock_until && u.pin_lock_until > new Date() ? "5 marta xato. 15 daqiqaga bloklandi" : `PIN noto'g'ri (${5 - u.pin_fail} ta urinish qoldi)` });
  }
  u.pin_fail = 0; u.pin_lock_until = null; await u.save();
  res.status(200).json({ token: token(u._id, { pin: true }), user: await fullUser(u) });
});

/** POST /api/auth/profile { full_name } — xodim (rahbar, administrator, ustoz) o'z ismini o'zgartiradi */
const profile = wrap(async (req, res) => {
  if (!['admin', 'administrator', 'teacher'].includes(req.user.role)) return res.status(403).json({ message: "Ismni rahbar o'zgartiradi" });
  const full_name = String((req.body || {}).full_name || '').trim().replace(/\s+/g, ' ');
  if (full_name.length < 3 || full_name.length > 60) return res.status(400).json({ message: "Ism 3–60 harf bo'lsin" });
  req.user.full_name = full_name;
  await req.user.save();
  res.status(200).json({ ok: true, full_name: req.user.full_name });
});

module.exports = { profile, setupStatus, setup, me, pinSet, pinVerify };
