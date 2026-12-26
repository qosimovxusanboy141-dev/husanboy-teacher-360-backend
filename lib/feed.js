/**
 * Ulashsa bo'ladigan natijalar faqat haqiqiy ma'lumotdan yasaladi (o'quvchi raqam kirita olmaydi).
 */
const DayScore = require('../models/DayScore');
const KidsScore = require('../models/KidsScore');
const VocabScore = require('../models/VocabScore');
const KidsState = require('../models/KidsState');
const CourseState = require('../models/CourseState');
const Exam = require('../models/Exam');
const { MockResult } = require('../models/Mock');
const Honor = require('../models/Honor');
const D = require('./dayStatus');
const { LABEL } = require('./honors');

const LV = ['A1', 'A2', 'B1', 'B2'];
const MK = { exam: 'Daraja imtihoni', topic: 'Mavzu testi', week: 'Haftalik mock', mix: 'Aralash mock', mock: 'Mock test' };
const tashDate = (dt) => new Date(new Date(dt).getTime() + 5 * 3600e3).toISOString().slice(0, 10);
function streakOf(set, d) { let cur = set.has(d) ? d : D.addDays(d, -1), n = 0; while (set.has(cur)) { n++; cur = D.addDays(cur, -1); } return n; }

async function candidates(user) {
  const out = [], uid = user._id, now = Date.now(), kids = user.program === 'kids';
  const add = (c) => out.push({ track: kids ? 'kids' : 'main', ...c });
  const since7 = new Date(now - 7 * 864e5);
  // Kunlik natija (asosiy kurs)
  const ds = await DayScore.find({ user: uid }).select('date day score createdAt').sort({ createdAt: -1 }).limit(400).lean();
  const vsAll = await VocabScore.find({ user: uid }).select('day date pct words createdAt').sort({ createdAt: -1 }).limit(400).lean();
  const vByDay = new Map(vsAll.map((v) => [v.day, v]));
  const vGood = new Set(vsAll.filter((v) => v.pct >= 80).map((v) => v.date));
  const vStreakAt = (date) => { let cur = date, n = 0; while (vGood.has(cur)) { n++; cur = D.addDays(cur, -1); } return n; };
  const lvOf = (day) => LV[Math.min(3, Math.floor((day - 1) / 90))] || '';
  for (const r of ds) if (new Date(r.createdAt) >= since7 && r.score >= 70) {
    const v = vByDay.get(r.day), stats = [{ label: 'Kun balli', value: `${r.score}` }];
    if (r.acc != null) stats.push({ label: 'Aniqlik', value: `${r.acc}%` });
    if (v) stats.push({ label: "Lug'at testi", value: `${v.pct}%` });
    stats.push({ label: 'Vaqtida', value: r.on_time === false ? 'Kech' : 'Ha' });
    add({ key: `ds:${r.date}:${r.day}`, kind: 'day_result', title: `${r.day}-kun natijasi`, sub: lvOf(r.day) ? `${lvOf(r.day)} daraja` : '', value: r.score, unit: 'ball', level: lvOf(r.day), at: r.createdAt, stats });
  }
  // Lug'at testi (eng muhimi): 80%+ natijalar va o'rganilgan so'zlar soni
  const vs = vsAll;
  for (const v of vs) if (new Date(v.createdAt) >= since7 && v.pct >= 80) {
    const sk = vStreakAt(v.date), stats = [{ label: 'Natija', value: `${v.pct}%` }];
    if (v.words) stats.push({ label: "So'zlar", value: `${v.words}` });
    if (sk >= 2) stats.push({ label: 'Ketma-ket 80%+', value: `${sk} kun` });
    add({ key: `vs:${v.day}`, kind: 'vocab', title: `${v.day}-kun lug'at testi`, sub: v.words ? `${v.words} ta yangi so'z` : "Kun lug'ati", value: v.pct, unit: '%', level: lvOf(v.day), at: v.createdAt, stats });
  }
  const good = vs.filter((v) => v.pct >= 80), learned = good.reduce((a, v) => a + (v.words || 0), 0);
  for (const m of [5000, 3000, 2000, 1000, 500, 250]) if (learned >= m) { add({ key: `wd:${m}`, kind: 'words', title: `${m.toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} ta so'z o'rganildi`, sub: "Kunlik lug'at testlari 80%+ bilan", value: m, unit: "so'z", at: new Date(), stats: [{ label: "So'zlar", value: `${learned}` }, { label: 'Testlar', value: `${good.length}` }, { label: "O'rtacha", value: `${Math.round(good.reduce((a, v) => a + v.pct, 0) / good.length)}%` }] }); break; }
  // Daraja tugatildi
  const days = new Set(ds.map((r) => r.day));
  LV.forEach((L, i) => {
    if (!days.has((i + 1) * 90)) return;
    const r = ds.find((x) => x.day === (i + 1) * 90), inL = ds.filter((x) => x.day > i * 90 && x.day <= (i + 1) * 90), vL = vsAll.filter((x) => x.day > i * 90 && x.day <= (i + 1) * 90);
    const avg = (a, f) => (a.length ? Math.round(a.reduce((s, x) => s + f(x), 0) / a.length) : null);
    const stats = [{ label: 'Kunlar', value: '90' }];
    if (inL.length) stats.push({ label: "O'rtacha ball", value: `${avg(inL, (x) => x.score)}` });
    if (vL.length) { stats.push({ label: "Lug'at o'rtacha", value: `${avg(vL, (x) => x.pct)}%` }); stats.push({ label: "So'zlar", value: `${vL.filter((x) => x.pct >= 80).reduce((s, x) => s + (x.words || 0), 0)}` }); }
    add({ key: `lv:${L}`, kind: 'level_done', title: `${L} darajasi tugatildi`, sub: '90 kunlik bosqich', value: (i + 1) * 90, unit: 'kun', level: L, at: r.createdAt, stats });
  });
  // Mock va daraja imtihoni, Multilevel mock (kurs ichidagi test tizimi)
  const cs = await CourseState.findOne({ user: uid }).select('state.mk').lean();
  const mk = (cs && cs.state && cs.state.mk) || {};
  for (const h of (Array.isArray(mk.hist) ? mk.hist : [])) {
    if (!h || h.k === 'bank' || !(Number(h.d) > now - 14 * 864e5) || !(Number(h.p) >= 70)) continue;
    const exam = h.k === 'exam' && Number(h.p) >= 80;
    const n = Number(h.n) || 0, p = Math.round(Number(h.p));
    const stats = [{ label: 'Natija', value: `${p}%` }, { label: 'Savollar', value: `${n}` }, { label: "To'g'ri javob", value: `${Math.round((n * p) / 100)}` }];
    if (exam) stats.push({ label: "O'tish chegarasi", value: '80%' });
    add({ key: `mk:${h.d}`, kind: exam ? 'level_exam' : 'mock', title: exam ? `${h.L || ''} daraja imtihoni topshirildi`.trim() : `${MK[h.k] || 'Mock test'}${h.L ? ` · ${h.L}` : ''}`, sub: `${n} ta savol`, value: p, unit: '%', level: h.L || '', at: new Date(Number(h.d)), stats });
  }
  for (const e of (Array.isArray(mk.ex) ? mk.ex : [])) if (e && Number(e.d) > now - 30 * 864e5 && Number(e.t) > 0) add({ key: `ml:${e.d}`, kind: 'multilevel', title: `Multilevel mock${e.L ? ` · ${e.L}` : ''}`, sub: e.one ? "Bitta bo'lim" : "To'liq test", value: Math.round(Number(e.t)), unit: 'ball', level: e.L || '', at: new Date(Number(e.d)) });
  // Haftalik mock (ustoz tasdiqlagan, 60% va undan yuqori)
  for (const r of await MockResult.find({ user: uid, status: 'done', avg: { $gte: 60 }, graded_at: { $gte: new Date(now - 30 * 864e5) } }).select('week level s avg graded_at').lean()) {
    const exam = r.week % 15 === 0 && r.avg >= 80;
    add({ key: `mw:${r.week}`, kind: exam ? 'level_exam' : 'mock', title: exam ? `${r.level} daraja imtihoni topshirildi` : `${r.level}, ${r.week}-hafta mock`, sub: 'Haftalik mock', value: r.avg, unit: '%', level: r.level, at: r.graded_at, stats: [['Listening', 'L'], ['Reading', 'R'], ['Grammatika', 'G'], ['Writing', 'W'], ['Speaking', 'S']].filter(([, k]) => r.s[k] != null).map(([label, k]) => ({ label, value: `${r.s[k]}%` })) });
  }
  // Markaz imtihoni (o'tgan bo'lsa)
  for (const x of await Exam.find({ 'attempts.user': uid }).select('title level attempts').lean()) {
    const a = (x.attempts || []).filter((t) => String(t.user) === String(uid) && t.passed && t.finished).sort((p, q) => q.pct - p.pct)[0];
    if (a) add({ key: `ex:${x._id}`, kind: 'exam', title: x.title || `${x.level} nazorat imtihoni`, sub: 'Markaz imtihoni topshirildi', value: Math.round(a.pct), unit: '%', level: x.level, at: a.finished, stats: [{ label: 'Natija', value: `${Math.round(a.pct)}%` }, ...(a.total ? [{ label: "To'g'ri javob", value: `${a.correct}/${a.total}` }] : []), { label: 'Daraja', value: x.level }] });
  }
  // Seriya (30/60/100 kun)
  const dates = new Set(ds.map((r) => r.date));
  const ks = await KidsScore.find({ user: uid }).select('n best createdAt').sort({ createdAt: -1 }).limit(400).lean();
  ks.forEach((r) => dates.add(tashDate(r.createdAt)));
  const n = streakOf(dates, D.tashkentNow().date);
  for (const m of [100, 60, 30]) if (n >= m) { add({ key: `st:${m}:${D.addDays(D.tashkentNow().date, -(n - 1))}`, kind: 'streak', title: `${m} kun ketma-ket`, sub: 'Bir kun ham qoldirmadi', value: m, unit: 'kun', at: new Date(), stats: [{ label: 'Seriya', value: `${n} kun` }, { label: 'Maqsad', value: `${m} kun` }] }); break; }
  // Kids: kun natijasi va kitob 100%
  for (const r of ks) if (new Date(r.createdAt) >= since7 && r.best >= 80) add({ key: `kd:${r.n}`, kind: 'kids_day', title: `${r.n}-kun`, sub: r.n <= 100 ? '1-kitob' : '2-kitob', value: r.best, unit: '%', at: r.createdAt, stats: [{ label: 'Natija', value: `${r.best}%` }, { label: 'Kitob', value: r.n <= 100 ? '1-kitob' : '2-kitob' }, { label: 'Kun', value: `${r.n <= 100 ? r.n : r.n - 100}` }] });
  const kst = await KidsState.findOne({ user: uid }).select('data').lean();
  if (kst) {
    let p = {}; try { p = JSON.parse(kst.data || '{}').prog || {}; } catch (e) { p = {}; }
    const all = (a, b) => { for (let i = a; i <= b; i++) if (!(p[i] && p[i].done)) return false; return true; };
    if (all(1, 100)) add({ track: 'kids', key: 'kb:1', kind: 'book', title: '1-kitob 100% tugatildi', sub: '100 kun', value: 100, unit: '%', at: new Date(), stats: [{ label: 'Kunlar', value: '100/100' }, { label: 'Kitob', value: '1-kitob' }] });
    if (all(101, 200)) add({ track: 'kids', key: 'kb:2', kind: 'book', title: '2-kitob 100% tugatildi', sub: '100 kun', value: 100, unit: '%', at: new Date(), stats: [{ label: 'Kunlar', value: '100/100' }, { label: 'Kitob', value: '2-kitob' }] });
  }
  // Unvonlar
  for (const h of await Honor.find({ user: uid, revoked: { $ne: true }, from: { $gte: since7 } }).lean()) add({ track: h.track, key: `hn:${h._id}`, kind: 'honor', title: LABEL[h.kind], sub: h.kind === 'group_star' ? h.group_name : (h.note || ''), value: h.value || 0, unit: h.kind === 'streak' ? 'kun' : h.kind === 'teacher_choice' || h.kind === 'hall_of_fame' ? '' : 'ball', level: h.kind, at: h.from, stats: [{ label: 'Unvon', value: LABEL[h.kind] }, ...(h.value ? [{ label: h.kind === 'streak' || h.kind === 'vocab_streak' ? 'Kunlar' : h.kind === 'vocab_hero' ? 'Natija' : 'Ball', value: h.kind === 'vocab_hero' ? `${h.value}%` : `${h.value}` }] : []), ...(h.group_name && !h.group_name.startsWith('u:') ? [{ label: 'Guruh', value: h.group_name }] : [])] });
  const seen = new Set();
  return out.filter((c) => (seen.has(c.key) ? false : seen.add(c.key))).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 40);
}
module.exports = { candidates };
