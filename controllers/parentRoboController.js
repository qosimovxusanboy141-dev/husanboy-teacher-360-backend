/**
 * Ota-ona uchun "Robo" savol-javob va ustozga savol.
 *  Ota-ona:     GET  /api/parent/insights/:id      -> farzand haqida tayyor javoblar uchun ma'lumot
 *               GET  /api/parent/messages          -> ota-ona <-> ustoz xabarlari
 *               POST /api/parent/ask-teacher {child_id, body}
 *  Ustoz/rahbar: GET  /api/staff/parent-messages   -> ota-onalar bilan suhbatlar
 *               POST /api/staff/parent-messages {to, body}
 * Faqat bazadagi haqiqiy ma'lumot qaytariladi; hech narsa taxmin qilinmaydi.
 */
const User = require('../models/User');
const CourseState = require('../models/CourseState');
const KidsState = require('../models/KidsState');
const DayScore = require('../models/DayScore');
const Attendance = require('../models/Attendance');
const Message = require('../models/Message');
const { emit } = require('../lib/events');
const Pause = require('../lib/pause');
const D = require('../lib/dayStatus');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('parentRobo xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const TZ = 5 * 3600000;
const dayStr = (back) => new Date(Date.now() + TZ - back * 864e5).toISOString().slice(0, 10);
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const LEVELS = [['A1', 1, 90], ['A2', 91, 180], ['B1', 181, 270], ['B2', 271, 360]];
const levelOf = (d) => (LEVELS.find(([, a, b]) => d >= a && d <= b) || LEVELS[LEVELS.length - 1]);
const PREFIX = /^\[(.{1,80}?) haqida\]\s*/;

function ownsChild(req, id) { return isId(id) && (req.user.children || []).some((c) => String(c) === String(id)); }

/** Xatolar daftaridan zaif mavzular va so'zlar (360 kunlik kurs: state.bank; kids: err) */
function weakFrom(state, kidsData) {
  const topics = new Map(); const words = [];
  const bank = state && state.bank && typeof state.bank === 'object' ? Object.values(state.bank) : [];
  for (const b of bank) {
    const q = b && b.q; if (!q) continue;
    const t = String(q.src || '').replace(/^.*?·\s*/, '').trim() || "Aralash savollar";
    topics.set(t, (topics.get(t) || 0) + 1);
    let w = '';
    if (q.t === 'mcq' && Array.isArray(q.o) && typeof q.a === 'number') w = q.o[q.a];
    else if (Array.isArray(q.a)) w = q.a[0];
    w = String(w || '').trim();
    if (w && w.length <= 40 && !words.includes(w)) words.push(w);
  }
  if (kidsData && kidsData.err && typeof kidsData.err === 'object') {
    for (const e of Object.values(kidsData.err)) {
      const w = e && e.en ? `${e.en}${e.uz ? ' — ' + e.uz : ''}` : '';
      if (w && !words.includes(w)) words.push(w);
      topics.set("Bolalar kursi so'zlari", (topics.get("Bolalar kursi so'zlari") || 0) + 1);
    }
  }
  return { topics: [...topics].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, n]) => ({ t, n })), words: words.slice(0, 10), total: bank.length + (kidsData && kidsData.err ? Object.keys(kidsData.err).length : 0) };
}

const insights = wrap(async (req, res) => {
  const id = req.params.id;
  if (!ownsChild(req, id)) return res.status(404).json({ message: 'Farzand topilmadi' });
  const s = await User.findOne({ _id: id, role: 'student' }).lean();
  if (!s) return res.status(404).json({ message: 'Farzand topilmadi' });
  const [cs, ks, scores, att] = await Promise.all([
    CourseState.findOne({ user: id }).select('state last_study_date').lean(),
    KidsState.findOne({ user: id }).lean(),
    DayScore.find({ user: id, date: { $gte: dayStr(6) } }).select('date day score on_time sec').sort({ date: 1 }).lean(),
    Attendance.find({ user: id, date: { $gte: dayStr(29) } }).select('date status').sort({ date: -1 }).lean(),
  ]);
  let kd = null; try { kd = ks && ks.data ? JSON.parse(ks.data) : null; } catch (e) { kd = null; }
  const day = s.course_day || s.current_day || 1; const L = levelOf(day);
  const streak = Pause.streakOf(cs && cs.state && cs.state.st, s);
  const a = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const r of att) if (a[r.status] != null) a[r.status]++;
  const todays = scores.filter((x) => x.date === dayStr(0));
  res.status(200).json({
    child: { id: String(s._id), full_name: s.full_name, group_name: s.group_name || null, course_day: day, days_done: s.course_days_done || 0, points: s.course_points || 0, streak },
    level: { name: L[0], from: L[1], to: L[2], left: Math.max(0, L[2] - day) },
    today: todays.length ? todays.map((x) => ({ day: x.day, score: x.score, on_time: x.on_time, min: x.sec ? Math.round(x.sec / 60) : null })) : null,
    week: scores.map((x) => ({ date: x.date, day: x.day, score: x.score, on_time: x.on_time })),
    attendance: { ...a, total: a.present + a.late + a.absent, last: att.slice(0, 10).map((r) => ({ date: r.date, status: r.status })) },
    weak: weakFrom(cs && cs.state, kd),
    kids: ks ? { done: ks.done || 0, day: ks.day || 1 } : null,
    last_study_date: D.iso(cs && cs.last_study_date), pause: Pause.view(s),
  });
});

