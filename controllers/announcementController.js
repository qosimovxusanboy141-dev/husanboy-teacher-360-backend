/**
 * E'lonlar.
 *  O'quvchi/ota-ona: GET /api/ann/feed · POST /api/ann/:id/view · POST /api/ann/:id/rsvp {going}
 *  Ustoz/rahbar:     GET /api/ann/manage · POST /api/ann · PATCH /api/ann/:id · POST /api/ann/:id/stop · DELETE /api/ann/:id
 *  Rahbar:           POST /api/ann/:id/approve · POST /api/ann/:id/reject
 */
const Announcement = require('../models/Announcement');
const User = require('../models/User');
const G = require('../lib/groups');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { console.error('ann xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const AUTO_MS = 30 * 60 * 1000;
const MAX_DAYS = 90;
const KINDS = ['event', 'exam', 'holiday', 'important', 'news'];
const AUD = ['students', 'parents', 'both'];
const IMG_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

/** Hozirgi holat: pending | scheduled | live | expired | rejected | stopped */
function effective(a, now = new Date()) {
  if (a.status === 'rejected' || a.status === 'stopped') return a.status;
  const published = a.status === 'approved' || (a.status === 'pending' && a.auto_at && now >= new Date(a.auto_at));
  if (!published) return 'pending';
  if (now > new Date(a.ends_at)) return 'expired';
  if (now < new Date(a.starts_at)) return 'scheduled';
  return 'live';
}

function validate(b, { partial = false } = {}) {
  const out = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('title')) { const t = String(b.title || '').trim(); if (!t || t.length > 60) return { err: 'Sarlavha 1–60 belgi bo\'lsin' }; out.title = t; }
  if (!partial || has('body')) { const t = String(b.body || '').trim(); if (t.length > 1500) return { err: 'Matn 1500 belgidan oshmasin' }; out.body = t; }
  if (!partial || has('kind')) { const k = b.kind || 'news'; if (!KINDS.includes(k)) return { err: "E'lon turi noto'g'ri" }; out.kind = k; }
  if (!partial || has('audience')) { const a = b.audience || 'both'; if (!AUD.includes(a)) return { err: "Kimga noto'g'ri" }; out.audience = a; }
  if (!partial || has('image')) { const im = String(b.image || ''); if (im && (im.length > 350000 || !IMG_RE.test(im))) return { err: 'Rasm juda katta yoki formati noto\'g\'ri' }; out.image = im; }
  if (!partial || has('link')) {
    const l = String(b.link || '').trim();
    if (l) { let u; try { u = new URL(l); } catch (e) { return { err: "Havola noto'g'ri" }; } if (u.protocol !== 'https:' || l.length > 300) return { err: "Faqat https:// bilan boshlanadigan havola" }; }
    out.link = l; out.link_label = String(b.link_label || '').trim().slice(0, 30);
  }
  if (!partial || has('groups')) { if (b.groups !== undefined && !Array.isArray(b.groups)) return { err: "Guruhlar ro'yxati noto'g'ri" }; out.groups = [...new Set((b.groups || []).map(String).filter(Boolean))].slice(0, 50); }
  if (!partial || has('pinned')) out.pinned = !!b.pinned;
  if (!partial || has('rsvp')) out.rsvp = !!b.rsvp;
  if (!partial || has('starts_at') || has('ends_at')) {
    const s = b.starts_at ? new Date(b.starts_at) : new Date();
    const e = b.ends_at ? new Date(b.ends_at) : new Date(s.getTime() + 7 * 864e5);
    if (isNaN(s) || isNaN(e)) return { err: "Sana noto'g'ri" };
    if (e <= s) return { err: 'Tugash sanasi boshlanishdan keyin bo\'lsin' };
    if (e - s > MAX_DAYS * 864e5) return { err: `E'lon ko'pi bilan ${MAX_DAYS} kun turadi` };
    if (e < new Date()) return { err: "Tugash sanasi o'tib ketgan" };
    out.starts_at = s; out.ends_at = e;
  }
  return { out };
}

/** Ustoz faqat o'z guruhlariga; bo'sh ro'yxat = barcha o'z guruhlari */
async function fixGroups(user, groups) {
  if (user.role === 'admin') { for (const g of groups) if (!(await G.isValidGroup(g))) return { err: `Guruh topilmadi: ${g}` }; return { groups }; }
  const mine = (user.teacher_groups || []).map(String);
  if (!mine.length) return { err: 'Sizga guruh biriktirilmagan' };
  if (!groups.length) return { groups: mine };
  if (groups.some((g) => !mine.includes(g))) return { err: "Faqat o'z guruhlaringizga e'lon bera olasiz" };
  return { groups };
}

const canEdit = (user, a) => user.role === 'admin' || String(a.author) === String(user._id);

function forStaff(a, now) {
  return {
    id: String(a._id), title: a.title, body: a.body, kind: a.kind, image: a.image, audience: a.audience, groups: a.groups,
    starts_at: a.starts_at, ends_at: a.ends_at, link: a.link, link_label: a.link_label, pinned: a.pinned, rsvp: a.rsvp,
    author_name: a.author_name, author_role: a.author_role, mine: false, created_at: a.createdAt,
    status: a.status, state: effective(a, now), auto_at: a.auto_at, views: (a.views || []).length, going: (a.going || []).length,
  };
}

const create = wrap(async (req, res) => {
  const v = validate(req.body || {}); if (v.err) return res.status(400).json({ message: v.err });
  const g = await fixGroups(req.user, v.out.groups); if (g.err) return res.status(g.err.startsWith('Guruh topilmadi') ? 400 : 403).json({ message: g.err });
  const isAdmin = req.user.role === 'admin';
  const a = await Announcement.create({
    ...v.out, groups: g.groups, author: req.user._id, author_role: isAdmin ? 'admin' : 'teacher', author_name: req.user.full_name || '',
    status: isAdmin ? 'approved' : 'pending', auto_at: isAdmin ? null : new Date(Date.now() + AUTO_MS),
    decided_by: isAdmin ? req.user._id : null, decided_at: isAdmin ? new Date() : null,
    pinned: isAdmin ? v.out.pinned : false,
  });
  res.status(201).json({ announcement: { ...forStaff(a, new Date()), mine: true } });
});

const update = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: "E'lon topilmadi" });
  const a = await Announcement.findById(req.params.id);
  if (!a || !canEdit(req.user, a)) return res.status(404).json({ message: "E'lon topilmadi" });
  const v = validate(req.body || {}, { partial: true }); if (v.err) return res.status(400).json({ message: v.err });
  if (v.out.groups) { const g = await fixGroups(req.user, v.out.groups); if (g.err) return res.status(g.err.startsWith('Guruh topilmadi') ? 400 : 403).json({ message: g.err }); v.out.groups = g.groups; }
  if (req.user.role !== 'admin') delete v.out.pinned;
  Object.assign(a, v.out);
  // Ustoz tahrirlasa: qaytadan rahbar ko'rib chiqadi (yana 30 daqiqa)
  if (req.user.role !== 'admin' && a.status !== 'stopped') { a.status = 'pending'; a.auto_at = new Date(Date.now() + AUTO_MS); a.decided_by = null; a.decided_at = null; }
  await a.save();
  res.status(200).json({ announcement: { ...forStaff(a, new Date()), mine: String(a.author) === String(req.user._id) } });
});

