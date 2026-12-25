/** Vazifalar: ustoz/rahbar beradi, o'quvchi topshiradi, ustoz baholaydi; ota-ona ko'radi. Rahbar ustozlarga topshiriq beradi. */
const mongoose = require('mongoose');
const User = require('../models/User');
const Task = require('../models/Task');
const TaskSub = require('../models/TaskSub');
const TaskTemplate = require('../models/TaskTemplate');
const StaffTask = require('../models/StaffTask');
const DayScore = require('../models/DayScore');
const VocabScore = require('../models/VocabScore');
const { emit } = require('../lib/events');
const P = require('../lib/pause');

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error('task xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); });
const isId = (x) => mongoose.isValidObjectId(x);
const KINDS = ['course', 'vocab', 'written', 'audio', 'photo', 'book', 'video'];
const KIND_UZ = { course: 'Kurs kuni', vocab: "Lug'at testi", written: 'Yozma ish', audio: 'Ovozli ish', photo: 'Rasm', book: 'Kitob mashqi', video: 'Video' };
const AUTO = ['course', 'vocab'];
const IMG_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const VOICE_RE = /^data:(audio\/(?:webm|ogg|mp4|mpeg|aac|x-m4a|wav))(?:;codecs=[\w.,-]+)?;base64,([A-Za-z0-9+/=]+)$/;
const hhmm = (d) => { const s = new Date(new Date(d).getTime() + 5 * 3600e3).toISOString(); return `${s.slice(8, 10)}.${s.slice(5, 7)} ${s.slice(11, 16)}`; };
function parseVoice(v, sec) { if (!v) return null; const m = VOICE_RE.exec(String(v)); if (!m) return undefined; const data = Buffer.from(m[2], 'base64'); if (data.length > 1.5e6) return undefined; return { mime: m[1], data, sec: Math.max(1, Math.min(300, Math.round(Number(sec) || 1))) }; }
const staff = (u) => u.role === 'teacher' || u.role === 'admin';
const canGroup = (u, g) => u.role === 'admin' || (u.role === 'teacher' && (u.teacher_groups || []).includes(g));

/** Topshirish muddati o'quvchining muzlatilgan kuniga tushsa, bu vazifa undan talab qilinmaydi */
const dueDay = (d) => new Date(new Date(d).getTime() + 5 * 3600e3).toISOString().slice(0, 10);
const skips = (u, due) => P.inRanges(P.ranges(u), dueDay(due));
async function audience(task) {
  const q = { role: 'student', group_name: task.group_name, status: P.ACTIVE };
  if (task.targets && task.targets.length) q._id = { $in: task.targets };
  return (await User.find(q).select('full_name uid program status pause freezes').sort({ full_name: 1 }).lean()).filter((s) => !skips(s, task.due_at));
}
/** course/vocab: avtomatik bajarilganini tekshiradi va yozib qo'yadi */
async function autoCheck(task, students) {
  if (!AUTO.includes(task.kind) || !task.course_day) return;
  const ids = students.map((s) => s._id);
  const have = new Set((await TaskSub.find({ task: task._id, user: { $in: ids } }).select('user').lean()).map((x) => String(x.user)));
  const todo = ids.filter((i) => !have.has(String(i))); if (!todo.length) return;
  const rows = task.kind === 'course' ? await DayScore.find({ user: { $in: todo }, day: task.course_day }).select('user score createdAt').lean() : await VocabScore.find({ user: { $in: todo }, day: task.course_day, pct: { $gte: 80 } }).select('user pct createdAt').lean();
  for (const r of rows) {
    const at = r.createdAt || new Date();
    await TaskSub.updateOne({ task: task._id, user: r.user }, { $setOnInsert: { status: 'auto', submitted_at: at, late: at > task.due_at, auto_value: task.kind === 'course' ? r.score : r.pct } }, { upsert: true }).catch(() => {});
  }
}
function subState(sub, task, now = new Date()) {
  if (!sub) return now > task.due_at ? 'missed' : 'todo';
  if (sub.status === 'returned') return 'returned';
  if (sub.status === 'graded') return 'graded';
  if (sub.status === 'auto') return 'done';
  return 'submitted';
}
const taskView = (t) => ({ id: String(t._id), group: t.group_name, title: t.title, description: t.description, kind: t.kind, kind_uz: KIND_UZ[t.kind], course_day: t.course_day, has_image: !!t.attach_image, has_voice: !!(t.attach_voice && t.attach_voice.data), due_at: t.due_at, by: t.created_by_name, by_role: t.created_role, targeted: !!(t.targets && t.targets.length), created: t.createdAt });

/* ---------- ro'yxat ---------- */
const list = wrap(async (req, res) => {
  const u = req.user, since = new Date(Date.now() - 45 * 864e5);
  if (staff(u)) {
    const q = { due_at: { $gte: since } };
    if (u.role === 'teacher') q.group_name = { $in: u.teacher_groups || [] };
    if (req.query.group) q.group_name = canGroup(u, String(req.query.group)) ? String(req.query.group) : '__yoq__';
    const tasks = await Task.find(q).sort({ due_at: -1 }).limit(80).lean();
    const out = [];
    for (const t of tasks) {
      const st = await audience(t); await autoCheck(t, st);
      const subs = await TaskSub.find({ task: t._id, user: { $in: st.map((s) => s._id) } }).select('status').lean();
      out.push({ ...taskView(t), total: st.length, done: subs.filter((s) => s.status !== 'returned').length, review: subs.filter((s) => s.status === 'submitted').length });
    }
    return res.status(200).json({ tasks: out });
  }
  let kids = [];
  if (u.role === 'student') kids = [u];
  else if (u.role === 'parent') kids = await User.find({ _id: { $in: u.children || [] }, role: 'student' }).select('full_name group_name status pause freezes').lean();
  else return res.status(200).json({ tasks: [] });
  const out = [];
  for (const k of kids) {
    const tasks = await Task.find({ group_name: k.group_name || '__yoq__', due_at: { $gte: since }, $or: [{ targets: { $size: 0 } }, { targets: k._id }] }).sort({ due_at: -1 }).limit(40).lean();
    for (const t of tasks) {
      await autoCheck(t, [k]);
      const s = await TaskSub.findOne({ task: t._id, user: k._id }).select('status grade late submitted_at feedback auto_value').lean();
      if (!s && skips(k, t.due_at)) continue;
      out.push({ ...taskView(t), child_id: String(k._id), child: k.full_name, state: subState(s, t), grade: s ? s.grade : null, late: s ? s.late : false, feedback: s ? s.feedback : '', auto_value: s ? s.auto_value : null });
    }
  }
  const ord = { returned: 0, todo: 1, submitted: 2, graded: 3, done: 3, missed: 4 };
  out.sort((a, b) => ord[a.state] - ord[b.state] || new Date(a.due_at) - new Date(b.due_at));
  res.status(200).json({ tasks: out, pending: out.filter((x) => x.state === 'todo' || x.state === 'returned').length });
});

/* ---------- yaratish ---------- */
const create = wrap(async (req, res) => {
  const u = req.user, b = req.body || {};
  const kind = String(b.kind || ''), g = String(b.group || '').trim(), title = String(b.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!KINDS.includes(kind)) return res.status(400).json({ message: 'Vazifa turini tanlang' });
  if (!g || !canGroup(u, g)) return res.status(403).json({ message: 'Bu guruhga vazifa bera olmaysiz' });
  if (title.length < 3) return res.status(400).json({ message: 'Vazifa nomini yozing' });
  const due = new Date(b.due_at);
  if (Number.isNaN(due.getTime()) || due < new Date(Date.now() - 60e3) || due > new Date(Date.now() + 90 * 864e5)) return res.status(400).json({ message: 'Muddatni to\'g\'ri tanlang' });
  const day = AUTO.includes(kind) ? Math.round(Number(b.course_day)) : null;
  if (AUTO.includes(kind) && !(day >= 1 && day <= 400)) return res.status(400).json({ message: 'Kurs kunini kiriting' });
  const img = String(b.image || '');
  if (img && (img.length > 450000 || !IMG_RE.test(img))) return res.status(400).json({ message: 'Rasm juda katta yoki noto\'g\'ri' });
  const voice = parseVoice(b.voice, b.voice_sec); if (voice === undefined) return res.status(400).json({ message: 'Ovoz noto\'g\'ri yoki juda uzun' });
  let targets = [];
  if (Array.isArray(b.targets) && b.targets.length) {
    targets = (await User.find({ _id: { $in: b.targets.filter(isId) }, role: 'student', group_name: g }).select('_id').lean()).map((x) => x._id);
    if (!targets.length) return res.status(400).json({ message: "O'quvchilarni tanlang" });
  }
  const t = await Task.create({ group_name: g, title, description: String(b.description || '').slice(0, 1500), kind, course_day: day, attach_image: img, attach_voice: voice, targets, due_at: due, created_by: u._id, created_by_name: u.full_name, created_role: u.role });
  if (b.save_template) await TaskTemplate.create({ owner: u._id, title, description: t.description, kind }).catch(() => {});
  const st = await audience(t), ids = st.map((s) => String(s._id));
  const par = (await User.find({ role: 'parent', children: { $in: ids } }).select('_id').lean()).map((p) => String(p._id));
  if (ids.length) await emit({ type: 'homework', key: `task:new:${t._id}`, to: [...ids, ...par], title: `Yangi vazifa: ${title}`, body: `${KIND_UZ[kind]}${day ? ` · ${day}-kun` : ''} · muddat ${hhmm(due)} · ${u.full_name}`, data: { task: String(t._id) } });
  res.status(201).json({ task: taskView(t) });
});

async function loadTask(req, res) {
  if (!isId(req.params.id)) { res.status(400).json({ message: "ID noto'g'ri" }); return null; }
  const t = await Task.findById(req.params.id);
  if (!t) { res.status(404).json({ message: 'Vazifa topilmadi' }); return null; }
  return t;
}
async function canSeeStudent(u, task, sid) {
  if (staff(u)) return canGroup(u, task.group_name);
  if (u.role === 'student') return String(u._id) === String(sid);
  if (u.role === 'parent') return (u.children || []).map(String).includes(String(sid));
  return false;
}

/* ---------- ustoz: batafsil (har o'quvchi holati) ---------- */
const detail = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  const u = req.user;
  if (!staff(u)) {
    const sid = u.role === 'student' ? u._id : req.query.child;
    if (!(await canSeeStudent(u, t, sid))) return res.status(403).json({ message: "Ruxsat yo'q" });
    await autoCheck(t, [{ _id: sid }]);
    const s = await TaskSub.findOne({ task: t._id, user: sid }).lean();
    return res.status(200).json({ task: { ...taskView(t), image: t.attach_image }, sub: s ? { state: subState(s, t), text: s.text, image: s.image, has_voice: !!(s.voice && s.voice.data), late: s.late, grade: s.grade, feedback: s.feedback, has_fb_voice: !!(s.fb_voice && s.fb_voice.data), graded_by: s.graded_by_name, auto_value: s.auto_value, submitted_at: s.submitted_at } : { state: subState(null, t) } });
  }
  if (!canGroup(u, t.group_name)) return res.status(403).json({ message: "Ruxsat yo'q" });
  const st = await audience(t); await autoCheck(t, st);
  const subs = new Map((await TaskSub.find({ task: t._id }).select('-voice.data -fb_voice.data -image').lean()).map((s) => [String(s.user), s]));
  res.status(200).json({ task: { ...taskView(t), image: t.attach_image }, students: st.map((s) => { const x = subs.get(String(s._id)); return { id: String(s._id), uid: s.uid, name: s.full_name, state: subState(x, t), late: x ? x.late : false, grade: x ? x.grade : null, submitted_at: x ? x.submitted_at : null, auto_value: x ? x.auto_value : null }; }) });
});
const meUid = (req) => { if (req.params.uid === 'me') req.params.uid = String(req.user._id); };
const subOne = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return; meUid(req);
  if (!isId(req.params.uid) || !(await canSeeStudent(req.user, t, req.params.uid))) return res.status(403).json({ message: "Ruxsat yo'q" });
  const s = await TaskSub.findOne({ task: t._id, user: req.params.uid }).lean();
  const st = await User.findById(req.params.uid).select('full_name').lean();
  res.status(200).json({ name: st ? st.full_name : '', sub: s ? { state: subState(s, t), text: s.text, image: s.image, has_voice: !!(s.voice && s.voice.data), late: s.late, grade: s.grade, feedback: s.feedback, has_fb_voice: !!(s.fb_voice && s.fb_voice.data), auto_value: s.auto_value, submitted_at: s.submitted_at } : null });
});
/** ovozlar: vazifa ilovasi / o'quvchi ishi / ustoz izohi */
const audio = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return; meUid(req);
  const which = req.params.which; let v = null;
  if (which === 'task') {
    const u = req.user;
    const ok = staff(u) ? canGroup(u, t.group_name) : u.role === 'student' ? u.group_name === t.group_name : u.role === 'parent' ? (await User.exists({ _id: { $in: u.children || [] }, group_name: t.group_name })) : false;
    if (!ok) return res.sendStatus(403);
    v = t.attach_voice;
  } else {
    if (!isId(req.params.uid) || !(await canSeeStudent(req.user, t, req.params.uid))) return res.sendStatus(403);
    const s = await TaskSub.findOne({ task: t._id, user: req.params.uid }).select('voice fb_voice').lean();
    v = s && (which === 'fb' ? s.fb_voice : s.voice);
  }
  if (!v || !v.data) return res.sendStatus(404);
  res.setHeader('Content-Type', v.mime || 'audio/webm'); res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(Buffer.from(v.data.buffer || v.data));
});

