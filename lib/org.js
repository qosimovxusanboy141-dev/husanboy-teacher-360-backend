/**
 * Markazlar orasidagi devor: har bir o'quv markaz (yoki yakka ustoz) faqat o'z ma'lumotini ko'radi va o'zgartiradi.
 *
 *  Qanday ishlaydi: so'rov kelganda (middleware/auth.js) foydalanuvchining markazi aniqlanadi va run(org, ...) ichida bajariladi.
 *  Shu ichidagi HAR BIR baza so'roviga markaz sharti o'zi qo'shiladi, yangi yozuvga markaz o'zi yoziladi.
 *  Shuning uchun controller ichida markazni o'ylash shart emas: boshqa markazning yozuvi topilmaydi (404).
 *
 *  Yangi model qo'shilsa: schema.plugin(require('../lib/org').tenant) yoziladi. Unutilsa, tests/org.test.js xato beradi.
 *
 *  MAIN ('main') — birinchi markaz (egasining o'zi). Eski yozuvlarda org yo'q, ular ham MAIN hisoblanadi.
 *  ANY ('*')     — hamma markaz: faqat kirish (login), egasining bosh paneli va fon ishlari uchun, all(...) bilan ochiq yoziladi.
 *  Kontekstsiz kod (skript, Telegram bot) MAIN ichida ishlaydi: boshqa markaz ma'lumoti hech qachon chiqib ketmaydi.
 */
const { AsyncLocalStorage } = require('async_hooks');

const MAIN = 'main', ANY = '*';
const als = new AsyncLocalStorage();
const missing = new Map(); // ORG_LOG=1: qaysi kod kontekstsiz ishlaganini topish uchun (sinovda)

/** fn ni shu markaz ichida bajaradi. fn so'rovni (Query) kutmasdan qaytarsa ham, u shu yerda boshlanadi — aks holda boshqa markazda bajarilib ketardi */
const run = (org, fn) => als.run({ org: org ? String(org) : MAIN }, () => { const r = fn(); return r && typeof r.exec === 'function' ? r.exec() : r; });
const all = (fn) => run(ANY, fn);
const cur = () => { const s = als.getStore(); return s ? s.org : MAIN; };
/** Hozirgi markaz; "hammasi" rejimida — MAIN (sozlama kabi bitta qiymat kerak joylar uchun) */
const one = () => { const o = cur(); return o === ANY ? MAIN : o; };
const orgOf = (doc) => (doc && doc.org ? String(doc.org) : MAIN);
const cond = (org) => (org === MAIN ? { $in: [MAIN, null] } : org);
/** Umumiy jadvallardagi kalit (hisobot, eslatma): eski kalitlar o'zgarmaydi, boshqa markazniki markaz bilan boshlanadi */
const key = (k) => (one() === MAIN ? k : `${one()}|${k}`);
/** Kontekst yo'qoladigan joy (fayl yuklash, javobdan keyingi ish) uchun: hozirgi markazni eslab qoladi */
const bind = (fn) => { const s = als.getStore(); return s ? (...a) => als.run(s, () => fn(...a)) : fn; };
/** Express oraliq qatlami fayl oqimi bilan ishlasa (multer), undan keyingi qism o'z markazida davom etadi */
const keep = (mw) => (req, res, next) => mw(req, res, bind(next));

function note(op) {
  if (process.env.ORG_LOG !== '1' || als.getStore()) return;
  const line = (new Error().stack || '').split('\n').find((l) => /\/(controllers|services|lib|middleware|routes)\//.test(l) && !/lib\/org\.js|node_modules/.test(l));
  if (line) { const k = `${op} ${line.trim().replace(/^at /, '').replace(/\(?\/.*\/(controllers|services|lib|middleware|routes)\//, '($1/')}`; missing.set(k, (missing.get(k) || 0) + 1); }
}

const QUERY = ['find', 'findOne', 'countDocuments', 'distinct', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'replaceOne'];
/** Mongoose plagini: markazga tegishli jadval */
function tenant(schema) {
  if (schema.$tenant) return; schema.$tenant = true;
  schema.add({ org: { type: String } });
  schema.index({ org: 1 });
  schema.pre(QUERY, { query: true, document: false }, function orgWhere() {
    note(this.op); const o = cur(); if (o === ANY) return;
    this.where({ org: cond(o) });
    if (this.getOptions().upsert) { // yangi yozuv yaratilsa, markazi yozilsin
      const u = this.getUpdate() || {};
      if (/Replace|replace/.test(this.op)) u.org = o; else u.$setOnInsert = { ...(u.$setOnInsert || {}), org: o };
      this.setUpdate(u);
    }
  });
  schema.pre('aggregate', function orgMatch() { note('aggregate'); const o = cur(); if (o !== ANY) this.pipeline().unshift({ $match: { org: cond(o) } }); });
  schema.pre('validate', function orgSet() {
    if (!this.isNew || this.org || (typeof this.ownerDocument === 'function' && this.ownerDocument() !== this)) return;
    note('create'); const o = cur(); if (o === ANY) throw new Error(`${this.constructor.modelName}: markaz ko'rsatilmagan`); this.org = o;
  });
  schema.pre('insertMany', function orgMany(docs) { note('insertMany'); const o = cur(); for (const d of [].concat(docs)) if (d && !d.org) { if (o === ANY) throw new Error('insertMany: markaz ko\'rsatilmagan'); d.org = o; } });
  schema.pre('bulkWrite', function orgBulk(ops) {
    note('bulkWrite'); const o = cur(); if (o === ANY) return;
    for (const x of ops) {
      const v = Object.values(x)[0];
      if (v.filter) v.filter = { ...v.filter, org: cond(o) };
      if (v.document) v.document.org = o;
      if (v.upsert && v.update) v.update = { ...v.update, $setOnInsert: { ...(v.update.$setOnInsert || {}), org: o } };
    }
  });
}

/** Fon ishi hamma ochiq markaz uchun ketma-ket: bittasidagi xato boshqasini to'xtatmaydi. MAIN birinchi. */
async function each(fn, name = 'fon ishi') {
  if (require('mongoose').connection.readyState !== 1) return { [MAIN]: { skipped: 'db' } };
  const Org = require('../models/Org');
  const ids = [MAIN, ...(await Org.find({ _id: { $ne: MAIN }, closed: { $ne: true } }).select('_id').lean()).map((o) => String(o._id))];
  const out = {};
  for (const id of ids) { try { out[id] = await run(id, () => fn(id)); } catch (e) { console.error(`${name} (${id}):`, e.message); out[id] = { error: e.message }; } }
  return out;
}

module.exports = { MAIN, ANY, run, all, cur, one, orgOf, cond, key, bind, keep, tenant, each, missing };