const decide = (status) => wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: "E'lon topilmadi" });
  const a = await Announcement.findById(req.params.id);
  if (!a) return res.status(404).json({ message: "E'lon topilmadi" });
  a.status = status; a.decided_by = req.user._id; a.decided_at = new Date();
  await a.save();
  res.status(200).json({ announcement: forStaff(a, new Date()) });
});

const stop = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: "E'lon topilmadi" });
  const a = await Announcement.findById(req.params.id);
  if (!a || !canEdit(req.user, a)) return res.status(404).json({ message: "E'lon topilmadi" });
  a.status = 'stopped'; await a.save();
  res.status(200).json({ announcement: forStaff(a, new Date()) });
});

const remove = wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ message: "E'lon topilmadi" });
  const a = await Announcement.findById(req.params.id);
  if (!a || !canEdit(req.user, a)) return res.status(404).json({ message: "E'lon topilmadi" });
  await a.deleteOne();
  res.status(200).json({ ok: true });
});

const manage = wrap(async (req, res) => {
  const q = req.user.role === 'admin' ? {} : { author: req.user._id };
  const list = await Announcement.find(q).sort({ createdAt: -1 }).limit(100).lean();
  const now = new Date();
  res.status(200).json({ announcements: list.map((a) => ({ ...forStaff(a, now), mine: String(a.author) === String(req.user._id) })) });
});

