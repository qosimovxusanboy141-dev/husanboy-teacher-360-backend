const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { evaluateSubscription } = require('../middleware/checkSubscription');
const { subscriptionInfo } = require('../lib/subscription');
const { LEVELS } = require('../config/curriculum');
const { LEVEL_START } = require('../lib/migrate360');

// Guruhlar bazada (lib/groups). Bu nom eski importlar buzilmasligi uchun qoldirilgan.
const { DEFAULT_GROUPS: GROUPS } = require('../lib/groups');

const generateToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '30d' });

/** Ilova kutadigan, parolsiz foydalanuvchi ko'rinishi */
function publicUser(u) {
  return {
    id: u._id,
    uid: u.uid || null,
    legacy_id: u.legacy_id,
    full_name: u.full_name,
    phone: u.phone || null,
    role: u.role,
    ...(u.role === 'teacher' ? { teacher_groups: u.teacher_groups || [] } : {}),
    group_name: u.group_name,
    placement_pending: !!u.placement_pending,
    avatar: u.avatar,
    level: u.level,
    current_day: u.current_day,
    program: u.program || 'main',
    kids_start: u.kids_start || 1,
    status: u.status,
    subscription_end_date: u.subscription_end_date,
    // paid | grace (5 kun to'lov muddati) | blocked; ilova ogohlantirish uchun ishlatadi
    subscription: subscriptionInfo(u),
    server_time: new Date().toISOString(), // ilova telefon soatini orqaga surishni aniqlashi uchun
  };
}

/**
 * POST /api/auth/register  { full_name, password, level?, group_name? }
 * Bola darajani o'zi tanlaydi (boshlang'ich kun shundan); guruh ixtiyoriy — keyin o'qituvchi belgilaydi.
 * legacy_id shu yerda yaratiladi — ilova uni Supabase'dagi students qatori id'si sifatida
 * ishlatadi (chat/uy vazifasi/jurnal hali Supabase'da bo'lgani uchun).
 */
function trialFields() {
  const { billing } = require('../lib/billing');
  const { endOfLocalDay } = require('../lib/subscription');
  const D = require('../lib/dayStatus');
  const n = billing().trial_days;
  const end = n > 0 ? endOfLocalDay(D.addDays(D.tashkentNow().date, n - 1)) : new Date();
  return { on_trial: true, subscription_end_date: end };
}

