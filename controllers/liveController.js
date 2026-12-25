/**
 * Onlayn bo'lim: jonli dars, ota-onalar majlisi, shaxsiy suhbat.
 * Media (video/ovoz) Cloudflare Realtime SFU orqali; bu yerda: ruxsatlar, xona holati (signaling), davomat, sifat va trafik nazorati.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const P = require('../lib/pause');
const LiveRoom = require('../models/LiveRoom');
const LiveMeter = require('../models/LiveMeter');
const Attendance = require('../models/Attendance');
const cf = require('../lib/cfRealtime');
const D = require('../lib/dayStatus');
const { emit } = require('../lib/events');

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { if (e.status) return res.status(e.status).json({ message: e.message }); console.error('live xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); });
const isId = (x) => mongoose.isValidObjectId(x);
const HOSTS = ['admin', 'teacher', 'administrator'];
const KIND_UZ = { lesson: 'Jonli dars', meeting: 'Ota-onalar majlisi', private: 'Shaxsiy suhbat' };
const QUALITIES = ['auto', 'audio', '360', '480', '720', '1080'];
const QRANK = { audio: 0, 360: 1, 480: 2, 720: 3, 1080: 4 };
const MBPS = { audio: 0.05, 360: 0.4, 480: 0.8, 720: 1.5, 1080: 3.0 };
const ONLINE_MS = 20000;
const month = () => D.tashkentNow().date.slice(0, 7);
const hhmm = (d) => new Date(new Date(d).getTime() + 5 * 3600e3).toISOString().slice(11, 16);
const ddmm = (d) => { const s = new Date(new Date(d).getTime() + 5 * 3600e3).toISOString(); return `${s.slice(8, 10)}.${s.slice(5, 7)}`; };

/* ---------- trafik va sifat chegarasi ---------- */
async function meter() {
  const [cfg, m] = await Promise.all([LiveMeter.findOne({ key: 'cfg' }).lean(), LiveMeter.findOne({ key: month() }).lean()]);
  const cap = (cfg && cfg.cap_gb) || 1000, warn = (cfg && cfg.warn_pct) || 80;
  const used = m ? (m.bytes > 0 ? m.bytes : m.est) : 0;
  const pct = Math.round((used / (cap * 1e9)) * 1000) / 10;
  const level = pct >= 100 ? 'limit' : pct >= warn ? 'warn' : 'ok';
  return { month: month(), used_gb: Math.round(used / 1e7) / 100, cap_gb: cap, warn_pct: warn, pct, level, real: !!(m && m.bytes > 0), ceiling: level === 'limit' ? 'audio' : level === 'warn' ? '480' : '1080' };
}
const minQ = (a, b) => (QRANK[a] <= QRANK[b] ? a : b);

/* ---------- kim nima qila oladi ---------- */
async function childrenOf(parent) { return User.find({ _id: { $in: parent.children || [] }, role: 'student' }).select('group_name program cam_ok full_name').lean(); }
async function access(user, room) {
  const id = String(user._id);
  if (String(room.host) === id) return 'host';
  if (user.role === 'admin') return 'observer';
  if (user.role === 'teacher' && room.kind !== 'private' && (user.teacher_groups || []).includes(room.group_name)) return 'cohost';
  if (user.role === 'student' && room.kind === 'lesson' && user.group_name === room.group_name) return 'member';
  if (user.role === 'parent') {
    if (room.kind === 'private') return String(room.parent) === id ? 'member' : null;
    if (room.kind === 'meeting') { const kids = await childrenOf(user); return kids.some((k) => k.group_name === room.group_name) ? 'member' : null; }
  }
  return null;
}
function camAllowed(user) { return user.role !== 'student' || user.program !== 'kids' || !!user.cam_ok; }
async function myRights(user, room, acc) {
  const m = await meter();
  const host = acc === 'host' || acc === 'cohost' || acc === 'observer';
  const sendMax = minQ(host ? '1080' : '480', m.ceiling);
  return { access: acc, is_host: acc === 'host' || acc === 'cohost', can_moderate: acc === 'host' || acc === 'cohost' || acc === 'observer', can_cam: camAllowed(user) && m.ceiling !== 'audio', send_max: sendMax, recv_max: m.ceiling, speak_default: host || room.kind !== 'lesson', ...(user.owner ? { level: m.level } : {}) };
}