/* ---------- o'quvchi topshiradi ---------- */
const submit = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  const u = req.user, b = req.body || {};
  if (u.role !== 'student' || u.group_name !== t.group_name || (t.targets.length && !t.targets.map(String).includes(String(u._id)))) return res.status(403).json({ message: 'Bu vazifa sizga berilmagan' });
  if (AUTO.includes(t.kind)) return res.status(400).json({ message: 'Bu vazifa ilovada darsni bajarganingizda o\'zi belgilanadi' });
  const cur = await TaskSub.findOne({ task: t._id, user: u._id });
  if (cur && cur.status === 'graded') return res.status(400).json({ message: 'Allaqachon baholangan' });
  const text = String(b.text || '').trim().slice(0, 3000), img = String(b.image || '');
  if (img && (img.length > 450000 || !IMG_RE.test(img))) return res.status(400).json({ message: 'Rasm juda katta' });
  const voice = parseVoice(b.voice, b.voice_sec); if (voice === undefined) return res.status(400).json({ message: 'Ovoz noto\'g\'ri yoki juda uzun' });
  const need = { written: text || img, audio: voice, photo: img, book: text || img, video: true }[t.kind];
  if (!need) return res.status(400).json({ message: t.kind === 'audio' ? 'Ovoz yozing' : t.kind === 'photo' ? 'Rasm qo\'shing' : 'Javob yozing yoki rasm qo\'shing' });
  const now = new Date();
  const doc = { status: 'submitted', text, image: img, submitted_at: now, late: now > t.due_at };
  if (voice) doc.voice = voice;
  await TaskSub.updateOne({ task: t._id, user: u._id }, { $set: doc }, { upsert: true });
  await emit({ type: 'homework_done', key: `task:sub:${t._id}:${u._id}:${now.getTime()}`, to: [String(t.created_by)], student: u, notify: [], title: `${u.full_name}: «${t.title}» topshirildi`, body: doc.late ? 'Muddatdan kech' : 'Tekshirish kutilmoqda', data: { task: String(t._id) } });
  res.status(200).json({ ok: true, state: 'submitted' });
});

