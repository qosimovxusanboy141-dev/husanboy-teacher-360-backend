/**
 * Oylik nazorat imtihoni.
 *  POST /api/exams              (ustoz/rahbar) { group, level, unit_from, unit_to, n?, minutes?, closes? (YYYY-MM-DD), title? }
 *  GET  /api/exams              o'quvchi: guruhidagi imtihonlar va natijasi; ustoz/rahbar: natijalar bilan
 *  POST /api/exams/:id/start    (o'quvchi) -> savollar (javobsiz) va tugash vaqti; bir marta
 *  POST /api/exams/:id/submit   (o'quvchi) { answers[] } -> server tekshiradi; natija ota-ona va ustozga
 *  DELETE /api/exams/:id        (bergan ustoz yoki rahbar; hali hech kim boshlamagan bo'lsa)
 */
const fs = require('fs');
const path = require('path');
const Exam = require('../models/Exam');
const User = require('../models/User');
const D = require('../lib/dayStatus');
const P = require('../lib/pause');
const { emit } = require('../lib/events');
const C = require('../lib/answerCheck');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('exam xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const canGroup = (u, g) => u.role === 'admin' || (u.role === 'teacher' && (u.teacher_groups || []).includes(g));
const books = {};
const book = (lv) => (books[lv] ||= JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'book', `${lv.toLowerCase()}.json`), 'utf8')));
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Unitlar oralig'idan turli mashq turlaridan teng taqsimlab n ta savol tanlaydi */
function pickItems(level, from, to, n) {
  const pool = new Map();
  for (const u of book(level).units) {
    if (u.n < from || u.n > to) continue;
    for (const d of u.days) for (const e of d.ex) {
      if (e.free || !e.items.length || e.id === 'r' || e.id === 'l' || e.text) continue; // matn yoki audio talab qiladiganlar imtihonga olinmaydi
      const type = e.id.replace(/\d+$/, '');
      e.items.forEach((it, k) => {
        if (C.selfCheck(it) || !C.strip(it.a).trim() || /^\d+$/.test(C.strip(it.a).trim()) || /matn|audio|rasm/i.test(it.q + e.title)) return;
        if (!/_{2,}|→|\?/.test(it.q) && !it.opts) return; // savol ko'rinishida bo'lmaganlarini olmaymiz
        const arr = pool.get(type) || []; arr.push({ sec: e.sec, ins: C.strip(e.ins).slice(0, 200), q: it.q, opts: it.opts || [], a: it.a, ref: `${u.n}.${d.n}.${e.id}.${k}` }); pool.set(type, arr);
      });
    }
  }
  const types = shuffle([...pool.keys()]).map((t) => shuffle(pool.get(t)));
  const out = [];
  while (out.length < n && types.some((x) => x.length)) for (const t of types) { if (t.length && out.length < n) out.push(t.pop()); }
  return shuffle(out);
}

const create = wrap(async (req, res) => {
  const b = req.body || {};
  if (!canGroup(req.user, String(b.group || ''))) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
  if (!['A1', 'A2', 'B1', 'B2'].includes(b.level)) return res.status(400).json({ message: "Daraja noto'g'ri" });
  const from = Math.max(1, Math.min(20, Math.round(Number(b.unit_from) || 1))), to = Math.max(from, Math.min(20, Math.round(Number(b.unit_to) || from)));
  const n = Math.max(5, Math.min(50, Math.round(Number(b.n) || 20))), minutes = Math.max(5, Math.min(120, Math.round(Number(b.minutes) || 30)));
  const today = D.tashkentNow().date;
  const closesDay = D.validDate(b.closes) && b.closes >= today && b.closes <= D.addDays(today, 14) ? b.closes : today;
  const items = pickItems(b.level, from, to, n);
  if (items.length < 5) return res.status(400).json({ message: 'Bu oraliqda savol yetarli emas' });
  const ex = await Exam.create({ group: b.group, level: b.level, unit_from: from, unit_to: to, title: String(b.title || '').slice(0, 100) || `Nazorat imtihoni: ${b.level} Unit ${from}–${to}`, minutes, closes: new Date(`${closesDay}T23:59:00+05:00`), items, by: req.user._id, by_name: req.user.full_name || '' });
  const studs = await User.find({ role: 'student', group_name: b.group, status: P.ACTIVE }).select('_id').lean();
  const par = await User.find({ role: 'parent', children: { $in: studs.map((s) => s._id) } }).select('_id').lean();
  await emit({ type: 'exam', severity: 'warn', actor: req.user, group: b.group, to: [...studs, ...par].map((u) => u._id), title: `${b.group}: ${ex.title}`, body: `${items.length} ta savol, ${minutes} daqiqa. ${closesDay.slice(8, 10)}.${closesDay.slice(5, 7)} kuni 23:59 gacha topshirish kerak. O'tish bali: 80%.` });
  res.status(201).json({ ok: true, id: String(ex._id), n: items.length });
});