async function teachersFor(student) {
  const t = student.group_name ? await User.find({ role: 'teacher', teacher_groups: student.group_name }).select('_id').lean() : [];
  if (t.length) return t.map((x) => x._id);
  return (await User.find({ role: 'admin' }).select('_id').limit(3).lean()).map((x) => x._id);
}

const askTeacher = wrap(async (req, res) => {
  const cid = req.body && req.body.child_id; const body = String((req.body && req.body.body) || '').trim();
  if (!ownsChild(req, cid)) return res.status(404).json({ message: 'Farzand topilmadi' });
  if (!body) return res.status(400).json({ message: "Savol bo'sh" });
  if (body.length > 1000) return res.status(400).json({ message: 'Savol juda uzun' });
  const s = await User.findOne({ _id: cid, role: 'student' }).select('full_name group_name').lean();
  if (!s) return res.status(404).json({ message: 'Farzand topilmadi' });
  const to = await teachersFor(s);
  if (!to.length) return res.status(409).json({ message: 'Ustoz topilmadi' });
  const text = `[${String(s.full_name).slice(0, 80)} haqida] ${body}`;
  await Message.insertMany(to.map((t) => ({ from: req.user._id, to: t, body: text })));
  await emit({ type: 'parent_question', actor: req.user, student: s, to, title: `Ota-ona savoli: ${req.user.full_name || 'Ota-ona'} (${s.full_name})`, body: body.slice(0, 300) });
  res.status(201).json({ ok: true, sent: to.length });
});

function shape(m, me, names) {
  const mine = String(m.from) === String(me);
  const other = mine ? m.to : m.from;
  const mt = String(m.body).match(PREFIX);
  return { id: String(m._id), mine, other_id: String(other), other_name: names.get(String(other)) || '', child: mt ? mt[1] : null, body: mt ? m.body.replace(PREFIX, '') : m.body, created_at: m.createdAt };
}

const parentMessages = wrap(async (req, res) => {
  const all = await Message.find({ $or: [{ from: req.user._id }, { to: req.user._id }] }).sort({ createdAt: 1 }).limit(300).lean();
  const ids = [...new Set(all.map((m) => String(String(m.from) === String(req.user._id) ? m.to : m.from)))];
  // faqat ustoz va rahbar bilan yozishmalar (boshqa kimdir yozgan bo'lsa ham "Ustoz" bo'lib ko'rinmasin)
  const us = await User.find({ _id: { $in: ids }, role: { $in: ['teacher', 'admin'] } }).select('full_name').lean();
  const staffIds = new Set(us.map((u) => String(u._id)));
  const rows = all.filter((m) => staffIds.has(String(String(m.from) === String(req.user._id) ? m.to : m.from)));
  const names = new Map(us.map((u) => [String(u._id), u.full_name]));
  // ota-onaning bir savoli bir nechta ustozga ketgan bo'lishi mumkin: o'zinikilarini bir marta ko'rsatamiz
  const seen = new Set(); const out = [];
  for (const m of rows) {
    const x = shape(m, req.user._id, names);
    if (x.mine) { const k = x.body + '|' + new Date(m.createdAt).toISOString().slice(0, 16); if (seen.has(k)) continue; seen.add(k); }
    out.push(x);
  }
  res.status(200).json({ messages: out });
});

const staffParentMessages = wrap(async (req, res) => {
  const parents = await User.find({ role: 'parent' }).select('_id full_name').lean();
  const pid = new Map(parents.map((p) => [String(p._id), p.full_name]));
  const rows = await Message.find({ $or: [{ to: req.user._id, from: { $in: [...pid.keys()] } }, { from: req.user._id, to: { $in: [...pid.keys()] } }] }).sort({ createdAt: 1 }).limit(500).lean();
  const threads = new Map();
  for (const m of rows) {
    const x = shape(m, req.user._id, pid);
    const th = threads.get(x.other_id) || { parent_id: x.other_id, parent_name: x.other_name, children: [], messages: [], last: null };
    if (x.child && !th.children.includes(x.child)) th.children.push(x.child);
    th.messages.push({ id: x.id, mine: x.mine, body: x.body, child: x.child, created_at: x.created_at });
    th.last = x.created_at; th.waiting = !x.mine;
    threads.set(x.other_id, th);
  }
  res.status(200).json({ threads: [...threads.values()].sort((a, b) => new Date(b.last) - new Date(a.last)) });
});

const staffReplyParent = wrap(async (req, res) => {
  const to = req.body && req.body.to; const body = String((req.body && req.body.body) || '').trim();
  if (!isId(to) || !body) return res.status(400).json({ message: "Javob bo'sh yoki qabul qiluvchi noto'g'ri" });
  if (body.length > 2000) return res.status(400).json({ message: 'Javob juda uzun' });
  const p = await User.findOne({ _id: to, role: 'parent' }).select('_id').lean();
  if (!p) return res.status(404).json({ message: 'Ota-ona topilmadi' });
  // faqat o'ziga yozgan ota-onaga javob berish mumkin
  if (!(await Message.exists({ from: to, to: req.user._id }))) return res.status(403).json({ message: 'Bu ota-ona sizga yozmagan' });
  const m = await Message.create({ from: req.user._id, to, body });
  await emit({ type: 'teacher_reply', actor: req.user, to: [to], title: `${req.user.full_name}dan javob keldi`, body: body.slice(0, 300) });
  res.status(201).json({ message: { id: String(m._id), body: m.body, created_at: m.createdAt } });
});

module.exports = { insights, askTeacher, parentMessages, staffParentMessages, staffReplyParent, weakFrom };