/** O'quvchi/ota-ona ko'radigan e'lonlar */
async function visibleQuery(user) {
  const now = new Date();
  let groups = []; let aud;
  if (user.role === 'student') { groups = user.group_name ? [user.group_name] : []; aud = ['students', 'both']; }
  else if (user.role === 'parent') {
    const kids = await User.find({ _id: { $in: user.children || [] } }).select('group_name').lean();
    groups = [...new Set(kids.map((k) => k.group_name).filter(Boolean))]; aud = ['parents', 'both'];
  } else return null;
  return {
    audience: { $in: aud },
    starts_at: { $lte: now }, ends_at: { $gte: now },
    $and: [
      { $or: [{ status: 'approved' }, { status: 'pending', auto_at: { $lte: now } }] },
      { $or: [{ groups: { $size: 0 } }, { groups: { $in: groups } }] },
    ],
  };
}

/** Yangiliklar: e'lon qilingan barcha xabarlar arxivi (90 kun), muhrlanganlari tepada. Hamma rollar uchun. */
const news = wrap(async (req, res) => {
  const now = new Date(), u = req.user;
  let q;
  if (u.role === 'student' || u.role === 'parent') { q = await visibleQuery(u); delete q.ends_at; }
  else {
    q = { $and: [{ $or: [{ status: 'approved' }, { status: 'pending', auto_at: { $lte: now } }] }] };
    if (u.role === 'teacher') q.$and.push({ $or: [{ groups: { $size: 0 } }, { groups: { $in: (u.teacher_groups || []).map(String) } }] });
  }
  q.starts_at = { $lte: now, $gte: new Date(now.getTime() - MAX_DAYS * 864e5) };
  const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
  const pinned = before ? [] : await Announcement.find({ ...q, pinned: true, ends_at: { $gte: now } }).sort({ starts_at: -1 }).limit(5).lean();
  const rest = await Announcement.find({ ...q, _id: { $nin: pinned.map((a) => a._id) }, ...(before ? { starts_at: { $lt: before, $gte: q.starts_at.$gte } } : {}) }).sort({ starts_at: -1 }).limit(20).lean();
  const me = String(u._id);
  const out = (a, pin) => ({ id: String(a._id), title: a.title, body: a.body, kind: a.kind, image: a.image, starts_at: a.starts_at, ends_at: a.ends_at, link: a.link, link_label: a.link_label, pinned: pin, author_name: a.author_name, author_role: a.author_role, seen: (a.views || []).some((x) => String(x) === me) });
  res.status(200).json({ items: [...pinned.map((a) => out(a, true)), ...rest.map((a) => out(a, false))], more: rest.length >= 20 ? rest[rest.length - 1].starts_at : null });
});

const feed = wrap(async (req, res) => {
  const q = await visibleQuery(req.user);
  if (!q) return res.status(403).json({ message: "Bu bo'lim o'quvchi va ota-ona uchun" });
  const list = await Announcement.find(q).sort({ pinned: -1, starts_at: -1 }).limit(10).lean();
  const me = String(req.user._id);
  res.status(200).json({ announcements: list.map((a) => ({
    id: String(a._id), title: a.title, body: a.body, kind: a.kind, image: a.image, starts_at: a.starts_at, ends_at: a.ends_at,
    link: a.link, link_label: a.link_label, pinned: a.pinned, rsvp: a.rsvp, author_name: a.author_name,
    seen: (a.views || []).some((x) => String(x) === me), i_going: (a.going || []).some((x) => String(x) === me), going: a.rsvp ? (a.going || []).length : undefined,
  })) });
});

async function findVisible(req) {
  if (!isId(req.params.id)) return null;
  const q = await visibleQuery(req.user); if (!q) return null;
  return Announcement.findOne({ _id: req.params.id, ...q }).select('_id rsvp').lean();
}

const view = wrap(async (req, res) => {
  const a = await findVisible(req); if (!a) return res.status(404).json({ message: "E'lon topilmadi" });
  await Announcement.updateOne({ _id: a._id }, { $addToSet: { views: req.user._id } });
  res.status(200).json({ ok: true });
});

const rsvp = wrap(async (req, res) => {
  const a = await findVisible(req); if (!a) return res.status(404).json({ message: "E'lon topilmadi" });
  if (!a.rsvp) return res.status(400).json({ message: "Bu e'londa qatnashish belgisi yo'q" });
  const going = !!(req.body && req.body.going);
  await Announcement.updateOne({ _id: a._id }, going ? { $addToSet: { going: req.user._id, views: req.user._id } } : { $pull: { going: req.user._id } });
  const n = await Announcement.findById(a._id).select('going').lean();
  res.status(200).json({ going: (n.going || []).length, i_going: going });
});

module.exports = { news, create, update, approve: decide('approved'), reject: decide('rejected'), stop, remove, manage, feed, view, rsvp, effective };