const attemptView = (a) => (a ? { started: a.started, finished: a.finished, correct: a.correct, total: a.total, pct: a.pct, passed: a.passed, late: a.late } : null);
const list = wrap(async (req, res) => {
  const u = req.user, now = new Date();
  if (u.role === 'student') {
    const rows = await Exam.find({ group: u.group_name || '__' }).select('-items.a').sort({ createdAt: -1 }).limit(20).lean();
    return res.status(200).json({ exams: rows.map((e) => { const a = (e.attempts || []).find((x) => String(x.user) === String(u._id)); return { id: String(e._id), title: e.title, level: e.level, n: e.items.length, minutes: e.minutes, closes: e.closes, open: now < e.closes, by: e.by_name, mine: attemptView(a), in_progress: !!(a && !a.finished && now < new Date(Math.min(a.started.getTime() + e.minutes * 60000, e.closes.getTime()))) }; }) });
  }
  if (u.role !== 'admin' && u.role !== 'teacher') return res.status(403).json({ message: "Ruxsat yo'q" });
  const q = u.role === 'admin' ? {} : { group: { $in: u.teacher_groups || [] } };
  const rows = await Exam.find(q).select('-items').sort({ createdAt: -1 }).limit(30).lean();
  const studs = await User.find({ role: 'student', group_name: { $in: [...new Set(rows.map((e) => e.group))] }, status: P.ACTIVE }).select('full_name group_name status pause freezes').lean();
  res.status(200).json({ exams: rows.map((e) => {
    const done = (e.attempts || []).filter((a) => a.finished), closes = D.tashkentNow(new Date(e.closes)).date;
    const gs = studs.filter((s) => s.group_name === e.group && (done.some((a) => String(a.user) === String(s._id)) || !P.inRanges(P.ranges(s), closes)));
    return { id: String(e._id), group: e.group, title: e.title, level: e.level, minutes: e.minutes, closes: e.closes, open: now < e.closes, by: e.by_name, total: gs.length, done: done.length, passed: done.filter((a) => a.passed).length,
      avg: done.length ? Math.round(done.reduce((s, a) => s + a.pct, 0) / done.length) : null,
      results: done.map((a) => ({ name: (gs.find((s) => String(s._id) === String(a.user)) || {}).full_name || '—', pct: a.pct, correct: a.correct, total: a.total, passed: a.passed, late: a.late })).sort((x, y) => y.pct - x.pct),
      missing: gs.filter((s) => !done.some((a) => String(a.user) === String(s._id))).map((s) => s.full_name) };
  }) });
});

