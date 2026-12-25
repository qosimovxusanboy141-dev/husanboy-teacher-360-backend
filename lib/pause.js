/**
 * Muzlatish (o'qish vaqtincha to'xtagan) va arxiv (ketgan o'quvchi) — bitta joyda, bitta qoida.
 *
 *  User.status : active | blocked | frozen | archived
 *  User.pause  : hozirgi yoki rejadagi to'xtatish { from, until|null, reason, ask_on, ... }.
 *                from — darslar shu kundan yopiq; until — qaytish kuni (shu kuni dars bor); null — qaytishi noma'lum.
 *  User.freezes: tarix. start/end bor yozuvlar — haqiqiy to'xtatish; ularsiz eski yozuvlar faqat to'lov sanasini surgan.
 *
 *  To'lov: qaytganda muddat (va muhlat) to'xtagan kunlar soniga suriladi — to'langan kun yo'qolmaydi ham, ko'paymaydi ham.
 *  7 kundan erta qaytsa muddat surilmaydi, o'sha dars kunlari «Sababli» bo'ladi (qisqa kasallik uchun oylik kamaymaydi).
 *  Ochilishi: sanasi kelganda o'zi · rahbar «Qaytdi» bosganda · ustoz jurnalda «Keldi» belgilaganda.
 *
 *  Har o'tish bitta atomik amal: ikki so'rov bir vaqtda kelsa ham muddat ikki marta surilmaydi.
 */
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Event = require('../models/Event');
const D = require('./dayStatus');
const O = require('./org');

const DAY_MS = 86400000;
const MIN_DAYS = 7;     // to'lov surilishi uchun eng qisqa to'xtatish
const BACK_DAYS = 14;   // boshlanish kunini ko'pi bilan shuncha kun orqaga qo'yish mumkin
const AHEAD_DAYS = 60;  // oldindan rejalashtirish
const MAX_DAYS = 180;   // qaytish kuni ma'lum bo'lgan muzlatishning eng uzuni
const ASK_DAYS = 14;    // qaytishi noma'lum: rahbardan har shuncha kunda "Qaytdimi?" deb so'raladi
const LONG_DAYS = 60;   // shundan oshsa arxivga o'tkazish taklif qilinadi
const UNDO_MS = 48 * 3600 * 1000; // ustoz adashib bosgan «Keldi»ni shu vaqt ichida qaytarsa, muzlatish tiklanadi

const OFF = ['blocked', 'frozen', 'archived'];
const PAUSED = ['frozen', 'archived'];
/** Mongo filtri: ro'yxat, jurnal, hisobot, eslatma va reytingga kiradigan o'quvchilar */
const ACTIVE = Object.freeze({ $nin: OFF });
/** Mongo filtri: muzlatilgan va arxivdagilar kirmaydi (bloklanganlar kiradi) */
const NOT_PAUSED = Object.freeze({ $nin: PAUSED });
const SEL = 'full_name uid group_name status pause freezes subscription_end_date extension_until on_trial streak last_study_date role org';

const bad = (status, message) => Object.assign(new Error(message), { status });
const local = (d) => (d ? D.tashkentNow(new Date(d)).date : null);
const fmt = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '—');
/** a dan b gacha necha kun */
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
const maxD = (...a) => a.filter(Boolean).reduce((x, y) => (y > x ? y : x));
const isPaused = (u) => !!u && PAUSED.includes(u.status);
const clean = (v) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);

