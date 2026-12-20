/**
 * To'lov sozlamalari (rahbar o'zgartiradi) va kunlik to'lov hisob-kitoblari.
 *  period_days  — standart to'lov davri (kun), masalan 30
 *  grace_days   — muddat (yoki muhlat) tugagach dars ochiq turadigan kunlar, keyin avtomatik yopiladi
 *  trial_days   — yangi o'quvchining sinov kunlari (birinchi to'lovgacha)
 *  remind_days  — to'lovga necha kun qolganda ota-onaga eslatma
 *  round        — summani yaxlitlash (so'm)
 * Sozlama bazada bitta hujjatda; xotirada saqlanadi (sinxron o'qish uchun) va 5 daqiqada yangilanadi.
 */
const mongoose = require('mongoose');

const DEFAULTS = Object.freeze({ period_days: 30, grace_days: 5, trial_days: 3, remind_days: 3, round: 1000 });
const LIMITS = { period_days: [1, 31], grace_days: [0, 15], trial_days: [0, 14], remind_days: [1, 7], round: [1, 100000] };
const Setting = mongoose.models.Setting || mongoose.model('Setting', new mongoose.Schema({ key: { type: String, unique: true }, value: mongoose.Schema.Types.Mixed }, { timestamps: true }));

let cache = { ...DEFAULTS };
const billing = () => cache;

async function loadBilling() {
  if (mongoose.connection.readyState !== 1) return cache;
  const d = await Setting.findOne({ key: 'billing' }).lean().catch(() => null);
  cache = { ...DEFAULTS, ...((d && d.value) || {}) };
  return cache;
}

function clean(patch) {
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    if (patch[k] === undefined) continue;
    const n = Math.round(Number(patch[k]));
    if (!Number.isFinite(n) || n < lo || n > hi) throw Object.assign(new Error(`${k}: ${lo}–${hi} oralig'ida bo'lsin`), { status: 400 });
    out[k] = n;
  }
  return out;
}

async function saveBilling(patch) {
  const v = { ...cache, ...clean(patch || {}) };
  await Setting.updateOne({ key: 'billing' }, { $set: { value: v } }, { upsert: true });
  cache = v;
  return v;
}

/** Kunlar soniga mos summa: oylik narx × kun / davr, yaxlitlangan */
function expectedFor(fee, days) {
  if (!fee || !days) return 0;
  const b = cache, r = Math.max(1, b.round);
  if (days === b.period_days) return Math.round(fee);
  return Math.round((fee * days) / b.period_days / r) * r;
}

module.exports = { DEFAULTS, LIMITS, billing, loadBilling, saveBilling, expectedFor, Setting };
