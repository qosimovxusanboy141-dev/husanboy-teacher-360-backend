/**
 * Unvonlar (har kuni 21:00, Toshkent):
 *  Kunlik:  Kun qahramoni (asosiy kurs va Kids alohida), Guruh yulduzi (har guruh), Seriya ustasi
 *  Yakshanba: Hafta qahramoni, Tez o'sgan      Oy oxiri: Oy chempioni
 *  Ustoz tanlovi — ustoz haftada bir marta beradi. Qahramonlar zali — 3 kun ketma-ket Kun qahramoni bo'lganga.
 * Natija oynasi: oldingi kun 21:00 dan shu kun 21:00 gacha. Unvon keyingi hisobgacha ko'rinadi.
 * Ota-ona "ko'rsatmang" desa (share_off) — o'quvchi unvonlarda qatnashmaydi.
 */
const User = require('../models/User');
const DayScore = require('../models/DayScore');
const KidsScore = require('../models/KidsScore');
const VocabScore = require('../models/VocabScore');
const Honor = require('../models/Honor');
const D = require('./dayStatus');
const { emit } = require('./events');
const P = require('./pause');
const { publicName } = require('./publicName');

const TZ = 5 * 3600e3;
const bnd = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 21) - TZ); };
const tashDate = (dt) => new Date(new Date(dt).getTime() + TZ).toISOString().slice(0, 10);
const LABEL = { vocab_hero: "Lug'at qahramoni", vocab_streak: "Lug'at seriyasi", day_hero: 'Kun qahramoni', group_star: 'Guruh yulduzi', streak: 'Seriya ustasi', week_hero: 'Hafta qahramoni', month_champ: 'Oy chempioni', fast_grow: "Tez o'sgan", teacher_choice: 'Ustoz tanlovi', hall_of_fame: 'Qahramonlar zali' };
const ORDER = Object.keys(LABEL);
const valueText = (h) => (h.kind === 'vocab_hero' ? `${h.value}%` : h.kind === 'vocab_streak' ? `${h.value} kun 80%+` : h.kind === 'streak' ? `${h.value} kun ketma-ket` : h.kind === 'fast_grow' ? `+${h.value} ball` : h.kind === 'teacher_choice' || h.kind === 'hall_of_fame' ? '' : h.track === 'kids' && ['day_hero', 'group_star'].includes(h.kind) ? `${h.value}%` : `${h.value} ball`);

async function roster() {
  const st = await User.find({ role: 'student', status: P.ACTIVE, share_off: { $ne: true } }).select('full_name group_name program status pause freezes').lean();
  return new Map(st.map((s) => [String(s._id), s]));
}

/** [from,to) oralig'idagi natijalar: track bo'yicha har o'quvchiga eng yaxshi (kunlik) yoki yig'indi (davr) */
async function results(R, from, to, mode = 'best') {
  const out = { main: new Map(), kids: new Map() };
  const mainIds = [], kidsIds = [];
  for (const [id, s] of R) (s.program === 'kids' ? kidsIds : mainIds).push(s._id);
  for (const r of await DayScore.find({ user: { $in: mainIds }, createdAt: { $gte: from, $lt: to } }).select('user score sec createdAt').lean()) {
    const k = String(r.user), p = out.main.get(k);
    if (mode === 'sum') { out.main.set(k, { score: (p ? p.score : 0) + r.score, days: (p ? p.days : 0) + 1, at: r.createdAt }); continue; }
    if (!p || r.score > p.score || (r.score === p.score && (r.sec ?? 1e9) < (p.sec ?? 1e9))) out.main.set(k, { score: r.score, sec: r.sec ?? 1e9, at: r.createdAt, cnt: (p ? p.cnt : 0) + 1 });
    else p.cnt = (p.cnt || 1) + 1;
  }
  const perN = new Map();
  for (const r of await KidsScore.find({ user: { $in: kidsIds }, createdAt: { $gte: from, $lt: to } }).select('user n best createdAt').lean()) {
    const k = String(r.user);
    if (mode === 'sum') { const key = `${k}:${r.n}`; const p = perN.get(key); if (!p || r.best > p.best) perN.set(key, { k, best: r.best, at: r.createdAt }); continue; }
    const p = out.kids.get(k);
    if (!p || r.best > p.score) out.kids.set(k, { score: r.best, sec: 0, at: r.createdAt, cnt: (p ? p.cnt : 0) + 1 });
    else p.cnt = (p.cnt || 1) + 1;
  }
  if (mode === 'sum') for (const v of perN.values()) { const p = out.kids.get(v.k); out.kids.set(v.k, { score: (p ? p.score : 0) + v.best, days: (p ? p.days : 0) + 1, at: v.at }); }
  return out;
}
const ranked = (m) => [...m.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.score - a.score || (a.sec ?? 0) - (b.sec ?? 0) || (b.cnt || 0) - (a.cnt || 0) || new Date(a.at) - new Date(b.at));

