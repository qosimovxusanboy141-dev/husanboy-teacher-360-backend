/**
 * Sayt (kompyuter, iPhone) uchun parolsiz kirish.
 *  Kompyuter: ekranda QR -> telefondagi ilova skanerlaydi va tasdiqlaydi
 *    POST /api/auth/qr/create            -> { code, secret, payload, expires_in }
 *    GET  /api/auth/qr/status/:code      (X-Qr-Secret) -> pending | approved + token | expired
 *    GET  /api/auth/qr/look/:code        (telefon) qaysi qurilma ekanini ko'rsatadi
 *    POST /api/auth/qr/approve { code }  (telefon)
 *  iPhone yoki ikkinchi qurilma: bir martalik havola (QR qilib ko'rsatiladi, 10 daqiqa)
 *    POST /api/auth/qr/link              o'z hisobim uchun
 *    POST /api/staff/students/:id/login-qr (rahbar, administrator, guruh ustozi) o'quvchi uchun
 *    POST /api/auth/qr/peek | use { key } havola ochilganda: kimning hisobi · kirish
 *  Media: POST /api/auth/web-session — darslar, audio va videolar uchun 12 soatlik cookie (faqat hisobiga kirganlarga)
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const QrLogin = require('../models/QrLogin');
const O = require('../lib/org');
const { canManageStudent } = require('../middleware/auth');
const { evaluateSubscription } = require('../middleware/checkSubscription');
const { fullUser } = require('./authController');

const SCREEN_MS = 3 * 60 * 1000, LINK_MS = 10 * 60 * 1000, HAND_MS = 7 * 864e5;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('qr xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
const short = () => Array.from(crypto.randomBytes(8), (x) => ALPHA[x % 32]).join('');
const norm = (v) => { const s = String(v || '').trim(), m = s.match(/\/q\/([A-Za-z0-9-]+)/); return (m ? m[1] : s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); };
const site = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
/** "Chrome, Windows" — tasdiqlash oynasida odam o'z qurilmasini tanishi uchun */
function deviceOf(ua) {
  const s = String(ua || ''), b = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /YaBrowser/.test(s) ? 'Yandex' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Brauzer';
  const o = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  return [b, o].filter(Boolean).join(', ');
}
/** Kirish javobi: rahbar va administrator yangi qurilmada PIN ni o'zi kiritadi */
async function session(id) {
  const u = await O.all(() => User.findById(id)); if (!u) return null;
  return O.run(O.orgOf(u), async () => {
    if (u.role === 'student') await evaluateSubscription(u);
    const staff = u.role === 'admin' || u.role === 'administrator';
    return { token: jwt.sign(staff ? { id: u._id, pin: false } : { id: u._id }, process.env.JWT_SECRET, { expiresIn: staff ? '1h' : '30d' }), user: await fullUser(u), ...(staff ? { pin_required: true, pin_set: !!u.pin_hash } : {}) };
  });
}

/* ---------------- kompyuter ekranidagi QR ---------------- */
const create = wrap(async (req, res) => {
  const secret = crypto.randomBytes(24).toString('base64url');
  for (let i = 0; i < 5; i++) {
    const code = short();
    try {
      await QrLogin.create({ kind: 'screen', code, secret_hash: sha(secret), device: deviceOf(req.get('user-agent')), expires_at: new Date(Date.now() + SCREEN_MS) });
      return res.status(200).json({ code, secret, payload: `${site(req)}/q/${code}`, expires_in: SCREEN_MS / 1000 });
    } catch (e) { if (e.code !== 11000) throw e; }
  }
  res.status(500).json({ message: "Kod yaratib bo'lmadi" });
});
const status = wrap(async (req, res) => {
  const q = await QrLogin.findOne({ kind: 'screen', code: norm(req.params.code) }).lean();
  if (!q || q.used_at || q.expires_at < new Date() || !eq(sha(req.get('x-qr-secret') || ''), q.secret_hash)) return res.status(200).json({ status: 'expired' });
  if (!q.user) return res.status(200).json({ status: 'pending', seconds_left: Math.max(0, Math.ceil((q.expires_at - Date.now()) / 1000)) });
  const r = await QrLogin.findOneAndUpdate({ _id: q._id, used_at: null }, { $set: { used_at: new Date() } }); if (!r) return res.status(200).json({ status: 'expired' }); // token bir marta beriladi
  const s = await session(q.user); if (!s) return res.status(200).json({ status: 'expired' });
  res.status(200).json({ status: 'approved', ...s });
});
const open = async (code) => QrLogin.findOne({ kind: 'screen', code: norm(code), user: null, used_at: null, expires_at: { $gt: new Date() } }).lean();
const GONE = 'Kod eskirgan. Kompyuterda «Yangilash»ni bosing.';
const look = wrap(async (req, res) => { const q = await open(req.params.code); if (!q) return res.status(404).json({ message: GONE }); res.status(200).json({ device: q.device, seconds_left: Math.ceil((q.expires_at - Date.now()) / 1000) }); });
const approve = wrap(async (req, res) => {
  const q = await open((req.body || {}).code); if (!q) return res.status(404).json({ message: GONE });
  const r = await QrLogin.findOneAndUpdate({ _id: q._id, user: null }, { $set: { user: req.user._id, by: req.user._id } }); if (!r) return res.status(404).json({ message: GONE });
  res.status(200).json({ ok: true, message: 'Kompyuterda ochildi' });
});

