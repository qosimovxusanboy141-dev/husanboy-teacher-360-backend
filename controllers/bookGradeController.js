/**
 * Kitob mashqlariga ball qo'yish (ustoz telefonida ham, doskada ham).
 *  GET  /api/journal/book?group&level&unit&day     -> { scores: { <o'quvchi>: { items: { <mashq>: son }, sent } }, away: [bugun kelmaganlar] }
 *  POST /api/journal/book { group, level, unit, day, notify?, rows: [{ student_id, items: [{ ex, title, total, correct }] }] }
 *       Yuborilgan mashqlar YANGILANADI, qolgan (oldin saqlangan) mashqlarga TEGILMAYDI. correct: null — shu mashq bali o'chiriladi.
 *       notify: false — faqat saqlaydi (hisobot keyin bitta bo'lib ketadi); berilmasa hisobot darhol ketadi (eski ilova).
 *  POST /api/journal/book/finish { group, level, unit, day } -> hali yuborilmagan ballar bo'yicha o'quvchi va ota-onaga bittadan hisobot
 *  sendStale() — ustoz "yuborish"ni bosishni unutsa, 1 soatdan keyin hisobot o'zi ketadi.
 */
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const BookScore = require('../models/BookScore');
const D = require('../lib/dayStatus');
const { emit } = require('../lib/events');
const { ACTIVE } = require('../lib/pause');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('kitob bali xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const canGroup = (req, g) => req.user.role === 'admin' || (!!g && (req.user.teacher_groups || []).map(String).includes(g));
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'K1', 'K2'];
const STALE_MS = 60 * 60 * 1000;

/** So'rovdan kitob joyi: { group, level, unit, day } yoki null */
function place(src) {
  const p = { group: typeof src.group === 'string' ? src.group : '', level: String(src.level || ''), unit: Number(src.unit), day: Number(src.day) };
  const ok = LEVELS.includes(p.level) && Number.isInteger(p.unit) && p.unit >= 1 && p.unit <= 20 && Number.isInteger(p.day) && p.day >= 1 && p.day <= 10;
  return ok ? p : null;
}
/** Kids kitoblari (K1 = 1–100-kunlar, K2 = 101–200-kunlar) 10 kunlik bo'limlarga bo'lingan */
const bookLabel = (level, unit, day) => (level === 'K1' || level === 'K2')
  ? `${level === 'K1' ? 1 : 2}-kitob · ${(level === 'K2' ? 100 : 0) + (unit - 1) * 10 + day}-kun`
  : `${level} · Unit ${unit} · ${day}-kun`;

/** Mashqlar ro'yxatini tozalaydi: { items: [saqlanadigan], ex: [tegilgan mashqlar], has: bor-yo'qligi } */
function cleanItems(list) {
  const by = new Map();
  for (const x of (Array.isArray(list) ? list : []).slice(0, 40)) {
    const ex = String((x && x.ex) || '').slice(0, 20); if (!ex) continue;
    if (x.correct === null) { by.set(ex, null); continue; }
    const total = Math.max(0, Math.min(100, Math.round(Number(x.total) || 0)));
    const correct = Math.max(0, Math.round(Number(x.correct) || 0));
    if (total > 0) by.set(ex, { ex, title: String(x.title || '').slice(0, 80), total, correct: Math.min(correct, total) });
  }
  return { ex: [...by.keys()], items: [...by.values()].filter(Boolean) };
}

/** Bitta o'quvchi balini birlashtirib yozadi. Bitta atomik amal: ikki telefondan bir vaqtda kelsa ham ball yo'qolmaydi. */
async function mergeScore(stu, p, { ex, items }, by, dirty) {
  const key = { user: stu._id, level: p.level, unit: p.unit, day: p.day, src: 'class' };
  const pipeline = [
    { $set: {
      group_name: { $literal: stu.group_name || null }, date: D.tashkentNow().date, by, dirty,
      items: { $concatArrays: [
        { $filter: { input: { $ifNull: ['$items', []] }, as: 'i', cond: { $not: [{ $in: ['$$i.ex', { $literal: ex }] }] } } },
        { $literal: items },
      ] },
      createdAt: { $ifNull: ['$createdAt', '$$NOW'] }, updatedAt: '$$NOW',
    } },
    { $set: { total: { $sum: '$items.total' }, correct: { $sum: '$items.correct' } } },
    { $set: { pct: { $cond: [{ $gt: ['$total', 0] }, { $floor: { $add: [{ $multiply: [{ $divide: ['$correct', '$total'] }, 100] }, 0.5] } }, 0] } } },
  ];
  for (let i = 0; ; i++) {
    try { await BookScore.updateOne(key, pipeline, { upsert: true, updatePipeline: true, timestamps: false }); break; } catch (e) { if (e.code !== 11000 || i >= 3) throw e; } // bir vaqtda ikki marta yaratilsa — qayta
  }
  await BookScore.deleteOne({ ...key, items: { $size: 0 } }); // hamma ball o'chirilgan bo'lsa bo'sh yozuv qolmaydi
}

