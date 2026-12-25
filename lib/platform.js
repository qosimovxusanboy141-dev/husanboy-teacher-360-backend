/**
 * Platforma: markazlar (mijozlar) holati, narxi va joy soni. Bosh panel, kirish tekshiruvi va onlayn to'lov shu yerdan foydalanadi.
 *
 *  Holat (state):  open — to'langan yoki sinovda · soon — tugashiga oz qoldi · grace — muddat o'tdi, muhlatda (darslar ochiq)
 *                  closed — yopiq (muhlat ham tugagan yoki egasi yopgan)
 *  'main' (egasining markazi) va 'solo' (mustaqil o'quvchilar) hech qachon yopilmaydi: solo da har o'quvchining muddati alohida.
 *  Joy: faol o'quvchi = 1 joy. Muzlatilgan va arxivdagi joy olmaydi.
 */
const mongoose = require('mongoose');
const O = require('./org');
const D = require('./dayStatus');
const { endOfLocalDay } = require('./subscription');
const { Setting } = require('./billing');

const DAY_MS = 86400000;
const SOLO = 'solo';
const DEFAULTS = Object.freeze({
  tiers: [{ upto: 50, price: 15000 }, { upto: 200, price: 12000 }, { upto: null, price: 10000 }], // markaz: bir o'quvchi, 30 kun
  teacher_price: 15000, teacher_min: 10, // yakka ustoz: narx va eng kam joy
  solo_month: 49000, solo_quarter: 129000, // mustaqil o'quvchi: 30 va 90 kun
  trial_days: 7, // yangi markaz yoki ustozga sinov
  solo_trial_days: 3, // mustaqil o'quvchiga sinov
  grace_days: 5, // muddat o'tgach darslar ochiq turadigan kunlar
  remind_days: 3, // shuncha kun qolganda eslatiladi
  book_days: 30, // kitob kodi necha kun ochadi
  round: 1000,
  pay_info: '', // markaz rahbariga ko'rinadigan to'lov ma'lumoti (egasi yozadi)
  book_price: 150000, // kitob + lug'at daftari (saytda ko'rinadi; 0 — ko'rinmaydi)
  book_promo: true, book_first: 29000, // kitobdagi QR orqali kelganlarga birinchi oy (30 kun) narxi: lib/bookPromo.js
  show_prices: false, // markaz va obuna narxlari saytda ko'rinsinmi
  play_url: '', // Play Market havolasi: ilova chiqqach yoziladi, saytda "Yuklab olish" tugmasi yonadi
});
const LIMITS = { teacher_price: [0, 1e6], teacher_min: [1, 100], solo_month: [0, 1e7], solo_quarter: [0, 1e8], trial_days: [0, 60], solo_trial_days: [0, 30], grace_days: [0, 30], remind_days: [1, 14], book_days: [1, 365], round: [1, 100000], book_first: [0, 1e7], book_price: [0, 1e7] };

let cfg = { ...DEFAULTS };
const platform = () => cfg;
async function loadPlatform() {
  if (mongoose.connection.readyState !== 1) return cfg;
  const d = await Setting.findOne({ key: 'platform' }).lean().catch(() => null);
  cfg = { ...DEFAULTS, ...((d && d.value) || {}) };
  return cfg;
}
const bad = (status, message, extra) => Object.assign(new Error(message), { status, extra });
async function savePlatform(patch) {
  const v = { ...cfg };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    if (patch[k] === undefined) continue;
    const n = Math.round(Number(patch[k])); if (!Number.isFinite(n) || n < lo || n > hi) throw bad(400, `${lo}–${hi} oralig'ida bo'lsin`);
    v[k] = n;
  }
  if (patch.pay_info !== undefined) v.pay_info = String(patch.pay_info || '').trim().slice(0, 400);
  if (patch.book_promo !== undefined) v.book_promo = patch.book_promo === true;
  if (patch.show_prices !== undefined) v.show_prices = patch.show_prices === true;
  if (patch.play_url !== undefined) { v.play_url = String(patch.play_url || '').trim().slice(0, 200); if (v.play_url && !/^https:\/\/play\.google\.com\/store\/apps\/details\?id=[\w.]+/.test(v.play_url)) throw bad(400, "Play Market havolasi noto'g'ri: play.google.com/store/apps/... bo'lsin"); }
  if (patch.tiers !== undefined) {
    const t = Array.isArray(patch.tiers) ? patch.tiers.map((x) => ({ upto: x.upto === null || x.upto === '' || x.upto === undefined ? null : Math.round(Number(x.upto)), price: Math.round(Number(x.price)) })) : [];
    const ok = t.length >= 1 && t.length <= 6 && t.every((x, i) => Number.isFinite(x.price) && x.price >= 0 && x.price <= 1e6 && (i === t.length - 1 ? x.upto === null : Number.isInteger(x.upto) && x.upto > (i ? t[i - 1].upto : 0)));
    if (!ok) throw bad(400, "Narxlar noto'g'ri: joy soni o'sib borsin, oxirgisi chegarasiz bo'lsin");
    v.tiers = t;
  }
  await Setting.updateOne({ key: 'platform' }, { $set: { value: v } }, { upsert: true });
  cfg = v; return v;
}

