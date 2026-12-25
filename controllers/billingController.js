/**
 * TO'LOV TIZIMI (yagona qoida). Har to'lov — bitta davr: boshlanish kuni + kunlar soni (1–31).
 * Tushum davr boshlangan oyga yoziladi ('period' = 'YYYY-MM'). Qisman to'lov — qarz bo'lib qoladi.
 * Muhlat — pul olinmay darslar ochiq turadi; keyingi to'lov asl muddatdan sanaladi (muhlat kunlari tekin emas).
 *
 *  Rahbar va administrator:
 *   GET  /api/billing/students                     to'lovlar ro'yxati (holat, qarz, taklif qilingan boshlanish kuni)
 *   POST /api/billing/students/:id/pay             { start, days, amount, method, note }
 *   POST /api/billing/students/:id/debt            { amount, method }          qarzni yopish
 *   POST /api/billing/students/:id/extend          { until, reason }           muhlat
 *   POST /api/billing/students/:id/cancel                                      oxirgi yozuvni bekor qilish (24 soat)
 *   GET  /api/billing/cash?date=YYYY-MM-DD                                     kunlik kassa
 *  Faqat rahbar:
 *   PATCH /api/billing/students/:id/fee            { monthly_fee }
 *   POST /api/billing/students/:id/freeze          { days, reason }            muzlatish (eski ilova uchun; yangisi: /api/pause)
 *   POST /api/billing/students/:id/fix-end         { end_date, reason }        muddatni tuzatish
 *   GET  /api/billing/months | /month?m=YYYY-MM | /month.xlsx?m=YYYY-MM        oylik hisobot va arxiv
 *   GET|PATCH /api/billing/settings
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const { billing, saveBilling, expectedFor } = require('../lib/billing');
const { endOfLocalDay, subscriptionInfo, accessEnd, DAY_MS } = require('../lib/subscription');
const D = require('../lib/dayStatus');
const { emit } = require('../lib/events');
const { build } = require('../lib/xlsx');
const Pause = require('../lib/pause');

const monthSchema = new mongoose.Schema({ month: { type: String, required: true }, data: mongoose.Schema.Types.Mixed, closed_at: Date }, { timestamps: true });
monthSchema.index({ org: 1, month: 1 }, { unique: true });
monthSchema.plugin(require('../lib/org').tenant);
const MonthReport = mongoose.models.MonthReport || mongoose.model('MonthReport', monthSchema);

const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ message: e.message }); console.error('billing xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); } };
const bad = (status, message) => Object.assign(new Error(message), { status });
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const local = (d) => (d ? D.tashkentNow(new Date(d)).date : null);
const fmt = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '—');
const som = (n) => `${Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/[\s,]/g, ' ')} so'm`;
const METHODS = { cash: 'Naqd', card: 'Karta', transfer: "O'tkazma" };
const PERIOD_KINDS = new Set(['period']);
const SEL = 'full_name uid group_name status subscription_end_date extension_until extension_reason on_trial monthly_fee payments freezes pause extensions parent_chats createdAt ball';
const live = (u) => (u.payments || []).filter((p) => !p.cancelled);
/** Tushum qaysi oyga tegishli: yangi yozuvlarda davr boshi, eskilarida to'langan sana */
const periodOf = (p) => p.period || (p.paid_at ? local(p.paid_at).slice(0, 7) : null);

/** Har davr bo'yicha qolgan qarz (eski yozuvlarda qarz yo'q deb hisoblanadi) */
function debts(u) {
  const L = live(u), paidFor = new Map();
  for (const p of L) if (p.kind === 'debt' && p.for_pid) paidFor.set(p.for_pid, (paidFor.get(p.for_pid) || 0) + (p.amount || 0));
  return L.filter((p) => p.kind === 'period' && p.pid).map((p) => ({ pid: p.pid, period: p.period, start: local(p.start), left: Math.max(0, (p.expected || 0) - (p.amount || 0) - (paidFor.get(p.pid) || 0)) })).filter((x) => x.left > 0);
}
const debtOf = (u) => debts(u).reduce((a, x) => a + x.left, 0);
const hasPaid = (u) => live(u).some((p) => PERIOD_KINDS.has(p.kind));