/* ---------- ro'yxat ---------- */
function roomView(r, me, extra = {}) {
  const now = Date.now();
  const online = (r.participants || []).filter((p) => !p.kicked && p.last_seen && now - new Date(p.last_seen).getTime() < ONLINE_MS);
  return { id: String(r._id), kind: r.kind, kind_uz: KIND_UZ[r.kind], title: r.title || KIND_UZ[r.kind], group: r.group_name, host_name: r.host_name, host_role: r.host_role, starts_at: r.starts_at, minutes: r.minutes, status: r.status, started_at: r.started_at, ended_at: r.ended_at, online: online.length, mine: String(r.host) === String(me._id), ...extra };
}
async function visibleQuery(user) {
  const since = new Date(Date.now() - 7 * 864e5);
  const base = { $or: [{ status: { $in: ['scheduled', 'live'] } }, { starts_at: { $gte: since } }] };
  if (user.role === 'admin') return base;
  const or = [{ host: user._id }];
  if (user.role === 'teacher') or.push({ kind: { $in: ['lesson', 'meeting'] }, group_name: { $in: user.teacher_groups || [] } });
  if (user.role === 'student') or.push({ kind: 'lesson', group_name: user.group_name || '__yoq__' });
  if (user.role === 'parent') { const kids = await childrenOf(user); or.push({ kind: 'meeting', group_name: { $in: kids.map((k) => k.group_name).filter(Boolean) } }, { kind: 'private', parent: user._id }); }
  return { $and: [base, { $or: or }] };
}
const list = wrap(async (req, res) => {
  const rows = await LiveRoom.find(await visibleQuery(req.user)).sort({ starts_at: 1 }).limit(60).lean();
  const ord = { live: 0, scheduled: 1, ended: 2, canceled: 3 };
  rows.sort((a, b) => ord[a.status] - ord[b.status] || (a.status === 'ended' ? new Date(b.starts_at) - new Date(a.starts_at) : new Date(a.starts_at) - new Date(b.starts_at)));
  const m = await meter();
  res.status(200).json({ rooms: rows.map((r) => roomView(r, req.user)), can_create: HOSTS.includes(req.user.role), meter: req.user.owner ? m : null, kinds: req.user.role === 'administrator' ? ['meeting', 'private'] : HOSTS.includes(req.user.role) ? ['lesson', 'meeting', 'private'] : [] });
});