const registerStudent = async (req, res) => {
  try {
    if (process.env.ALLOW_SELF_REGISTER !== '1') return res.status(403).json({ message: "Hisobni o'quv markazi ochadi. ID raqam va parolni administratordan oling." });
    const full_name = String(req.body.full_name || '').trim();
    const password = String(req.body.password || '');
    const group_name = req.body.group_name ? String(req.body.group_name) : null;
    const level = req.body.level ? String(req.body.level) : LEVELS[0];
    const phone = req.body.phone ? User.normPhone(req.body.phone) : null;
    if (req.body.phone && !phone) return res.status(400).json({ message: "Telefon raqam noto'g'ri" });

    if (!full_name || !password) {
      return res.status(400).json({ message: 'Ism familiya va parol majburiy' });
    }
    if (password.length < 4) {
      return res.status(400).json({ message: "Parol kamida 4 ta belgidan iborat bo'lishi kerak" });
    }
    if (group_name && !(await require('../lib/groups').isValidGroup(group_name))) {
      return res.status(400).json({ message: "Guruh noto'g'ri tanlangan" });
    }
    if (!LEVELS.includes(level)) {
      return res.status(400).json({ message: "Daraja noto'g'ri tanlangan" });
    }

    if (phone && (await User.exists({ phone }))) return res.status(409).json({ message: "Bu telefon raqam bilan ro'yxatdan o'tilgan" });

    const student = await User.create({
      full_name,
      group_name,
      level,
      current_day: LEVEL_START[level] || 1,
      ...(phone ? { phone } : {}),
      placement_pending: true,
      password_hash: await bcrypt.hash(password, 10),
      legacy_id: crypto.randomUUID(),
      // Sinov: rahbar sozlagan kunlar (standart 3). Birinchi to'lovgacha; sinovdan keyin muhlat kunlari berilmaydi.
      ...trialFields(),
    });

    return res.status(201).json({ token: generateToken(student._id), user: publicUser(student) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "Bu ma'lumot bilan hisob bor" });
    console.error('registerStudent xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/**
 * POST /api/auth/login  { full_name, password } yoki { phone, password }
 * Bloklangan o'quvchi ham login qila oladi (javobda status: 'blocked') — shunda ilova
 * "Bloklangan" ekranini ko'rsata oladi. Darslar esa 403 qaytaradi.
 */
const login = async (req, res) => {
  try {
    // Kirish: ID raqam (100245), telefon yoki (ism yagona bo'lsa) ism-familiya
    const raw = String(req.body.login || req.body.full_name || '').trim();
    const password = String(req.body.password || '');
    const phone = req.body.phone ? User.normPhone(req.body.phone) : null;
    if ((!raw && !phone) || !password) {
      return res.status(400).json({ message: 'ID raqam (yoki telefon) va parolni kiriting' });
    }
    let user = null;
    const idm = raw.replace(/\s/g, '').match(/^#?(\d{6,7})$/);
    if (phone) user = await User.findOne({ phone });
    else if (idm) user = await User.findOne({ uid: Number(idm[1]) });
    else if (User.normPhone(raw)) user = await User.findOne({ phone: User.normPhone(raw) });
    else {
      const same = await User.find({ name_key: User.nameKey(raw) }).limit(2);
      if (same.length > 1) return res.status(409).json({ message: "Bu ism bilan bir nechta hisob bor. ID raqamingiz bilan kiring." });
      user = same[0] || null;
    }
    const ok = user && (await bcrypt.compare(password, user.password_hash));
    if (!ok) return res.status(401).json({ message: "ID (yoki telefon) yoki parol noto'g'ri" });

    if (user.role === 'student') await evaluateSubscription(user);

    if (user.role === 'admin' || user.role === 'administrator') {
      // Paroldan keyin PIN bosqichi: token PIN tasdiqlanmaguncha faqat PIN yo'llarida ishlaydi
      return res.status(200).json({ token: jwt.sign({ id: user._id, pin: false }, process.env.JWT_SECRET, { expiresIn: '1h' }), user: publicUser(user), pin_required: true, pin_set: !!user.pin_hash });
    }
    return res.status(200).json({ token: generateToken(user._id), user: publicUser(user) });
  } catch (error) {
    console.error('login xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

/** POST /api/auth/change-password  { old_password, new_password } — kirgan foydalanuvchi o'z parolini o'zgartiradi */
const changePassword = async (req, res) => {
  try {
    const oldPassword = String(req.body.old_password || '');
    const newPassword = String(req.body.new_password || '');
    if (!oldPassword || !newPassword) return res.status(400).json({ message: 'Eski va yangi parolni kiriting' });
    if (newPassword.length < 4) return res.status(400).json({ message: "Yangi parol kamida 4 ta belgidan iborat bo'lishi kerak" });
    const user = await User.findById(req.user._id);
    if (!user || !(await bcrypt.compare(oldPassword, user.password_hash))) {
      return res.status(400).json({ message: "Eski parol noto'g'ri" });
    }
    user.password_hash = await bcrypt.hash(newPassword, 10);
    await user.save();
    res.status(200).json({ message: "Parol o'zgartirildi" });
  } catch (error) {
    console.error('changePassword xatosi:', error);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

// ==================== QR-KOD ORQALI KOMPYUTERDAN KIRISH ====================
const QR_SESSIONS = new Map(); // code -> { status, createdAt, expiresAt, token?, user? }
const QR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function pruneQrSessions() {
  const now = Date.now();
  for (const [k, v] of QR_SESSIONS.entries()) {
    if (v.expiresAt <= now) QR_SESSIONS.delete(k);
  }
  if (QR_SESSIONS.size > 500) {
    const oldest = [...QR_SESSIONS.keys()].slice(0, QR_SESSIONS.size - 400);
    oldest.forEach((k) => QR_SESSIONS.delete(k));
  }
}

function makeQrCode() {
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += QR_ALPHABET[bytes[i] % QR_ALPHABET.length];
  return out;
}

/** POST /api/auth/qr/create — kompyuter ekrani uchun 3 daqiqalik bir martalik QR-kod yaratadi */
const qrCreate = async (_req, res) => {
  pruneQrSessions();
  let code = makeQrCode();
  while (QR_SESSIONS.has(code)) code = makeQrCode();
  const now = Date.now();
  const expiresAt = now + 180 * 1000;
  QR_SESSIONS.set(code, { status: 'pending', createdAt: now, expiresAt });
  res.status(200).json({ code, qr_payload: `HTQR:${code}`, expires_in: 180 });
};

/** GET /api/auth/qr/status/:code — kompyuter har 2 soniyada tasdiqlanganini tekshiradi */
const qrStatus = async (req, res) => {
  pruneQrSessions();
  const raw = String(req.params.code || '').replace(/^HTQR:/i, '').trim().toUpperCase();
  const sess = QR_SESSIONS.get(raw);
  if (!sess) return res.status(200).json({ status: 'expired' });
  if (sess.status === 'approved' && sess.token && sess.user) {
    QR_SESSIONS.delete(raw); // bir martalik — darhol o'chiriladi
    return res.status(200).json({ status: 'approved', token: sess.token, user: sess.user });
  }
  return res.status(200).json({ status: 'pending', seconds_left: Math.max(0, Math.ceil((sess.expiresAt - Date.now()) / 1000)) });
};

/** POST /api/auth/qr/approve — telefondagi ilova (JWT bilan) kompyuter QR-kodini tasdiqlaydi */
const qrApprove = async (req, res) => {
  try {
    pruneQrSessions();
    const raw = String(req.body?.code || '').replace(/^HTQR:/i, '').trim().toUpperCase();
    const sess = QR_SESSIONS.get(raw);
    if (!sess || sess.status !== 'pending') {
      return res.status(404).json({ message: 'QR-kod eskirgan yoki noto‘g‘ri. Kompyuterda yangilang.' });
    }
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'Foydalanuvchi topilmadi' });
    if (user.role === 'student') {
      const sub = await evaluateSubscription(user);
      if (sub && sub.blocked) {
        return res.status(403).json({ message: 'Hisobingiz bloklangan', blocked: true });
      }
    }
    sess.status = 'approved';
    // Telefonda PIN tasdiqlangan rahbar kompyuterni tasdiqlasa — kompyuter seansi ham PIN tasdiqlangan bo'ladi
    sess.token = req.tokenClaims && req.tokenClaims.pin === true ? jwt.sign({ id: user._id, pin: true }, process.env.JWT_SECRET, { expiresIn: '30d' }) : generateToken(user._id);
    sess.user = publicUser(user);
    return res.status(200).json({ message: '✅ Kompyuterda kirish tasdiqlandi!' });
  } catch (error) {
    console.error('qrApprove xatosi:', error);
    return res.status(500).json({ message: 'Server xatosi' });
  }
};

module.exports = { changePassword, registerStudent, login, publicUser, GROUPS, qrCreate, qrStatus, qrApprove, trialFields };
