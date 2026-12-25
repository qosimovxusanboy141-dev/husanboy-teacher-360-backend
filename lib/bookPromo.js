/**
 * Kitobdagi QR chegirmasi. Hamma kitobda bitta QR: <sayt>/kitob. Odam raqamini qoldiradi, shu raqamli mustaqil o'quvchi
 * birinchi oyni (30 kun) arzon oladi. Kod yozilmaydi. Shart: chegirma yoqilgan, raqam ro'yxatda, chegirma ishlatilmagan,
 * o'quvchi hali umuman to'lamagan. Narx va yoqish/o'chirish: sozlamadagi book_promo, book_first.
 */
const User = require('../models/User');
const OrgPay = require('../models/OrgPay');
const BookLead = require('../models/BookLead');
const O = require('./org');
const P = require('./platform');
const DAYS = 30;

/** Hozir amaldagi birinchi oy narxi; chegirma o'chiq yoki oddiy narxdan arzon bo'lmasa null */
const first = () => { const c = P.platform(); return c.book_promo && c.book_first > 0 && c.book_first < c.solo_month ? c.book_first : null; };
const clean = (userId) => OrgPay.exists({ user: userId, cancelled: false }).then((x) => !x);
/** Shu o'quvchida chegirma haqi bormi (narx yoqilgan-yoqilmaganidan qat'i nazar) */
async function has(user) {
  if (!user || !user.phone) return false;
  return !!(await BookLead.exists({ phone: user.phone, used_at: null })) && clean(user._id);
}
/** Shu o'quvchi uchun birinchi oy narxi yoki null */
const priceFor = async (user) => { const n = first(); return n !== null && (await has(user)) ? n : null; };
/** Ro'yxat uchun: chegirma haqi bor o'quvchilar id lari */
async function eligible(users) {
  if (first() === null || !users.length) return new Set();
  const [leads, paid] = await Promise.all([BookLead.find({ phone: { $in: users.map((u) => u.phone).filter(Boolean) }, used_at: null }).select('phone').lean(), OrgPay.distinct('user', { user: { $in: users.map((u) => u._id) }, cancelled: false })]);
  const ph = new Set(leads.map((l) => l.phone)), was = new Set(paid.map(String));
  return new Set(users.filter((u) => ph.has(u.phone) && !was.has(String(u._id))).map((u) => String(u._id)));
}
const phoneOf = async (userId) => (await O.run(P.SOLO, () => User.findById(userId).select('phone').lean()) || {}).phone;
/** Chegirmali to'lov o'tdi */
async function use(userId) { const phone = await phoneOf(userId); if (phone) await BookLead.updateOne({ phone, used_at: null }, { $set: { used_at: new Date(), used_by: userId } }); }
/** Pul qaytarildi: chegirma yana ishlaydi */
const giveBack = (userId) => BookLead.updateOne({ used_by: userId }, { $set: { used_at: null, used_by: null } });

/** Raqamni yozib qo'yish. Raqam avval bor-yo'qligi javobda aytilmaydi. */
async function save({ phone, name }) {
  await BookLead.updateOne({ phone }, { $set: { name } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
}
/** Egasi uchun: sonlar va ro'yxat */
async function report() {
  const [total, leads] = await Promise.all([BookLead.countDocuments(), BookLead.find().sort({ createdAt: -1 }).limit(300).lean()]);
  const phones = await BookLead.distinct('phone'), users = await O.run(P.SOLO, () => User.find({ role: 'student', phone: { $in: phones } }).select('phone subscription_end_date status').lean());
  const paid = new Set((await OrgPay.distinct('user', { user: { $in: users.map((u) => u._id) }, cancelled: false })).map(String)), by = new Map(users.map((u) => [u.phone, u])), now = new Date();
  const state = (l) => { const u = by.get(l.phone); if (!u) return 'phone'; if (paid.has(String(u._id))) return 'paid'; return u.subscription_end_date > now && u.status !== 'blocked' ? 'trial' : 'ended'; };
  return { total, opened: users.length, paid: paid.size, rows: leads.map((l) => { const u = by.get(l.phone); return { id: l._id, name: l.name, phone: l.phone, at: P.local(l.createdAt), state: state(l), user: u ? u._id : null, promo: !l.used_at }; }) };
}
module.exports = { DAYS, first, has, priceFor, eligible, use, giveBack, save, report };