/* ---------- yaratish ---------- */
async function audienceIds(room) {
  if (room.kind === 'lesson') return (await User.find({ role: 'student', group_name: room.group_name, status: P.ACTIVE }).select('_id').lean()).map((u) => u._id);
  if (room.kind === 'meeting') { const st = await User.find({ role: 'student', group_name: room.group_name, status: P.NOT_PAUSED }).select('_id').lean(); return (await User.find({ role: 'parent', children: { $in: st.map((s) => s._id) } }).select('_id').lean()).map((u) => u._id); }
  return room.parent ? [room.parent] : [];
}
async function notifyRoom(room, title, body, key) {
  const to = (await audienceIds(room)).map(String);
  if (room.kind === 'lesson') { // dars haqida ota-onaga ham
    const par = await User.find({ role: 'parent', children: { $in: to } }).select('_id').lean(); par.forEach((p) => to.push(String(p._id)));
  }
  if (to.length) await emit({ type: 'live', key, to, title, body, data: { room: String(room._id), kind: room.kind } });
}
const create = wrap(async (req, res) => {
  const u = req.user, b = req.body || {};
  const kind = String(b.kind || '');
  if (!['lesson', 'meeting', 'private'].includes(kind)) return res.status(400).json({ message: 'Turini tanlang' });
  if (u.role === 'administrator' && kind === 'lesson') return res.status(403).json({ message: 'Administrator dars ochmaydi' });
  const doc = { kind, host: u._id, host_role: u.role, host_name: u.full_name, title: String(b.title || '').trim().replace(/\s+/g, ' ').slice(0, 80), minutes: Math.max(10, Math.min(240, Number(b.minutes) || 60)) };
  if (kind === 'private') {
    if (!isId(b.parent_id)) return res.status(400).json({ message: 'Ota-onani tanlang' });
    const p = await User.findOne({ _id: b.parent_id, role: 'parent' }).select('children full_name').lean();
    if (!p) return res.status(404).json({ message: 'Ota-ona topilmadi' });
    const kids = await User.find({ _id: { $in: p.children || [] } }).select('group_name full_name').lean();
    if (u.role === 'teacher' && !kids.some((k) => (u.teacher_groups || []).includes(k.group_name))) return res.status(403).json({ message: "Bu ota-onaning farzandi sizning guruhingizda emas" });
    doc.parent = p._id; doc.student = isId(b.student_id) && kids.some((k) => String(k._id) === String(b.student_id)) ? b.student_id : (kids[0] && kids[0]._id) || null;
    if (!doc.title) doc.title = `${p.full_name} bilan suhbat`;
  } else {
    const g = String(b.group || '').trim();
    if (!g) return res.status(400).json({ message: 'Guruhni tanlang' });
    if (u.role === 'teacher' && !(u.teacher_groups || []).includes(g)) return res.status(403).json({ message: 'Bu guruh sizniki emas' });
    doc.group_name = g;
  }
  const now = new Date(), startNow = !b.starts_at;
  doc.starts_at = startNow ? now : new Date(b.starts_at);
  if (Number.isNaN(doc.starts_at.getTime())) return res.status(400).json({ message: "Vaqt noto'g'ri" });
  if (!startNow && (doc.starts_at < new Date(now.getTime() - 5 * 60e3) || doc.starts_at > new Date(now.getTime() + 60 * 864e5))) return res.status(400).json({ message: 'Vaqt 60 kun ichida bo\'lsin' });
  if (startNow) { doc.status = 'live'; doc.started_at = now; doc.reminded = true; }
  const room = await LiveRoom.create(doc);
  const what = KIND_UZ[kind];
  if (startNow) await notifyRoom(room, `${what} boshlandi`, `${room.title || what}${room.group_name ? ` · ${room.group_name}` : ''}. Ilovadagi «Onlayn» bo'limidan kiring.`, `live:start:${room._id}`);
  else await notifyRoom(room, `${what}: ${ddmm(room.starts_at)} soat ${hhmm(room.starts_at)}`, `${room.title || what}${room.group_name ? ` · ${room.group_name}` : ''}. ${u.full_name}`, `live:plan:${room._id}`);
  res.status(201).json({ room: roomView(room.toObject(), u) });
});

async function loadRoom(req, res) {
  if (!isId(req.params.id)) { res.status(400).json({ message: "ID noto'g'ri" }); return null; }
  const room = await LiveRoom.findById(req.params.id);
  if (!room) { res.status(404).json({ message: 'Topilmadi' }); return null; }
  const acc = await access(req.user, room);
  if (!acc) { res.status(403).json({ message: "Ruxsat yo'q" }); return null; }
  return { room, acc };
}
const isMod = (acc) => acc === 'host' || acc === 'cohost' || acc === 'observer';

const start = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  if (x.acc !== 'host' && x.acc !== 'observer') return res.status(403).json({ message: 'Faqat ochgan kishi boshlaydi' });
  if (x.room.status !== 'scheduled') return res.status(400).json({ message: 'Allaqachon boshlangan yoki tugagan' });
  x.room.status = 'live'; x.room.started_at = new Date(); await x.room.save();
  await notifyRoom(x.room, `${KIND_UZ[x.room.kind]} boshlandi`, `${x.room.title}${x.room.group_name ? ` · ${x.room.group_name}` : ''}. Ilovadagi «Onlayn» bo'limidan kiring.`, `live:start:${x.room._id}`);
  res.status(200).json({ room: roomView(x.room.toObject(), req.user) });
});

