/**
 * Ota-ona uchun to'lovlar: farzandining holati, keyingi to'lov sanasi, tarix va har to'lov uchun chek (PDF).
 *  GET /api/parent/payments
 *  GET /api/parent/payments/:child/:pid/receipt  -> PDF
 * Faqat o'z farzandi. Ichki izohlar (note) ota-onaga ko'rsatilmaydi.
 */
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const User = require('../models/User');
const { subscriptionInfo, nextDueDate } = require('../lib/subscription');
const P = require('../lib/pause');

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const TZ = 5 * 3600000;
const day = (d) => (d ? new Date(new Date(d).getTime() + TZ).toISOString().slice(0, 10) : null);
const som = (n) => `${Number(n || 0).toLocaleString('ru-RU').replace(/[\s,]/g, ' ')} so'm`;
const T = (s) => String(s ?? '').replace(/[ʻʼ`´]/g, (c) => (c === 'ʼ' ? '’' : '‘')).replace(/[^\x20-\x7E\u00A0-\u00FF‘’“”–—…•«»]/g, '?');
const fmt = (d) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '—');

function view(u) {
  const pz = P.view(u, { pay: true }), off = P.isPaused(u);
  const s = off ? { ...subscriptionInfo({ ...u, status: 'active' }), state: 'paid', days_left: 99, grace_days_left: 0, extended: false } : subscriptionInfo(u); // muzlatilganda to'lov so'ralmaydi
  const pays = (u.payments || []).filter((p) => !p.cancelled).slice().reverse();
  const next = day(nextDueDate(u.subscription_end_date));
  const B = require('./billingController');
  return {
    debt: B.debtOf(u), extension_until: day(u.extension_until), extension_reason: u.extension_reason || '', on_trial: !!u.on_trial, extended: s.extended, access_until: day(s.end_date),
    id: String(u._id), full_name: u.full_name, group: u.group_name || '', pause: pz, state: s.state, paid_until: day(s.end_date), next_due: next,
    days_left: s.days_left, grace_days_left: s.grace_days_left, monthly_fee: u.monthly_fee || null,
    history: pays.map((p) => ({ pid: p.pid || null, kind: p.kind || null, paid_at: day(p.paid_at), start: day(p.start), days: p.days || null, paid_through: day(p.paid_through), months: p.months || null, amount: p.amount ?? null, expected: p.expected ?? null, method: p.method || null })),
  };
}

const list = async (req, res) => {
  try {
    const kids = await User.find({ _id: { $in: req.user.children || [] }, role: 'student' }).select('full_name group_name status pause freezes subscription_end_date extension_until extension_reason on_trial monthly_fee payments').lean();
    res.status(200).json({ children: kids.map(view) });
  } catch (e) { console.error('parent payments xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

const receipt = async (req, res) => {
  try {
    const { child, pid } = req.params;
    if (!isId(child) || !(req.user.children || []).some((c) => String(c) === child)) return res.status(404).json({ message: 'Topilmadi' });
    const u = await User.findOne({ _id: child, role: 'student' }).select('full_name group_name payments').lean();
    const p = u && (u.payments || []).find((x) => x.pid === String(pid) && !x.cancelled);
    if (!p) return res.status(404).json({ message: 'Chek topilmadi' });
    const by = p.by ? await User.findById(p.by).select('full_name').lean() : null;
    const brand = await require('../lib/platform').brandName();
    const pdf = await PDFDocument.create(); pdf.setTitle('To‘lov cheki'); pdf.setCreator('Husanboy Teacher');
    const page = pdf.addPage([297.64, 420.94]); const { width: W, height: H } = page.getSize();
    const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
    const g = rgb(0.082, 0.502, 0.239), ink = rgb(0.043, 0.165, 0.29), mu = rgb(0.357, 0.42, 0.522), line = rgb(0.863, 0.89, 0.933);
    const txt = (s, x, y, o = {}) => page.drawText(T(s), { x, y, size: o.size || 10, font: o.bold ? fb : f, color: o.color || ink });
    const right = (s, y, o = {}) => txt(s, W - 24 - (o.bold ? fb : f).widthOfTextAtSize(T(s), o.size || 10), y, o);
    page.drawRectangle({ x: 0, y: H - 70, width: W, height: 70, color: g });
    txt('TO‘LOV CHEKI', 24, H - 32, { size: 15, bold: true, color: rgb(1, 1, 1) });
    txt(brand.length > 44 ? brand.slice(0, 44) + '…' : brand, 24, H - 52, { size: 9.5, color: rgb(0.85, 0.96, 0.89) });
    let y = H - 100;
    const row = (k, v, bold) => { txt(k, 24, y, { size: 9.5, color: mu }); right(v, y, { size: 10.5, bold }); y -= 22; page.drawLine({ start: { x: 24, y: y + 13 }, end: { x: W - 24, y: y + 13 }, thickness: 0.5, color: line }); };
    row('Chek raqami', String(p.pid || '').slice(-8).toUpperCase() || '—');
    row('O‘quvchi', u.full_name.length > 26 ? u.full_name.slice(0, 26) + '…' : u.full_name, true);
    row('Guruh', u.group_name || '—');
    row('To‘langan sana', fmt(day(p.paid_at)));
    const MT = { cash: 'Naqd', card: 'Karta', transfer: 'O‘tkazma' };
    if (p.kind === 'debt') row('Turi', 'Qarzni to‘lash');
    else if (p.start) row('Davr', `${fmt(day(p.start))} – ${fmt(day(p.paid_through))} (${p.days} kun)`);
    else { if (p.months) row('Davr', `${p.months} oy`); row('Darslar ochiq', `${fmt(day(p.paid_through))} gacha`); }
    if (p.method) row('To‘lov usuli', MT[p.method] || p.method);
    if (p.expected && p.amount < p.expected) row('Qarz (shu to‘lovda)', som(p.expected - p.amount));
    if (by) row('Qabul qildi', by.full_name.length > 24 ? by.full_name.slice(0, 24) + '…' : by.full_name);
    y -= 8;
    page.drawRectangle({ x: 24, y: y - 30, width: W - 48, height: 40, color: rgb(0.906, 0.965, 0.925) });
    txt('Summa', 36, y - 15, { size: 10, color: g, bold: true }); right(p.amount ? som(p.amount) : 'ko‘rsatilmagan', y - 15, { size: 14, bold: true, color: g });
    txt('Chek ilova bazasidan avtomatik yaratildi.', 24, 40, { size: 7.5, color: mu });
    txt('© Husanboy Teacher · Qosimov Husanboy Madaminjon o‘g‘li', 24, 28, { size: 7.5, color: mu });
    res.set('Content-Type', 'application/pdf'); res.set('Content-Disposition', 'attachment; filename="chek.pdf"');
    res.send(Buffer.from(await pdf.save()));
  } catch (e) { console.error('chek xatosi:', e); res.status(500).json({ message: 'Server xatosi' }); }
};

module.exports = { list, receipt };
