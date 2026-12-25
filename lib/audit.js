/**
 * Amallar tarixi uchun middleware: marshrut muvaffaqiyatli tugasa (2xx), kim nimani o'zgartirganini yozadi.
 *   router.post('/students/:id/pay', audit('payment', "To'lov kiritildi"), recordPayment)
 * Agar :id foydalanuvchi bo'lsa, oldingi va keyingi holat solishtiriladi (guruh, holat, to'lov muddati, kun, ...).
 * Parol va boshqa maxfiy qiymatlar hech qachon yozilmaydi. Hech qachon asosiy amalni buzmaydi.
 */
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');

const FIELDS = { group_name: 'Guruh', status: 'Holat', subscription_end_date: "To'lov muddati", current_day: 'Kurs kuni',  monthly_fee: 'Oylik summa', teacher_groups: 'Ustoz guruhlari', phone: 'Telefon', full_name: 'Ism', program: 'Dastur', level: 'Daraja', bonus_ball: 'Bonus ball', role: 'Rol' };
const KEY = {  monthly_fee: 'oylik summa', months: 'oy', amount: 'summa', note: 'izoh', group_name: 'guruh', day: 'kun', delta: 'ball', end_date: 'muddat', paid_on: "to'langan sana", groups: 'guruhlar', full_name: 'ism', phone: 'telefon', program: 'dastur', lesson_days: 'dars kunlari', deadline_hour: 'muddat soati', name: 'nom', off: 'dars yo\'q', date: 'sana', on: 'belgilandi', reason: 'sabab', bonus_ball: 'bonus' };
const SECRET = /pass|parol|token|secret|code/i;
const show = (v) => {
  if (v === null || v === undefined || v === '') return '—';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return v.join(', ') || '—';
  return String(v).slice(0, 80);
};
const STATUS_UZ = { active: 'faol', blocked: 'yopilgan', frozen: 'muzlatilgan', archived: 'arxivda' };
const snap = (u) => (u ? Object.fromEntries(Object.keys(FIELDS).map((k) => [k, k === 'status' ? STATUS_UZ[u[k]] || show(u[k]) : show(u[k])])) : null);

function summary(body) {
  if (!body || typeof body !== 'object') return '';
  const secret = Object.keys(body).some((k) => /pass|parol/i.test(k) && body[k]) ? ['parol yangilandi'] : [];
  return [...secret, ...Object.entries(body).filter(([k]) => !SECRET.test(k)).slice(0, 8).filter(([k]) => !/_id$|^student_ids$/.test(k)).map(([k, v]) => `${KEY[k] || k}: ${Array.isArray(v) ? `${v.length} ta` : typeof v === 'object' && v ? '…' : String(v).slice(0, 40)}`)].join(', ').slice(0, 300);
}

function audit(kind, action, opts = {}) {
  return async (req, res, next) => {
    let before = null;
    const id = opts.self ? req.user && req.user._id : opts.id ? opts.id(req) : req.params && req.params.id;
    if (id && /^[a-f0-9]{24}$/i.test(String(id)) && !opts.noTarget) before = await User.findById(id).select(Object.keys(FIELDS).join(' ')).lean().catch(() => null);
    res.on('finish', require('./org').bind(async () => {
      if (res.statusCode >= 300 || !req.user) return;
      try {
        const after = before ? await User.findById(before._id).select(Object.keys(FIELDS).join(' ')).lean() : null;
        const a = snap(before), b = snap(after);
        const changes = a && b ? Object.keys(FIELDS).filter((k) => a[k] !== b[k]).map((k) => ({ field: FIELDS[k], from: a[k], to: b[k] })) : [];
        const note = (opts.note ? opts.note(req) : summary(req.body)) || '';
        if (kind === 'password') { changes.length = 0; }
        let tn = before ? before.full_name || '' : opts.targetName ? opts.targetName(req) : '';
        if (opts.ids) { const ids = (opts.ids(req) || []).filter((x) => /^[a-f0-9]{24}$/i.test(String(x))).slice(0, 50); const ns = (await User.find({ _id: { $in: ids } }).select('full_name').lean()).map((u) => u.full_name); tn = ns.slice(0, 5).join(', ') + (ns.length > 5 ? ` va yana ${ns.length - 5}` : ''); }
        await AuditLog.create({ by: req.user._id, by_name: req.user.full_name || '', by_role: req.user.role, kind, action, target_name: tn, group: before ? (before.group_name || '') : (req.body && (req.body.group || req.body.to || req.body.name)) || '', changes: changes.slice(0, 10), note });
      } catch (e) { console.error('audit xatosi:', e.message); }
    }));
    next();
  };
}

module.exports = { audit };