async function settleAttendance(room) {
  if (room.kind !== 'lesson') return 0;
  const date = D.tashkentNow(room.started_at || room.starts_at).date;
  let n = 0;
  for (const p of room.participants) {
    if (p.role !== 'student' || p.total_sec < 60) continue;
    const r = await Attendance.updateOne({ user: p.user, date }, { $setOnInsert: { status: 'present', by: room.host, note: `Onlayn dars (${Math.round(p.total_sec / 60)} daqiqa)` } }, { upsert: true }).catch(() => null);
    if (r && r.upsertedCount) n++;
  }
  return n;
}
async function endRoom(room) {
  if (room.status === 'ended') return;
  room.status = 'ended'; room.ended_at = new Date();
  const live = room.participants.filter((p) => p.tracks.length).map((p) => [{ cf_session: p.cf_session }, p.tracks.map((t) => ({ mid: t.mid }))]);
  for (const p of room.participants) { p.tracks = []; p.cam = false; p.mic = false; }
  await room.save(); live.forEach(([p, t]) => sfuCut(p, t));
  await settleAttendance(room);
}
const end = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  if (!(x.acc === 'host' || x.acc === 'observer')) return res.status(403).json({ message: 'Faqat ochgan kishi yoki rahbar tugatadi' });
  if (x.room.status === 'scheduled') { x.room.status = 'canceled'; await x.room.save(); await notifyRoom(x.room, `${KIND_UZ[x.room.kind]} bekor qilindi`, `${x.room.title} (${ddmm(x.room.starts_at)} ${hhmm(x.room.starts_at)})`, `live:cancel:${x.room._id}`); }
  else await endRoom(x.room);
  res.status(200).json({ ok: true, status: x.room.status });
});

/* ---------- xonaga kirish, holat, boshqaruv ---------- */
function partOf(room, user) { return room.participants.find((p) => String(p.user) === String(user._id)); }
/** Bitta ishtirokchini atomar yozish: 30 kishi bir vaqtda yozsa ham birortasining o'zgarishi yo'qolmaydi */
const setPart = (room, user, set, more = {}) => LiveRoom.findOneAndUpdate({ _id: room._id, 'participants.user': user }, { ...more, $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`participants.$.${k}`, v])) }, { returnDocument: 'after' });
/** Ovoz yoki kamerani Cloudflare'ning o'zida uzish: ruxsat olib qo'yilsa, telefon to'xtatmasa ham boshqalarga bormaydi */
function sfuCut(p, tracks) {
  const mids = tracks.map((t) => t.mid).filter(Boolean).map((mid) => ({ mid }));
  if (p.cf_session && mids.length && cf.ready()) cf.tracksClose(p.cf_session, { tracks: mids, force: true }).catch((e) => console.error('live uzish:', e.message));
}
async function cut(room, p, kinds) {
  const out = p.tracks.filter((t) => kinds.includes(t.kind)); if (!out.length) return;
  await LiveRoom.updateOne({ _id: room._id, 'participants.user': p.user }, { $pull: { 'participants.$.tracks': { name: { $in: out.map((t) => t.name) } } } });
  sfuCut(p, out);
}
const join = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  const { acc } = x, u = req.user; let { room } = x;
  if (room.status !== 'live') return res.status(400).json({ message: room.status === 'scheduled' ? `${hhmm(room.starts_at)} da boshlanadi` : 'Tugagan' });
  let p = partOf(room, u);
  if (p && p.kicked) return res.status(403).json({ message: 'Siz bu uchrashuvdan chiqarilgansiz' });
  const rights = await myRights(u, room, acc), now = new Date();
  if (!p) {
    await LiveRoom.updateOne({ _id: room._id, 'participants.user': { $ne: u._id } }, { $push: { participants: { user: u._id, role: acc === 'observer' ? 'observer' : u.role, name: u.full_name, first_join: now, last_seen: now, can_speak: rights.speak_default } } });
    room = await LiveRoom.findById(room._id);
  } else room = await setPart(room, u._id, { last_seen: now, tracks: [], cf_session: '', cf_recv: '', cam: false, mic: false });
  p = partOf(room, u);
  res.status(200).json({ room: roomView(room.toObject(), u), me: { ...rights, can_speak: p.can_speak || rights.is_host }, media: { provider: 'cloudflare-sfu', ready: cf.ready() }, qualities: QUALITIES });
});

function stateView(room, u, acc) {
  const now = Date.now();
  const me = partOf(room, u);
  return {
    status: room.status, ends_hint: room.started_at ? new Date(new Date(room.started_at).getTime() + room.minutes * 60e3) : null, muted_all_at: room.muted_all_at,
    me: me ? { can_speak: me.can_speak || acc === 'host' || acc === 'cohost', kicked: me.kicked, hand: me.hand } : null,
    people: room.participants.filter((p) => !p.kicked && p.last_seen && now - new Date(p.last_seen).getTime() < ONLINE_MS).map((p) => ({
      id: String(p.user), name: p.name, role: p.role, host: String(p.user) === String(room.host), cam: p.cam, mic: p.mic, hand: p.hand, can_speak: p.can_speak,
      cf_session: p.cf_session || null, tracks: p.tracks.map((t) => ({ name: t.name, kind: t.kind, ...(t.h ? { h: t.h, layers: t.layers } : {}) })),
    })),
    total: room.participants.length,
  };
}
const state = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  res.status(200).json(stateView(x.room, req.user, x.acc));
});

