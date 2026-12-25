const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { evaluateSubscription } = require('../middleware/checkSubscription');
const { subscriptionInfo } = require('../lib/subscription');
const Pause = require('../lib/pause');
const O = require('../lib/org');
const { LEVELS } = require('../config/curriculum');
const { LEVEL_START } = require('../lib/migrate360');

// Guruhlar bazada (lib/groups). Bu nom eski importlar buzilmasligi uchun qoldirilgan.
const { DEFAULT_GROUPS: GROUPS } = require('../lib/groups');
const { getOrg, orgView } = require('../lib/platform');

const generateToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '30d' });

/** O'quvchining to'xtatish holati. Eski ilova frozen/archived ni bilmaydi: unga status 'blocked' bo'lib boradi. */
function pauseFields(u) {
  if (u.role !== 'student') return {};
  const last = [...(u.freezes || [])].reverse().find((f) => f.start && f.end && f.end > f.start);
  return {
    // stopped — «to'xtagan joyingiz» ekrani uchun: kun (Kids kursida yo'q) va reytingdagi ball
    ...(Pause.isPaused(u) ? { status: 'blocked', paused: u.status, stopped: { day: u.program === 'kids' ? null : u.course_day || u.current_day || 1, points: (u.course_points || 0) + (u.xp || 0) + (u.ball || 0) } } : {}),
    ...(u.pause && u.pause.from ? { pause: Pause.view(u, { pay: true }) } : {}),
    ...(last ? { last_pause: { from: last.start, to: last.end } } : {}), // kursdagi ketma-ket kunlar uzilmasligi uchun
  };
}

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
    ...(u.owner && u.role === 'admin' ? { owner: true } : {}), // bosh panel tugmasi faqat egasiga chiqadi
    status: u.status,
    subscription_end_date: u.subscription_end_date,
    // paid | grace (5 kun to'lov muddati) | blocked; ilova ogohlantirish uchun ishlatadi
    subscription: subscriptionInfo(u),
    server_time: new Date().toISOString(), // ilova telefon soatini orqaga surishni aniqlashi uchun
    ...pauseFields(u),
  };
}

/** publicUser + markazi (nomi; rahbarga joy va muddat ham). Kirish va /me javoblari uchun. */
const fullUser = async (u) => ({ ...publicUser(u), org: await orgView(u).catch(() => null) });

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
    // Qaysi markazdan ekani hali noma'lum: hamma markazdan qidiriladi. Bir telefon ikki markazda bo'lishi mumkin.
    const { user, code, body } = await O.all(async () => {
      const idm = raw.replace(/\s/g, '').match(/^#?(\d{6,7})$/), ph = phone || User.normPhone(raw);
      let list;
      if (!phone && idm) list = await User.find({ uid: Number(idm[1]) }).limit(1);
      else if (ph) list = await User.find({ phone: ph }).sort({ createdAt: 1 }).limit(10);
      else {
        list = await User.find({ name_key: User.nameKey(raw) }).limit(2);
        if (list.length > 1) return { code: 409, body: { message: "Bu ism bilan bir nechta hisob bor. ID raqamingiz bilan kiring." } };
      }
      const ok = [];
      for (const u of list) if (await bcrypt.compare(password, u.password_hash)) ok.push(u);
      const pick = req.body.pick ? ok.find((u) => String(u._id) === String(req.body.pick)) : ok.length === 1 ? ok[0] : null;
      if (pick) return { user: pick };
      if (!ok.length) return { code: 401, body: { message: "ID (yoki telefon) yoki parol noto'g'ri" } };
      const names = await Promise.all(ok.map((u) => getOrg(O.orgOf(u))));
      return { code: 409, body: { message: 'Bu telefon bir nechta markazda bor. Birini tanlang yoki ID raqamingiz bilan kiring.', choose: ok.map((u, i) => ({ id: u._id, full_name: u.full_name, role: u.role, org: (names[i] && names[i].name) || 'Husanboy Teacher' })) } };
    });
    if (!user) return res.status(code).json(body);
    return await O.run(O.orgOf(user), async () => {
      if (user.role === 'student') await evaluateSubscription(user);
      if (user.role === 'admin' || user.role === 'administrator') {
        // Paroldan keyin PIN bosqichi: token PIN tasdiqlanmaguncha faqat PIN yo'llarida ishlaydi
        return res.status(200).json({ token: jwt.sign({ id: user._id, pin: false }, process.env.JWT_SECRET, { expiresIn: '1h' }), user: await fullUser(user), pin_required: true, pin_set: !!user.pin_hash });
      }
      return res.status(200).json({ token: generateToken(user._id), user: await fullUser(user) });
    });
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

module.exports = { changePassword, registerStudent, login, publicUser, fullUser, GROUPS, trialFields };