/* ---------- ustoz baholaydi / qaytaradi ---------- */
const grade = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  const u = req.user, b = req.body || {};
  if (!staff(u) || !canGroup(u, t.group_name)) return res.status(403).json({ message: "Ruxsat yo'q" });
  if (!isId(req.params.uid)) return res.status(400).json({ message: "ID noto'g'ri" });
  const ret = b.action === 'return', g = Math.round(Number(b.grade));
  if (!ret && !(g >= 1 && g <= 5)) return res.status(400).json({ message: 'Baho 1 dan 5 gacha' });
  const fb = parseVoice(b.fb_voice, b.fb_voice_sec); if (fb === undefined) return res.status(400).json({ message: 'Ovozli izoh noto\'g\'ri' });
  const s = await TaskSub.findOne({ task: t._id, user: req.params.uid });
  if (!s && ret) return res.status(400).json({ message: 'Hali topshirilmagan' });
  const set = { status: ret ? 'returned' : 'graded', grade: ret ? null : g, feedback: String(b.feedback || '').trim().slice(0, 1000), graded_by: u._id, graded_by_name: u.full_name, graded_at: new Date() };
  if (fb) set.fb_voice = fb;
  await TaskSub.updateOne({ task: t._id, user: req.params.uid }, { $set: set, $setOnInsert: { submitted_at: null } }, { upsert: true });
  const st = await User.findById(req.params.uid).select('full_name group_name').lean();
  await emit({ type: 'homework', key: `task:grade:${t._id}:${req.params.uid}:${Date.now()}`, student: st, notify: ['student', 'parents'], title: ret ? `«${t.title}» qayta topshirish kerak` : `«${t.title}» baholandi: ${g}/5`, body: set.feedback || (ret ? 'Ustoz izohini ko\'ring' : u.full_name), data: { task: String(t._id) } });
  res.status(200).json({ ok: true });
});