/** Har 3-5 soniyada: men shu yerdaman (kamera/mikrofon holati, sifat). Vaqt va taxminiy trafik hisoblanadi. */
const ping = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  const { acc } = x, u = req.user, b = req.body || {}; let { room } = x;
  const p = partOf(room, u);
  if (!p || room.status !== 'live') return res.status(200).json(stateView(room, u, acc));
  if (p.kicked) return res.status(403).json({ message: 'Chiqarilgansiz' });
  const now = new Date(), dt = p.last_seen ? (now - p.last_seen) / 1000 : 0;
  const rights = await myRights(u, room, acc), speak = p.can_speak || rights.is_host;
  const lost = [...(rights.can_cam ? [] : ['video']), ...(speak ? [] : ['audio'])].filter((k) => p.tracks.some((t) => t.kind === k));
  if (lost.length) await cut(room, p, lost);
  const quality = QUALITIES.includes(b.quality) ? b.quality : p.quality;
  room = await setPart(room, u._id, { last_seen: now, cam: !!b.cam && rights.can_cam, mic: !!b.mic && speak, quality }, dt > 0 && dt < 30 ? { $inc: { 'participants.$.total_sec': Math.round(dt) } } : {}) || room;
  // taxminiy trafik: men qabul qilayotgan videolar
  if (dt > 0 && dt < 30) {
    const others = room.participants.filter((o) => String(o.user) !== String(u._id) && !o.kicked && o.last_seen && now - new Date(o.last_seen).getTime() < ONLINE_MS);
    const q = quality === 'auto' ? '720' : quality;
    const recv = minQ(q === 'audio' ? 'audio' : q, rights.recv_max);
    let mbps = 0;
    for (const o of others) mbps += o.cam ? (String(o.user) === String(room.host) ? MBPS[recv] : Math.min(MBPS[recv], 0.3)) : (o.mic ? MBPS.audio : 0);
    if (mbps > 0) await LiveMeter.updateOne({ key: month() }, { $inc: { est: Math.round((mbps * 1e6 / 8) * dt) } }, { upsert: true });
  }
  res.status(200).json(stateView(room, u, acc));
});

const leave = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  const p = partOf(x.room, req.user);
  if (p && !p.kicked) {
    const dt = p.last_seen ? (Date.now() - p.last_seen) / 1000 : 0;
    await setPart(x.room, req.user._id, { last_seen: new Date(Date.now() - ONLINE_MS - 1000), cam: false, mic: false, hand: false, tracks: [], cf_session: '', cf_recv: '' }, dt > 0 && dt < 30 ? { $inc: { 'participants.$.total_sec': Math.round(dt) } } : {});
    sfuCut(p, p.tracks);
  }
  res.status(200).json({ ok: true });
});

const hand = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  if (!partOf(x.room, req.user)) return res.status(400).json({ message: 'Avval kiring' });
  res.status(200).json(stateView(await setPart(x.room, req.user._id, { hand: !!(req.body || {}).up }), req.user, x.acc));
});
const moderate = wrap(async (req, res) => {
  const x = await loadRoom(req, res); if (!x) return;
  if (!isMod(x.acc)) return res.status(403).json({ message: "Ruxsat yo'q" });
  const b = req.body || {}, act = String(b.action || ''), { room } = x;
  if (act === 'mute_all') {
    const quiet = room.participants.filter((p) => String(p.user) !== String(room.host) && !['teacher', 'admin', 'observer'].includes(p.role));
    await LiveRoom.updateOne({ _id: room._id }, { $set: { muted_all_at: new Date(), ...(quiet.length ? { 'participants.$[p].mic': false, 'participants.$[p].hand': false, ...(room.kind === 'lesson' ? { 'participants.$[p].can_speak': false } : {}) } : {}) } }, quiet.length ? { arrayFilters: [{ 'p.user': { $in: quiet.map((p) => p.user) } }] } : {});
    for (const p of quiet) await cut(room, p, ['audio']);
  } else {
    const p = room.participants.find((q) => String(q.user) === String(b.user));
    if (!p) return res.status(404).json({ message: 'Ishtirokchi topilmadi' });
    if (String(p.user) === String(room.host)) return res.status(400).json({ message: "Ochgan kishiga qo'llanmaydi" });
    if (act === 'speak') { await setPart(room, p.user, { can_speak: !!b.allow, hand: false, ...(b.allow ? {} : { mic: false }) }); if (!b.allow) await cut(room, p, ['audio']); }
    else if (act === 'cam_off') { await setPart(room, p.user, { cam: false }); await cut(room, p, ['video']); }
    else if (act === 'kick') { await setPart(room, p.user, { kicked: true, cam: false, mic: false, tracks: [] }); sfuCut(p, p.tracks); }
    else return res.status(400).json({ message: "Amal noto'g'ri" });
  }
  res.status(200).json(stateView(await LiveRoom.findById(room._id), req.user, x.acc));
});

