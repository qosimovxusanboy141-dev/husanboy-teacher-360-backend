/**
 * Kun natijasi va guruhdagi kunlik o'rin.
 *  POST /api/student/day-score { day, score, acc?, on_time?, sec? } -> saqlaydi (bir kun uchun bitta, takror yuborish xavfsiz)
 *  GET  /api/student/day-rank?date=YYYY-MM-DD -> { pos, n, final, top }  (o'z guruhi ichida)
 * O'rin: ball kamayishi bo'yicha, teng bo'lsa kam vaqt sarflagan yuqorida. Kun tugagach (Toshkent 23:59) final = true.
 */
const DayScore = require('../models/DayScore');
const VocabScore = require('../models/VocabScore');
const { emit } = require('../lib/events');
const { TOTAL_DAYS } = require('../lib/course450');

const TZ = 5 * 3600000;
const todayKey = (now = Date.now()) => new Date(now + TZ).toISOString().slice(0, 10);
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** Lug'at testi natijasi: POST /api/student/vocab-score { day, pct, words } */
const postVocab = async (req, res) => {
  try {
    const b = req.body || {};
    const day = int(b.day, 1, TOTAL_DAYS), pct = int(b.pct, 0, 100), words = b.words == null ? 0 : (int(b.words, 0, 500) || 0);
    if (day == null || pct == null) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
    const date = todayKey();
    await VocabScore.updateOne({ user: req.user._id, day }, { $setOnInsert: { date, pct, words, group_name: req.user.group_name || null } }, { upsert: true });
    res.status(200).json({ ok: true, date });
  } catch (e) {
    if (e.code === 11000) return res.status(200).json({ ok: true });
    console.error('postVocab xatosi:', e); res.status(500).json({ message: 'Server xatosi' });
  }
};

