/**
 * Mijoz (markaz, yakka ustoz, mustaqil o'quvchi) to'lovi: qo'lda (bosh panel) ham, onlayn ham shu yerdan o'tadi.
 *  period — yangi davr: muddat ochiq yoki muhlatda bo'lsa oldingi oxiridan, yopilgan bo'lsa bugundan boshlanadi (bepul kun ham, yo'qolgan kun ham bo'lmaydi);
 *  seats  — davr o'rtasida joy qo'shish: faqat qolgan kunlar uchun, muddat o'zgarmaydi.
 */
const mongoose = require('mongoose');
const O = require('./org');
const D = require('./dayStatus');
const P = require('./platform');
const Org = require('../models/Org');
const OrgPay = require('../models/OrgPay');
const User = require('../models/User');
const { emit } = require('./events');

const METHODS = { cash: 'Naqd', card: 'Karta', bank: 'Hisob raqam', online: 'Onlayn' };
const today = () => D.tashkentNow().date;
const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const money = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** To'lovdan oldin hisob: qancha, qaysi kundan qaysi kungacha. b: { mode, seats, days } */
function quote(org, b) {
  const t = today(), st = P.stateOf(org), end = P.local(org.paid_until);
  if (b.mode === 'seats') {
    const add = Math.round(Number(b.seats));
    if (!(add >= 1 && add <= 10000)) throw P.bad(400, "Nechta joy qo'shilishini yozing");
    if (!['open', 'soon'].includes(st.state) || !end) throw P.bad(409, "Muddat tugagan. Avval yangi davr uchun to'lov kiriting.");
    const days = Math.round((Date.parse(end) - Date.parse(t)) / 864e5) + 1, total = org.seats + add;
    return { mode: 'seats', add, seats: total, days, price: P.priceFor(org, total), amount: P.amountFor({ ...org, price: P.priceFor(org, total) }, add, days), from: t, until: end };
  }
  const seats = Math.round(Number(b.seats)), days = Math.round(Number(b.days || 30));
  if (!(seats >= P.minSeats(org) && seats <= 100000)) throw P.bad(400, `Joy soni kamida ${P.minSeats(org)} bo'lsin`);
  if (!(days >= 1 && days <= 366)) throw P.bad(400, "Muddat 1–366 kun bo'lsin");
  const from = end && st.state !== 'closed' ? D.addDays(end, 1) : t; // sinov ichida to'lasa, sinov kunlari ham yo'qolmaydi
  return { mode: 'period', seats, days, price: P.priceFor(org, seats), amount: P.amountFor(org, seats, days), from, until: D.addDays(from, days - 1) };
}

/** To'lovni yozadi va ochadi. x: { mode, seats, days, amount?, method, note, by, order?, provider? } */
async function pay(id, x) {
  const org = await Org.findById(id).lean(); if (!org || P.free(org)) throw P.bad(404, 'Mijoz topilmadi');
  if (!METHODS[x.method]) throw P.bad(400, "To'lov turini tanlang");
  const q = quote(org, x), amount = x.amount === undefined || x.amount === null || x.amount === '' ? q.amount : Math.round(Number(x.amount));
  if (!(amount >= 0 && amount <= 1e10)) throw P.bad(400, "Summa noto'g'ri");
  // Tugma ikki marta bosilsa yoki sahifa qayta yuborsa: aynan shu to'lov yarim daqiqa ichida ikkinchi marta yozilmaydi
  if (!x.order && await OrgPay.exists({ org: org._id, cancelled: false, method: x.method, amount, seats: q.mode === 'seats' ? q.add : q.seats, days: q.days, createdAt: { $gte: new Date(Date.now() - 30000) } })) throw P.bad(409, "Bu to'lov hozirgina kiritildi");
  const prev = { seats: org.seats, paid_until: org.paid_until, trial: org.trial, closed: org.closed, want_seats: org.want_seats, want_at: org.want_at };
  const set = { seats: q.seats, paid_until: P.endOfLocalDay(q.until), trial: false, closed: false, closed_at: null, want_seats: null, want_at: null };
  // Atomik: bir vaqtda ikki to'lov kelsa ham muddat ikki marta surilmaydi
  const r = await Org.findOneAndUpdate({ _id: org._id, updatedAt: org.updatedAt }, { $set: set }, { returnDocument: 'after' }).lean();
  if (!r) throw P.bad(409, "Holat shu orada o'zgardi. Qayta urinib ko'ring.");
  let p;
  try {
    p = await OrgPay.create({ org: org._id, org_name: org.name, seats: q.mode === 'seats' ? q.add : q.seats, days: q.days, price: q.price, amount, method: x.method, from: new Date(`${q.from}T00:00:00+05:00`), until: P.endOfLocalDay(q.until), prev, note: String(x.note || (q.mode === 'seats' ? `+${q.add} joy` : '')).slice(0, 200), by_name: x.by || '', order: x.order || null, provider: x.provider || '' });
  } catch (e) { await Org.updateOne({ _id: org._id }, { $set: prev }); P.forget(org._id); throw e; }
  P.forget(org._id);
  await O.run(org._id, () => emit({ type: 'org_pay', to: org.head ? [org.head] : [], title: q.mode === 'seats' ? `Yana ${q.add} ta joy qo'shildi` : "To'lov qabul qilindi", body: `${q.seats} ta joy, ${dm(q.until)} gacha ochiq. Summa: ${money(amount)} so'm.` }));
  return { org: r, pay: p, quote: { ...q, amount } };
}