/* ---------- media: Cloudflare SFU (kalit faqat serverda) ----------
 * Har kishida ikkita ulanish: cf_session — o'zi yuboradigan (kamera, ovoz), cf_recv — boshqalarnikini oladigan.
 * Bittasi uzilsa ikkinchisi ishlayveradi. Har javobdagi alohida trek xatosi (errorCode) ham tekshiriladi. */
async function mediaPart(req, res) {
  const x = await loadRoom(req, res); if (!x) return null;
  if (x.room.status !== 'live') { res.status(400).json({ message: 'Uchrashuv faol emas' }); return null; }
  const p = partOf(x.room, req.user);
  if (!p || p.kicked) { res.status(403).json({ message: 'Avval kiring' }); return null; }
  return { ...x, p };
}
const RID = /^[fhq]$/, layer = (r) => ({ preferredRid: r, priorityOrdering: r === 'q' ? 'none' : 'asciibetical', ridNotAvailable: 'asciibetical' });
const kindOf = (t) => (String(t.kind || t.trackName).startsWith('a') ? 'audio' : 'video');
const recvId = (p) => p.cf_recv || p.cf_session;
const mediaSession = wrap(async (req, res) => {
  const x = await mediaPart(req, res); if (!x) return;
  const recv = (req.body || {}).kind === 'recv';
  const [s, ice] = await Promise.all([cf.newSession(), cf.iceServers()]);
  await setPart(x.room, req.user._id, recv ? { cf_recv: s.sessionId } : { cf_session: s.sessionId, tracks: [] });
  res.status(200).json({ sessionId: s.sessionId, iceServers: ice });
});
const mediaTracks = wrap(async (req, res) => {
  const x = await mediaPart(req, res); if (!x) return;
  const { room, p } = x, b = req.body || {}, tracks = Array.isArray(b.tracks) ? b.tracks.filter((t) => t && typeof t === 'object') : [];
  const name = (t) => String(t.trackName || '');
  if (!tracks.length || tracks.length > 12 || !tracks.every((t) => /^[\w.-]{1,64}$/.test(name(t)))) return res.status(400).json({ message: "Treklar noto'g'ri" });
  const local = tracks.every((t) => t.location === 'local'), remote = tracks.every((t) => t.location === 'remote');
  if (!local && !remote) return res.status(400).json({ message: "Treklar aralash bo'lmasin" });
  if (local) {
    const rights = await myRights(req.user, room, x.acc);
    if (!p.cf_session || tracks.length > 2) return res.status(400).json({ message: "Treklar noto'g'ri" });
    for (const t of tracks) {
      if (kindOf(t) === 'video' && !rights.can_cam) return res.status(403).json({ message: "Kamera uchun ruxsat yo'q" });
      if (kindOf(t) === 'audio' && !(p.can_speak || rights.is_host)) return res.status(403).json({ message: "Hozir so'z berilmagan" });
    }
    const out = await cf.tracksNew(p.cf_session, { sessionDescription: b.sessionDescription, tracks: tracks.map((t) => ({ location: 'local', mid: String(t.mid), trackName: name(t) })) });
    const bad = new Set([].concat(out.tracks || []).filter((t) => t.errorCode).map((t) => String(t.trackName)));
    const good = tracks.filter((t) => !bad.has(name(t))), kinds = good.map(kindOf), old = p.tracks.filter((t) => kinds.includes(t.kind));
    const keep = p.tracks.filter((t) => !kinds.includes(t.kind)).map((t) => ({ name: t.name, kind: t.kind, mid: t.mid, h: t.h, layers: t.layers }));
    // shu orada qayta ulangan bo'lsa (cf_session almashgan), eski ulanish treklari e'lon qilinmaydi
    if (good.length) await LiveRoom.updateOne({ _id: room._id, participants: { $elemMatch: { user: req.user._id, cf_session: p.cf_session, kicked: { $ne: true } } } }, { $set: { 'participants.$.tracks': [...keep, ...good.map((t) => ({ name: name(t), kind: kindOf(t), mid: String(t.mid), h: kindOf(t) === 'video' ? Math.max(0, Math.min(2160, Math.round(Number(t.h) || 0))) : 0, layers: kindOf(t) === 'video' && /^[fhq]{0,3}$/.test(String(t.layers || '')) ? String(t.layers || '') : '' }))] } });
    if (old.length) sfuCut(p, old);
    return res.status(200).json(out);
  }
  if (!recvId(p)) return res.status(400).json({ message: "Sessiya yo'q" });
  const open = new Set(room.participants.filter((o) => !o.kicked && o.cf_session).flatMap((o) => o.tracks.map((t) => `${o.cf_session} ${t.name}`)));
  const good = tracks.filter((t) => open.has(`${t.sessionId} ${name(t)}`)), gone = tracks.filter((t) => !good.includes(t));
  if (!good.length) return res.status(403).json({ message: 'Bu trek shu xonaniki emas' });
  const out = await cf.tracksNew(recvId(p), { tracks: good.map((t) => ({ location: 'remote', sessionId: String(t.sessionId), trackName: name(t), ...(RID.test(String(t.rid || '')) ? { simulcast: layer(t.rid) } : {}) })) });
  res.status(200).json({ ...out, tracks: [...[].concat(out.tracks || []), ...gone.map((t) => ({ sessionId: t.sessionId, trackName: name(t), errorCode: 'not_found_track_error' }))] }); // endi to'xtatilgani: qolganlariga xalaqit bermaydi
});
/** Ko'rayotgan videoning o'lchamini almashtirish (katta ekran, kichik oyna, sekin internet) */
const mediaUpdate = wrap(async (req, res) => {
  const x = await mediaPart(req, res); if (!x) return;
  const t = [].concat((req.body || {}).tracks || []).filter((q) => q && RID.test(String(q.rid || '')) && /^\w{1,8}$/.test(String(q.mid || ''))).slice(0, 12);
  if (!recvId(x.p) || !t.length) return res.status(400).json({ message: "Treklar noto'g'ri" });
  res.status(200).json(await cf.tracksUpdate(recvId(x.p), { tracks: t.map((q) => ({ mid: String(q.mid), simulcast: layer(q.rid) })) }));
});
const mediaRenegotiate = wrap(async (req, res) => {
  const x = await mediaPart(req, res); if (!x) return;
  if (!recvId(x.p)) return res.status(400).json({ message: "Sessiya yo'q" });
  res.status(200).json(await cf.renegotiate(recvId(x.p), { sessionDescription: (req.body || {}).sessionDescription }));
});
/** names — o'zim yuborayotgan treklarni to'xtatish; mids — men olayotgan (boshqalarniki) treklarni to'xtatish */
const mediaClose = wrap(async (req, res) => {
  const x = await mediaPart(req, res); if (!x) return;
  const b = req.body || {}, names = [].concat(b.names || []).map(String), mids = [].concat(b.mids || []).map(String).filter((m) => /^\w{1,8}$/.test(m)).slice(0, 64);
  if (names.length) { const out = x.p.tracks.filter((t) => names.includes(t.name)); await LiveRoom.updateOne({ _id: x.room._id, 'participants.user': req.user._id }, { $pull: { 'participants.$.tracks': { name: { $in: names } } } }); sfuCut(x.p, out); }
  if (mids.length && recvId(x.p)) await cf.tracksClose(recvId(x.p), { tracks: mids.map((mid) => ({ mid })), force: true });
  res.status(200).json({ ok: true });
});
/** Telefon haqiqiy qabul qilingan baytlarni yuboradi (RTCPeerConnection.getStats). */
const usage = wrap(async (req, res) => {
  const x = await mediaPart(req, res); if (!x) return;
  const bytes = Math.max(0, Math.min(5e9, Math.round(Number((req.body || {}).bytes) || 0)));
  if (bytes) await LiveMeter.updateOne({ key: month() }, { $inc: { bytes } }, { upsert: true });
  res.status(200).json({ ok: true });
});