/** Taklif qilinadigan boshlanish kuni: muddat tugagan kunning ertasi; sinovdagi yoki uzoq tanaffusdan qaytgan o'quvchi uchun — bugun */
function suggestStart(u) {
  const today = D.tashkentNow().date;
  if (!hasPaid(u) || !u.subscription_end_date) return today;
  const next = D.addDays(local(u.subscription_end_date), 1);
  return next < D.addDays(today, -31) ? today : next;
}

function row(u) {
  const info = subscriptionInfo(u);
  const L = live(u);
  const last = [...L].reverse().find((p) => PERIOD_KINDS.has(p.kind)) || null;
  const newest = [...L].filter((p) => p.pid).sort((a, b) => new Date(b.recorded_at || 0) - new Date(a.recorded_at || 0))[0];
  const status = info.state === 'blocked' ? 'blocked' : info.extended ? 'extended' : info.state === 'grace' ? 'late' : info.days_left <= billing().remind_days ? 'soon' : 'paid';
  return {
    id: String(u._id), uid: u.uid || null, full_name: u.full_name, group_name: u.group_name || null, status, state: info.state, on_trial: !!u.on_trial,
    paid_until: local(u.subscription_end_date), access_until: local(info.end_date), extension_until: local(u.extension_until), extension_reason: u.extension_reason || '',
    days_left: info.days_left, grace_days_left: info.grace_days_left, monthly_fee: u.monthly_fee || null, debt: debtOf(u), debts: debts(u),
    suggest_start: suggestStart(u), period_days: billing().period_days,
    last_payment: last ? { start: local(last.start), paid_through: local(last.paid_through), amount: last.amount ?? null, method: last.method || null, paid_at: local(last.paid_at) } : null,
    can_cancel: !!newest && Date.now() - new Date(newest.recorded_at || 0) <= 24 * 3600 * 1000,
    paused: Pause.isPaused(u) ? u.status : null, pause: Pause.view(u, { pay: true }), // status eski ilova uchun 'blocked' bo'lib qoladi
    history: [...(u.payments || [])].reverse().slice(0, 12).map((p) => ({ kind: p.kind, start: local(p.start), days: p.days || null, paid_through: local(p.paid_through), paid_at: local(p.paid_at), amount: p.amount ?? null, expected: p.expected ?? null, method: p.method || null, cancelled: !!p.cancelled, period: periodOf(p) })),
  };
}

const list = wrap(async (req, res) => {
  const us = await User.find({ role: 'student', status: { $ne: 'archived' } }).select(SEL).sort({ full_name: 1 }).lean();
  const rows = us.map(row);
  const c = (s) => rows.filter((r) => r.status === s && !r.paused).length;
  res.status(200).json({ settings: billing(), rows, summary: { students: rows.length, paid: c('paid'), soon: c('soon'), late: c('late'), extended: c('extended'), blocked: c('blocked'), frozen: rows.filter((r) => r.paused === 'frozen').length, debt: rows.reduce((a, r) => a + r.debt, 0) } });
});

