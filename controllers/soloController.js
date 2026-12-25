/**
 * Mustaqil o'quvchi: markazsiz, o'zi ro'yxatdan o'tadi (ilovada yoki saytda).
 *  GET  /api/solo/info                      sinov kunlari, kitob kodi kunlari, narx (faqat sayt uchun)
 *  GET  /api/solo/price                     (o'quvchi, faqat saytda) o'ziga tegishli narx: kitobdan kelgan bo'lsa birinchi oy arzon
 *  POST /api/solo/check   { code }          bir martalik kod yaroqlimi (kod ishlatilmaydi)
 *  POST /api/solo/register { full_name, phone, password, level, code? }
 *  POST /api/solo/redeem  { code }          (o'quvchi) kitob kodi: kun qo'shiladi
 *  POST /api/solo/parent-code               (o'quvchi) ota-onasi ulanishi uchun kod
 *  GET|POST /api/solo/ask { phone, months, when }  (faqat saytda) muddati tugagan o'quvchi: raqami va necha oy olmoqchiligi
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const AccessCode = require('../models/AccessCode');
const OrgRequest = require('../models/OrgRequest');
const R = require('../lib/orgRequest');
const O = require('../lib/org');
const P = require('../lib/platform');
const B = require('../lib/orgBilling');
const D = require('../lib/dayStatus');
const { LEVELS } = require('../config/curriculum');
const { LEVEL_START } = require('../lib/migrate360');
const { nextUid } = require('../lib/uid');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); if (e.code === 11000) return res.status(409).json({ message: "Bu telefon bilan hisob bor. Parol bilan kiring." }); console.error("mustaqil o'quvchi xatosi:", e); res.status(500).json({ message: 'Server xatosi' }); } };
const normCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const token = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });

/** Kodni topadi; yaroqsiz bo'lsa tushunarli xato */
async function findCode(v) {
  const code = normCode(v); if (code.length !== 8) throw P.bad(400, "Kod 8 ta belgidan iborat. Qaytadan tekshirib yozing.");
  const c = await AccessCode.findOne({ code }).lean();
  if (!c || c.off) throw P.bad(404, 'Bunday kod topilmadi. Harf va raqamlarni tekshiring.');
  if (c.used_by) throw P.bad(409, 'Bu kod ishlatilgan. Bitta kod bir marta ishlaydi.');
  return c;
}
/** Kodni band qiladi (atomik: ikki kishi bir vaqtda ishlata olmaydi), keyin kun qo'shadi */
async function useCode(c, u) {
  const r = await AccessCode.findOneAndUpdate({ _id: c._id, used_by: null, off: false }, { $set: { used_by: u._id, used_name: u.full_name, used_at: new Date() } });
  if (!r) throw P.bad(409, 'Bu kod ishlatilgan. Bitta kod bir marta ishlaydi.');
  try { return await B.addSoloDays(u._id, c.days); } catch (e) { await AccessCode.updateOne({ _id: c._id }, { $set: { used_by: null, used_name: '', used_at: null } }); throw e; }
}

const info = wrap(async (req, res) => { const p = P.platform(); res.status(200).json({ trial_days: p.solo_trial_days, book_days: p.book_days, month: p.solo_month, quarter: p.solo_quarter, levels: LEVELS, online: require('../lib/pay').enabled().length > 0 }); });
const price = wrap(async (req, res) => {
  if (O.one() !== P.SOLO) throw P.bad(409, "Siz markazda o'qiysiz. To'lovni markazingiz bilan kelishasiz.");
  const p = P.platform(); res.status(200).json({ month: p.solo_month, quarter: p.solo_quarter, first: await require('../lib/bookPromo').priceFor(req.user), online: require('../lib/pay').enabled().length > 0 });
});
const check = wrap(async (req, res) => { const c = await findCode((req.body || {}).code); res.status(200).json({ ok: true, days: c.days, title: c.title }); });

const register = wrap(async (req, res) => {
  const b = req.body || {}, full_name = String(b.full_name || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (full_name.split(' ').length < 2 || full_name.length < 5) throw P.bad(400, "Ism va familiyani to'liq yozing");
  const phone = User.normPhone(b.phone); if (!phone) throw P.bad(400, "Telefon raqam noto'g'ri");
  const password = String(b.password || ''); if (password.length < 6 || password.length > 72) throw P.bad(400, "Parol kamida 6 ta belgi bo'lsin");
  const level = LEVELS.includes(b.level) ? b.level : LEVELS[0], c = b.code ? await findCode(b.code) : null;
  await O.run(P.SOLO, async () => {
    if (await User.exists({ phone })) throw P.bad(409, 'Bu telefon bilan hisob bor. Parol bilan kiring.');
    const { trialFields, fullUser } = require('./authController');
    let u = await User.create({ full_name, phone, role: 'student', uid: await nextUid(), level, current_day: LEVEL_START[level] || 1, placement_pending: false, password_hash: await bcrypt.hash(password, 10), legacy_id: crypto.randomUUID(), ...(c ? { subscription_end_date: P.endOfLocalDay(D.addDays(B.today(), -1)) } : trialFields()) }); // kod bilan: kunlar bugundan sanaladi
    if (c) { try { u = (await useCode(c, u)).user; } catch (e) { await User.deleteOne({ _id: u._id }); throw e; } }
    res.status(201).json({ token: token(u._id), user: await fullUser(u) });
  });
});
const redeem = wrap(async (req, res) => {
  if (O.one() !== P.SOLO) throw P.bad(409, "Siz markazda o'qiysiz. Kod mustaqil o'quvchilar uchun.");
  const c = await findCode((req.body || {}).code), r = await useCode(c, req.user);
  res.status(200).json({ ok: true, days: c.days, until: r.until, user: await require('./authController').fullUser(r.user), message: `${B.dm(r.until)} gacha ochildi` });
});
const parentCode = wrap(async (req, res) => {
  if (O.one() !== P.SOLO) throw P.bad(409, 'Ota-ona kodini ustozingizdan oling');
  const code = await require('../lib/students').newParentCode(req.user._id, req.user._id); if (!code) throw P.bad(500, "Kod yaratib bo'lmadi, qayta urining");
  res.status(201).json({ code, expires_in_days: 7 });
});
const MONTHS = [1, 3, 6, 12], WHEN = ['ertalab', 'kunduzi', 'kechqurun'];
const askView = (r) => (r ? { phone: r.phone, months: r.months, when: r.when } : null);
const askGet = wrap(async (req, res) => {
  const r = await OrgRequest.findOne({ kind: 'solo', user: req.user._id, status: { $in: ['new', 'called'] } }).sort({ createdAt: -1 }).lean();
  res.status(200).json({ phone: req.user.phone || '', months: MONTHS, sent: askView(r) });
});
const ask = wrap(async (req, res) => {
  if (O.one() !== P.SOLO) throw P.bad(409, "Siz markazda o'qiysiz. To'lovni markazingiz bilan kelishasiz.");
  const b = req.body || {}, phone = User.normPhone(b.phone), months = Number(b.months);
  if (!phone) throw P.bad(400, "Telefon raqam noto'g'ri");
  if (!MONTHS.includes(months)) throw P.bad(400, 'Necha oyga olishni tanlang');
  const { r, created } = await R.save({ kind: 'solo', user: req.user._id, name: req.user.full_name, person: req.user.full_name, phone, months, when: WHEN.includes(b.when) ? b.when : '' });
  res.status(created ? 201 : 200).json({ ok: true, sent: askView(r) });
});
module.exports = { info, price, check, register, redeem, parentCode, askGet, ask };