/* ---------- rahbar: sozlama, trafik; ota-ona: kamera ruxsati ---------- */
const getMeter = wrap(async (req, res) => res.status(200).json(await meter()));
const setMeter = wrap(async (req, res) => {
  const cap = Math.max(10, Math.min(100000, Math.round(Number((req.body || {}).cap_gb) || 1000)));
  const warn = Math.max(50, Math.min(99, Math.round(Number((req.body || {}).warn_pct) || 80)));
  await LiveMeter.updateOne({ key: 'cfg' }, { $set: { cap_gb: cap, warn_pct: warn } }, { upsert: true });
  res.status(200).json(await meter());
});
const camOk = wrap(async (req, res) => {
  const id = req.params.childId;
  if (!isId(id) || !(req.user.children || []).map(String).includes(id)) return res.status(403).json({ message: "Ruxsat yo'q" });
  if (req.method === 'GET') { const c = await User.findById(id).select('cam_ok program').lean(); return res.status(200).json({ cam_ok: !!(c && c.cam_ok), needs: !!(c && c.program === 'kids') }); }
  const ok = !!(req.body || {}).ok;
  await User.updateOne({ _id: id, role: 'student' }, { $set: { cam_ok: ok } });
  res.status(200).json({ cam_ok: ok });
});
/** Ota-onalar ro'yxati (shaxsiy suhbat uchun): ustoz — o'z guruhlari, rahbar/administrator — hammasi */
const parents = wrap(async (req, res) => {
  const q = { role: 'student', status: { $nin: ['blocked', 'archived'] } }; // muzlatilgan bolaning ota-onasi bilan gaplashish mumkin
  if (req.user.role === 'teacher') q.group_name = { $in: req.user.teacher_groups || [] };
  const st = await User.find(q).select('full_name group_name').lean();
  const byId = new Map(st.map((s) => [String(s._id), s]));
  const ps = await User.find({ role: 'parent', children: { $in: st.map((s) => s._id) } }).select('full_name children').lean();
  res.status(200).json({ parents: ps.map((p) => { const kids = (p.children || []).map((c) => byId.get(String(c))).filter(Boolean); return { id: String(p._id), name: p.full_name, children: kids.map((k) => ({ id: String(k._id), name: k.full_name, group: k.group_name })) }; }) });
});