/* ---------------- narx ---------------- */
/** Bir o'quvchining 30 kunlik narxi: kelishilgan narx, yakka ustoz narxi yoki joy soniga qarab tarif */
function priceFor(org, seats) {
  if (org && org.price !== null && org.price !== undefined) return org.price;
  if (org && org.kind === 'teacher') return cfg.teacher_price;
  return (cfg.tiers.find((t) => t.upto === null || seats <= t.upto) || cfg.tiers[cfg.tiers.length - 1]).price;
}
const amountFor = (org, seats, days) => Math.round((priceFor(org, seats) * seats * days) / 30 / cfg.round) * cfg.round;
const minSeats = (org) => (org && org.kind === 'teacher' ? cfg.teacher_min : 1);

/* ---------------- holat ---------------- */
const local = (d) => (d ? D.tashkentNow(new Date(d)).date : null);
const free = (org) => !org || org.kind === 'main' || org.kind === 'solo';
function stateOf(org, now = Date.now()) {
  if (free(org)) return { state: 'open', days_left: null, open_until: null };
  if (org.closed) return { state: 'closed', manual: true, days_left: 0, open_until: null };
  if (!org.paid_until) return { state: 'closed', days_left: 0, open_until: null };
  const end = +new Date(org.paid_until), gEnd = end + cfg.grace_days * DAY_MS, today = D.tashkentNow(new Date(now)).date;
  const left = Math.round((Date.parse(local(end)) - Date.parse(today)) / DAY_MS); // 0 — bugun oxirgi kun
  if (now <= end) return { state: left <= cfg.remind_days ? 'soon' : 'open', days_left: left, open_until: local(end) };
  if (now <= gEnd) return { state: 'grace', days_left: Math.round((Date.parse(local(gEnd)) - Date.parse(today)) / DAY_MS), open_until: local(gEnd) };
  return { state: 'closed', days_left: 0, open_until: local(end) };
}

/* ---------------- keshli o'qish ---------------- */
const cache = new Map(); // id -> { at, org }
const TTL = 30 * 1000;
async function getOrg(id) {
  const k = id ? String(id) : O.MAIN, c = cache.get(k);
  if (c && Date.now() - c.at < TTL) return c.org;
  const org = await require('../models/Org').findById(k).lean();
  cache.set(k, { at: Date.now(), org }); return org;
}
const forget = (id) => (id ? cache.delete(String(id)) : cache.clear());

/* ---------------- joy ---------------- */
const NOT_PAUSED = { $nin: ['frozen', 'archived'] };
/** Hozirgi markazdagi faol o'quvchilar soni */
const usedSeats = () => require('../models/User').countDocuments({ role: 'student', status: NOT_PAUSED });
/** Yana n ta o'quvchi sig'adimi (hozirgi markaz ichida chaqiriladi); sig'masa 409 */
async function needSeat(n = 1) {
  const org = await getOrg(O.one()); if (free(org)) return;
  const used = await usedSeats(); if (used + n <= org.seats) return;
  throw bad(409, `Joylar tugadi: ${org.seats} ta joydan ${used} tasi band.`, { seats_full: true, seats: org.seats, used });
}