async function loadStudent(id) {
  if (!isId(id)) throw bad(404, "O'quvchi topilmadi");
  const u = await User.findOne({ _id: id, role: 'student' });
  if (!u) throw bad(404, "O'quvchi topilmadi");
  return u;
}
/** Muzlatilgan yoki arxivdagi o'quvchiga to'lov, muhlat va sana kiritilmaydi: muddat qaytgan kundan hisoblanadi */
function guardPaused(u) {
  if (u.status === 'frozen') throw bad(409, "O'quvchi muzlatilgan. Avval «Qaytdi» bosiladi, keyin to'lov kiritiladi.");
  if (u.status === 'archived') throw bad(409, "O'quvchi arxivda. Avval arxivdan qaytariladi.");
}
function guardDouble(u) {
  const last = [...live(u)].filter((p) => p.pid).sort((a, b) => new Date(b.recorded_at || 0) - new Date(a.recorded_at || 0))[0];
  if (last && Date.now() - new Date(last.recorded_at || 0) < 30 * 1000) throw bad(409, "Hozirgina yozuv kiritildi. Adashgan bo'lsangiz «Bekor qilish»ni bosing.");
}
function parseAmount(v, required) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(400, 'Summani kiriting'); return null; }
  const n = Number(String(v).replace(/\s/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 1e9) throw bad(400, "Summa noto'g'ri");
  return Math.round(n);
}
const method = (m) => (METHODS[m] ? m : 'cash');
function receiptToTelegram(u, entry) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !Array.isArray(u.parent_chats) || !u.parent_chats.length) return;
  setImmediate(async () => { try { const { buildBot } = require('../routes/telegramRoutes'); await buildBot().notifyPaymentReceipt(u, entry); } catch (_) { /* telegram ixtiyoriy */ } });
}

/**
 * To'lovni yozish (yagona qoida; HTTP va Telegram bot shu funksiyani ishlatadi). u — o'quvchi hujjati, saqlashni chaqiruvchi qiladi.
 * Bir to'lov — bitta davr (1–31 kun), ustma-ust bo'lmaydi, bir oydan ortiq oldindan to'lanmaydi.
 */
function applyPayment(u, b = {}) {
  guardPaused(u);
  const today = D.tashkentNow().date;
  const days = Math.round(Number(b.days) || billing().period_days);
  if (days < 1 || days > 31) throw bad(400, "Kunlar soni 1 dan 31 gacha bo'lsin (bir to'lov — ko'pi bilan bir oy)");
  const start = D.validDate(b.start) ? b.start : suggestStart(u);
  if (start < D.addDays(today, -62) || start > D.addDays(today, 31)) throw bad(400, "Boshlanish kuni bugundan 2 oy oldin va 1 oy keyin oralig'ida bo'lsin");
  const paidEnd = hasPaid(u) && u.subscription_end_date ? local(u.subscription_end_date) : null;
  if (paidEnd && start <= paidEnd) throw bad(409, `${fmt(paidEnd)} gacha allaqachon to'langan. Boshlanish kuni ${fmt(D.addDays(paidEnd, 1))} yoki keyin bo'lsin.`);
  if (paidEnd && paidEnd > D.addDays(today, 31)) throw bad(409, "Keyingi oy allaqachon to'langan. Bir vaqtda faqat bir oy oldindan to'lanadi.");
  guardDouble(u);
  const amount = b.amount === undefined && u.monthly_fee ? expectedFor(u.monthly_fee, days) : parseAmount(b.amount, true);
  const expected = Math.max(amount, expectedFor(u.monthly_fee, days) || amount);
  const endStr = D.addDays(start, days - 1), paidThrough = endOfLocalDay(endStr);
  const now = new Date();
  const info = subscriptionInfo(u);
  const onTime = hasPaid(u) && info.state !== 'blocked' && !info.extended && (!paidEnd || today <= paidEnd);
  const bonus = onTime ? 50 : 0;
  const entry = {
    kind: 'period', pid: crypto.randomBytes(6).toString('hex'), paid_at: now, recorded_at: now, start: new Date(`${start}T00:00:00+05:00`),
    days, paid_through: paidThrough, period: start.slice(0, 7), amount, expected, method: method(b.method),
    note: b.note ? String(b.note).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : undefined, by: b.by,
    prev_end: u.subscription_end_date, prev_status: u.status, prev_ext: u.extension_until, on_time_bonus: bonus,
  };
  if (!Array.isArray(u.payments)) u.payments = [];
  u.payments.push(entry);
  if (u.payments.length > 120) u.payments = u.payments.slice(-120);
  u.subscription_end_date = paidThrough;
  u.extension_until = null; u.extension_reason = '';
  u.on_trial = false; u.status = 'active';
  if (bonus) u.ball = (Number(u.ball) || 0) + bonus;
  if (!u.monthly_fee && days === billing().period_days && amount > 0) u.monthly_fee = amount;
  return { entry, start, endStr, days, amount, expected, bonus, debt: Math.max(0, expected - amount) };
}

