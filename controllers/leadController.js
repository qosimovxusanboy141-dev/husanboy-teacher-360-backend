/**
 * Qabul (arizalar). Faqat rahbar va administrator.
 *  GET   /api/leads?status=&q=          ro'yxat (yopilmaganlar avval, bugungi sinov darslari eng tepada)
 *  POST  /api/leads                      { name, phone, age, level, source, note }
 *  PATCH /api/leads/:id                  { status, trial_date, trial_time, trial_group, lost_reason, note }
 *  POST  /api/leads/:id/enroll           { group, level }  → o'quvchi hisobi + ota-ona kodi; birinchi to'lov keyin kassada
 *  GET   /api/leads/funnel?m=YYYY-MM     oylik voronka (shu oyda kelgan arizalar)
 */
const Lead = require('../models/Lead');
const User = require('../models/User');
const D = require('../lib/dayStatus');
const G = require('../lib/groups');
const { LEVELS } = require('../config/curriculum');
const { emit } = require('../lib/events');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); console.error('leads xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const TZ = 5 * 3600e3;
const NEXT = { new: ['called', 'trial', 'lost'], called: ['trial', 'lost', 'new'], trial: ['came', 'noshow', 'lost'], came: ['enrolled', 'lost'], noshow: ['trial', 'called', 'lost'], lost: ['new'], enrolled: [] };
const LOST_REASONS = ['Narx qimmat', 'Vaqt mos emas', 'Uzoq', 'Boshqa markazga ketdi', "Javob bermadi", 'Boshqa'];

const view = (l) => ({
  id: String(l._id), name: l.name, phone: l.phone, age: l.age, level: l.level, source: l.source, note: l.note, status: l.status,
  trial_date: l.trial_date, trial_time: l.trial_time, trial_group: l.trial_group, lost_reason: l.lost_reason, student_id: l.student ? String(l.student) : null,
  created: l.createdAt, history: (l.history || []).slice(-10).map((h) => ({ at: h.at, status: h.status, by: h.by_name, note: h.note })),
});

const list = wrap(async (req, res) => {
  const q = {};
  if (req.query.status && Lead.STATUSES.includes(req.query.status)) q.status = req.query.status;
  else if (req.query.status === 'open') q.status = { $nin: ['enrolled', 'lost'] };
  const s = String(req.query.q || '').trim();
  if (s) { const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); q.$or = [{ name: rx }, { phone: rx }]; }
  const rows = await Lead.find(q).sort({ createdAt: -1 }).limit(300).lean();
  const today = D.tashkentNow().date;
  const rank = (l) => (l.status === 'trial' && l.trial_date === today ? 0 : l.status === 'new' ? 1 : ['called', 'trial', 'noshow', 'came'].includes(l.status) ? 2 : 3);
  rows.sort((a, b) => rank(a) - rank(b));
  const counts = {}; for (const st of Lead.STATUSES) counts[st] = 0;
  for (const r of await Lead.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])) counts[r._id] = r.n;
  res.status(200).json({ today, leads: rows.map(view), counts, lost_reasons: LOST_REASONS, sources: Lead.SOURCES, levels: LEVELS });
});

const create = wrap(async (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 80);
  const phone = User.normPhone(b.phone);
  if (!name) return res.status(400).json({ message: 'Ismni yozing' });
  if (!phone) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });
  const age = b.age === '' || b.age == null ? null : Number(b.age);
  if (age != null && !(Number.isInteger(age) && age >= 3 && age <= 80)) return res.status(400).json({ message: "Yosh noto'g'ri" });
  const dup = await Lead.findOne({ phone, status: { $nin: ['enrolled', 'lost'] } }).lean();
  if (dup) return res.status(409).json({ message: `Bu raqam bilan ochiq ariza bor: ${dup.name}` });
  const l = await Lead.create({
    name, phone, age, level: LEVELS.includes(b.level) ? b.level : '', source: Lead.SOURCES.includes(b.source) ? b.source : 'boshqa',
    note: String(b.note || '').trim().slice(0, 300), created_by: req.user._id, history: [{ status: 'new', by_name: req.user.full_name || '', note: '' }],
  });
  res.status(201).json({ lead: view(l) });
});