/** `from` kunidan boshlab saqlanadigan to'langan kunlar */
function left(u, from) {
  const e = local(u.subscription_end_date);
  return e ? Math.max(0, gap(from, e) + 1) : 0;
}
/** `day` kuni qaytsa to'lov muddati qaysi kungacha bo'ladi */
const endAfter = (u, from, day) => { const e = local(u.subscription_end_date); return e ? D.addDays(e, gap(from, day) >= MIN_DAYS ? gap(from, day) : 0) : null; };
/** `day` kuni qaytsa darslar qaysi kungacha ochiq turadi: to'lov, rahbar bergan muhlat va undan keyingi kunlar bilan. null — muddat qo'yilmagan */
function openTo(u, from, day) {
  const S = require('./subscription'), a = S.accessEnd(u); if (!a) return null;
  return D.addDays(local(S.graceEnd(a, u)), gap(from, day) >= MIN_DAYS ? gap(from, day) : 0);
}
/** Ochilgandan keyin rahbarga: to'lov qachongacha, yoki muddati o'tgan bo'lsa darslar qachongacha ochiq */
function openText(u, done) {
  const today = D.tashkentNow().date, e = local(u.subscription_end_date), o = openTo(u, today, today);
  if (o && o < today) return `${done === 'Qaytarildi' ? 'Qaytarildi. ' : ''}Darslar ochilishi uchun to'lov kiriting.`;
  return `${done}. ${e && e >= today ? `To'lov ${fmt(e)} gacha.` : o ? `To'lov muddati o'tgan, darslar ${fmt(o)} gacha ochiq.` : ''}`.trim();
}

/** API uchun ko'rinish. pay — to'lovga oid sonlar (faqat rahbar, administrator, ota-ona va o'quvchining o'ziga) */
function view(u, { pay = false } = {}) {
  const p = u && u.pause; if (!p || !p.from) return null;
  const today = D.tashkentNow().date, kind = isPaused(u) ? u.status : 'planned';
  const o = { kind, from: p.from, until: kind === 'archived' ? null : p.until || null, reason: (kind === 'archived' ? p.archive_reason : p.reason) || '', days: kind === 'planned' ? 0 : Math.max(0, gap(p.from, today)) };
  if (pay) { o.left = left(u, p.from); o.end_after = o.until ? endAfter(u, p.from, o.until) : null; if (kind !== 'planned') o.open_to = openTo(u, p.from, today); }
  return o;
}

/** To'xtagan kunlar oraliqlari: [[boshi, qaytgan kun | null], ...] — oxirgi kun kirmaydi */
function ranges(u) {
  const out = ((u && u.freezes) || []).filter((f) => f.start && f.end && f.end > f.start).map((f) => [f.start, f.end]);
  const p = u && u.pause;
  if (p && p.from) out.push([p.from, u.status === 'archived' ? null : p.until || null]);
  return out;
}
const inRanges = (rs, d) => rs.some(([a, b]) => d >= a && (b === null || d < b));
/** Ro'yxatdagi o'quvchilardan to'xtagan kunlari borlari: Map(id -> oraliqlar) */
async function rangesOf(ids) {
  const us = await User.find({ _id: { $in: ids }, $or: [{ 'pause.from': { $exists: true } }, { 'freezes.start': { $exists: true } }] }).select('status pause freezes').lean();
  return new Map(us.map((u) => [String(u._id), ranges(u)]).filter(([, r]) => r.length));
}
/** Dars qilinmagan kunlar hisobiga kirmaydigan sanalar: «sababli» kunlar va muzlatilgan kunlar (oxirgi 70 kun) */
function excusedDates(u) {
  const base = u.excused_dates || [], rs = ranges(u); if (!rs.length) return base;
  const out = new Set(base); let d = D.tashkentNow().date;
  for (let i = 0; i < 70; i++, d = D.addDays(d, -1)) if (inRanges(rs, d)) out.add(d);
  return [...out];
}

/** Kursdagi ketma-ket kunlar: st = { n, last }. Bugun yoki kecha (muzlatilgan kunlar hisobga olinmaydi) o'qigan bo'lsa davom etadi. */
function streakOf(st, u) {
  if (!st || !st.last) return 0;
  const rs = ranges(u || {}), last = D.iso(st.last); let d = D.addDays(D.tashkentNow().date, -1);
  for (let i = 0; i < 400 && inRanges(rs, d); i++) d = D.addDays(d, -1);
  return D.validDate(last) && last >= d ? Number(st.n) || 0 : 0;
}