const pay = wrap(async (req, res) => {
  const u = await loadStudent(req.params.id);
  const r = applyPayment(u, { ...(req.body || {}), amount: (req.body || {}).amount === undefined ? null : req.body.amount, by: req.user._id });
  await u.save();
  receiptToTelegram(u, r.entry);
  await emit({ type: 'payment', actor: req.user, student: u, notify: ['parents'], title: `${u.full_name}: to'lov qabul qilindi`,
    body: `${som(r.amount)} · ${METHODS[r.entry.method]} · darslar ${fmt(r.start)} – ${fmt(r.endStr)} (${r.days} kun)${r.debt ? ` · qarz: ${som(r.debt)}` : ''}`, data: { amount: r.amount, start: r.start, end: r.endStr, days: r.days, debt: r.debt, pid: r.entry.pid } });
  res.status(200).json({ ok: true, message: `To'lov yozildi: ${fmt(r.start)} – ${fmt(r.endStr)}${r.bonus ? ` · o'z vaqtida to'lov uchun +${r.bonus} ball` : ''}${r.debt ? ` · qarz ${som(r.debt)}` : ''}`, row: row(u.toObject()) });
});

/** Qarzni yopish: eng eski qarzdan boshlab taqsimlanadi */
const payDebt = wrap(async (req, res) => {
  const u = await loadStudent(req.params.id);
  let amount = parseAmount(req.body && req.body.amount, true);
  const list0 = debts(u);
  if (!list0.length) throw bad(400, "Qarz yo'q");
  if (amount <= 0) throw bad(400, 'Summani kiriting');
  const total = list0.reduce((a, x) => a + x.left, 0);
  if (amount > total) throw bad(400, `Qarz ${som(total)}. Undan ko'p kiritib bo'lmaydi.`);
  guardDouble(u);
  const now = new Date(), m = method(req.body.method), paid = amount;
  for (const d of list0) {
    if (amount <= 0) break;
    const part = Math.min(amount, d.left); amount -= part;
    u.payments.push({ kind: 'debt', pid: crypto.randomBytes(6).toString('hex'), for_pid: d.pid, period: d.period, amount: part, method: m, paid_at: now, recorded_at: now, by: req.user._id, prev_end: u.subscription_end_date, prev_status: u.status, prev_ext: u.extension_until });
  }
  await u.save();
  const left = debtOf(u);
  await emit({ type: 'payment', actor: req.user, student: u, notify: ['parents'], title: `${u.full_name}: qarz to'landi`, body: `${som(paid)} · ${METHODS[m]}${left ? ` · qolgan qarz: ${som(left)}` : ' · qarz yopildi'}` });
  res.status(200).json({ ok: true, message: left ? `Qabul qilindi. Qolgan qarz: ${som(left)}` : 'Qarz to\'liq yopildi', row: row(u.toObject()) });
});

/** Muhlat: pul olinmaydi, darslar shu kungacha ochiq. Ko'pi bilan 31 kun oldinga. */
const extend = wrap(async (req, res) => {
  const u = await loadStudent(req.params.id), b = req.body || {};
  guardPaused(u);
  const today = D.tashkentNow().date;
  if (!D.validDate(b.until) || b.until <= today || b.until > D.addDays(today, 31)) throw bad(400, "Muhlat sanasi ertadan boshlab 31 kungacha bo'lsin");
  const reason = String(b.reason || '').trim().slice(0, 140);
  if (!reason) throw bad(400, 'Muhlat sababini yozing');
  const until = endOfLocalDay(b.until);
  if (u.subscription_end_date && until <= new Date(u.subscription_end_date)) throw bad(400, `Darslar ${fmt(local(u.subscription_end_date))} gacha to'langan — muhlat shart emas`);
  u.extension_until = until; u.extension_reason = reason; u.status = 'active';
  u.extensions = [...(u.extensions || []), { until, reason, by: req.user._id, at: new Date() }].slice(-30);
  await u.save();
  await emit({ type: 'payment_extension', severity: 'warn', actor: req.user, student: u, notify: ['parents', 'student'], title: `${u.full_name}: to'lov ${fmt(b.until)} gacha kechiktirildi`,
    body: `Darslar ${fmt(b.until)} gacha ochiq. Muhlat kunlari keyingi to'lovga kiradi (to'lov asl muddatdan, ${fmt(suggestStart(u))} dan hisoblanadi).` });
  res.status(200).json({ ok: true, message: `Muhlat berildi: ${fmt(b.until)} gacha`, row: row(u.toObject()) });
});