/** Markaz haqida ilovaga: hammaga nomi; rahbarga joy va muddat ham */
async function orgView(user) {
  const org = await getOrg(O.orgOf(user)); if (!org) return null;
  const base = { id: org._id, name: org.name, kind: org.kind, phone: org.phone || null };
  if (user.role !== 'admin' || free(org)) return base;
  const st = stateOf(org), used = await O.run(org._id, usedSeats);
  return { ...base, sub: { ...st, trial: !!org.trial, paid_until: local(org.paid_until), seats: org.seats, used, price: priceFor(org, org.seats), want_seats: org.want_seats || null, pay_info: cfg.pay_info || '' } };
}
/** Chek va pasportdagi nom: markazning o'z nomi; egasining markazi va mustaqil o'quvchilarda — ilova nomi */
async function brandName(id = O.one()) { const org = await getOrg(id).catch(() => null); return free(org) ? 'Husanboy Teacher' : org.name; }
/** Yopiq markaz: 403 javobi (eski ilova ham "yopilgan" ekranini ko'rsatadi) */
function closedBody(org, user) {
  const head = user && user.role === 'admin';
  return { message: head ? "Markaz obunasi tugagan. Darslar to'lovdan keyin ochiladi." : "Darslar vaqtincha yopiq. Markazingizga murojaat qiling.", blocked: true, org_closed: true, org: { name: org.name, phone: org.phone || null } };
}

/* ---------------- ishga tushish ---------------- */
/** 1-markaz va mustaqil o'quvchilar yozuvi, eski ma'lumotlarga markaz belgisi, eski indekslar. Takror ishlasa zarar yo'q. */
async function boot() {
  const Org = require('../models/Org'), User = require('../models/User');
  await Org.updateOne({ _id: O.MAIN }, { $setOnInsert: { name: process.env.MAIN_ORG_NAME || 'Husanboy Teacher', kind: 'main' } }, { upsert: true });
  await Org.updateOne({ _id: SOLO }, { $setOnInsert: { name: "Mustaqil o'quvchilar", kind: 'solo' } }, { upsert: true });
  // Eski "yagona" indekslar: endi markaz ichida yagona
  const old = { groups: ['name_key_1'], users: ['phone_1'], events: ['key_1'], teachershifts: ['group_1_date_1'], mocksessions: ['group_1_week_1'], monthreports: ['month_1'] };
  for (const [col, names] of Object.entries(old)) {
    const c = mongoose.connection.collection(col), idx = await c.indexes().catch(() => []);
    for (const n of names) if (idx.some((i) => i.name === n && i.unique)) await c.dropIndex(n).catch((e) => console.error('indeks:', col, n, e.message));
  }
  let moved = 0;
  for (const m of Object.values(mongoose.models)) if (m.schema.$tenant) moved += (await m.collection.updateMany({ org: { $exists: false } }, { $set: { org: O.MAIN } }).catch(() => ({ modifiedCount: 0 }))).modifiedCount || 0;
  for (const m of Object.values(mongoose.models)) await m.createIndexes().catch((e) => console.error('indeks:', m.modelName, e.message));
  // Egasi: 1-markazning birinchi rahbari
  if (!(await O.run(O.MAIN, () => User.exists({ role: 'admin', owner: true })))) {
    const a = await O.run(O.MAIN, () => User.findOne({ role: 'admin' }).sort({ createdAt: 1 }).select('_id'));
    if (a) await O.run(O.MAIN, () => User.updateOne({ _id: a._id }, { $set: { owner: true } }));
  }
  await loadPlatform(); forget();
  return moved;
}

module.exports = { DEFAULTS, SOLO, platform, loadPlatform, savePlatform, priceFor, amountFor, minSeats, stateOf, free, getOrg, forget, usedSeats, needSeat, orgView, brandName, closedBody, boot, local, endOfLocalDay, bad };
