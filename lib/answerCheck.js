/** Javobni tekshirish (ilovadagi BookHomework.jsx bilan bir xil qoidalar): katta-kichik harf, tinish belgilari, qisqartmalar farq qilmaydi. */
const strip = (s) => String(s || '').replace(/<[^>]+>/g, '');
const CONTR = [[/\bcan'?t\b/g, 'cannot'], [/\bwon'?t\b/g, 'will not'], [/\b(do|does|did|is|are|was|were|has|have|had|should|would|could|must)nt\b/g, '$1 not'], [/\bi'm\b/g, 'i am'], [/n't\b/g, ' not'], [/\bcan not\b/g, 'cannot'], [/'re\b/g, ' are'], [/'ve\b/g, ' have'], [/'ll\b/g, ' will'], [/'d\b/g, ' would'], [/\b(he|she|it|that|there|what|who|where)'s\b/g, '$1 is']];
function norm(s) {
  let x = strip(s).toLowerCase().replace(/ɪ/g, 'i').replace(/[‘’`´ʼʻ]/g, "'").replace(/\([^)]*\)/g, ' ');
  for (const [r, v] of CONTR) x = x.replace(r, v);
  return x.replace(/[.,!?;:"«»“”→]/g, ' ').replace(/\s+/g, ' ').trim();
}
function variants(a) {
  const s = strip(a).replace(/\s+—\s+.*$/, '').trim();
  if (/^\/[^/]+\/$/.test(s)) return [norm(s.slice(1, -1))];
  if (/^[—–-]\s*(\(|$)/.test(s) || /^[—–-]$/.test(s)) return [''];
  return s.split(/\s*\/\s*|\s*;\s*|\s+yoki\s+/).map(norm).filter((v, i, arr) => v !== '' || arr.length === 1);
}
const selfCheck = (it) => /erkin/i.test(strip(it.a)) || strip(it.a).split(/\s+/).length > 12;
function isRight(it, input) {
  if (it.opts) return norm(input) === norm(it.a);
  const v = variants(it.a), n = norm(String(input || '').replace(/^\s*\/|\/\s*$/g, ''));
  return v.includes(n) || (v.includes('') && /^[—–-]*$/.test(n));
}
module.exports = { norm, variants, selfCheck, isRight, strip };