/** Oxirgi yozuvni (to'lov yoki qarz to'lovi) 24 soat ichida bekor qilish */
const cancel = wrap(async (req, res) => {
  const u = await loadStudent(req.params.id);
  const last = [...live(u)].filter((p) => p.pid).sort((a, b) => new Date(b.recorded_at || 0) - new Date(a.recorded_at || 0))[0];
  if (!last) throw bad(404, "Bekor qilinadigan to'lov yo'q");
  if (Date.now() - new Date(last.recorded_at || 0).getTime() > 24 * 3600 * 1000) throw bad(409, "Bekor qilish faqat 24 soat ichida mumkin. Rahbar «Muddatni tuzatish» orqali o'zgartira oladi.");
  last.cancelled = true; last.cancelled_at = new Date();
  if (last.kind !== 'debt') {
    // shu to'lovga bog'langan qarz to'lovlari ham bekor bo'ladi
    for (const p of u.payments) if (p.kind === 'debt' && p.for_pid === last.pid && !p.cancelled) { p.cancelled = true; p.cancelled_at = new Date(); }
    // to'lovdan keyin muzlatishdan qaytgan bo'lsa, surilgan kunlar saqlanadi
    const moved = (u.freezes || []).filter((f) => f.counted && f.ended_at && new Date(f.ended_at) > new Date(last.recorded_at || 0)).reduce((s, f) => s + (f.days || 0), 0);
    const shift = (d) => (d && moved ? new Date(new Date(d).getTime() + moved * DAY_MS) : d);
    if (last.prev_end !== undefined) u.subscription_end_date = shift(last.prev_end) || u.subscription_end_date;
    if (last.prev_status && !Pause.isPaused(u)) u.status = last.prev_status;
    u.extension_until = shift(last.prev_ext) || null;
    if (last.on_time_bonus > 0) u.ball = Math.max(0, (Number(u.ball) || 0) - last.on_time_bonus);
    if (!hasPaid(u) && u.createdAt && Date.now() - new Date(u.createdAt) < 60 * DAY_MS) u.on_trial = true;
  }
  u.markModified('payments');
  await u.save();
  res.status(200).json({ ok: true, message: "Bekor qilindi", row: row(u.toObject()) });
});

const setFee = wrap(async (req, res) => {
  const u = await loadStudent(req.params.id);
  const fee = parseAmount(req.body && req.body.monthly_fee, true);
  u.monthly_fee = fee || undefined;
  await u.save();
  res.status(200).json({ ok: true, row: row(u.toObject()) });
});

/** Eski ilovadagi muzlatish: { days, reason } — bugundan (bugun kelgan bo'lsa ertadan) boshlab shuncha kun */
const freeze = wrap(async (req, res) => {
  if (!isId(req.params.id)) throw bad(404, "O'quvchi topilmadi");
  const days = Math.round(Number(req.body && req.body.days)), i = await Pause.info(req.params.id);
  if (!(days >= Pause.MIN_DAYS && days <= 60)) throw bad(400, `Muzlatish ${Pause.MIN_DAYS}–60 kun bo'lsin. Qisqa kasallik uchun jurnalda «Sababli» belgilang.`);
  const from = i.min_from > i.today ? i.min_from : i.today;
  const r = await Pause.freeze(req.params.id, { from, until: D.addDays(from, days), reason: (req.body || {}).reason }, req.user);
  res.status(200).json({ ok: true, message: r.message, row: row((await loadStudent(req.params.id)).toObject()) });
});

