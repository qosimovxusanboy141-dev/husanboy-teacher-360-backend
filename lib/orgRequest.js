/**
 * Arizalar: saytdan (markaz, ustoz, kitob) va sinovi tugagan o'quvchidan (raqami, necha oy olmoqchiligi).
 * Egasining «Arizalar» ro'yxatiga tushadi va xabar boradi. CRM ulash: serverda CRM_URL (ixtiyoriy CRM_TOKEN) yozilsa,
 * har bir ariza shu manzilga ham JSON qilib yuboriladi. CRM javob bermasa ham ariza ilovada qoladi.
 */
const User = require('../models/User');
const OrgRequest = require('../models/OrgRequest');
const O = require('./org');
const { emit } = require('./events');
const KIND = { center: 'Markaz', teacher: 'Yakka ustoz', book: 'Kitob', solo: "O'quvchi" };
let fetchImpl = (...a) => fetch(...a);
const setFetch = (f) => { fetchImpl = f; };

async function toCrm(r) {
  const url = String(process.env.CRM_URL || '').trim(); if (!/^https?:\/\//.test(url)) return false;
  const key = String(process.env.CRM_TOKEN || '').trim();
  try {
    const x = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ id: String(r._id), kind: r.kind, kind_uz: KIND[r.kind], name: r.name, person: r.person, phone: `+${r.phone}`, city: r.city, students: r.students, months: r.months, call_time: r.when, note: r.note, created_at: r.createdAt }) });
    if (!x.ok) console.error('CRM javobi:', x.status);
    return x.ok;
  } catch (e) { console.error('CRM ga yuborilmadi:', e.message); return false; }
}
/** Bir odam qayta yuborsa bitta ariza yangilanadi (7 kun ichida). Qaytadi: { r, created } */
async function save(doc) {
  const same = doc.kind === 'solo' ? { user: doc.user, kind: 'solo' } : { phone: doc.phone, kind: doc.kind === 'book' ? 'book' : { $in: ['center', 'teacher'] } };
  const old = await OrgRequest.findOne({ ...same, status: { $in: ['new', 'called'] }, createdAt: { $gte: new Date(Date.now() - 7 * 864e5) } });
  if (old) { Object.assign(old, doc, { status: 'new' }); await old.save(); toCrm(old); return { r: old, created: false }; }
  const r = await OrgRequest.create(doc);
  await O.run(O.MAIN, async () => {
    const owners = await User.find({ role: 'admin', owner: true }).select('_id').lean();
    const title = r.kind === 'book' ? `Kitob buyurtmasi: ${r.name}` : r.kind === 'solo' ? `${r.name}: ${r.months} oyga olmoqchi` : `Yangi ariza: ${r.name}`;
    const body = [KIND[r.kind], r.kind === 'solo' ? '' : r.person, `+${r.phone}`, r.city, r.students ? `${r.students} o'quvchi` : '', r.when ? `qo'ng'iroq: ${r.when}` : ''].filter(Boolean).join(', ');
    await emit({ type: 'org_request', key: `o:req:${r._id}`, severity: 'warn', to: owners.map((o) => o._id), title, body, data: { request: String(r._id) } });
  });
  toCrm(r);
  return { r, created: true };
}
module.exports = { save, toCrm, setFetch, KIND };
