/**
 * Bildirishnomalar markazi.
 *  GET  /api/events?before=<iso>&severity=warn|critical&type=..&student=..&group=..&unread=1  -> { events, unread }
 *  GET  /api/events/count -> { unread, critical }
 *  POST /api/events/read { ids?:[...], all?:true }
 * Rahbar (admin) hamma voqealarni ko'radi; boshqalar faqat o'zlariga tegishlisini.
 */
const Event = require('../models/Event');
const { runRules } = require('../lib/eventRules');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('events xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const scope = (req) => (req.user.role === 'admin' ? { twin: { $ne: true } } : { to: req.user._id });

function shape(e, me) {
  return { id: String(e._id), type: e.type, severity: e.severity, title: e.title, body: e.body, student_id: e.student ? String(e.student) : null, student_name: e.student_name, group: e.group, actor_name: e.actor_name, data: e.data, created_at: e.updatedAt || e.createdAt, read: (e.read_by || []).some((x) => String(x) === String(me)) };
}

const list = wrap(async (req, res) => {
  if (process.env.EVENT_RULES_ON_READ !== '0') runRules().catch((e) => console.error('qoidalar:', e.message)); // fon rejimida, javobni kutdirmaydi
  const q = { ...scope(req) };
  if (['info', 'warn', 'critical'].includes(req.query.severity)) q.severity = req.query.severity === 'warn' ? { $in: ['warn', 'critical'] } : req.query.severity;
  if (typeof req.query.type === 'string' && /^[a-z_]{2,30}$/.test(req.query.type)) q.type = req.query.type;
  if (isId(req.query.student)) q.student = req.query.student;
  if (typeof req.query.group === 'string' && req.query.group.length <= 40) q.group = req.query.group;
  if (req.query.unread === '1') q.read_by = { $ne: req.user._id };
  if (req.query.before && !isNaN(new Date(req.query.before))) q.updatedAt = { $lt: new Date(req.query.before) };
  const rows = await Event.find(q).sort({ updatedAt: -1 }).limit(Math.min(100, Number(req.query.limit) || 40)).lean();
  const unread = await Event.countDocuments({ ...scope(req), read_by: { $ne: req.user._id } });
  res.status(200).json({ events: rows.map((e) => shape(e, req.user._id)), unread });
});

const count = wrap(async (req, res) => {
  const base = { ...scope(req), read_by: { $ne: req.user._id } };
  const [unread, critical] = await Promise.all([Event.countDocuments(base), Event.countDocuments({ ...base, severity: 'critical' })]);
  res.status(200).json({ unread, critical });
});

const markRead = wrap(async (req, res) => {
  const b = req.body || {};
  const q = { ...scope(req) };
  if (!b.all) {
    const ids = Array.isArray(b.ids) ? b.ids.filter(isId).slice(0, 200) : [];
    if (!ids.length) return res.status(400).json({ message: "Ro'yxat bo'sh" });
    q._id = { $in: ids };
  }
  const r = await Event.updateMany(q, { $addToSet: { read_by: req.user._id } }, { timestamps: false });
  res.status(200).json({ ok: true, updated: r.modifiedCount });
});

module.exports = { list, count, markRead };
