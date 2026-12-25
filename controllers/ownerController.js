/**
 * Bosh panel (faqat egasi). Boshqa markaz bo'yicha faqat SON va TO'LOV ko'rinadi: bolalarning ismi, telefoni, natijasi berilmaydi.
 *  GET    /api/owner/home                       bosh sahifa: sonlar, e'tibor kerak bo'lganlar, yangi arizalar
 *  GET    /api/owner/orgs                       mijozlar ro'yxati (markaz, ustoz) va mustaqil o'quvchilar yig'indisi
 *  POST   /api/owner/orgs                       yangi mijoz ochish -> rahbar uchun ID va parol
 *  GET    /api/owner/orgs/:id  · PATCH          kartasi · nomi, shahri, telefoni, kelishilgan narxi, izohi
 *  POST   /api/owner/orgs/:id/quote | pay | cancel-pay | close | open | reset · DELETE (faqat bo'sh mijoz)
 *  GET    /api/owner/cash?month=YYYY-MM  · /cash.xlsx
 *  GET    /api/owner/codes · POST · GET /codes/:batch · GET /codes/:batch/xlsx · POST /codes/:batch/off
 *  GET    /api/owner/requests · PATCH /requests/:id
 *  GET    /api/owner/kitob                      kitobdagi QR: manzil, chegirma, nechta odam keldi va to'ladi
 *  GET    /api/owner/solo · POST /solo/:id/pay
 *  GET    /api/owner/settings · PUT
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Org = require('../models/Org');
const OrgPay = require('../models/OrgPay');
const AccessCode = require('../models/AccessCode');
const OrgRequest = require('../models/OrgRequest');
const O = require('../lib/org');
const P = require('../lib/platform');
const B = require('../lib/orgBilling');
const D = require('../lib/dayStatus');
const Promo = require('../lib/bookPromo');
const { nextUid } = require('../lib/uid');
const { build } = require('../lib/xlsx');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); if (e.code === 11000) return res.status(409).json({ message: 'Bu telefon band' }); console.error('bosh panel xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const clean = (v, n = 60) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const CLIENT = { kind: { $in: ['center', 'teacher'] } };
const monthOf = (d) => D.tashkentNow(new Date(d)).date.slice(0, 7);
const range = (m) => { const [y, k] = m.split('-').map(Number); return { $gte: new Date(Date.UTC(y, k - 1, 1) - 5 * 36e5), $lt: new Date(Date.UTC(y, k, 1) - 5 * 36e5) }; };
const load = async (id) => { const o = isId(id) && await Org.findOne({ _id: id, ...CLIENT }).lean(); if (!o) throw P.bad(404, 'Mijoz topilmadi'); return o; };

/** Hamma markazdagi faol o'quvchilar soni: { markaz: n } */
async function counts() {
  const rows = await O.all(() => User.aggregate([{ $match: { role: 'student', status: { $nin: ['frozen', 'archived'] } } }, { $group: { _id: { $ifNull: ['$org', O.MAIN] }, n: { $sum: 1 } } }]));
  return new Map(rows.map((r) => [String(r._id), r.n]));
}
/** Ro'yxat qatori */
function row(o, used) {
  const st = P.stateOf(o), seats = Math.max(o.seats, P.minSeats(o));
  return {
    id: o._id, name: o.name, kind: o.kind, city: o.city, head_name: o.head_name, phone: o.phone, seats: o.seats, used, over: Math.max(0, used - o.seats), state: st.state, manual: !!st.manual, days_left: st.days_left, open_until: st.open_until,
    paid_until: P.local(o.paid_until), trial: !!o.trial, price: P.priceFor(o, seats), due: P.amountFor(o, seats, 30), want_seats: o.want_seats, created: P.local(o.createdAt),
  };
}
async function soloSummary() {
  return O.run(P.SOLO, async () => {
    const now = new Date(), all = await User.find({ role: 'student' }).select('subscription_end_date on_trial status').lean();
    const open = all.filter((u) => u.subscription_end_date > now && u.status !== 'blocked');
    return { count: all.length, trial: open.filter((u) => u.on_trial).length, paid: open.filter((u) => !u.on_trial).length, closed: all.length - open.length };
  });
}
const clients = async () => { const [orgs, n] = await Promise.all([Org.find(CLIENT).sort({ name: 1 }).lean(), counts()]); return orgs.map((o) => row(o, n.get(String(o._id)) || 0)); };