async function give(R, { kind, track, period, group_name = '', id, value, from, until, note = '' }) {
  const s = R.get(id); if (!s) return null;
  const doc = { kind, track, period, group_name, user: s._id, user_name: publicName(s.full_name), value, note, from, until, ...(kind !== 'teacher_choice' ? { auto_key: [kind, track, period, group_name].join('|') } : {}) };
  if (kind !== 'teacher_choice' && await Honor.exists({ kind, track, period, group_name })) return null;
  let h = null;
  try { h = await Honor.create(doc); } catch (e) { if (e && e.code === 11000) return null; throw e; }
  if (h) {
    const v = valueText(doc);
    const when = kind === 'week_hero' || kind === 'fast_grow' ? 'Unvon bir hafta turadi.' : kind === 'month_champ' ? 'Unvon bir oy turadi.' : 'Unvon ertaga 21:00 gacha turadi.';
    await emit({ type: 'honor', key: `honor:${kind}:${track}:${period}:${group_name}`, student: s, notify: ['parents', 'student'], title: `${s.full_name} — ${LABEL[kind]}!${group_name && kind === 'group_star' ? ` (${group_name})` : ''}`, body: `${v ? `${v}. ` : ''}${note ? `${note}. ` : ''}${when}`, data: { kind, track } });
  }
  return h;
}

/** Ketma-ket kunlar soni (sana to'plami, D yoki D-1 da tugaydi). Muzlatilgan kunlar sanalmaydi, lekin seriyani ham uzmaydi. */
function streakOf(dates, d, off = []) {
  let cur = dates.has(d) ? d : D.addDays(d, -1), n = 0;
  for (;;) { if (dates.has(cur)) n++; else if (!P.inRanges(off, cur)) return n; cur = D.addDays(cur, -1); }
}

async function computeDaily(d) {
  const R = await roster();
  const from = bnd(D.addDays(d, -1)), to = bnd(d), until = bnd(D.addDays(d, 1));
  const res = await results(R, from, to);
  const out = { day_hero: 0, group_star: 0, streak: 0, hall_of_fame: 0 };
  for (const track of ['main', 'kids']) {
    const list = ranked(res[track]).filter((x) => x.score > 0);
    // Kun qahramoni (3 kun ketma-ket g'olib bo'lgan bo'lsa — Qahramonlar zali, unvon keyingisiga)
    const prev = await Honor.find({ kind: 'day_hero', track, period: { $in: [1, 2, 3].map((i) => D.addDays(d, -i)) }, revoked: { $ne: true } }).select('user period').lean();
    for (const x of list) {
      const wins = prev.filter((h) => String(h.user) === x.id).length;
      if (wins >= 3) {
        const hof = await Honor.exists({ kind: 'hall_of_fame', user: x.id, createdAt: { $gte: new Date(to.getTime() - 7 * 864e5) } });
        if (!hof && await give(R, { kind: 'hall_of_fame', track, period: d, group_name: `u:${x.id}`, id: x.id, value: 3, from: to, until: new Date(to.getTime() + 7 * 864e5), note: "3 kun ketma-ket Kun qahramoni bo'ldi" })) out.hall_of_fame++;
        continue;
      }
      if (await give(R, { kind: 'day_hero', track, period: d, id: x.id, value: x.score, from: to, until })) out.day_hero++;
      break;
    }
    // Guruh yulduzi
    const seen = new Set();
    for (const x of list) {
      const g = R.get(x.id)?.group_name; if (!g || seen.has(g)) continue; seen.add(g);
      if (await give(R, { kind: 'group_star', track, period: d, group_name: g, id: x.id, value: x.score, from: to, until })) out.group_star++;
    }
  }
  // Lug'at qahramoni (asosiy kurs): eng yuqori foiz, teng bo'lsa ko'proq so'z, keyin ertaroq ishlagan
  const mainIds = [...R.values()].filter((s) => s.program !== 'kids').map((s) => s._id);
  const vrows = await VocabScore.find({ user: { $in: mainIds }, createdAt: { $gte: from, $lt: to } }).select('user pct words createdAt').lean();
  const vbest = new Map();
  for (const v of vrows) { const k = String(v.user), p = vbest.get(k); if (!p || v.pct > p.pct || (v.pct === p.pct && v.words > p.words)) vbest.set(k, v); }
  const vlist = [...vbest.entries()].sort((a, b) => b[1].pct - a[1].pct || b[1].words - a[1].words || new Date(a[1].createdAt) - new Date(b[1].createdAt));
  if (vlist[0] && vlist[0][1].pct >= 80 && await give(R, { kind: 'vocab_hero', track: 'main', period: d, id: vlist[0][0], value: vlist[0][1].pct, from: to, until, note: vlist[0][1].words ? `${vlist[0][1].words} so'z` : '' })) out.vocab_hero = 1;
  // Lug'at seriyasi: ketma-ket kunlar 80%+
  const vsince = D.addDays(d, -90), vdates = new Map();
  for (const v of await VocabScore.find({ user: { $in: mainIds }, date: { $gte: vsince, $lte: d }, pct: { $gte: 80 } }).select('user date createdAt').lean()) {
    if (new Date(v.createdAt) >= to) continue; const s = vdates.get(String(v.user)) || new Set(); s.add(v.date); vdates.set(String(v.user), s);
  }
  let vb = null;
  for (const [id, set] of vdates) { const n = streakOf(set, d, P.ranges(R.get(id))); const p = (vbest.get(id) || {}).pct || 0; if (n >= 3 && (!vb || n > vb.n || (n === vb.n && p > vb.p))) vb = { id, n, p }; }
  if (vb && await give(R, { kind: 'vocab_streak', track: 'main', period: d, id: vb.id, value: vb.n, from: to, until })) out.vocab_streak = 1;
  // Seriya ustasi
  const since = D.addDays(d, -90);
  const dates = new Map();
  const add = (id, dt) => { const s = dates.get(id) || new Set(); s.add(dt); dates.set(id, s); };
  const ids = [...R.values()].map((s) => s._id);
  for (const r of await DayScore.find({ user: { $in: ids }, date: { $gte: since, $lte: d } }).select('user date createdAt').lean()) if (new Date(r.createdAt) < to) add(String(r.user), r.date);
  for (const r of await KidsScore.find({ user: { $in: ids }, createdAt: { $gte: bnd(since), $lt: to } }).select('user createdAt').lean()) add(String(r.user), tashDate(r.createdAt));
  for (const track of ['main', 'kids']) {
    let best = null;
    for (const [id, set] of dates) {
      const s = R.get(id); if (!s || (s.program === 'kids') !== (track === 'kids')) continue;
      const n = streakOf(set, d, P.ranges(s)), sc = (res[track].get(id) || {}).score || 0;
      if (n >= 3 && (!best || n > best.n || (n === best.n && sc > best.sc))) best = { id, n, sc };
    }
    if (best && await give(R, { kind: 'streak', track, period: d, id: best.id, value: best.n, from: to, until })) out.streak++;
  }
  return out;
}

