/**
 * Oylik obuna qoidalari (bitta joyda).
 *
 *  - Obuna TAQVIM OYI oxirigacha to'lanadi (28/29/30/31 — oyning haqiqiy oxirgi kuni, 23:59:59 Toshkent vaqti).
 *  - Muddat tugagach GRACE_DAYS (5) kun to'lov uchun vaqt beriladi: dars ochiq, lekin ogohlantirish chiqadi.
 *  - Grace ham tugasa — avtomatik blok (faqat o'qituvchi/admin ochadi).
 *
 * O'zbekistonda yozgi/qishki vaqt yo'q: UTC+5 doimiy.
 */
const TZ_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 5;

/** 'YYYY-MM-DD' -> shu kunning oxiri (Toshkent). Noto'g'ri bo'lsa null */
function endOfLocalDay(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d + 1) - TZ_OFFSET_MS - 1);
  // 2026-02-31 kabi mavjud bo'lmagan sanalarni rad etamiz
  const back = new Date(t.getTime() + TZ_OFFSET_MS);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

/** Muhlat kunlari sozlamadan (rahbar o'zgartiradi). Sinovdagi yangi o'quvchiga muhlat berilmaydi. */
const graceDays = (user) => (user && user.on_trial ? 0 : require('./billing').billing().grace_days);
const graceEnd = (end, user) => new Date(new Date(end).getTime() + graceDays(user) * DAY_MS);
/** Darslar qaysi lahzagacha ochiq: to'langan muddat yoki rahbar bergan muhlat (qaysi biri keyin bo'lsa) */
function accessEnd(user) {
  const a = user && user.subscription_end_date ? new Date(user.subscription_end_date) : null;
  const b = user && user.extension_until ? new Date(user.extension_until) : null;
  if (!a) return b; if (!b) return a;
  return b > a ? b : a;
}

/**
 * state: 'paid' (muddat ichida) | 'grace' (muddat tugagan, 5 kun vaqt) | 'blocked'
 */
function subscriptionInfo(user, now = new Date()) {
  const end = accessEnd(user);
  const gEnd = end ? graceEnd(end, user) : null;
  const paidEnd = user.subscription_end_date ? new Date(user.subscription_end_date) : null;
  const extended = !!(user.extension_until && paidEnd && new Date(user.extension_until) > paidEnd && now > paidEnd && now <= new Date(user.extension_until));
  let state = 'paid';
  if (['blocked', 'frozen', 'archived'].includes(user.status)) state = 'blocked'; // muzlatilgan va arxivdagi: darslar yopiq (tafsiloti lib/pause.js)
  else if (end && now > gEnd) state = 'blocked';
  else if (end && now > end) state = 'grace';

  return {
    state,
    end_date: end,
    days_left: end && state === 'paid' ? Math.max(0, Math.ceil((end - now) / DAY_MS)) : 0,
    grace_ends_at: state === 'grace' ? gEnd : null,
    grace_days_left: state === 'grace' ? Math.max(0, Math.ceil((gEnd - now) / DAY_MS)) : 0,
    grace_days: graceDays(user), // ilova internetsiz ham shu bo'yicha hisoblaydi
    paid_until: paidEnd, extended, extension_until: user.extension_until || null, on_trial: !!user.on_trial,
  };
}

/** Keyingi to'lov sanasi (muddat tugaganidan keyingi kun boshi) */
const nextDueDate = (end) => (end ? new Date(new Date(end).getTime() + 1) : null);

module.exports = {
  GRACE_DAYS, DAY_MS, TZ_OFFSET_MS, endOfLocalDay, graceEnd, graceDays, accessEnd, subscriptionInfo,
  nextDueDate,
};