/** Har 5 daqiqada: 15 daqiqa qolganda eslatma, unutilgan xonalarni yopish */
async function liveTick(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return { skipped: 'db' };
  let reminded = 0, closed = 0;
  for (const r of await LiveRoom.find({ status: 'scheduled', reminded: false, starts_at: { $lte: new Date(now.getTime() + 16 * 60e3), $gte: new Date(now.getTime() - 5 * 60e3) } })) {
    r.reminded = true; await r.save(); reminded++;
    await notifyRoom(r, `${KIND_UZ[r.kind]} ${hhmm(r.starts_at)} da boshlanadi`, `${r.title}${r.group_name ? ` · ${r.group_name}` : ''}. Ilovadagi «Onlayn» bo'limini oching.`, `live:rem:${r._id}`);
  }
  for (const r of await LiveRoom.find({ status: 'live' })) {
    const last = Math.max(new Date(r.started_at || r.starts_at).getTime(), ...r.participants.map((p) => (p.last_seen ? new Date(p.last_seen).getTime() : 0)));
    const over = new Date(r.started_at || r.starts_at).getTime() + (r.minutes + 60) * 60e3;
    if (now - last > 15 * 60e3 || now.getTime() > over) { await endRoom(r); closed++; }
  }
  for (const r of await LiveRoom.find({ status: 'scheduled', starts_at: { $lt: new Date(now.getTime() - 2 * 3600e3) } })) { r.status = 'canceled'; await r.save(); }
  return { reminded, closed };
}

module.exports = { list, create, start, end, join, state, ping, leave, hand, moderate, mediaSession, mediaTracks, mediaUpdate, mediaRenegotiate, mediaClose, usage, getMeter, setMeter, camOk, parents, liveTick, meter };
