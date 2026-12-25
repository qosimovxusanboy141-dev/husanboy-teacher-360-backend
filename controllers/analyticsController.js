/**
 * Rahbar tahlili (faqat admin):
 *  GET /api/analytics/kpi?days=30      -> ustozlar ko'rsatkichi (KPI)
 *  GET /api/analytics/risk             -> ketib qolish xavfi bo'lgan o'quvchilar
 *  GET /api/analytics/parents?days=30  -> ota-onalar faolligi
 *  GET /api/analytics/export?days=30   -> hammasi bitta Excel faylda
 */
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const DayScore = require('../models/DayScore');
const BookScore = require('../models/BookScore');
const Broadcast = require('../models/Broadcast');
const Message = require('../models/Message');
const Event = require('../models/Event');
const D = require('../lib/dayStatus');
const G = require('../lib/groups');
const { collect } = require('../lib/reports');
const { build } = require('../lib/xlsx');
const { countMarks, attPct } = require('../lib/attendance');
const P = require('../lib/pause');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('analytics xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const daysQ = (req) => Math.min(120, Math.max(7, Math.round(Number(req.query.days) || 30)));
const daysAgo = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : null);

async function riskList() {
  const today = D.tashkentNow().date, from14 = D.addDays(today, -13), from7 = D.addDays(today, -6);
  const studs = await User.find({ role: 'student', status: P.ACTIVE }).select('full_name uid group_name last_seen subscription_end_date extension_until createdAt status pause freezes').lean();
  if (!studs.length) return [];
  const data = await collect(studs, from7, today);
  const ids = studs.map((s) => s._id);
  const abs = new Map(); (await Attendance.find({ user: { $in: ids }, date: { $gte: from14 }, status: 'absent' }).select('user').lean()).forEach((a) => abs.set(String(a.user), (abs.get(String(a.user)) || 0) + 1));
  const sc = await DayScore.find({ user: { $in: ids }, date: { $gte: from14 } }).select('user date score').lean();
  const parents = await User.find({ role: 'parent', children: { $in: ids } }).select('children last_seen').lean();
  const out = [];
  for (const s of studs) {
    const id = String(s._id), r = data.get(id); let score = 0; const why = [];
    const newbie = daysAgo(s.createdAt) !== null && daysAgo(s.createdAt) < 7;
    if (r.lessonDays && !newbie) { const p = r.done / r.lessonDays; if (p < 0.5) { score += p === 0 ? 30 : 20; why.push(`kunlik dars ${r.done}/${r.lessonDays} (7 kun)`); } }
    const a = abs.get(id) || 0; if (a) { score += Math.min(30, a * 10); why.push(`${a} marta kelmagan (14 kun)`); }
    // muzlatishdan yangi qaytgan bola "ko'pdan beri kirmagan" deb hisoblanmaydi
    const lastPause = P.ranges(s).pop(), back = lastPause && lastPause[1] ? daysAgo(`${lastPause[1]}T00:00:00+05:00`) : null, raw = daysAgo(s.last_seen);
    const seen = back !== null && back >= 0 && (raw === null || back < raw) ? back : raw; if (!newbie && (seen === null || seen >= 7)) { score += 10; why.push(seen === null ? 'ilovaga kirmagan' : `${seen} kundan beri ilovaga kirmagan`); }
    if (s.subscription_end_date) { const ae = require('../lib/subscription').accessEnd(s); const left = Math.ceil((new Date(ae) - Date.now()) / 864e5); if (left < 0) { score += 20; why.push("to'lov muddati o'tgan"); } else if (left <= 3) { score += 5; why.push("to'lov yaqin"); } }
    const mine = sc.filter((x) => String(x.user) === id); const a1 = mine.filter((x) => x.date >= from7).map((x) => x.score), a0 = mine.filter((x) => x.date < from7).map((x) => x.score);
    const avg = (v) => v.reduce((t, x) => t + x, 0) / v.length;
    if (a1.length && a0.length && avg(a0) - avg(a1) >= 15) { score += 10; why.push(`ball pasaymoqda (${Math.round(avg(a0))} → ${Math.round(avg(a1))})`); }
    const ps = parents.filter((p) => (p.children || []).some((c) => String(c) === id));
    if (!ps.length) { score += 5; why.push('ota-ona ulanmagan'); } else if (ps.every((p) => daysAgo(p.last_seen) === null || daysAgo(p.last_seen) > 14)) { score += 5; why.push('ota-ona ilovaga kirmaydi'); }
    score = Math.min(100, score);
    out.push({ id, uid: s.uid || null, full_name: s.full_name, group: s.group_name || '', score, level: score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low', why, last_seen_days: seen });
  }
  return out.sort((x, y) => y.score - x.score);
}

async function kpiList(days) {
  const today = D.tashkentNow().date, from = D.addDays(today, -(days - 1));
  const since = new Date(from + 'T00:00:00+05:00');
  const teachers = await User.find({ role: 'teacher' }).select('full_name teacher_groups status last_seen').lean();
  const groups = new Map((await G.listGroups()).map((g) => [g.name, g]));
  const risk = await riskList(); const riskBy = new Map(risk.map((r) => [r.id, r]));
  const out = [];
  for (const t of teachers) {
    const gs = (t.teacher_groups || []).filter(Boolean);
    const studs = gs.length ? await User.find({ role: 'student', group_name: { $in: gs }, status: P.ACTIVE }).select('full_name group_name').lean() : [];
    const ids = studs.map((s) => s._id);
    const data = studs.length ? await collect(studs, from, today) : new Map();
    let need = 0, done = 0; data.forEach((r) => { need += r.lessonDays; done += r.done; });
    const att = await Attendance.find({ user: { $in: ids }, date: { $gte: from, $lte: today } }).select('user date status').lean();
    const gOf = new Map(studs.map((s) => [String(s._id), s.group_name]));
    let lessonDays = 0, filled = 0;
    for (const g of gs) for (let d = from; d <= today; d = D.addDays(d, 1)) if (D.isLessonDay(groups.get(g) || null, d)) { lessonDays++; if (att.some((a) => a.date === d && gOf.get(String(a.user)) === g)) filled++; }
    const book = await BookScore.find({ by: t._id, date: { $gte: from } }).select('pct').lean();
    const msgs = await Broadcast.countDocuments({ by: t._id, createdAt: { $gte: since } });
    const parentIds = (await User.find({ role: 'parent', children: { $in: ids } }).select('_id').lean()).map((p) => p._id);
    const asked = await Message.countDocuments({ from: { $in: parentIds }, to: t._id, createdAt: { $gte: since } });
    const replied = await Message.countDocuments({ from: t._id, to: { $in: parentIds }, createdAt: { $gte: since } });
    const highRisk = studs.filter((s) => (riskBy.get(String(s._id)) || {}).level === 'high').length;
    const TS = require('../models/TeacherShift');
    const shifts = await TS.find({ teacher: t._id, date: { $gte: from, $lte: today } }).select('date planned arrived_at').lean();
    const onTime = shifts.filter((s) => { if (!s.arrived_at || !/^\d{2}:\d{2}$/.test(s.planned || '')) return true; return (new Date(s.arrived_at) - new Date(`${s.date}T${s.planned}:00+05:00`)) / 60000 <= 5; }).length;
    const k = { journal: pct(filled, lessonDays), attendance: attPct(countMarks(att)), lessons: pct(done, need), reply: asked ? Math.min(100, pct(replied, asked)) : null, punctual: shifts.length ? pct(onTime, shifts.length) : null };
    const parts = [[k.journal, 0.3], [k.lessons, 0.25], [k.punctual, 0.2], [k.attendance, 0.15], [k.reply, 0.1]].filter(([v]) => v !== null);
    const w = parts.reduce((a, [, x]) => a + x, 0);
    out.push({ id: String(t._id), full_name: t.full_name, blocked: t.status === 'blocked', groups: gs, students: studs.length, ...k,
      book_entries: book.length, book_pct: book.length ? Math.round(book.reduce((a, b) => a + b.pct, 0) / book.length) : null,
      messages: msgs, parent_questions: asked, replies: replied, high_risk: highRisk, last_seen_days: daysAgo(t.last_seen),
      score: w ? Math.round(parts.reduce((a, [v, x]) => a + v * x, 0) / w) : null });
  }
  return { from, to: today, teachers: out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)) };
}

