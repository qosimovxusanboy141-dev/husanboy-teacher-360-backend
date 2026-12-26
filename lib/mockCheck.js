/** Mock testni serverda tekshirish (telefondagi hisob bilan bir xil qoida). Savollar: data/mock/wNN.json */
const fs = require('fs');
const path = require('path');
const cache = {};
const file = (w) => path.join(__dirname, '..', 'data', 'mock', `w${String(w).padStart(2, '0')}.json`);
function data(week) {
  if (!Number.isInteger(week) || week < 1 || week > 60) return null;
  if (cache[week] === undefined) { try { cache[week] = JSON.parse(fs.readFileSync(file(week), 'utf8')); } catch (e) { cache[week] = null; } }
  return cache[week];
}
const nz = (s) => String(s == null ? '' : s).toLowerCase().replace(/[’‘`]/g, "'").replace(/[.,!?]/g, '').replace(/\s+/g, ' ').trim();
function right(q, v) {
  if (v == null || v === '') return false;
  if (q.t === 'ord') return Array.isArray(v) && v.length === q.items.length && v.every((x, i) => Number(x) === i);
  if (Array.isArray(q.a)) return q.a.map(nz).includes(nz(v));
  return v === q.a;
}
/** { s:{L,R,G}, zaif:[...] } */
function score(m, answers) {
  const a = answers && typeof answers === 'object' ? answers : {}, s = {}, z = {};
  for (const sec of m.sec) {
    if (sec.k === 'W' || sec.k === 'S') continue;
    const qs = sec.parts.flatMap((p) => p.qs); let n = 0;
    for (const q of qs) { const ok = right(q, a[q.id]); z[q.tag] = z[q.tag] || [0, 0]; z[q.tag][1]++; if (ok) n++; else z[q.tag][0]++; }
    s[sec.k] = Math.round((100 * n) / qs.length);
  }
  const zaif = Object.entries(z).filter(([, x]) => (x[0] / x[1] >= 0.5 && x[0] > 1) || x[0] === x[1]).sort((p, q) => q[1][0] - p[1][0]).slice(0, 4).map((x) => x[0]);
  return { s, zaif };
}
/** Faqat haqiqiy savol kalitlari va qisqa qiymatlar saqlanadi */
function cleanAnswers(m, answers) {
  const out = {}, a = answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};
  for (const sec of m.sec) for (const p of sec.parts || []) for (const q of p.qs) {
    const v = a[q.id]; if (v == null) continue;
    if (typeof v === 'number') out[q.id] = v; else if (Array.isArray(v)) out[q.id] = v.slice(0, 14).map(Number).filter(Number.isInteger); else out[q.id] = String(v).slice(0, 80);
  }
  return out;
}
/** O'rtacha faqat baholangan bo'limlardan (Speaking ustoz baholaguncha hisobga kirmaydi) */
const avg = (s) => { const v = ['L', 'R', 'G', 'W', 'S'].map((k) => s[k]).filter((x) => x != null); return v.length ? Math.round(v.reduce((a, x) => a + x, 0) / v.length) : 0; };
const levelOf = (w) => ['A1', 'A2', 'B1', 'B2'][Math.floor((w - 1) / 15)];
const speakKeys = (m) => { const S = m.sec.find((x) => x.k === 'S'); return S ? S.parts.flatMap((p) => p.qs.map((q) => q.au)) : []; };
module.exports = { data, right, score, cleanAnswers, avg, levelOf, speakKeys, nz };