const update = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Ariza topilmadi' });
  const l = await Lead.findById(req.params.id);
  if (!l) return res.status(404).json({ message: 'Ariza topilmadi' });
  const b = req.body || {};
  const note = String(b.note || '').trim().slice(0, 300);
  if (b.status && b.status !== l.status) {
    if (b.status === 'enrolled') return res.status(400).json({ message: "Yozish uchun «Yozildi» tugmasidan foydalaning" });
    if (!(NEXT[l.status] || []).includes(b.status)) return res.status(400).json({ message: "Bu holatga o'tib bo'lmaydi" });
    if (b.status === 'trial') {
      if (!D.validDate(b.trial_date) || b.trial_date < D.tashkentNow().date) return res.status(400).json({ message: 'Sinov darsi sanasini tanlang (bugun yoki keyin)' });
      if (b.trial_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.trial_time)) return res.status(400).json({ message: "Vaqt noto'g'ri" });
      if (b.trial_group && !(await G.isValidGroup(String(b.trial_group)))) return res.status(400).json({ message: 'Guruh topilmadi' });
      l.trial_date = b.trial_date; l.trial_time = b.trial_time || ''; l.trial_group = b.trial_group || '';
    }
    if (b.status === 'lost') {
      const r = String(b.lost_reason || '').trim().slice(0, 120);
      if (!r) return res.status(400).json({ message: 'Sababini tanlang' });
      l.lost_reason = r;
    }
    if (b.status === 'new') l.lost_reason = '';
    l.status = b.status;
    l.history.push({ status: b.status, by_name: req.user.full_name || '', note });
    if (b.status === 'trial' && l.trial_group) {
      const t = await User.find({ role: 'teacher', teacher_groups: l.trial_group }).select('_id').lean();
      if (t.length) await emit({ type: 'trial_lesson', actor: req.user, group: l.trial_group, to: t.map((x) => x._id), title: `Sinov darsi: ${l.name} → ${l.trial_group}`, body: `${l.trial_date.slice(8, 10)}.${l.trial_date.slice(5, 7)}${l.trial_time ? ` soat ${l.trial_time}` : ''}${l.age ? ` · ${l.age} yosh` : ''}${l.level ? ` · ${l.level}` : ''}` });
    }
  } else if (note) {
    l.note = note;
    l.history.push({ status: l.status, by_name: req.user.full_name || '', note });
  } else return res.status(400).json({ message: "O'zgarish yo'q" });
  await l.save();
  res.status(200).json({ lead: view(l) });
});

const enroll = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: 'Ariza topilmadi' });
  const l = await Lead.findById(req.params.id);
  if (!l) return res.status(404).json({ message: 'Ariza topilmadi' });
  if (l.status !== 'came') return res.status(400).json({ message: "Avval sinov darsiga «Keldi» belgilang" });
  const b = req.body || {};
  const group = String(b.group || l.trial_group || '');
  if (!(await G.isValidGroup(group))) return res.status(400).json({ message: 'Guruhni tanlang' });
  const level = LEVELS.includes(b.level) ? b.level : (LEVELS.includes(l.level) ? l.level : LEVELS[0]);
  const full_name = String(b.full_name || l.name).trim().slice(0, 80);
  const { user: s, password, parent_code: code } = await require('../lib/students').createStudentAccount({ full_name, group, level, by: req.user });
  l.status = 'enrolled'; l.student = s._id; l.trial_group = group;
  l.history.push({ status: 'enrolled', by_name: req.user.full_name || '', note: `${s.full_name} #${s.uid} · ${group}` });
  await l.save();
  const t = await User.find({ role: 'teacher', teacher_groups: group }).select('_id').lean();
  if (t.length) await emit({ type: 'new_student', actor: req.user, group, to: t.map((x) => x._id), title: `Yangi o'quvchi: ${s.full_name} #${s.uid} → ${group}`, body: '' });
  res.status(201).json({ student_id: String(s._id), uid: s.uid, full_name: s.full_name, password, parent_code: code, group, lead: view(l) });
});

const funnel = wrap(async (req, res) => {
  const m = /^\d{4}-\d{2}$/.test(String(req.query.m || '')) ? req.query.m : D.tashkentNow().date.slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const from = new Date(Date.UTC(y, mo - 1, 1) - TZ), to = new Date(Date.UTC(y, mo, 1) - TZ);
  const rows = await Lead.find({ createdAt: { $gte: from, $lt: to } }).select('status source history lost_reason').lean();
  const reached = (l, st) => (l.history || []).some((h) => st.includes(h.status));
  const total = rows.length;
  const steps = [
    { key: 'new', label: 'Ariza', n: total },
    { key: 'called', label: "Qo'ng'iroq qilindi", n: rows.filter((l) => reached(l, ['called', 'trial', 'came', 'noshow', 'enrolled'])).length },
    { key: 'trial', label: 'Sinovga yozildi', n: rows.filter((l) => reached(l, ['trial'])).length },
    { key: 'came', label: 'Sinovga keldi', n: rows.filter((l) => reached(l, ['came'])).length },
    { key: 'enrolled', label: "O'qishga yozildi", n: rows.filter((l) => l.status === 'enrolled').length },
  ];
  const by = (k) => { const o = {}; for (const l of rows) { const v = l[k] || '—'; o[v] = o[v] || { total: 0, enrolled: 0 }; o[v].total++; if (l.status === 'enrolled') o[v].enrolled++; } return Object.entries(o).map(([key, v]) => ({ key, ...v })).sort((a, b) => b.total - a.total); };
  const lost = {}; for (const l of rows) if (l.status === 'lost') lost[l.lost_reason || '—'] = (lost[l.lost_reason || '—'] || 0) + 1;
  res.status(200).json({
    month: m, total, steps, conversion: total ? Math.round((steps[4].n / total) * 100) : null,
    noshow: rows.filter((l) => reached(l, ['noshow'])).length, open: rows.filter((l) => !['enrolled', 'lost'].includes(l.status)).length,
    sources: by('source'), lost: Object.entries(lost).map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n),
  });
});

module.exports = { list, create, update, enroll, funnel };