async function parentList(days) {
  const since = new Date(Date.now() - days * 864e5);
  const parents = await User.find({ role: 'parent' }).select('full_name phone children last_seen').lean();
  const kids = new Map((await User.find({ _id: { $in: parents.flatMap((p) => p.children || []) } }).select('full_name group_name status').lean()).map((k) => [String(k._id), k]));
  const reps = await Event.find({ type: 'report', to: { $in: parents.map((p) => p._id) }, createdAt: { $gte: since } }).select('to read_by').lean();
  const bcs = await Broadcast.find({ to: { $in: parents.map((p) => p._id) }, createdAt: { $gte: since } }).select('to read').lean();
  const asks = await Message.aggregate([{ $match: { from: { $in: parents.map((p) => p._id) }, createdAt: { $gte: since } } }, { $group: { _id: '$from', n: { $sum: 1 } } }]);
  const askBy = new Map(asks.map((a) => [String(a._id), a.n]));
  // farzandi arxivga o'tgan ota-ona ro'yxatda ko'rinmaydi
  const left = (p) => { const L = (p.children || []).map((c) => kids.get(String(c))).filter(Boolean); return L.length > 0 && L.every((k) => k.status === 'archived'); };
  return parents.filter((p) => !left(p)).map((p) => {
    const id = String(p._id);
    const r = reps.filter((e) => e.to.some((x) => String(x) === id)), rr = r.filter((e) => (e.read_by || []).some((x) => String(x) === id)).length;
    const b = bcs.filter((m) => m.to.some((x) => String(x) === id)), br = b.filter((m) => (m.read || []).some((x) => String(x.user) === id)).length;
    const seen = daysAgo(p.last_seen);
    const kidsL = (p.children || []).map((c) => kids.get(String(c))).filter((k) => k && k.status !== 'archived');
    return { id, full_name: p.full_name || 'Ota-ona', children: kidsL.map((k) => k.full_name), groups: [...new Set(kidsL.map((k) => k.group_name).filter(Boolean))],
      last_seen_days: seen, reports: r.length, reports_read: rr, messages: b.length, messages_read: br, questions: askBy.get(id) || 0,
      active: seen !== null && seen <= 7 ? 'faol' : seen !== null && seen <= 30 ? 'kam' : 'nofaol' };
  }).sort((a, b) => (a.last_seen_days ?? 9999) - (b.last_seen_days ?? 9999));
}