/* ---------------- xabarlar ---------------- */
const emit = (e) => require('./events').emit(e);
const adminIds = async () => (await User.find({ role: 'admin' }).select('_id').lean()).map((a) => a._id);
const backText = (p) => (p.until ? `Qaytish kuni: ${fmt(p.until)}.` : "Qaytish kuni noma'lum.");
/** Ota-ona va rahbarga to'lov bilan, ustoz va o'quvchiga to'lovsiz (ustoz to'lovni ko'rmaydi) */
async function tell(u, actor, title, body, payText, { push = true, key, severity = 'info' } = {}) {
  await emit({ type: 'freeze', key, severity, actor, student: u, notify: ['parents'], to: await adminIds(), title, body: [body, payText].filter(Boolean).join(' '), push });
  await emit({ type: 'freeze', key: key && `${key}:s`, actor, student: u, notify: ['student', 'teachers'], title, body, push, twin: true });
}

/* ---------------- yordamchi amallar ---------------- */
const load = (id) => User.findById(id).select(SEL).lean();
async function lastCame(id) {
  const a = await Attendance.findOne({ user: id, status: { $in: ['present', 'late'] } }).sort({ date: -1 }).select('date').lean();
  return a ? a.date : null;
}
/** Boshlanish kuni qaysi kundan bo'lishi mumkin: oxirgi kelgan kunidan keyin va 14 kundan ko'p orqaga emas */
async function minFrom(u, today) {
  const came = await lastCame(u._id);
  return { came, min: maxD(D.addDays(today, -BACK_DAYS), came && D.addDays(came, 1)) };
}
/** Muzlatish davriga tushgan «Kelmadi»lar «Sababli» bo'ladi (orqadagi sana bilan muzlatilganda) */
async function softenAbsent(u, from, to, reason, actor) {
  const rows = await Attendance.find({ user: u._id, date: { $gte: from, $lte: to }, status: 'absent' }).lean();
  for (const a of rows) {
    const why = a.ask_state === 'pending' && a.ask_reason ? a.ask_reason : reason;
    await Attendance.updateOne({ _id: a._id, status: 'absent' }, { $set: { status: 'excused', reason: why, parent_state: 'confirmed', ...(a.ask_state === 'pending' ? { ask_state: 'accepted' } : {}) } });
    await Event.updateOne({ key: `att:${u._id}:${a.date}` }, { $set: { title: `${u.full_name}: Sababli qoldirdi`, severity: 'info' } }).catch(() => {});
    await require('../models/JournalLog').create({ by: actor && actor._id, by_name: (actor && actor.full_name) || '', student: u._id, student_name: u.full_name, group_name: u.group_name, date: a.date, field: 'davomat', from: 'Kelmadi', to: `Sababli (muzlatish: ${why})` }).catch(() => {});
  }
}
/** 7 kundan qisqa to'xtatish: o'sha dars kunlari «Sababli» deb yoziladi (belgisi borlariga tegilmaydi) */
async function fillExcused(u, from, to, reason, by) {
  if (!u.group_name) return;
  const g = (await require('./groups').listGroups()).find((x) => x.name === u.group_name); if (!g) return;
  for (let d = from; d < to; d = D.addDays(d, 1)) {
    if (D.isLessonDay(g, d)) await Attendance.updateOne({ user: u._id, date: d }, { $setOnInsert: { status: 'excused', reason, by, by_pause: true } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
  }
}

/* ---------------- muzlatish ---------------- */
/** Oyna uchun ma'lumot: qaysi kundan muzlatish mumkin, nechta kun saqlanadi */
async function info(id) {
  const u = await User.findOne({ _id: id, role: 'student' }).select(SEL).lean(); if (!u) throw bad(404, "O'quvchi topilmadi");
  const today = D.tashkentNow().date, { came, min } = await minFrom(u, today);
  return {
    id: String(u._id), full_name: u.full_name, group_name: u.group_name || null, today, status: u.status, last_came: came,
    min_from: min, max_from: D.addDays(today, AHEAD_DAYS), min_days: MIN_DAYS, max_days: MAX_DAYS, paid_until: local(u.subscription_end_date), open_until: openTo(u, today, today), pause: view(u, { pay: true }),
  };
}

/** Muzlatish yoki muzlatilganning qaytish kunini o'zgartirish. b: { from, until|null, reason } */
async function freeze(id, b, actor) {
  const u = await User.findOne({ _id: id, role: 'student' }).select(SEL).lean(); if (!u) throw bad(404, "O'quvchi topilmadi");
  if (u.status === 'archived') throw bad(409, "O'quvchi arxivda. Avval arxivdan qaytaring.");
  const today = D.tashkentNow().date, reason = clean(b.reason), on = u.status === 'frozen';
  if (reason.length < 2) throw bad(400, 'Sababini tanlang');
  const until = b.until === null || b.until === undefined || b.until === '' ? null : String(b.until);
  const from = on ? u.pause.from : D.validDate(b.from) ? String(b.from) : null;
  if (!from) throw bad(400, 'Qaysi kundan muzlatishni tanlang');
  if (!on) {
    const { came, min } = await minFrom(u, today);
    if (came && from <= came) throw bad(409, `${fmt(came)} kuni darsga kelgan. Muzlatishni ${fmt(D.addDays(came, 1))} dan boshlang.`);
    if (from < min) throw bad(400, `Muzlatishni ko'pi bilan ${BACK_DAYS} kun orqaga qo'yish mumkin`);
    if (from > D.addDays(today, AHEAD_DAYS)) throw bad(400, `Muzlatish ${AHEAD_DAYS} kundan keyin boshlanmasin`);
  }
  if (until !== null) {
    if (!D.validDate(until)) throw bad(400, "Qaytish kuni noto'g'ri");
    if (gap(from, until) < MIN_DAYS) throw bad(400, `Muzlatish kamida ${MIN_DAYS} kun bo'ladi. Qisqa kasallik uchun jurnalda «Sababli» belgilang.`);
    if (gap(maxD(from, today), until) > MAX_DAYS) throw bad(400, `Qaytish kuni ${MAX_DAYS} kundan uzoq bo'lmasin. Bilmasangiz, «Qaytish kuni noma'lum»ni yoqing.`);
    if (until <= today) throw bad(400, "Qaytish kuni ertadan boshlab bo'lsin. Qaytgan bo'lsa, «Qaytdi» tugmasini bosing.");
  }
  const now = new Date(), start = from <= today;
  const pause = { from, until, reason, at: now, by: actor && actor._id, by_name: (actor && actor.full_name) || '', ask_on: until ? null : D.addDays(maxD(from, today), ASK_DAYS) };
  const r = await User.findOneAndUpdate({ _id: u._id, status: u.status, 'pause.at': u.pause ? u.pause.at : null }, { $set: { pause, ...(start ? { status: 'frozen' } : {}) } }, { returnDocument: 'after' }).select(SEL).lean();
  if (!r) throw bad(409, "Holat shu orada o'zgardi. Sahifani yangilang.");
  if (start && !on) await softenAbsent(r, from, today, reason, actor);
  const days = left(r, from), pay = days ? `To'langan ${days} kun saqlanadi.` : '';
  if (!on || (u.pause.until || null) !== until) await tell(r, actor, on ? `${r.full_name}: qaytish kuni o'zgardi` : start ? `${r.full_name}: o'qish vaqtincha to'xtatildi` : `${r.full_name}: o'qish ${fmt(from)} dan vaqtincha to'xtaydi`, `Sabab: ${reason}. ${backText(pause)}`, pay);
  return { user: r, message: on ? 'Saqlandi' : `${start ? 'Muzlatildi' : `${fmt(from)} dan muzlaydi`}. ${pay || "To'langan kuni qolmagan."}` };
}

/** Rejadagi muzlatish kuni keldi. Bola o'sha kuni yoki keyin darsga kelgan bo'lsa, boshlanmaydi. */
async function begin(u, today) {
  const p = u.pause, came = await lastCame(u._id), key = { _id: u._id, status: u.status, 'pause.at': p.at };
  if (came && came >= p.from) {
    const r = await User.findOneAndUpdate(key, { $set: { pause: null } }, { returnDocument: 'after' }).select(SEL).lean();
    if (r) await emit({ type: 'freeze', student: r, to: await adminIds(), title: `${r.full_name}: muzlatish boshlanmadi`, body: `${fmt(came)} kuni darsga kelgan.`, push: false });
    return r || load(u._id);
  }
  const r = await User.findOneAndUpdate(key, { $set: { status: 'frozen' } }, { returnDocument: 'after' }).select(SEL).lean();
  if (r) await softenAbsent(r, p.from, today, p.reason, null);
  return r || load(u._id);
}

/**
 * O'qish davom etadi (muzlatishdan yoki arxivdan). day — qaytgan kuni.
 * how: 'date' (sanasi keldi) | 'head' (rahbar) | 'journal' (ustoz «Keldi» belgiladi) | 'restore' (arxivdan)
 */
async function resumeOnce(u, day, how, actor) {
  const p = u.pause, from = p.from, ret = maxD(from, day), n = gap(from, ret), counted = n >= MIN_DAYS, archived = u.status === 'archived';
  const move = (d) => (d && counted ? new Date(new Date(d).getTime() + n * DAY_MS) : d || null);
  const end = move(u.subscription_end_date), ext = move(u.extension_until), now = new Date();
  const rec = {
    from: new Date(`${from}T00:00:00+05:00`), days: n, reason: p.reason || p.archive_reason || '', by: p.by, by_name: p.by_name, at: p.at, start: from, end: ret, counted, archived, how,
    until: p.until || null, ask_on: p.ask_on || null, ended_at: now, ended_by: (actor && actor.full_name) || '', prev_end: u.subscription_end_date, prev_ext: u.extension_until || null, new_end: end,
  };
  // Ilovadagi ketma-ket kunlar (seriya) muzlatilgan kunlar uchun uzilmaydi
  const alive = u.streak > 0 && u.last_study_date && u.last_study_date >= D.addDays(from, -1) && u.last_study_date < D.addDays(ret, -1);
  const r = await User.findOneAndUpdate(
    { _id: u._id, status: u.status, 'pause.at': p.at, subscription_end_date: u.subscription_end_date },
    { $set: { status: 'active', pause: null, subscription_end_date: end, extension_until: ext, ...(alive ? { last_study_date: D.addDays(ret, -1) } : {}) }, $push: { freezes: { $each: [rec], $slice: -30 } } },
    { returnDocument: 'after' },
  ).select(SEL).lean();
  if (!r) return null; // shu orada boshqa so'rov o'zgartirgan
  if (!counted && n > 0) await fillExcused(r, from, ret, archived ? "O'qish vaqtincha to'xtagan" : rec.reason, p.by);
  const e = local(end), today = D.tashkentNow().date;
  const pay = !e ? '' : e < today ? "Darslar uchun to'lov kerak." : counted ? `To'langan kunlar davom etadi: ${fmt(e)} gacha.` : n > 0 ? `${MIN_DAYS} kundan erta qaytgani uchun to'lov muddati o'zgarmadi: ${fmt(e)} gacha.` : `To'lov ${fmt(e)} gacha.`;
  // Sanasi yarim tunda keladi: xabar jim yoziladi (bir kun oldin eslatilgan)
  await tell(r, actor, `${r.full_name}: o'qish davom etadi`, how === 'journal' ? `${fmt(ret)} kuni darsga keldi, darslar ochildi.` : `Darslar ${fmt(ret)} dan ochildi.`, pay, { push: how !== 'date' });
  return r;
}
async function resume(u, day, how, actor) {
  let x = u;
  for (let i = 0; i < 4 && isPaused(x) && x.pause; i++) { const r = await resumeOnce(x, day, how, actor); if (r) return r; x = await load(x._id); }
  if (x && !isPaused(x)) return x;
  throw bad(409, "Holat shu orada o'zgardi. Qayta urinib ko'ring.");
}

/** Rahbar: «Qaytdi» (yoki hali boshlanmagan muzlatishni bekor qilish) */
async function back(id, actor) {
  const u = await User.findOne({ _id: id, role: 'student' }).select(SEL).lean(); if (!u) throw bad(404, "O'quvchi topilmadi");
  const today = D.tashkentNow().date;
  if (u.status === 'archived') throw bad(409, "O'quvchi arxivda. «Qaytarish»ni bosing.");
  if (!u.pause) throw bad(409, "O'quvchi muzlatilmagan");
  if (u.status !== 'frozen') {
    const r = await User.findOneAndUpdate({ _id: u._id, status: u.status, 'pause.at': u.pause.at }, { $set: { pause: null } }, { returnDocument: 'after' }).select(SEL).lean();
    if (!r) throw bad(409, "Holat shu orada o'zgardi. Sahifani yangilang.");
    await tell(r, actor, `${r.full_name}: muzlatish bekor qilindi`, "Darslar odatdagidek davom etadi.", '');
    return { user: r, message: 'Muzlatish bekor qilindi' };
  }
  await require('./platform').needSeat(1); // joy to'lgan bo'lsa rahbar ocholmaydi (sanasi kelsa yoki bola darsga kelsa baribir ochiladi)
  const r = await resume(u, today, 'head', actor);
  return { user: r, message: openText(r, 'Darslar ochildi') };
}
/** Rahbar: "Hali yo'q" — keyingi savol ikki haftadan keyin */
async function keep(id) {
  const r = await User.findOneAndUpdate({ _id: id, role: 'student', status: 'frozen', 'pause.until': null }, { $set: { 'pause.ask_on': D.addDays(D.tashkentNow().date, ASK_DAYS) } }, { returnDocument: 'after' }).select(SEL).lean();
  if (!r) throw bad(409, "Holat o'zgargan. Sahifani yangilang.");
  return { user: r, message: `Yana ${ASK_DAYS} kundan keyin so'raladi` };
}

/* ---------------- arxiv ---------------- */
async function archive(id, b, actor) {
  const u = await User.findOne({ _id: id, role: 'student' }).select(SEL).lean(); if (!u) throw bad(404, "O'quvchi topilmadi");
  if (u.status === 'archived') throw bad(409, "O'quvchi allaqachon arxivda");
  const why = clean(b.reason); if (why.length < 2) throw bad(400, 'Sababini tanlang');
  const today = D.tashkentNow().date, now = new Date(), on = u.status === 'frozen', p = u.pause || {};
  const from = on ? p.from : (await lastCame(u._id)) === today ? D.addDays(today, 1) : today;
  const pause = { from, until: null, reason: on ? p.reason : '', at: now, by: actor && actor._id, by_name: (actor && actor.full_name) || '', ask_on: null, archived_at: now, archive_reason: why, archived_by: (actor && actor.full_name) || '' };
  const r = await User.findOneAndUpdate({ _id: u._id, status: u.status, 'pause.at': u.pause ? u.pause.at : null }, { $set: { pause, status: 'archived' } }, { returnDocument: 'after' }).select(SEL).lean();
  if (!r) throw bad(409, "Holat shu orada o'zgardi. Sahifani yangilang.");
  await require('../models/Honor').updateMany({ user: u._id, until: { $gt: now } }, { $set: { until: now } });
  await emit({ type: 'freeze', actor, student: r, notify: ['teachers'], title: `${r.full_name} o'qishni to'xtatdi`, body: `Sabab: ${why}. Endi guruh ro'yxatida ko'rinmaydi.` });
  return { user: r, message: "Arxivga o'tkazildi. To'lovi va natijalari saqlanadi." };
}
async function restore(id, actor) {
  const u = await User.findOne({ _id: id, role: 'student' }).select(SEL).lean(); if (!u) throw bad(404, "O'quvchi topilmadi");
  if (u.status !== 'archived') throw bad(409, "O'quvchi arxivda emas");
  await require('./platform').needSeat(1);
  const r = await resume(u, D.tashkentNow().date, 'restore', actor);
  return { user: r, message: openText(r, 'Qaytarildi') };
}

/* ---------------- jurnal ---------------- */
/** Ustoz adashib «Keldi» bosib, keyin olib tashlasa: muzlatish o'z holiga qaytadi (shu orada to'lov kiritilmagan bo'lsa) */
async function reopen(u, date) {
  const f = (u.freezes || [])[(u.freezes || []).length - 1];
  if (!f || f.how !== 'journal' || f.end !== date || u.pause || isPaused(u) || Date.now() - new Date(f.ended_at).getTime() > UNDO_MS) return null;
  if (+new Date(u.subscription_end_date) !== +new Date(f.new_end)) return null;
  const pause = { from: f.start, until: f.until || null, reason: f.reason, at: new Date(), by: f.by, by_name: f.by_name, ask_on: f.ask_on || null };
  const r = await User.findOneAndUpdate({ _id: u._id, status: u.status, subscription_end_date: u.subscription_end_date, 'freezes.ended_at': f.ended_at }, { $set: { status: 'frozen', pause, subscription_end_date: f.prev_end, extension_until: f.prev_ext || null }, $pop: { freezes: 1 } }, { returnDocument: 'after' }).select(SEL).lean();
  if (!r) return null;
  await Attendance.deleteMany({ user: u._id, date: { $gte: f.start, $lt: f.end }, by_pause: true });
  await emit({ type: 'freeze', student: r, to: await adminIds(), title: `${r.full_name}: «Keldi» bekor qilindi`, body: 'Muzlatish davom etadi.', push: false });
  return r;
}
/**
 * Davomat belgisi qo'yilishidan oldin chaqiriladi.
 * Qaytaradi: {} — odatdagidek; { resumed } — muzlatish ochildi; { frozen } — belgi olib tashlandi, muzlatish tiklandi (yozilmaydi); { error } — rad.
 */
async function onMark(id, date, status, actor) {
  const u = await load(id); if (!u) return {};
  const came = status === 'present' || status === 'late', p = u.pause, today = D.tashkentNow().date;
  if (isPaused(u) && p && date >= p.from) {
    if (status === 'clear') return {};
    if (date > today) return { error: `${u.full_name} muzlatilgan` };
    if (!(actor && actor.role === 'admin') && date < D.addDays(today, -7)) return { error: "7 kundan eski davomatni faqat rahbar o'zgartira oladi" };
    if (u.status === 'archived') return { error: `${u.full_name} arxivda` };
    if (!came) return { error: `${u.full_name} ${fmt(p.from)} dan muzlatilgan. Darsga kelsa, «Keldi»ni bosing.` };
    await resume(u, date, 'journal', actor);
    return { resumed: true };
  }
  if (!came && (await reopen(u, date))) return { frozen: true };
  const f = status !== 'clear' && (u.freezes || []).find((x) => x.start && x.counted && date >= x.start && date < x.end);
  return f ? { error: `Bu kuni o'quvchi muzlatilgan edi (${fmt(f.start)} – ${fmt(D.addDays(f.end, -1))})` } : {};
}

/* ---------------- sanasi kelganlar ---------------- */
/** Bitta o'quvchi: rejadagi muzlatish boshlanadi, muddati tugagani ochiladi. Eng yangi holatni qaytaradi. */
async function due(u, today = D.tashkentNow().date) {
  if (!u || !u.pause || !u.pause.from || u.status === 'archived') return u;
  let x = u;
  if (x.status !== 'frozen' && x.pause.from <= today) x = await begin(x, today);
  if (x && x.status === 'frozen' && x.pause && x.pause.until && x.pause.until <= today) x = await resume(x, x.pause.until, 'date', null);
  return x || u;
}
/** Bir kun oldin eslatma va "Qaytdimi?" savoli — kunduzi, har biri bir marta */
async function notices(u, today) {
  const p = u.pause; if (u.status !== 'frozen' || !p) return;
  if (p.until && p.until === D.addDays(today, 1)) {
    const key = `pause:back:${u._id}:${p.until}`; if (await Event.exists({ key })) return;
    const k = left(u, p.from);
    await tell(u, null, `${u.full_name}: ertaga o'qishga qaytadi`, 'Darslar ertadan ochiladi.', `${k ? `Saqlangan ${k} kun ${fmt(endAfter(u, p.from, p.until))} gacha yetadi. ` : ''}Kela olmasa, qaytish kunini bugun o'zgartirish kerak.`, { key, severity: 'warn' });
  } else if (!p.until && p.ask_on && p.ask_on <= today) {
    const key = `pause:ask:${u._id}:${p.ask_on}`, n = gap(p.from, today); if (await Event.exists({ key })) return;
    await emit({ type: 'freeze_ask', key, student: u, to: await adminIds(), severity: 'warn', title: `${u.full_name} qaytdimi?`, body: n >= LONG_DAYS ? `${n} kundan beri muzlatilgan. Qaytmaydigan bo'lsa, arxivga o'tkazing.` : `${n} kundan beri muzlatilgan, qaytish kuni noma'lum. Sabab: ${p.reason}.` });
  }
}
const tickOf = new Map(); // markaz (yoki '*') -> { day, at, run }
/** Hammasini tekshiradi. Har so'rovda chaqirilsa ham 10 daqiqada bir marta (yangi kunda darhol) ishlaydi. */
function sync({ force = false, now = D.tashkentNow() } = {}) {
  const k = O.cur(); if (!tickOf.has(k)) tickOf.set(k, { day: '', at: 0, run: null });
  const seen = tickOf.get(k);
  if (seen.run && !force) return seen.run;
  if (!force && seen.day === now.date && Date.now() - seen.at < 10 * 60 * 1000) return Promise.resolve(0);
  seen.day = now.date; seen.at = Date.now();
  const run = (async () => {
    const list = await User.find({ role: 'student', 'pause.from': { $exists: true }, status: { $ne: 'archived' } }).select(SEL).lean();
    let n = 0;
    for (const u of list) {
      try {
        await O.run(O.orgOf(u), async () => { // '*' rejimida ham har bola o'z markazi ichida
          const x = await due(u, now.date); if (x && x.status !== u.status) n++;
          if (x && now.hour >= 9 && now.hour < 21) await notices(x, now.date);
        });
      } catch (e) { console.error('muzlatish xatosi:', String(u._id), e.message); }
    }
    return n;
  })().catch((e) => { seen.day = ''; console.error('muzlatish tekshiruvi:', e.message); return 0; }).finally(() => { if (seen.run === run) seen.run = null; });
  seen.run = run;
  return run;
}

module.exports = {
  OFF, PAUSED, ACTIVE, NOT_PAUSED, MIN_DAYS, ASK_DAYS, LONG_DAYS, SEL, isPaused, gap, fmt, left, view, ranges, inRanges, rangesOf, excusedDates, streakOf,
  info, freeze, back, keep, archive, restore, onMark, due, sync,
};