async function computeWeekly(d) {
  const R = await roster();
  const to = bnd(d), from = bnd(D.addDays(d, -7)), pfrom = bnd(D.addDays(d, -14)), until = bnd(D.addDays(d, 7));
  const cur = await results(R, from, to, 'sum'), prev = await results(R, pfrom, from, 'sum');
  const out = { week_hero: 0, fast_grow: 0 };
  for (const track of ['main', 'kids']) {
    const list = ranked(cur[track]).filter((x) => x.score > 0);
    if (list[0] && await give(R, { kind: 'week_hero', track, period: d, id: list[0].id, value: list[0].score, from: to, until })) out.week_hero++;
    let g = null;
    for (const x of list) { const p = prev[track].get(x.id); if (!p || !p.score) continue; const diff = x.score - p.score; if (diff > 0 && (!g || diff > g.diff)) g = { id: x.id, diff }; }
    if (g && await give(R, { kind: 'fast_grow', track, period: d, id: g.id, value: g.diff, from: to, until })) out.fast_grow++;
  }
  return out;
}

async function computeMonthly(d) {
  const R = await roster();
  const first = `${d.slice(0, 8)}01`, to = bnd(d), from = bnd(D.addDays(first, -1));
  const nextEnd = (() => { const [y, m] = d.split('-').map(Number); const e = new Date(Date.UTC(y, m + 1, 0)); return e.toISOString().slice(0, 10); })();
  const cur = await results(R, from, to, 'sum');
  const out = { month_champ: 0 };
  for (const track of ['main', 'kids']) {
    const list = ranked(cur[track]).filter((x) => x.score > 0);
    if (list[0] && await give(R, { kind: 'month_champ', track, period: d, id: list[0].id, value: list[0].score, from: to, until: bnd(nextEnd) })) out.month_champ++;
  }
  return out;
}

/** Hozir amaldagi unvonlar (har tur bo'yicha eng oxirgisi) */
async function current(now = new Date()) {
  const rows = await Honor.find({ until: { $gt: now }, from: { $lte: now }, revoked: { $ne: true } }).sort({ from: -1 }).lean();
  const latest = new Map();
  for (const h of rows) {
    const key = h.kind === 'teacher_choice' || h.kind === 'hall_of_fame' ? String(h._id) : `${h.kind}:${h.track}:${h.group_name}`;
    if (!latest.has(key)) latest.set(key, h);
  }
  return [...latest.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.track.localeCompare(b.track) || a.group_name.localeCompare(b.group_name))
    .map((h) => ({ id: String(h._id), kind: h.kind, label: LABEL[h.kind], track: h.track, user_id: String(h.user), name: h.user_name, group: h.kind === 'hall_of_fame' ? '' : h.group_name, value: h.value, value_text: valueText(h), note: h.note, by: h.by_name, from: h.from, until: h.until }));
}

module.exports = { computeDaily, computeWeekly, computeMonthly, current, give, roster, streakOf, LABEL, bnd };