/** O'quvchi va ota-onaga hisobot (bitta kitob kuni uchun bitta voqea, qayta yuborilsa yangilanadi) */
async function report(doc, stu, actor) {
  const items = doc.items || []; if (!items.length) return;
  const weak = items.filter((x) => x.total && x.correct / x.total < 0.6).map((x) => x.title).slice(0, 3);
  const list = items.length <= 6 ? items.map((x) => `${x.title}: ${x.correct}/${x.total}`).join(' · ') : `${items.length} ta mashq tekshirildi`;
  await emit({ type: 'book_score', key: `book:${stu._id}:${doc.level}:${doc.unit}:${doc.day}`, severity: doc.pct < 50 ? 'warn' : 'info', actor, student: stu, notify: ['student', 'parents'],
    title: `${stu.full_name}: kitob mashqlari — ${doc.correct}/${doc.total} (${doc.pct}%)`,
    body: `${bookLabel(doc.level, doc.unit, doc.day)}. ${list}${weak.length ? `. Qiyinchilik: ${weak.join(', ')}` : ''}`, data: { level: doc.level, unit: doc.unit, day: doc.day, pct: doc.pct } });
}

/** Yuborilmagan ballar hisobotini yuboradi. Har yozuv avval "yuborildi" deb band qilinadi — ikki marta bosilsa ham bitta xabar. */
async function sendDirty(docs, actorOf) {
  let sent = 0;
  const stus = new Map((await User.find({ _id: { $in: docs.map((x) => x.user) }, role: 'student' }).select('_id full_name group_name').lean()).map((u) => [String(u._id), u]));
  for (const doc of docs) {
    const r = await BookScore.updateOne({ _id: doc._id, dirty: true, updatedAt: doc.updatedAt }, { $set: { dirty: false } }, { timestamps: false });
    const stu = stus.get(String(doc.user));
    if (!r.modifiedCount || !stu) continue;
    await report(doc, stu, await actorOf(doc)); sent++;
  }
  return sent;
}

const save = wrap(async (req, res) => {
  const b = req.body || {}, p = place(b);
  if (!p || !Array.isArray(b.rows)) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  if (!canGroup(req, p.group)) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  const later = b.notify === false;
  const rows = b.rows.filter((r) => r && isId(r.student_id)).slice(0, 60);
  const stus = new Map((await User.find({ _id: { $in: rows.map((r) => r.student_id) }, role: 'student', group_name: p.group }).select('_id full_name group_name').lean()).map((u) => [String(u._id), u]));
  let saved = 0; const ids = [];
  for (const r of rows) {
    const stu = stus.get(String(r.student_id)); if (!stu) continue;
    const it = cleanItems(r.items); if (!it.ex.length) continue;
    await mergeScore(stu, p, it, req.user._id, true);
    saved++; ids.push(stu._id);
  }
  if (!later && ids.length) await sendDirty(await BookScore.find({ user: { $in: ids }, level: p.level, unit: p.unit, day: p.day, src: 'class', dirty: true }).lean(), () => req.user);
  res.status(200).json({ ok: true, saved });
});

const get = wrap(async (req, res) => {
  const p = place(req.query);
  if (!p) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  if (!canGroup(req, p.group)) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  const studs = await User.find({ role: 'student', group_name: p.group, status: ACTIVE }).select('_id').lean();
  const ids = studs.map((s) => s._id);
  const [docs, att] = await Promise.all([
    BookScore.find({ user: { $in: ids }, level: p.level, unit: p.unit, day: p.day, src: 'class' }).lean(),
    Attendance.find({ user: { $in: ids }, date: D.tashkentNow().date, status: { $in: ['absent', 'excused'] } }).select('user').lean(),
  ]);
  const scores = {};
  for (const d of docs) scores[String(d.user)] = { items: Object.fromEntries((d.items || []).map((x) => [x.ex, x.correct])), sent: !d.dirty, date: d.date };
  res.status(200).json({ scores, away: att.map((a) => String(a.user)) });
});

const finish = wrap(async (req, res) => {
  const p = place(req.body || {});
  if (!p) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
  if (!canGroup(req, p.group)) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  const studs = await User.find({ role: 'student', group_name: p.group }).select('_id').lean();
  const docs = await BookScore.find({ user: { $in: studs.map((s) => s._id) }, level: p.level, unit: p.unit, day: p.day, src: 'class', dirty: true }).lean();
  res.status(200).json({ ok: true, sent: await sendDirty(docs, () => req.user) });
});

async function sendStale(now = Date.now()) {
  const docs = await BookScore.find({ dirty: true, updatedAt: { $lt: new Date(now - STALE_MS) } }).sort({ updatedAt: 1 }).limit(300).lean();
  if (!docs.length) return 0;
  const by = new Map((await User.find({ _id: { $in: docs.map((d) => d.by).filter(Boolean) } }).select('_id full_name').lean()).map((u) => [String(u._id), u]));
  return sendDirty(docs, (d) => by.get(String(d.by)) || null);
}

module.exports = { save, get, finish, sendStale, cleanItems, bookLabel };
