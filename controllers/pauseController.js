/**
 * Muzlatish va arxiv (faqat rahbar). Mantiq: lib/pause.js
 *  GET  /api/pause                    -> { today, active, frozen: [...], archived: [...] }
 *  GET  /api/pause/:id                -> muzlatish oynasi uchun: qaysi kundan mumkin, to'lov qachongacha
 *  POST /api/pause/:id/freeze         { from, until|null, reason }   muzlatish yoki qaytish kunini o'zgartirish
 *  POST /api/pause/:id/back           «Qaytdi» yoki rejadagi muzlatishni bekor qilish
 *  POST /api/pause/:id/keep           "Hali yo'q" (qaytishi noma'lum bo'lsa, keyingi savol 14 kundan keyin)
 *  POST /api/pause/:id/archive        { reason }
 *  POST /api/pause/:id/restore
 */
const User = require('../models/User');
const D = require('../lib/dayStatus');
const P = require('../lib/pause');
const { debtOf } = require('./billingController');

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message, ...(e.extra || {}) }); console.error('muzlatish xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const withId = (fn) => wrap(async (req, res) => { if (!isId(req.params.id)) return res.status(404).json({ message: "O'quvchi topilmadi" }); await fn(req, res); });
const local = (d) => (d ? D.tashkentNow(new Date(d)).date : null);

/** Ro'yxat qatori */
function row(u, today) {
  const p = P.view(u, { pay: true }), asks = p.kind === 'frozen' && !p.until;
  return {
    id: String(u._id), uid: u.uid || null, full_name: u.full_name, group_name: u.group_name || null, paid_until: local(u.subscription_end_date), debt: debtOf(u), ...p,
    ask: asks && !!u.pause.ask_on && u.pause.ask_on <= today, long: asks && p.days >= P.LONG_DAYS,
    ...(p.kind === 'archived' ? { archived_on: local(u.pause.archived_at) } : {}),
  };
}

const list = wrap(async (req, res) => {
  const today = D.tashkentNow().date;
  const [us, active] = await Promise.all([
    User.find({ role: 'student', 'pause.from': { $exists: true } }).select(`${P.SEL} payments`).sort({ full_name: 1 }).lean(),
    User.countDocuments({ role: 'student', status: P.NOT_PAUSED }),
  ]);
  const rows = us.map((u) => row(u, today));
  // Avval javob kutayotganlar, keyin qaytish sanasi yaqinlari; rejadagilar va noma'lumlar oxirida
  const order = (r) => (r.ask ? '0' : r.kind === 'planned' ? `2${r.from}` : r.until ? `1${r.until}` : '3');
  res.status(200).json({
    today, active,
    frozen: rows.filter((r) => r.kind !== 'archived').sort((a, b) => order(a).localeCompare(order(b)) || a.full_name.localeCompare(b.full_name)),
    archived: rows.filter((r) => r.kind === 'archived').sort((a, b) => String(b.archived_on).localeCompare(String(a.archived_on)) || a.full_name.localeCompare(b.full_name)),
  });
});

const done = (res, r) => res.status(200).json({ ok: true, message: r.message, status: r.user.status, pause: P.view(r.user, { pay: true }), paid_until: local(r.user.subscription_end_date) });
const get = withId(async (req, res) => res.status(200).json(await P.info(req.params.id)));
const freeze = withId(async (req, res) => done(res, await P.freeze(req.params.id, req.body || {}, req.user)));
const back = withId(async (req, res) => done(res, await P.back(req.params.id, req.user)));
const keep = withId(async (req, res) => done(res, await P.keep(req.params.id)));
const archive = withId(async (req, res) => done(res, await P.archive(req.params.id, req.body || {}, req.user)));
const restore = withId(async (req, res) => done(res, await P.restore(req.params.id, req.user)));

module.exports = { list, get, freeze, back, keep, archive, restore };
