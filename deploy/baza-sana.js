// baza-kochir.sh uchun: `node baza-sana.js users` — hisoblar soni; `--tozala` — yozishdan oldin yangi bazani bo'shatadi; argumentsiz — ikki bazadagi yozuvlar soni solishtiriladi. Manzillar muhitdan olinadi (BAZA_A, BAZA_B).
const mongoose = require('mongoose');
const open = (u) => mongoose.createConnection(u, { serverSelectionTimeoutMS: 20000 }).asPromise();
const counts = async (c) => { const o = {}; for (const x of await c.db.listCollections({ type: 'collection' }).toArray()) if (!x.name.startsWith('system.')) o[x.name] = await c.db.collection(x.name).countDocuments({}); return o; };
(async () => {
  const a = await open(process.env.BAZA_A);
  if (process.argv[2] === '--tozala') { await a.db.dropDatabase(); process.exit(0); } // faqat yangi (shu serverdagi) baza, nusxa olingandan keyin
  if (process.argv[2]) { console.log(await a.db.collection(process.argv[2]).countDocuments({})); process.exit(0); }
  const b = await open(process.env.BAZA_B), A = await counts(a), B = await counts(b); let bad = 0, sum = 0;
  for (const k of Object.keys(A).sort()) { sum += A[k]; if (A[k] !== (B[k] || 0)) { bad += 1; console.log(`  ${k}: eskida ${A[k]}, yangida ${B[k] || 0}`); } }
  console.log(bad ? `${bad} ta bo'lim mos emas` : `Hammasi mos: ${Object.keys(A).length} bo'lim, ${sum} yozuv`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('Baza ochilmadi:', String(e.message).replace(/mongodb(\+srv)?:\/\/\S+/g, 'mongodb://***')); process.exit(2); });