/** Oxirgi to'lovni bekor qilish: joy va muddat oldingi holatiga qaytadi */
async function cancel(id, payId, by) {
  const last = await OrgPay.findOne({ org: id, user: null, cancelled: false }).sort({ createdAt: -1 }).lean();
  if (!last || String(last._id) !== String(payId)) throw P.bad(409, "Faqat oxirgi to'lovni bekor qilish mumkin");
  if (last.method === 'online') throw P.bad(409, "Onlayn to'lov to'lov tizimi orqali qaytariladi");
  const r = await OrgPay.findOneAndUpdate({ _id: last._id, cancelled: false }, { $set: { cancelled: true, cancelled_at: new Date(), note: `${last.note ? `${last.note}. ` : ''}Bekor qildi: ${by || ''}`.slice(0, 200) } });
  if (!r) throw P.bad(409, 'Allaqachon bekor qilingan');
  await Org.updateOne({ _id: id }, { $set: last.prev || {} }); P.forget(id);
  return last;
}

/* ---------------- mustaqil o'quvchi ---------------- */
/** Mustaqil o'quvchiga kun qo'shadi (to'lov yoki kitob kodi). Muddat tugamagan bo'lsa ustiga qo'shiladi, tugagan bo'lsa bugundan. */
async function addSoloDays(userId, days, x = {}) {
  return O.run(P.SOLO, async () => {
    for (let i = 0; i < 4; i++) {
      const u = await User.findOne({ _id: userId, role: 'student' }).select('full_name status on_trial subscription_end_date').lean();
      if (!u) throw P.bad(404, "O'quvchi topilmadi");
      const t = today(), end = P.local(u.subscription_end_date), from = end && end >= t ? D.addDays(end, 1) : t, until = D.addDays(from, days - 1);
      const r = await User.findOneAndUpdate({ _id: u._id, subscription_end_date: u.subscription_end_date }, { $set: { subscription_end_date: P.endOfLocalDay(until), on_trial: false, extension_until: null, ...(u.status === 'blocked' ? { status: 'active' } : {}) } }, { returnDocument: 'after' }).lean();
      if (!r) continue; // shu orada o'zgardi: qaytadan
      if (x.method) await OrgPay.create({ org: P.SOLO, org_name: "Mustaqil o'quvchi", user: u._id, user_name: u.full_name, days, seats: 1, price: x.amount, amount: x.amount, method: x.method, from: new Date(`${from}T00:00:00+05:00`), until: P.endOfLocalDay(until), prev: { subscription_end_date: u.subscription_end_date, on_trial: u.on_trial }, note: x.note || '', by_name: x.by || '', order: x.order || null, provider: x.provider || '', promo: x.promo === true });
      if (x.method && x.promo) await require('./bookPromo').use(u._id);
      await emit({ type: 'payment', student: r, notify: ['student', 'parents'], title: `Darslar ${dm(until)} gacha ochiq`, body: x.method ? "To'lov qabul qilindi." : `Kod ishlatildi: ${days} kun.` });
      return { user: r, from, until };
    }
    throw P.bad(409, "Holat shu orada o'zgardi. Qayta urinib ko'ring.");
  });
}
const soloPrice = (days) => ({ 30: P.platform().solo_month, 90: P.platform().solo_quarter }[days] ?? null);

/* ---------------- eslatmalar ---------------- */
/** Kuniga bir necha marta: muddati yaqin, muhlatdagi va yopilgan markazlar (rahbariga va egasiga), har biri bir marta */
async function platformTick() {
  if (mongoose.connection.readyState !== 1) return { skipped: 'db' };
  const t = today(); let n = 0;
  const owners = await O.run(O.MAIN, () => User.find({ role: 'admin', owner: true }).select('_id').lean());
  for (const org of await Org.find({ kind: { $in: ['center', 'teacher'] }, closed: { $ne: true } }).lean()) {
    const st = P.stateOf(org), end = P.local(org.paid_until); if (!end || st.state === 'open') continue;
    if (st.state === 'closed' && Date.parse(t) - Date.parse(end) > 60 * 864e5) continue;
    const key = `org:${st.state}:${org._id}:${end}`, due = P.amountFor(org, Math.max(org.seats, P.minSeats(org)), 30);
    const txt = { soon: [st.days_left === 0 ? 'Obuna bugun tugaydi' : `Obuna ${st.days_left} kundan keyin tugaydi`, `${dm(end)} gacha to'langan. Keyingi 30 kun: ${money(due)} so'm.`], grace: ["Obuna muddati o'tdi", `Darslar yana ${st.days_left} kun ochiq turadi. To'lov: ${money(due)} so'm.`], closed: ['Darslar yopildi', "To'lov qilingach darhol ochiladi. Ma'lumotlar saqlanadi."] }[st.state];
    const made = await O.run(org._id, async () => { if (await require('../models/Event').exists({ key })) return false; await emit({ type: 'org_pay', key, severity: st.state === 'soon' ? 'warn' : 'critical', to: org.head ? [org.head] : [], title: txt[0], body: txt[1] }); return true; });
    if (made) { n++; await O.run(O.MAIN, () => emit({ type: 'org_pay', key: `o:${key}`, severity: st.state === 'closed' ? 'critical' : 'warn', to: owners.map((o) => o._id), title: `${org.name}: ${txt[0].toLowerCase()}`, body: `To'lov: ${money(due)} so'm.` })); }
  }
  return n;
}

module.exports = { METHODS, quote, pay, cancel, addSoloDays, soloPrice, platformTick, money, dm, today };
