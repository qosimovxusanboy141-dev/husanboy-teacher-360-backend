const mongoose = require('mongoose');
const User = require('../models/User');
const Post = require('../models/Post');
const { candidates } = require('../lib/feed');
const { publicName } = require('../lib/publicName');
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error('feed xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); });
const REACT = ['clap', 'fire', 'star', 'heart'];
const view = (p, me) => {
  const counts = Object.fromEntries(REACT.map((r) => [r, 0]));
  let mine = null;
  for (const x of p.reactions || []) { if (counts[x.r] != null) counts[x.r]++; if (String(x.u) === String(me)) mine = x.r; }
  return { id: String(p._id), key: p.key, user_id: String(p.user), name: p.user_name, group: p.group_name, track: p.track, kind: p.kind, title: p.title, sub: p.sub, value: p.value, unit: p.unit, level: p.level, at: p.at, stats: (p.stats || []).slice(0, 5), created: p.createdAt, counts, mine, hidden: !!p.hidden };
};

/** Lenta: hamma rollar ko'radi (yashirilgan va ota-ona o'chirganlar ko'rinmaydi) */
const list = wrap(async (req, res) => {
  const q = { hidden: { $ne: true } };
  if (req.query.before && !Number.isNaN(Date.parse(req.query.before))) q.createdAt = { $lt: new Date(req.query.before) };
  if (req.query.mine === '1' && req.user.role === 'student') { q.user = req.user._id; delete q.hidden; }
  const rows = await Post.find(q).sort({ createdAt: -1 }).limit(40).lean();
  const off = new Set((await User.find({ _id: { $in: [...new Set(rows.map((r) => String(r.user)))] }, $or: [{ share_off: true }, { status: { $in: ['blocked', 'archived'] } }] }).select('_id').lean()).map((u) => String(u._id)));
  const items = rows.filter((r) => req.query.mine === '1' || !off.has(String(r.user))).slice(0, 20);
  res.status(200).json({ items: items.map((p) => view(p, req.user._id)), more: rows.length >= 20 ? items[items.length - 1]?.createdAt : null });
});

/** O'quvchi: ulashsa bo'ladigan natijalar */
const mineCandidates = wrap(async (req, res) => {
  const c = await candidates(req.user);
  const shared = new Set((await Post.find({ user: req.user._id, key: { $in: c.map((x) => x.key) } }).select('key').lean()).map((p) => p.key));
  res.status(200).json({ share_off: !!req.user.share_off, items: c.map((x) => ({ ...x, shared: shared.has(x.key) })) });
});

const share = wrap(async (req, res) => {
  if (req.user.share_off) return res.status(403).json({ message: "Ota-onang ulashishni o'chirgan" });
  const key = String((req.body || {}).key || '');
  const c = (await candidates(req.user)).find((x) => x.key === key);
  if (!c) return res.status(404).json({ message: 'Bu natija topilmadi yoki muddati o\'tgan' });
  const day = new Date(Date.now() - 864e5);
  if ((await Post.countDocuments({ user: req.user._id, createdAt: { $gte: day } })) >= 5) return res.status(429).json({ message: 'Bir kunda 5 tagacha ulashish mumkin' });
  try {
    const p = await Post.create({ ...c, user: req.user._id, user_name: publicName(req.user.full_name), group_name: req.user.group_name || '' });
    res.status(201).json({ item: view(p.toObject(), req.user._id) });
  } catch (e) { if (e && e.code === 11000) return res.status(409).json({ message: 'Allaqachon ulashilgan' }); throw e; }
});

const react = wrap(async (req, res) => {
  const r = String((req.body || {}).r || '');
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "ID noto'g'ri" });
  if (r && !REACT.includes(r)) return res.status(400).json({ message: "Reaksiya noto'g'ri" });
  const p = await Post.findOne({ _id: req.params.id, hidden: { $ne: true } });
  if (!p) return res.status(404).json({ message: 'Topilmadi' });
  const me = String(req.user._id), cur = p.reactions.find((x) => String(x.u) === me);
  p.reactions = p.reactions.filter((x) => String(x.u) !== me);
  if (r && (!cur || cur.r !== r)) p.reactions.push({ u: req.user._id, r });
  await p.save();
  res.status(200).json({ item: view(p.toObject(), req.user._id) });
});

/** Rahbar yashiradi / qaytaradi; o'quvchi o'zinikini o'chiradi */
const hide = wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "ID noto'g'ri" });
  const hidden = (req.body || {}).hidden !== false;
  const r = await Post.updateOne({ _id: req.params.id }, { $set: { hidden, hidden_by: hidden ? req.user._id : null } });
  if (!r.matchedCount) return res.status(404).json({ message: 'Topilmadi' });
  res.status(200).json({ ok: true });
});
const remove = wrap(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "ID noto'g'ri" });
  const r = await Post.deleteOne({ _id: req.params.id, user: req.user._id });
  if (!r.deletedCount) return res.status(404).json({ message: 'Topilmadi' });
  res.status(200).json({ ok: true });
});

module.exports = { list, mineCandidates, share, react, hide, remove, REACT };