const kpi = wrap(async (req, res) => res.status(200).json(await kpiList(daysQ(req))));
const risk = wrap(async (req, res) => res.status(200).json({ students: await riskList() }));
const parents = wrap(async (req, res) => res.status(200).json({ parents: await parentList(daysQ(req)) }));

const LV = { high: 'yuqori', medium: "o'rta", low: 'past' };
const exportXlsx = wrap(async (req, res) => {
  const days = daysQ(req), today = D.tashkentNow().date, from = D.addDays(today, -(days - 1));
  const studs = await User.find({ role: 'student', status: P.ACTIVE }).select('full_name group_name phone current_day createdAt').sort({ group_name: 1, full_name: 1 }).lean();
  const data = await collect(studs, from, today);
  const rk = new Map((await riskList()).map((r) => [r.id, r]));
  const K = await kpiList(days), par = await parentList(days);
  const att = await Attendance.find({ user: { $in: studs.map((s) => s._id) }, date: { $gte: from, $lte: today } }).sort({ date: 1 }).lean();
  const nm = new Map(studs.map((s) => [String(s._id), s]));
  const sheets = [
    { name: "O'quvchilar", widths: [26, 14, 8, 12, 12, 12, 12, 10, 10, 12, 40],
      rows: [["O'quvchi", 'Guruh', 'Kurs kuni', 'Kunlik dars', 'Bajarilish %', 'Davomat %', 'Kechikish (daq)', "O'rt. ball", 'Kitob %', 'Xavf', 'Sabablar'],
        ...studs.map((s) => { const r = data.get(String(s._id)); const x = rk.get(String(s._id)) || {};
          return [s.full_name, s.group_name || '', s.current_day || 1, `${r.done}/${r.lessonDays}`, pct(r.done, r.lessonDays), attPct(r.att), r.late_min || null, r.score, r.book ? r.book.pct : null, LV[x.level] || '', (x.why || []).join('; ')]; })] },
    { name: 'Ustozlar KPI', widths: [24, 22, 10, 10, 12, 12, 12, 12, 10, 12, 12, 12],
      rows: [['Ustoz', 'Guruhlar', "O'quvchi", 'KPI', 'Jurnal %', 'Davomat %', 'Dars bajar. %', 'Javob %', 'Kitob baho', 'Xabarlar', 'Ota-ona savoli', 'Xavfli'],
        ...K.teachers.map((t) => [t.full_name, t.groups.join(', '), t.students, t.score, t.journal, t.attendance, t.lessons, t.reply, t.book_entries, t.messages, t.parent_questions, t.high_risk])] },
    { name: 'Davomat', widths: [12, 26, 14, 12, 10, 8, 30],
      rows: [['Sana', "O'quvchi", 'Guruh', 'Holat', 'Kechikish', 'Faollik', 'Izoh / sabab'],
        ...att.map((a) => { const s = nm.get(String(a.user)) || {}; return [a.date, s.full_name || '', s.group_name || '', { present: 'Keldi', late: 'Kechikdi', excused: 'Sababli', absent: 'Kelmadi' }[a.status] || a.status, a.late_min, a.participation, [a.reason, a.note].filter(Boolean).join(' · ')]; })] },
    { name: 'Ota-onalar', widths: [22, 28, 14, 12, 12, 12, 10, 10],
      rows: [['Ota-ona', 'Farzandi', 'Guruh', 'Holat', 'Oxirgi kirish', 'Hisobot o‘qidi', 'Xabar o‘qidi', 'Savollar'],
        ...par.map((p) => [p.full_name, p.children.join(', '), p.groups.join(', '), p.active, p.last_seen_days === null ? 'hech qachon' : `${p.last_seen_days} kun oldin`, `${p.reports_read}/${p.reports}`, `${p.messages_read}/${p.messages}`, p.questions])] },
  ];
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="hisobot_${from}_${today}.xlsx"`);
  res.send(build(sheets));
});

const auditList = wrap(async (req, res) => {
  const AuditLog = require('../models/AuditLog');
  const q = {};
  if (['payment', 'student', 'group', 'password', 'teacher', 'schedule', 'content', 'account'].includes(req.query.kind)) q.kind = req.query.kind;
  if (typeof req.query.q === 'string' && req.query.q.trim()) { const rx = new RegExp(req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 40), 'i'); q.$or = [{ target_name: rx }, { by_name: rx }, { group: rx }]; }
  if (req.query.before && !Number.isNaN(Date.parse(req.query.before))) q.createdAt = { $lt: new Date(req.query.before) };
  const rows = await AuditLog.find(q).sort({ createdAt: -1 }).limit(60).lean();
  res.status(200).json({ log: rows.map((r) => ({ id: String(r._id), kind: r.kind, action: r.action, by: r.by_name, by_role: r.by_role, target: r.target_name, group: r.group, changes: r.changes || [], note: r.note, at: r.createdAt })) });
});

module.exports = { auditList, kpi, risk, parents, exportXlsx, riskList, kpiList, parentList };
