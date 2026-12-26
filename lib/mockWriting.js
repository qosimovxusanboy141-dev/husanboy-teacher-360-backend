/**
 * Mock Writing'ni serverda, tashqi xizmatsiz baholash. 4 mezon, har biri 0..5:
 * [topshiriq bajarilishi, grammatika, so'z boyligi, imlo va belgilar] — ustoz mezonlari bilan bir xil tartib.
 * Bu sun'iy intellekt emas: matn ma'nosini tushunmaydi (hajm, talab bandlari, grammatika qoidalari).
 */
require('./vendor/ge.js'); // globalThis.GrammarEngine (ilovadagi tekshirgichning o'zi)
const COMMON = new Set("a an the i you he she it we they my your his her its our their me him us them is am are was were be been being have has had do does did can could will would shall should may might must not no yes and or but so because if when while that this these those there here in on at to of for from with about very too also as than then what who where how why which".split(' '));
const MECH = /capital|punct|apostrophe|space|spacing/i;
const clamp = (n) => Math.max(0, Math.min(5, Math.round(n)));
const tokens = (t) => (t.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).map((x) => x.toLowerCase());
const grams = (w) => { const o = []; for (let i = 0; i + 5 <= w.length; i++) o.push(w.slice(i, i + 5).join(' ')); return o; };

function grade(text, sec) {
  const t = String(text || '').replace(/[’‘`]/g, "'").trim();
  const sents = t.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const uniq = [...new Map(sents.map((x) => [x.toLowerCase(), x])).values()]; // takrorlangan gap bir marta
  const body = uniq.join(' '), words = tokens(body), n = words.length;
  if (!n) return [0, 0, 0, 0];
  if (n >= 5 && words.filter((w) => COMMON.has(w)).length / n < 0.2) return [0, 0, 0, 0]; // inglizcha gap emas
  const min = (sec.words && sec.words[0]) || 20, ratio = Math.min(1, n / min);
  const checks = sec.check || [];
  const met = checks.filter(([, re, m]) => (body.match(new RegExp(re, 'gi')) || []).length >= (m || 1)).length;
  const task = 5 * (0.5 * ratio + 0.5 * (checks.length ? met / checks.length : ratio));
  let errs = [];
  try { errs = globalThis.GrammarEngine.analyze(t).errors || []; } catch (e) { errs = []; }
  const e100 = (100 * errs.filter((x) => !MECH.test(String(x.id || ''))).length) / Math.max(tokens(t).length, 1);
  const gram = e100 <= 1 ? 5 : e100 <= 3 ? 4 : e100 <= 6 ? 3 : e100 <= 10 ? 2 : 1;
  const vocab = (5 * new Set(words).size) / (min * 0.6);
  const mech = (5 * sents.filter((x) => /^["']?[A-Z0-9]/.test(x) && /[.!?]["']?$/.test(x)).length) / sents.length;
  const cap = Math.min(5, Math.round(ratio * 6)); // juda qisqa matn yuqori ball ololmaydi
  const out = [task, gram, vocab, mech].map((v) => Math.min(clamp(v), cap));
  const model = new Set(grams(tokens(String(sec.model || '').replace(/[’‘`]/g, "'")))), mine = grams(words);
  if (mine.length > 5 && mine.filter((g) => model.has(g)).length / mine.length > 0.6) return out.map((v) => Math.min(v, 1)); // namunadan ko'chirilgan
  return out;
}
module.exports = { grade };
