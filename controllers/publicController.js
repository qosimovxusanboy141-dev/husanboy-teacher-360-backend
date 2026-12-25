/**
 * Sayt uchun ochiq yo'llar (hisobsiz):
 *  GET  /api/public/info      sinov kunlari, kitob narxi, Play Market havolasi (narxlar faqat egasi yoqsa)
 *  GET  /api/public/kitob     kitobdagi QR sahifasi uchun: birinchi oy narxi (chegirma o'chiq bo'lsa null), sinov kunlari
 *  POST /api/public/kitob     { name, phone } — chegirma shu raqamga yoziladi
 *  POST /api/public/request   { kind: center | teacher | book, name, person, phone, city, students, note }
 */
const User = require('../models/User');
const R = require('../lib/orgRequest');
const O = require('../lib/org');
const P = require('../lib/platform');
const Promo = require('../lib/bookPromo');
const clean = (v, n = 60) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const BOOKS = ['A1', 'A2', 'B1', 'B2'].flatMap((l) => [`${l}, 1-qism`, `${l}, 2-qism`]);

async function info(req, res) {
  const p = P.platform(), org = await P.getOrg(O.MAIN).catch(() => null);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({
    trial_days: p.trial_days, solo_trial_days: p.solo_trial_days, book_days: p.book_days, book_price: p.book_price, book_first: Promo.first(), play: p.play_url || '', web: require('../lib/webApp').present(), phone: (org && org.phone) || null,
    ...(p.show_prices ? { prices: { tiers: p.tiers, teacher: p.teacher_price, teacher_min: p.teacher_min, month: p.solo_month, quarter: p.solo_quarter } } : {}),
  });
}
async function request(req, res) {
  try {
    const b = req.body || {};
    if (b.website) return res.status(200).json({ ok: true }); // yashirin maydon: faqat robot to'ldiradi
    const kind = ['teacher', 'book'].includes(b.kind) ? b.kind : 'center', person = clean(b.person);
    const books = kind === 'book' ? BOOKS.filter((x) => (Array.isArray(b.books) ? b.books : []).includes(x)) : [];
    const name = kind === 'book' ? books.join('; ').slice(0, 120) : clean(b.name) || (kind === 'teacher' ? person : '');
    const phone = User.normPhone(b.phone);
    if (person.length < 3) return res.status(400).json({ message: 'Ism-familiyangizni yozing' });
    if (kind === 'book' && !books.length) return res.status(400).json({ message: 'Kitobni tanlang' });
    if (name.length < 2) return res.status(400).json({ message: 'Markaz nomini yozing' });
    if (!phone) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });
    const n = Math.round(Number(b.students)), students = kind !== 'book' && n >= 1 && n <= 100000 ? n : null;
    const doc = { kind, name, person, phone, city: clean(b.city), students, note: clean(b.note, 300) };
    const { created } = await R.save(doc); // qayta bossa ham bitta ariza
    res.status(created ? 201 : 200).json({ ok: true });
  } catch (e) { console.error('ariza xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
}
function kitob(req, res) {
  const p = P.platform(), first = Promo.first(); res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ first, month: first === null ? null : p.solo_month, trial_days: p.solo_trial_days, play: p.play_url || '' });
}
async function kitobSave(req, res) {
  try {
    const b = req.body || {}; if (b.website) return res.status(200).json({ ok: true });
    const name = clean(b.name), phone = User.normPhone(b.phone);
    if (Promo.first() === null) return res.status(409).json({ message: "Hozir chegirma yo'q. Bepul sinab ko'rishingiz mumkin." });
    if (name.split(' ').length < 2 || name.length < 5) return res.status(400).json({ message: "Ism va familiyani to'liq yozing" });
    if (!phone) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });
    await Promo.save({ name, phone }); res.status(200).json({ ok: true });
  } catch (e) { console.error('kitob chegirmasi xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
}
module.exports = { info, kitob, kitobSave, request, BOOKS };