/* ---------------- bosh sahifa ---------------- */
const RANK = { grace: 0, closed: 1, soon: 2 };
const home = wrap(async (req, res) => {
  const m = D.tashkentNow().date.slice(0, 7);
  const [rows, solo, pays, requests] = await Promise.all([clients(), soloSummary(), OrgPay.find({ createdAt: range(m), cancelled: false }).select('amount').lean(), OrgRequest.countDocuments({ status: 'new' })]);
  const t = Date.parse(D.tashkentNow().date);
  // E'tibor: muhlatdagilar, yaqinda yopilganlar, muddati yaqinlar, joyi yetmaganlar, joy so'raganlar
  const attention = rows.filter((r) => !r.manual && ((r.state in RANK && (r.state !== 'closed' || (r.paid_until && t - Date.parse(r.paid_until) <= 30 * 864e5))) || r.over > 0 || r.want_seats))
    .sort((a, b) => (RANK[a.state] ?? 3) - (RANK[b.state] ?? 3) || (a.days_left ?? 99) - (b.days_left ?? 99) || a.name.localeCompare(b.name));
  res.status(200).json({
    month: m, orgs: rows.filter((r) => r.state !== 'closed').length, students: rows.reduce((s, r) => s + r.used, 0) + solo.count,
    income: pays.reduce((s, p) => s + p.amount, 0), unpaid: rows.filter((r) => !r.manual && ['grace', 'closed'].includes(r.state) && r.paid_until && t - Date.parse(r.paid_until) <= 60 * 864e5).reduce((s, r) => s + r.due, 0),
    attention, requests, solo, online: require('../lib/pay').enabled(),
  });
});
const list = wrap(async (req, res) => { const [rows, solo] = await Promise.all([clients(), soloSummary()]); res.status(200).json({ rows, solo }); });

/* ---------------- mijoz kartasi ---------------- */
const payRow = (p) => ({ id: p._id, at: P.local(p.createdAt), seats: p.seats, days: p.days, amount: p.amount, method: p.method, from: P.local(p.from), until: P.local(p.until), note: p.note, by: p.by_name, cancelled: !!p.cancelled, order: p.order, provider: p.provider, org: p.org, org_name: p.org_name, user_name: p.user_name });
async function card(id) {
  const o = await load(id);
  const [used, head, pays] = await Promise.all([O.run(o._id, P.usedSeats), o.head ? O.run(o._id, () => User.findById(o.head).select('uid phone full_name last_seen').lean()) : null, OrgPay.find({ org: o._id }).sort({ createdAt: -1 }).limit(60).lean()]);
  const firstOk = pays.find((p) => !p.cancelled);
  return { org: { ...row(o, used), note: o.note, own_price: o.price, min_seats: P.minSeats(o), head: head ? { name: head.full_name, uid: head.uid, phone: head.phone, last_seen: head.last_seen } : null }, pays: pays.map((p) => ({ ...payRow(p), can_cancel: p === firstOk && p.method !== 'online' })) };
}
const get = wrap(async (req, res) => res.status(200).json(await card(req.params.id)));