/** Muddatni tuzatish (faqat rahbar, sabab majburiy) */
const fixEnd = wrap(async (req, res) => {
  const u = await loadStudent(req.params.id), b = req.body || {};
  guardPaused(u);
  const end = endOfLocalDay(b.end_date);
  if (!end) throw bad(400, "Sana noto'g'ri");
  const reason = String(b.reason || '').trim().slice(0, 140);
  if (!reason) throw bad(400, 'Sababini yozing');
  u.subscription_end_date = end;
  if (end > new Date() && u.status === 'blocked') u.status = 'active';
  await u.save();
  res.status(200).json({ ok: true, message: `Muddat ${fmt(b.end_date)} ga o'zgartirildi`, row: row(u.toObject()) });
});

/** Kunlik kassa: shu kuni qabul qilingan pullar (to'lov va qarz to'lovlari) */
const cash = wrap(async (req, res) => {
  const date = D.validDate(req.query.date) ? req.query.date : D.tashkentNow().date;
  const from = new Date(`${date}T00:00:00+05:00`), to = new Date(from.getTime() + DAY_MS);
  const us = await User.find({ role: 'student', payments: { $elemMatch: { recorded_at: { $gte: from, $lt: to } } } }).select('full_name uid group_name payments').lean();
  const byIds = new Set();
  const items = [];
  for (const u of us) for (const p of u.payments || []) {
    const t = new Date(p.recorded_at || p.paid_at);
    if (t >= from && t < to && (p.amount || 0) >= 0) { items.push({ student: u.full_name, group: u.group_name || '', kind: p.kind, amount: p.amount || 0, method: p.method || 'cash', cancelled: !!p.cancelled, at: t, by: p.by ? String(p.by) : null, start: local(p.start), days: p.days || null }); if (p.by) byIds.add(String(p.by)); }
  }
  const names = new Map((await User.find({ _id: { $in: [...byIds] } }).select('full_name').lean()).map((x) => [String(x._id), x.full_name]));
  items.forEach((x) => { x.by = names.get(x.by) || '—'; });
  items.sort((a, b) => b.at - a.at);
  const ok = items.filter((x) => !x.cancelled);
  const by_method = Object.fromEntries(Object.keys(METHODS).map((k) => [k, ok.filter((x) => x.method === k).reduce((a, x) => a + x.amount, 0)]));
  res.status(200).json({ date, total: ok.reduce((a, x) => a + x.amount, 0), count: ok.length, by_method, items });
});

/* ---------------- Oylik hisobot ---------------- */
const monthBounds = (m) => { const [y, mo] = m.split('-').map(Number); const s = new Date(Date.UTC(y, mo - 1, 1) - 5 * 3600000), e = new Date(Date.UTC(y, mo, 1) - 5 * 3600000); return { s, e }; };