const postScore = async (req, res) => {
  try {
    const b = req.body || {};
    const day = int(b.day, 1, TOTAL_DAYS), score = int(b.score, 0, 100);
    if (day == null || score == null) return res.status(400).json({ message: "Ma'lumot noto'g'ri" });
    const acc = b.acc == null ? null : int(b.acc, 0, 100);
    const sec = b.sec == null ? null : int(b.sec, 0, 24 * 3600);
    const date = todayKey();
    // Birinchi natija saqlanadi (keyin qayta yuborish ballni o'zgartirmaydi)
    const r = await DayScore.updateOne(
      { user: req.user._id, date, day },
      { $setOnInsert: { score, acc, sec, on_time: b.on_time !== false, group_name: req.user.group_name || null } },
      { upsert: true }
    );
    // telefon lug'at natijasini kun natijasi bilan ham yuboradi (oflayn yo'qolmasin)
    const vp = b.vocab == null ? null : int(b.vocab, 0, 100);
    if (vp != null) await VocabScore.updateOne({ user: req.user._id, day }, { $setOnInsert: { date, pct: vp, words: int(b.vocab_n, 0, 500) || 0, group_name: req.user.group_name || null } }, { upsert: true }).catch(() => {});
    const vs = r.upsertedCount ? await VocabScore.findOne({ user: req.user._id, day }).select('pct words').lean() : null;
    if (r.upsertedCount) await emit({ type: 'lesson_done', actor: req.user, student: req.user, notify: ['parents', 'teachers'], title: `${req.user.full_name}: ${day}-kun darsini bajardi — ${score} ball`, body: (vs ? `Lug'at testi: ${vs.pct}%${vs.words ? ` (${vs.words} so'z)` : ''} · ` : '') + (b.on_time === false ? 'Vaqtidan kech' : 'Vaqtida') + (sec ? ` · ${Math.round(sec / 60)} daqiqa` : ''), severity: score < 50 ? 'warn' : 'info', data: { day, score, on_time: b.on_time !== false } });
    res.status(200).json({ ok: true, date });
  } catch (e) {
    if (e.code === 11000) return res.status(200).json({ ok: true });
    console.error('postScore xatosi:', e); res.status(500).json({ message: 'Server xatosi' });
  }
};

async function rankFor(user, date) {
  const rows = await DayScore.find({ date, group_name: user.group_name || null }).select('user score sec').lean();
  // bir o'quvchining bir kunda bir nechta kun natijasi bo'lsa — eng yaxshisi olinadi
  const best = new Map();
  for (const r of rows) { const k = String(r.user), p = best.get(k); if (!p || r.score > p.score || (r.score === p.score && (r.sec ?? 1e9) < (p.sec ?? 1e9))) best.set(k, r); }
  const list = [...best.values()].sort((a, b) => b.score - a.score || (a.sec ?? 1e9) - (b.sec ?? 1e9));
  const pos = list.findIndex((r) => String(r.user) === String(user._id)) + 1;
  return { pos, n: list.length, list };
}

const getRank = async (req, res) => {
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : todayKey();
    const { pos, n } = await rankFor(req.user, date);
    res.status(200).json({ date, pos, n, final: date < todayKey() });
  } catch (e) { console.error('getRank xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

/** Haftalik oyna: yakshanba 20:00 (Toshkent) dan keyingi yakshanba 20:00 gacha */
function weekWindow(now = Date.now()) {
  const t = new Date(now + TZ); // Toshkent vaqti UTC maydonlarida
  const back = t.getUTCDay(); // 0 = yakshanba
  const start = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - back, 20) - TZ);
  if (start.getTime() > now) start.setTime(start.getTime() - 7 * 864e5);
  return { start, end: new Date(start.getTime() + 7 * 864e5) };
}

/**
 * GET /api/student/standings?period=week|month|all
 * Ball = kunlik dars natijalari yig'indisi. Haftalik reyting yakshanba 20:00 da nolga tushadi.
 * Javob: men (o'rnim, ballim, kunlar), top-20 (hamma guruhlar), guruhlar reytingi (o'quvchi boshiga o'rtacha).
 */
const standings = async (req, res) => {
  try {
    const User = require('../models/User');
    const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'week';
    const w = weekWindow();
    const q = period === 'week' ? { createdAt: { $gte: w.start, $lt: w.end } } : period === 'month' ? { date: { $gte: todayKey().slice(0, 8) + '01' } } : {};
    const agg = await DayScore.aggregate([{ $match: q }, { $group: { _id: '$user', pts: { $sum: '$score' }, days: { $sum: 1 } } }]);
    const studs = await User.find({ role: 'student', status: require('../lib/pause').ACTIVE }).select('full_name group_name avatar current_day').lean();
    const by = new Map(agg.map((a) => [String(a._id), a]));
    const rows = studs.map((s) => { const a = by.get(String(s._id)) || { pts: 0, days: 0 }; return { id: String(s._id), full_name: s.full_name, group: s.group_name || '', avatar: s.avatar || '', pts: a.pts, days: a.days }; })
      .sort((a, b) => b.pts - a.pts || b.days - a.days || a.full_name.localeCompare(b.full_name));
    const { publicName, publicPhoto } = require('../lib/publicName');
    rows.forEach((r, i) => { const mine = r.id === String(req.user._id); r.rank = r.pts > 0 ? i + 1 : null; r.full_name = publicName(r.full_name, mine); r.avatar = publicPhoto(r.avatar, mine) || ''; });
    const g = new Map();
    for (const r of rows) { if (!r.group) continue; const x = g.get(r.group) || { group: r.group, pts: 0, students: 0, active: 0 }; x.pts += r.pts; x.students++; if (r.days) x.active++; g.set(r.group, x); }
    const groups = [...g.values()].map((x) => ({ ...x, avg: x.students ? Math.round(x.pts / x.students) : 0 })).sort((a, b) => b.avg - a.avg || b.pts - a.pts);
    const meId = String(req.user._id), me = rows.find((r) => r.id === meId) || null;
    const inGroup = me ? rows.filter((r) => r.group === me.group) : [];
    res.status(200).json({
      period, resets_at: period === 'week' ? w.end : null, since: period === 'week' ? w.start : null,
      me: me ? { ...me, group_rank: me.pts > 0 ? inGroup.findIndex((r) => r.id === meId) + 1 : null, group_size: inGroup.length, total: rows.length, group_place: groups.findIndex((x) => x.group === me.group) + 1 } : null,
      top: rows.filter((r) => r.pts > 0).slice(0, 20), groups,
    });
  } catch (e) { console.error('standings xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

module.exports = { postScore, postVocab, getRank, rankFor, todayKey, standings, weekWindow };