const remind = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  if (!staff(req.user) || !canGroup(req.user, t.group_name)) return res.status(403).json({ message: "Ruxsat yo'q" });
  const n = await remindTask(t, 'Ustoz eslatmoqda');
  res.status(200).json({ ok: true, sent: n });
});
async function remindTask(t, why) {
  const st = await audience(t); await autoCheck(t, st);
  const done = new Set((await TaskSub.find({ task: t._id, status: { $ne: 'returned' } }).select('user').lean()).map((s) => String(s.user)));
  const ids = st.filter((s) => !done.has(String(s._id))).map((s) => String(s._id));
  if (!ids.length) return 0;
  const par = (await User.find({ role: 'parent', children: { $in: ids } }).select('_id').lean()).map((p) => String(p._id));
  await emit({ type: 'homework', key: `task:rem:${t._id}:${Date.now()}`, to: [...ids, ...par], title: `Vazifa: ${t.title}`, body: `${why} · muddat ${hhmm(t.due_at)}`, data: { task: String(t._id) } });
  return ids.length;
}
const remove = wrap(async (req, res) => {
  const t = await loadTask(req, res); if (!t) return;
  if (!(req.user.role === 'admin' || String(t.created_by) === String(req.user._id))) return res.status(403).json({ message: "Faqat bergan kishi o'chiradi" });
  await TaskSub.deleteMany({ task: t._id }); await t.deleteOne();
  res.status(200).json({ ok: true });
});