/* ---------------- bir martalik havola ---------------- */
async function makeLink(req, userId, ms = LINK_MS) {
  const key = crypto.randomBytes(24).toString('base64url');
  await QrLogin.updateMany({ kind: 'link', user: userId, by: req.user._id, used_at: null, device: '' }, { $set: { used_at: new Date() } }); // yangi havola eskisini bekor qiladi
  await QrLogin.create({ kind: 'link', code: sha(key), user: userId, by: req.user._id, expires_at: new Date(Date.now() + ms) });
  return { url: `${site(req)}/k/${key}`, expires_in: ms / 1000 };
}
const link = wrap(async (req, res) => {
  if (req.user.role === 'admin' || req.user.role === 'administrator') return res.status(403).json({ message: 'Rahbar yangi qurilmada kompyuter QR kodi yoki parol bilan kiradi' });
  res.status(201).json({ ...(await makeLink(req, req.user._id)), name: req.user.full_name });
});
const studentLink = wrap(async (req, res) => {
  const s = /^[a-f0-9]{24}$/i.test(req.params.id) && await User.findOne({ _id: req.params.id, role: 'student' }).select('full_name group_name').lean();
  if (!s) return res.status(404).json({ message: "O'quvchi topilmadi" });
  if (req.user.role !== 'administrator' && !canManageStudent(req.user, s)) return res.status(403).json({ message: "Bu o'quvchi sizning guruhingizda emas" });
  res.status(201).json({ ...(await makeLink(req, s._id)), name: s.full_name });
});
const liveLink = (key) => QrLogin.findOne({ kind: 'link', code: sha(key || ''), used_at: null, expires_at: { $gt: new Date() } }).lean();
const OLD = 'Havola eskirgan yoki ishlatilgan. Yangisini oling.';
/** Havola ochilganda hali ishlatilmaydi (xabar ilovalari havolani oldindan ochib ko'radi): odam «Kirish»ni bosadi */
const peek = wrap(async (req, res) => {
  const q = await liveLink((req.body || {}).key), u = q && await O.all(() => User.findById(q.user).select('full_name').lean()); if (!u) return res.status(404).json({ message: OLD });
  res.status(200).json({ name: u.full_name });
});
const use = wrap(async (req, res) => {
  const q = await liveLink((req.body || {}).key), r = q && await QrLogin.findOneAndUpdate({ _id: q._id, used_at: null }, { $set: { used_at: new Date() } }), s = r && await session(q.user);
  if (!s || s.pin_required) return res.status(404).json({ message: OLD });
  res.status(200).json(s);
});
/** iPhone: «Bosh ekranga qo'shish»da ilova alohida xotira bilan ochiladi. Shu kalit bilan qayta parol so'ralmaydi (bir marta, 7 kun). */
const handoff = wrap(async (req, res) => {
  if (!['student', 'parent', 'teacher'].includes(req.user.role)) return res.status(200).json({ key: null });
  const key = crypto.randomBytes(24).toString('base64url');
  await QrLogin.create({ kind: 'link', code: sha(key), user: req.user._id, by: req.user._id, device: 'pwa', expires_at: new Date(Date.now() + HAND_MS) });
  res.status(201).json({ key });
});

/* ---------------- media cookie ---------------- */
const COOKIE = 'ht_media', HOURS = 12;
const webSession = wrap(async (req, res) => {
  const t = jwt.sign({ id: req.user._id, org: O.one(), use: 'media' }, process.env.JWT_SECRET, { expiresIn: `${HOURS}h` });
  res.cookie(COOKIE, t, { httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/app', maxAge: HOURS * 3600 * 1000 });
  res.status(200).json({ ok: true, hours: HOURS });
});
const webLogout = (req, res) => { res.clearCookie(COOKIE, { path: '/app' }); res.status(200).json({ ok: true }); };

module.exports = { create, status, look, approve, link, studentLink, peek, use, handoff, webSession, webLogout, COOKIE, deviceOf };