async function computeMonth(m) {
  const { s, e } = monthBounds(m);
  const grace = billing().grace_days * DAY_MS;
  const us = await User.find({ role: 'student' }).select(SEL).lean();
  const byIds = new Set(); const rows = [];
  let cashIn = 0;
  for (const u of us) {
    const L = live(u);
    for (const p of L) { const t = new Date(p.recorded_at || p.paid_at); if (t >= s && t < e) cashIn += p.amount || 0; if (p.by) byIds.add(String(p.by)); }
    const periodPays = L.filter((p) => PERIOD_KINDS.has(p.kind) && periodOf(p) === m);
    const debtPays = L.filter((p) => p.kind === 'debt' && p.period === m);
    if (periodPays.length) {
      const expected = periodPays.reduce((a, p) => a + (p.expected ?? p.amount ?? 0), 0);
      const paid = periodPays.reduce((a, p) => a + (p.amount || 0), 0) + debtPays.reduce((a, p) => a + (p.amount || 0), 0);
      rows.push({ id: String(u._id), uid: u.uid || null, full_name: u.full_name, group: u.group_name || '', state: paid >= expected ? 'paid' : 'debt', expected, paid, debt: Math.max(0, expected - paid),
        dates: periodPays.map((p) => `${fmt(local(p.start || p.paid_at))} – ${fmt(local(p.paid_through))}`).join(', '),
        methods: [...new Set([...periodPays, ...debtPays].map((p) => p.method || 'cash'))], by: [...new Set([...periodPays, ...debtPays].map((p) => (p.by ? String(p.by) : '')))] });
      continue;
    }
    if (Pause.isPaused(u)) continue; // muzlatilgan va arxivdagidan to'lov kutilmaydi
    // to'lanmagan: muddati shu oyda (yoki oy boshidan muhlat ichida) tugagan va hali yopilmagan
    const end = accessEnd(u);
    if (!end || new Date(u.createdAt || 0) >= e) continue;
    if (end.getTime() >= s.getTime() - grace && end < e && !(u.status === 'blocked' && end < s)) {
      const ext = u.extension_until && new Date(u.extension_until) >= s;
      rows.push({ id: String(u._id), uid: u.uid || null, full_name: u.full_name, group: u.group_name || '', state: ext ? 'extended' : 'unpaid', expected: u.monthly_fee || 0, paid: 0, debt: u.monthly_fee || 0, dates: `muddat ${fmt(local(u.subscription_end_date))}`, ext_until: ext ? local(u.extension_until) : null, methods: [], by: [] });
    }
  }
  const names = new Map((await User.find({ _id: { $in: [...byIds] } }).select('full_name').lean()).map((x) => [String(x._id), x.full_name]));
  const pays = [];
  for (const u of us) for (const p of live(u)) if ((PERIOD_KINDS.has(p.kind) && periodOf(p) === m) || (p.kind === 'debt' && p.period === m)) pays.push(p);
  const by_method = Object.fromEntries(Object.keys(METHODS).map((k) => [k, pays.filter((p) => (p.method || 'cash') === k).reduce((a, p) => a + (p.amount || 0), 0)]));
  const by_user = {}; for (const p of pays) { const n = names.get(String(p.by)) || '—'; by_user[n] = (by_user[n] || 0) + (p.amount || 0); }
  const groups = {}; for (const r of rows) { const g = r.group || 'Guruhsiz'; const x = groups[g] || { group: g, expected: 0, paid: 0, students: 0, unpaid: 0 }; x.expected += r.expected; x.paid += r.paid; x.students++; if (r.state !== 'paid') x.unpaid++; groups[g] = x; }
  rows.forEach((r) => { r.by = r.by.map((x) => names.get(x) || '—').filter((x) => x !== '—'); });
  const expected = rows.reduce((a, r) => a + r.expected, 0), collected = rows.reduce((a, r) => a + r.paid, 0);
  const order = { unpaid: 0, extended: 1, debt: 2, paid: 3 };
  rows.sort((a, b) => order[a.state] - order[b.state] || a.full_name.localeCompare(b.full_name));
  return { month: m, expected, collected, debt: Math.max(0, expected - collected), cash_in: cashIn, counts: { paid: rows.filter((r) => r.state === 'paid').length, debt: rows.filter((r) => r.state === 'debt').length, unpaid: rows.filter((r) => r.state === 'unpaid').length, extended: rows.filter((r) => r.state === 'extended').length }, by_method, by_user, groups: Object.values(groups).sort((a, b) => a.group.localeCompare(b.group)), rows, computed_at: new Date() };
}
const curMonth = () => D.tashkentNow().date.slice(0, 7);
const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };

async function monthData(m) {
  if (m < curMonth()) { const snap = await MonthReport.findOne({ month: m }).lean(); if (snap) return { ...snap.data, closed: true, closed_at: snap.closed_at }; }
  return { ...(await computeMonth(m)), closed: false };
}
const month = wrap(async (req, res) => {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.m)) ? req.query.m : curMonth();
  if (m > curMonth()) throw bad(400, 'Kelajak oy');
  res.status(200).json(await monthData(m));
});
const months = wrap(async (req, res) => {
  const set = new Set([curMonth()]);
  (await MonthReport.find().select('month').lean()).forEach((x) => set.add(x.month));
  const us = await User.find({ role: 'student', 'payments.0': { $exists: true } }).select('payments.period payments.paid_at payments.cancelled payments.kind').lean();
  for (const u of us) for (const p of u.payments || []) { const pm = periodOf(p); if (pm && pm <= curMonth()) set.add(pm); }
  res.status(200).json({ months: [...set].sort().reverse().slice(0, 36) });
});
const MN = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const ST = { paid: "To'ladi", debt: 'Qarzi bor', unpaid: "To'lamadi", extended: 'Muhlatda' };
const monthXlsx = wrap(async (req, res) => {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.m)) ? req.query.m : curMonth();
  const d = await monthData(m);
  const title = `${MN[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
  const buf = build([
    { name: 'Yakun', widths: [28, 18], rows: [['Ko\'rsatkich', title], ['Kutilgan', d.expected], ['Tushgan', d.collected], ['Qarz', d.debt], ['Shu oyda kassaga tushgan (sana bo\'yicha)', d.cash_in], ["To'laganlar", d.counts.paid], ['Qarzi borlar', d.counts.debt], ["To'lamaganlar", d.counts.unpaid], ['Muhlatda', d.counts.extended], ['Naqd', d.by_method.cash], ['Karta', d.by_method.card], ["O'tkazma", d.by_method.transfer], ['Holat', d.closed ? 'Oy yopilgan' : 'Joriy (o\'zgarishi mumkin)']] },
    { name: "O'quvchilar", widths: [26, 14, 12, 14, 14, 14, 24, 18], rows: [["O'quvchi", 'Guruh', 'Holat', 'Kutilgan', "To'langan", 'Qarz', 'Davr', 'Qabul qildi'], ...d.rows.map((r) => [r.full_name, r.group, ST[r.state], r.expected, r.paid, r.debt, r.dates, (r.by || []).join(', ')])] },
    { name: 'Guruhlar', widths: [18, 12, 14, 14, 12], rows: [['Guruh', "O'quvchi", 'Kutilgan', 'Tushgan', "To'lamagan"], ...d.groups.map((g) => [g.group, g.students, g.expected, g.paid, g.unpaid])] },
  ]);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="tolovlar_${m}.xlsx"`);
  res.send(buf);
});

/** Oy yopilishi: o'tgan oy hisoboti qotiriladi (har oyning 1-kuni avtomatik) */
async function closeMonth(m = prevMonth(curMonth())) {
  if (await MonthReport.exists({ month: m })) return null;
  const data = await computeMonth(m);
  await MonthReport.create({ month: m, data, closed_at: new Date() });
  const admins = await User.find({ role: 'admin' }).select('_id').lean();
  await emit({ type: 'report', key: `rep:month:${m}`, to: admins.map((a) => a._id), actor_name: 'Hisobot', severity: data.debt ? 'warn' : 'info',
    title: `To'lovlar: ${MN[Number(m.slice(5)) - 1]} ${m.slice(0, 4)} yopildi`, body: `Kutilgan ${som(data.expected)} · Tushgan ${som(data.collected)} · Qarz ${som(data.debt)} · To'lamaganlar ${data.counts.unpaid}`, data: { kind: 'month_close', month: m } });
  return data;
}

const getSettings = wrap(async (req, res) => res.status(200).json({ settings: billing() }));
const putSettings = wrap(async (req, res) => res.status(200).json({ settings: await saveBilling(req.body || {}) }));

module.exports = { applyPayment, list, pay, payDebt, extend, cancel, setFee, freeze, fixEnd, cash, month, months, monthXlsx, getSettings, putSettings, closeMonth, computeMonth, debtOf, suggestStart, MonthReport };