/* ---------- shablonlar ---------- */
const templates = wrap(async (req, res) => res.status(200).json({ templates: (await TaskTemplate.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(30).lean()).map((x) => ({ id: String(x._id), title: x.title, description: x.description, kind: x.kind })) }));
const templateDel = wrap(async (req, res) => { if (isId(req.params.tid)) await TaskTemplate.deleteOne({ _id: req.params.tid, owner: req.user._id }); res.status(200).json({ ok: true }); });

/* ---------- rahbar: ustozlar kesimida ---------- */
const stats = wrap(async (req, res) => {
  const since = new Date(Date.now() - 30 * 864e5);
  const tasks = await Task.find({ createdAt: { $gte: since } }).select('created_by created_by_name group_name targets kind course_day due_at').lean();
  const by = new Map();
  for (const t of tasks) {
    const st = await audience(t); await autoCheck(t, st);
    const subs = await TaskSub.find({ task: t._id, user: { $in: st.map((s) => s._id) } }).select('status').lean();
    const k = String(t.created_by), o = by.get(k) || { id: k, name: t.created_by_name, tasks: 0, total: 0, done: 0, review: 0, groups: new Set() };
    o.tasks++; o.total += st.length; o.done += subs.filter((s) => s.status !== 'returned').length; o.review += subs.filter((s) => s.status === 'submitted').length; o.groups.add(t.group_name); by.set(k, o);
  }
  res.status(200).json({ teachers: [...by.values()].map((o) => ({ ...o, groups: [...o.groups], pct: o.total ? Math.round((o.done / o.total) * 100) : 0 })).sort((a, b) => b.tasks - a.tasks) });
});