const genPass = () => { const A = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from({ length: 8 }, () => A[crypto.randomInt(A.length)]).join(''); };
/** Yangi mijoz: markaz yozuvi + rahbar hisobi. Sinov kunlari bilan ochiladi; to'lov keyin yoki darrov kiritiladi. */
const create = wrap(async (req, res) => {
  const b = req.body || {}, kind = b.kind === 'teacher' ? 'teacher' : b.kind === 'center' ? 'center' : null;
  if (!kind) throw P.bad(400, 'Markaz yoki yakka ustozni tanlang');
  const head_name = clean(b.head_name), name = clean(b.name) || (kind === 'teacher' ? `Ustoz ${head_name.split(' ').pop() || ''}`.trim() : '');
  if (name.length < 2) throw P.bad(400, 'Markaz nomini yozing');
  if (head_name.length < 3) throw P.bad(400, 'Rahbarning ism-familiyasini yozing');
  const phone = User.normPhone(b.phone); if (!phone) throw P.bad(400, "Telefon raqam noto'g'ri");
  const seats = Math.round(Number(b.seats || (kind === 'teacher' ? P.platform().teacher_min : 0)));
  if (!(seats >= P.minSeats({ kind }) && seats <= 100000)) throw P.bad(400, `Joy soni kamida ${P.minSeats({ kind })} bo'lsin`);
  const days = Math.round(Number(b.days ?? P.platform().trial_days)); if (!(days >= 0 && days <= 60)) throw P.bad(400, "Sinov 0–60 kun bo'lsin");
  if (await Org.exists({ ...CLIENT, name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') })) throw P.bad(409, 'Bu nomli mijoz bor. Nomini biroz boshqacha yozing.');
  const password = genPass();
  const org = await Org.create({ name, kind, city: clean(b.city), phone, head_name, seats, trial: true, paid_until: days > 0 ? P.endOfLocalDay(D.addDays(D.tashkentNow().date, days - 1)) : null, note: clean(b.note, 300) });
  let head;
  try { head = await O.run(org._id, async () => User.create({ full_name: head_name, phone, role: 'admin', uid: await nextUid(), password_hash: await bcrypt.hash(password, 10) })); } catch (e) { await Org.deleteOne({ _id: org._id }); throw e; }
  await Org.updateOne({ _id: org._id }, { $set: { head: head._id } }); P.forget(org._id);
  if (isId(b.request_id)) await OrgRequest.updateOne({ _id: b.request_id }, { $set: { status: 'opened', org: org._id } });
  res.status(201).json({ ...(await card(org._id)), login: { uid: head.uid, phone, password, name: head_name, org: name } });
});
const update = wrap(async (req, res) => {
  const o = await load(req.params.id), b = req.body || {}, set = {};
  if (b.name !== undefined) { set.name = clean(b.name); if (set.name.length < 2) throw P.bad(400, 'Nomini yozing'); }
  if (b.city !== undefined) set.city = clean(b.city);
  if (b.note !== undefined) set.note = clean(b.note, 300);
  if (b.phone !== undefined) { set.phone = b.phone ? User.normPhone(b.phone) : null; if (b.phone && !set.phone) throw P.bad(400, "Telefon raqam noto'g'ri"); }
  if (b.price !== undefined) { set.price = b.price === null || b.price === '' ? null : Math.round(Number(b.price)); if (set.price !== null && !(set.price >= 0 && set.price <= 1e6)) throw P.bad(400, "Narx noto'g'ri"); }
  await Org.updateOne({ _id: o._id }, { $set: set }); P.forget(o._id);
  res.status(200).json(await card(o._id));
});
const quote = wrap(async (req, res) => { const o = await load(req.params.id); res.status(200).json(B.quote(o, req.body || {})); });
const pay = wrap(async (req, res) => {
  await load(req.params.id); const b = req.body || {}; if (b.method === 'online') throw P.bad(400, "To'lov turini tanlang");
  const r = await B.pay(req.params.id, { mode: b.mode, seats: b.seats, days: b.days, amount: b.amount, method: b.method, note: clean(b.note, 200), by: req.user.full_name });
  res.status(200).json({ ...(await card(req.params.id)), message: `Ochildi: ${r.quote.seats} ta joy, ${B.dm(r.quote.until)} gacha` });
});
const cancelPay = wrap(async (req, res) => { await load(req.params.id); await B.cancel(req.params.id, (req.body || {}).pay_id, req.user.full_name); res.status(200).json({ ...(await card(req.params.id)), message: "To'lov bekor qilindi" }); });
const setClosed = (closed) => wrap(async (req, res) => { const o = await load(req.params.id); await Org.updateOne({ _id: o._id }, { $set: { closed, closed_at: closed ? new Date() : null } }); P.forget(o._id); res.status(200).json({ ...(await card(o._id)), message: closed ? "Yopildi. Ma'lumotlari saqlanadi." : 'Ochildi' }); });
/** Rahbar parolini yoki PIN ini unutsa: yangi parol, PIN tozalanadi, eski seanslar yopiladi */
const reset = wrap(async (req, res) => {
  const o = await load(req.params.id), password = genPass(); if (!o.head) throw P.bad(404, 'Rahbar hisobi topilmadi');
  const u = await O.run(o._id, async () => User.findOneAndUpdate({ _id: o.head, role: 'admin' }, { $set: { password_hash: await bcrypt.hash(password, 10), pin_hash: null, pin_fail: 0, pin_lock_until: null, token_from: new Date() } }, { returnDocument: 'after' }).select('uid phone full_name').lean());
  if (!u) throw P.bad(404, 'Rahbar hisobi topilmadi');
  res.status(200).json({ login: { uid: u.uid, phone: u.phone, password, name: u.full_name, org: o.name } });
});
const remove = wrap(async (req, res) => {
  const o = await load(req.params.id);
  const [st, p] = await Promise.all([O.run(o._id, () => User.countDocuments({ role: 'student' })), OrgPay.exists({ org: o._id })]);
  if (st || p) throw P.bad(409, "O'quvchisi yoki to'lovi bor mijoz o'chirilmaydi. «Yopish»dan foydalaning.");
  await O.run(o._id, () => User.deleteMany({})); await Org.deleteOne({ _id: o._id }); P.forget(o._id);
  res.status(200).json({ ok: true });
});

/* ---------------- kassa ---------------- */
async function cashOf(month) {
  const pays = await OrgPay.find({ createdAt: range(month) }).sort({ createdAt: -1 }).lean(), ok = pays.filter((p) => !p.cancelled);
  const by = {}; for (const k of Object.keys(B.METHODS)) by[k] = ok.filter((p) => p.method === k).reduce((s, p) => s + p.amount, 0);
  return { month, total: ok.reduce((s, p) => s + p.amount, 0), count: ok.length, by, rows: pays.map(payRow) };
}
const okMonth = (m) => (/^20\d\d-(0[1-9]|1[0-2])$/.test(String(m || '')) ? String(m) : D.tashkentNow().date.slice(0, 7));
const cash = wrap(async (req, res) => {
  const first = await OrgPay.findOne().sort({ createdAt: 1 }).select('createdAt').lean();
  res.status(200).json({ ...(await cashOf(okMonth(req.query.month))), first: first ? monthOf(first.createdAt) : null, now: D.tashkentNow().date.slice(0, 7) });
});
const cashXlsx = wrap(async (req, res) => {
  const c = await cashOf(okMonth(req.query.month)), KIND = { true: 'bekor qilingan', false: '' };
  const buf = build([{ name: c.month, widths: [12, 30, 26, 8, 8, 14, 14, 14, 26], rows: [['Sana', 'Mijoz', "O'quvchi", 'Joy', 'Kun', 'Summa', "To'lov turi", 'Ochiq', 'Izoh'], ...c.rows.map((r) => [B.dm(r.at), r.org_name, r.user_name || '', r.seats, r.days, r.cancelled ? 0 : r.amount, B.METHODS[r.method], B.dm(r.until), [KIND[r.cancelled], r.note].filter(Boolean).join('. ')]), ['Jami', '', '', '', '', c.total]] }]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="kassa_${c.month}.xlsx"`); res.status(200).send(buf);
});

/* ---------------- kitob kodlari ---------------- */
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O, 1/I yo'q
const genCode = () => Array.from(crypto.randomBytes(8), (x) => ALPHA[x % 32]).join('');
const show = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
const codes = wrap(async (req, res) => {
  const g = await AccessCode.aggregate([{ $group: { _id: '$batch', title: { $first: '$title' }, days: { $first: '$days' }, at: { $min: '$createdAt' }, n: { $sum: 1 }, used: { $sum: { $cond: [{ $ne: ['$used_by', null] }, 1, 0] } }, off: { $sum: { $cond: ['$off', 1, 0] } } } }, { $sort: { at: -1 } }]);
  res.status(200).json({ batches: g.map((x) => ({ id: x._id, title: x.title, days: x.days, at: P.local(x.at), count: x.n, used: x.used, off: x.off })), days: P.platform().book_days });
});
const codesCreate = wrap(async (req, res) => {
  const b = req.body || {}, n = Math.round(Number(b.count)), days = Math.round(Number(b.days || P.platform().book_days)), title = clean(b.title);
  if (!(n >= 1 && n <= 1000)) throw P.bad(400, "Bir to'plamda 1–1000 ta kod bo'ladi");
  if (!(days >= 1 && days <= 365)) throw P.bad(400, "Kun soni 1–365 bo'lsin");
  if (title.length < 2) throw P.bad(400, 'Kitob nomini yozing');
  const batch = crypto.randomBytes(6).toString('hex'), set = new Set(); while (set.size < n) set.add(genCode());
  for (const c of await AccessCode.find({ code: { $in: [...set] } }).select('code').lean()) { set.delete(c.code); set.add(genCode()); }
  await AccessCode.insertMany([...set].map((code) => ({ code, batch, title, days })));
  res.status(201).json({ id: batch, count: n });
});
const batchOf = async (id) => { const l = await AccessCode.find({ batch: String(id) }).sort({ _id: 1 }).lean(); if (!l.length) throw P.bad(404, "To'plam topilmadi"); return l; };
const codesGet = wrap(async (req, res) => { const l = await batchOf(req.params.batch); res.status(200).json({ id: l[0].batch, title: l[0].title, days: l[0].days, at: P.local(l[0].createdAt), rows: l.map((c) => ({ code: show(c.code), used: !!c.used_by, by: c.used_name, at: c.used_at ? P.local(c.used_at) : null, off: !!c.off })) }); });
const codesXlsx = wrap(async (req, res) => {
  const l = await batchOf(req.params.batch);
  const buf = build([{ name: 'Kodlar', widths: [6, 16, 10, 16, 26, 14], rows: [['№', 'Kod', 'Kun', 'Holati', 'Kim ishlatgan', 'Sana'], ...l.map((c, i) => [i + 1, show(c.code), c.days, c.used_by ? 'ishlatilgan' : c.off ? "o'chirilgan" : "bo'sh", c.used_name || '', c.used_at ? B.dm(P.local(c.used_at)) : ''])] }]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="kitob_kodlari_${l[0].batch}.xlsx"`); res.status(200).send(buf);
});
/** To'plamning ishlatilmagan kodlarini o'chirish (masalan, kodlar tarqalib ketsa) */
const codesOff = wrap(async (req, res) => { await batchOf(req.params.batch); const r = await AccessCode.updateMany({ batch: String(req.params.batch), used_by: null }, { $set: { off: true } }); res.status(200).json({ ok: true, off: r.modifiedCount }); });

/* ---------------- arizalar ---------------- */
const soloPrices = () => Object.fromEntries([30, 90, 180, 365].map((n) => [n, B.soloPrice(n)]).filter(([, v]) => v !== null)); // 6 va 12 oy narxi kelishiladi: egasi o'zi yozadi
const requests = wrap(async (req, res) => { const l = await OrgRequest.find().sort({ createdAt: -1 }).limit(200).lean(), ids = l.map((r) => r.user).filter(Boolean), cheap = await Promo.eligible(ids.length ? await O.run(P.SOLO, () => User.find({ _id: { $in: ids } }).select('phone').lean()) : []); res.status(200).json({ rows: l.map((r) => ({ id: r._id, kind: r.kind, name: r.name, person: r.person, phone: r.phone, city: r.city, students: r.students, months: r.months || null, when: r.when || '', user: r.user || null, promo: !!r.user && cheap.has(String(r.user)), note: r.note, status: r.status, org: r.org, at: P.local(r.createdAt) })), prices: soloPrices(), first: Promo.first() }); });
const requestSet = wrap(async (req, res) => {
  const st = String((req.body || {}).status || ''); if (!isId(req.params.id) || !['new', 'called', 'closed', 'opened'].includes(st)) throw P.bad(400, "Holat noto'g'ri");
  // Markaz arizasi faqat hisob ochilganda «ochildi» bo'ladi; kitob buyurtmasi qo'lda «berildi», o'quvchiniki to'lov kiritilganda yopiladi
  if (st === 'opened' && !(await OrgRequest.exists({ _id: req.params.id, kind: { $in: ['book', 'solo'] } }))) throw P.bad(400, 'Avval mijozga hisob oching');
  const r = await OrgRequest.findOneAndUpdate({ _id: req.params.id, status: { $ne: 'opened' } }, { $set: { status: st } }); if (!r) throw P.bad(404, 'Ariza topilmadi');
  res.status(200).json({ ok: true });
});

/* ---------------- mustaqil o'quvchilar (egasining o'z mijozlari) ---------------- */
const solo = wrap(async (req, res) => {
  const rows = await O.run(P.SOLO, () => User.find({ role: 'student' }).select('full_name uid phone subscription_end_date on_trial status createdAt last_seen course_day').sort({ createdAt: -1 }).limit(1000).lean()), now = new Date(), cheap = await Promo.eligible(rows);
  res.status(200).json({ rows: rows.map((u) => { const open = u.subscription_end_date > now && u.status !== 'blocked'; return { id: u._id, uid: u.uid, full_name: u.full_name, phone: u.phone || null, until: P.local(u.subscription_end_date), state: open ? (u.on_trial ? 'trial' : 'open') : 'closed', day: u.course_day || 1, joined: P.local(u.createdAt), last_seen: u.last_seen ? P.local(u.last_seen) : null, promo: cheap.has(String(u._id)) }; }), prices: soloPrices(), first: Promo.first() });
});
const soloPay = wrap(async (req, res) => {
  const b = req.body || {}, days = Math.round(Number(b.days || 30)); if (!isId(req.params.id)) throw P.bad(404, "O'quvchi topilmadi");
  if (!(days >= 1 && days <= 366)) throw P.bad(400, "Muddat 1–366 kun bo'lsin");
  if (!['cash', 'card', 'bank'].includes(b.method)) throw P.bad(400, "To'lov turini tanlang");
  const cheap = days === Promo.DAYS ? await Promo.priceFor(await O.run(P.SOLO, () => User.findById(req.params.id).select('phone').lean())) : null;
  const amount = b.amount === undefined || b.amount === '' ? cheap ?? B.soloPrice(days) : Math.round(Number(b.amount)); if (!(amount >= 0 && amount <= 1e9)) throw P.bad(400, 'Summani yozing');
  const r = await B.addSoloDays(req.params.id, days, { method: b.method, amount, note: clean(b.note, 200), by: req.user.full_name, promo: cheap !== null });
  await OrgRequest.updateMany({ kind: 'solo', user: req.params.id, status: { $in: ['new', 'called'] } }, { $set: { status: 'opened' } });
  res.status(200).json({ ok: true, until: r.until, message: `${B.dm(r.until)} gacha ochildi` });
});

/* ---------------- kitobdagi QR ---------------- */
/** ready: manzil doimiymi. Vaqtinchalik manzilli QR kitobga bosilib ketmasin */
const kitob = wrap(async (req, res) => {
  const site = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).trim().replace(/\/+$/, ''), c = P.platform();
  const ready = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(site) && !/\.(onrender\.com|github\.io|trycloudflare\.com|ngrok[\w.-]*)$/i.test(site);
  res.status(200).json({ url: `${site}/kitob`, ready, on: c.book_promo, first: c.book_first, month: c.solo_month, ...(await Promo.report()) });
});

/* ---------------- sozlamalar ---------------- */
const settings = wrap(async (req, res) => { const m = await Org.findById(O.MAIN).select('name phone city').lean(); res.status(200).json({ settings: P.platform(), main: { name: (m && m.name) || '', phone: (m && m.phone) || '', city: (m && m.city) || '' }, online: require('../lib/pay').status() }); });
const settingsSave = wrap(async (req, res) => {
  const b = req.body || {};
  if (b.main) {
    const set = {}; if (b.main.name !== undefined) { set.name = clean(b.main.name); if (set.name.length < 2) throw P.bad(400, 'Markaz nomini yozing'); }
    if (b.main.phone !== undefined) { set.phone = b.main.phone ? User.normPhone(b.main.phone) : null; if (b.main.phone && !set.phone) throw P.bad(400, "Telefon raqam noto'g'ri"); }
    if (b.main.city !== undefined) set.city = clean(b.main.city);
    await Org.updateOne({ _id: O.MAIN }, { $set: set }, { upsert: true }); P.forget(O.MAIN);
  }
  const s = await P.savePlatform(b.settings || {}); res.status(200).json({ settings: s, message: 'Saqlandi' });
});

module.exports = { home, list, get, create, update, quote, pay, cancelPay, close: setClosed(true), open: setClosed(false), reset, remove, cash, cashXlsx, codes, codesCreate, codesGet, codesXlsx, codesOff, requests, requestSet, kitob, solo, soloPay, settings, settingsSave };