const start = wrap(async (req, res) => {
  if (req.user.role !== 'student' || !isId(req.params.id)) return res.status(404).json({ message: 'Imtihon topilmadi' });
  const e = await Exam.findOne({ _id: req.params.id, group: req.user.group_name || '__' });
  if (!e) return res.status(404).json({ message: 'Imtihon topilmadi' });
  const now = new Date();
  let a = (e.attempts || []).find((x) => String(x.user) === String(req.user._id));
  if (a && a.finished) return res.status(409).json({ message: 'Siz bu imtihonni topshirgansiz' });
  if (!a) {
    if (now >= e.closes) return res.status(410).json({ message: 'Imtihon muddati tugagan' });
    a = { user: req.user._id, started: now }; e.attempts.push(a); await e.save();
    a = e.attempts[e.attempts.length - 1];
  }
  const ends = new Date(Math.min(a.started.getTime() + e.minutes * 60000, e.closes.getTime()));
  if (now > new Date(ends.getTime() + 60000)) return res.status(410).json({ message: 'Imtihon vaqti tugagan' });
  res.status(200).json({ id: String(e._id), title: e.title, ends, server_now: now, items: e.items.map((it) => ({ sec: it.sec, ins: it.ins, q: it.q, opts: it.opts && it.opts.length ? shuffle([...it.opts]) : null })) });
});

const submit = wrap(async (req, res) => {
  if (req.user.role !== 'student' || !isId(req.params.id)) return res.status(404).json({ message: 'Imtihon topilmadi' });
  const e = await Exam.findOne({ _id: req.params.id, group: req.user.group_name || '__' });
  if (!e) return res.status(404).json({ message: 'Imtihon topilmadi' });
  const a = (e.attempts || []).find((x) => String(x.user) === String(req.user._id));
  if (!a) return res.status(400).json({ message: 'Imtihon boshlanmagan' });
  if (a.finished) return res.status(409).json({ message: 'Siz bu imtihonni topshirgansiz' });
  const ends = Math.min(a.started.getTime() + e.minutes * 60000, e.closes.getTime());
  const answers = (Array.isArray(req.body && req.body.answers) ? req.body.answers : []).slice(0, e.items.length).map((x) => String(x ?? '').slice(0, 300));
  const ok = e.items.map((it, i) => !!answers[i] && C.isRight({ a: it.a, opts: it.opts && it.opts.length ? it.opts : null }, answers[i]));
  const correct = ok.filter(Boolean).length, total = e.items.length, pct = Math.round((correct / total) * 100);
  Object.assign(a, { finished: new Date(), answers, ok, correct, total, pct, passed: pct >= e.pass_pct, late: Date.now() > ends + 60000 });
  e.markModified('attempts'); await e.save();
  const stu = { _id: req.user._id, full_name: req.user.full_name, group_name: req.user.group_name };
  await emit({ type: a.passed ? 'exam_pass' : 'exam', key: `exam:${e._id}:${req.user._id}`, severity: a.passed ? 'info' : 'warn', actor: req.user, student: stu, notify: ['parents', 'teachers'],
    title: `${req.user.full_name}: ${e.title} — ${pct}% (${a.passed ? "o'tdi" : "o'tmadi"})`, body: `${correct}/${total} to'g'ri${a.late ? ' · vaqtidan keyin topshirildi' : ''}${a.passed ? ' · daraja sertifikatiga loyiq' : ' · takrorlash kerak'}`, data: { exam: String(e._id), pct, passed: a.passed } });
  res.status(200).json({ correct, total, pct, passed: a.passed, review: e.items.map((it, i) => ({ q: it.q, your: answers[i] || '', right: it.a, ok: ok[i] })) });
});

const remove = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Topilmadi' });
  const e = await Exam.findById(req.params.id);
  if (!e || !(req.user.role === 'admin' || String(e.by) === String(req.user._id))) return res.status(404).json({ message: 'Topilmadi' });
  if ((e.attempts || []).length && req.user.role !== 'admin') return res.status(409).json({ message: "O'quvchilar boshlagan imtihonni faqat rahbar o'chira oladi" });
  await e.deleteOne();
  res.status(200).json({ ok: true });
});

module.exports = { create, list, start, submit, remove, pickItems };