/* ---------- rahbar -> ustoz topshiriqlari ---------- */
const staffList = wrap(async (req, res) => {
  const q = req.user.role === 'admin' ? {} : { assignees: req.user._id };
  const rows = await StaffTask.find({ ...q, due_at: { $gte: new Date(Date.now() - 30 * 864e5) } }).sort({ due_at: 1 }).limit(50).lean();
  const names = new Map((await User.find({ _id: { $in: [...new Set(rows.flatMap((r) => r.assignees.map(String)))] } }).select('full_name').lean()).map((x) => [String(x._id), x.full_name]));
  res.status(200).json({ tasks: rows.map((r) => ({ id: String(r._id), title: r.title, description: r.description, due_at: r.due_at, assignees: r.assignees.map((a) => ({ id: String(a), name: names.get(String(a)) || '', done: r.done.find((d) => String(d.user) === String(a)) || null })), mine_done: !!r.done.find((d) => String(d.user) === String(req.user._id)) })) });
});
const staffCreate = wrap(async (req, res) => {
  const b = req.body || {}, title = String(b.title || '').trim().slice(0, 120), due = new Date(b.due_at);
  if (title.length < 3) return res.status(400).json({ message: 'Topshiriq nomini yozing' });
  if (Number.isNaN(due.getTime())) return res.status(400).json({ message: 'Muddatni tanlang' });
  const as = (await User.find({ _id: { $in: (b.assignees || []).filter(isId) }, role: 'teacher' }).select('_id').lean()).map((x) => x._id);
  if (!as.length) return res.status(400).json({ message: 'Ustozlarni tanlang' });
  const t = await StaffTask.create({ title, description: String(b.description || '').slice(0, 1500), due_at: due, assignees: as, created_by: req.user._id });
  await emit({ type: 'homework', key: `stask:${t._id}`, to: as.map(String), title: `Rahbar topshirig'i: ${title}`, body: `Muddat ${hhmm(due)}`, data: { staff_task: String(t._id) } });
  res.status(201).json({ ok: true, id: String(t._id) });
});
const staffDone = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ message: "ID noto'g'ri" });
  const t = await StaffTask.findOne({ _id: req.params.id, assignees: req.user._id });
  if (!t) return res.status(404).json({ message: 'Topilmadi' });
  if (!t.done.find((d) => String(d.user) === String(req.user._id))) t.done.push({ user: req.user._id, name: req.user.full_name, at: new Date(), note: String((req.body || {}).note || '').slice(0, 300) });
  await t.save();
  await emit({ type: 'homework_done', key: `stask:done:${t._id}:${req.user._id}`, to: [String(t.created_by)], title: `${req.user.full_name}: «${t.title}» bajarildi`, body: String((req.body || {}).note || ''), data: { staff_task: String(t._id) } });
  res.status(200).json({ ok: true });
});
const staffDel = wrap(async (req, res) => { if (isId(req.params.id)) await StaffTask.deleteOne({ _id: req.params.id }); res.status(200).json({ ok: true }); });

/** Har 10 daqiqada: muddatga 2 soat qolganda eslatma; muddat o'tganda ota-onaga "topshirmadi" */
async function taskTick(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return { skipped: 'db' };
  let r = 0, s = 0;
  for (const t of await Task.find({ reminded: false, due_at: { $gt: now, $lte: new Date(now.getTime() + 2 * 3600e3) } })) { t.reminded = true; await t.save(); await remindTask(t, 'Muddat yaqin'); r++; }
  for (const t of await Task.find({ settled: false, due_at: { $lte: now } })) {
    t.settled = true; await t.save(); s++;
    const st = await audience(t); await autoCheck(t, st);
    const done = new Set((await TaskSub.find({ task: t._id, status: { $ne: 'returned' } }).select('user').lean()).map((x) => String(x.user)));
    for (const k of st.filter((x) => !done.has(String(x._id)))) await emit({ type: 'homework', key: `task:miss:${t._id}:${k._id}`, student: k, notify: ['parents'], severity: 'warn', title: `${k.full_name}: «${t.title}» topshirilmadi`, body: `Muddat ${hhmm(t.due_at)} edi`, data: { task: String(t._id) } });
  }
  return { reminded: r, settled: s };
}

module.exports = { list, create, detail, subOne, audio, submit, grade, remind, remove, templates, templateDel, stats, staffList, staffCreate, staffDone, staffDel, taskTick };
