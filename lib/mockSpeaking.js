/**
 * Mock Speaking bahosi: ovoz o'quvchi telefonida matnga aylantiriladi (Vosk), server matnni baholaydi.
 * 4 mezon, har biri 0..5, ustoz mezonlari tartibida: [talaffuz, ravonlik, grammatika, so'z boyligi].
 * Talaffuz — tanigichning ishonch darajasidan taxminiy. Javob savolga mosligi tekshirilmaydi.
 */
require('./vendor/ge.js');
const COMMON = new Set("a an the i you he she it we they my your his her its our their me him us them is am are was were be been have has had do does did can could will would shall should may might must not no yes and or but so because if when while that this these those there here in on at to of for from with about very too also as than then what who where how why which".split(' '));
/* Matnda tinish belgisi va katta harf yo'q: faqat harflari o'zgargan tuzatish xato sanaladi */
const toza = (t) => String(t).toLowerCase().replace(/[^a-z ]/g, '');
const clamp = (n) => Math.max(0, Math.min(5, Math.round(n)));
const tokens = (t) => (t.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).map((x) => x.toLowerCase());

/** items: [{ k, text, conf }] — faqat shu haftaning savollari, har biri bir marta */
function clean(items, sec) {
  const keys = new Set(sec.parts.flatMap((p) => p.qs.map((q) => q.au))), out = new Map();
  for (const x of Array.isArray(items) ? items.slice(0, 20) : []) {
    if (!x || !keys.has(x.k) || out.has(x.k)) continue;
    out.set(x.k, { k: x.k, text: String(x.text || '').replace(/[^A-Za-z' ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500), conf: Math.max(0, Math.min(1, Number(x.conf) || 0)) });
  }
  return [...out.values()];
}
/** Juda kam so'z eshitilsa null: avtomatik baho qo'yilmaydi, ustoz eshitib baholaydi */
function grade(items, sec) {
  const all = items.flatMap((x) => tokens(x.text)), n = all.length;
  if (n < 5) return null;
  if (all.filter((w) => COMMON.has(w)).length / n < 0.2) return [0, 0, 0, 0];
  const total = sec.parts.reduce((a, p) => a + p.qs.length, 0), want = Math.max(20, sec.parts.reduce((a, p) => a + p.qs.length * (p.talk || 15), 0) * 0.5);
  const conf = items.reduce((a, x) => a + x.conf * tokens(x.text).length, 0) / n;
  const pron = conf >= 0.92 ? 5 : conf >= 0.84 ? 4 : conf >= 0.74 ? 3 : conf >= 0.62 ? 2 : 1;
  const flu = 5 * (0.5 * Math.min(1, n / want) + 0.5 * (items.filter((x) => tokens(x.text).length >= 3).length / total));
  let errs = 0;
  for (const x of items) {
    if (!x.text) continue;
    try { errs += (globalThis.GrammarEngine.analyze(x.text[0].toUpperCase() + x.text.slice(1) + '.').errors || []).filter((e) => toza(e.original) !== toza(e.correction)).length; } catch (e) { /* tekshirgich yiqilsa xato sanalmaydi */ }
  }
  const e100 = (100 * errs) / n, gram = e100 <= 1 ? 5 : e100 <= 3 ? 4 : e100 <= 6 ? 3 : e100 <= 10 ? 2 : 1;
  const vocab = (5 * new Set(all).size) / (want * 0.5);
  const cap = Math.min(5, Math.round((n / want) * 8));
  return [pron, flu, gram, vocab].map((v) => Math.min(clamp(v), cap));
}
module.exports = { clean, grade };
