const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
const { LEVELS, SUBSCRIPTION_DAYS } = require('../config/curriculum');

/**
 * Foydalanuvchi (o'quvchi/admin) modeli.
 *
 * - current_day            -> 1..646 (647 = kurs tugagan). Daraja shundan hisoblanadi.
 * - status                 -> 'active' | 'blocked' | 'frozen' | 'archived'. Faqat Admin 'blocked' dan chiqara oladi.
 * - subscription_end_date  -> o'tib ketsa, middleware avtomatik 'blocked' qiladi.
 * - legacy_id              -> eski Supabase students.id (uuid). Ilovaning chat/uy vazifasi/jurnal
 *                             qismlari hali Supabase'da bo'lgani uchun ikkala bazani bog'laydi.
 *
 * Login: ism-familiya (katta-kichik harfga e'tiborsiz) + parol — eski ilovadagi kabi.
 */
const userSchema = new mongoose.Schema(
  {
    full_name: { type: String, required: true, trim: true },
    // Kichik harfli, bo'shliqlari birlashtirilgan ism — noyoblik va login shu bo'yicha (collation'siz, har qanday Mongo'da ishlaydi)
    name_key: { type: String, required: true, index: true }, // bir xil ism ruxsat; kirish ID raqam yoki telefon bilan
    uid: { type: Number, default: undefined }, // tizim beradigan ID raqam (100001…) — o'quvchining login'i
    // Telefon raqam (faqat raqamlar, masalan 998901234567) — login uchun; ism takrorlansa ham ishlaydi
    phone: { type: String, default: undefined },
    // Aloqa uchun raqamlar (o'quvchi o'zi yozadi). Login emas: takrorlanishi mumkin (aka-uka, bitta oila)
    contact_phone: { type: String, default: undefined },
    parent_contact: { type: String, default: undefined },
    password_hash: { type: String, required: true },
    // admin = markaz rahbari (CEO). teacher — faqat teacher_groups dagi guruhlar. parent — faqat children.
    role: { type: String, enum: ['student', 'admin', 'teacher', 'parent', 'administrator'], default: 'student' },
    owner: { type: Boolean, default: undefined }, // butun tizim egasi: bosh panel faqat unga ochiq (1-markazning asosiy rahbari)
    token_from: { type: Date, default: undefined }, // shundan oldin berilgan tokenlar ishlamaydi (hamma qurilmadan chiqarilgan)
    teacher_groups: { type: [String], default: undefined },
    children: { type: [mongoose.Schema.Types.ObjectId], ref: 'User', default: undefined },

    group_name: { type: String, trim: true, default: null },
    parent_chats: { type: [String], default: [] }, // ota-ona Telegram chat id'lari (ism bo'yicha ulangan)
    excused_dates: { type: [String], default: [] }, // sababli kunlar (YYYY-MM-DD)
    avatar: { type: String, default: null },
    ball: { type: Number, default: 0 },
    words_count: { type: Number, default: 0 },

    level: { type: String, enum: LEVELS, default: LEVELS[0] },
    placement_pending: { type: Boolean, default: false }, // yangi o'quvchi o'zi tanlagan daraja; o'qituvchi tasdiqlamaguncha true
    current_day: { type: Number, default: 1, min: 1 },
    // Dastur: 'main' = A1–B2 (360 kun), 'kids' = "Husanboy bilan English" (200 kun). Faqat admin o'zgartiradi.
    program: { type: String, enum: ['main', 'kids'], default: 'main' },
    kids_start: { type: Number, default: 1, min: 1, max: 200 }, // admin belgilagan Kids boshlanish kuni

    // blocked — to'lov muddati o'tgan; frozen — o'qish vaqtincha to'xtatilgan (muzlatilgan); archived — ketgan o'quvchi. Hisobi: lib/pause.js
    status: { type: String, enum: ['active', 'blocked', 'frozen', 'archived'], default: 'active' },
    // Hozirgi (yoki rejadagi) to'xtatish. from — darslar shu kundan yopiq; until — qaytish kuni, null — noma'lum. Sanalar 'YYYY-MM-DD' (Toshkent)
    pause: {
      type: {
        _id: false,
        from: String, until: { type: String, default: null }, reason: String, at: Date,
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, by_name: String,
        ask_on: { type: String, default: null }, // qaytishi noma'lum: shu kuni rahbardan "Qaytdimi?" deb so'raladi
        archived_at: Date, archive_reason: String, archived_by: String,
      },
      default: null,
    },
    push_tokens: { type: [String], default: undefined, select: false },
    last_seen: { type: Date, default: null },
    share_off: { type: Boolean, default: false },
    mic_ok: { type: Boolean, default: false }, // Mock speaking: ota-ona ovoz yozuvi ustozga borishiga ruxsat bergan (7 kun saqlanadi)
    cam_ok: { type: Boolean, default: false }, // Kids: ota-ona onlayn darsda kamera yoqishga ruxsat bergan // ota-ona o'chirsa: unvon va lentada ko'rinmaydi
    // Rahbar/administrator uchun qo'shimcha 4–6 xonali PIN (bcrypt). 5 marta xato — 15 daqiqa blok.
    pin_hash: { type: String, default: null },
    pin_fail: { type: Number, default: 0 },
    pin_lock_until: { type: Date, default: null },
    subscription_end_date: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000),
    },

    // Oylik narx (so'm). To'lov davri har to'lovda belgilanadi (boshlanish kuni + kunlar).
    // Rahbar/administrator bergan muhlat: shu lahzagacha darslar ochiq (pul olinmaydi). To'lov kiritilganda o'chadi.
    extension_until: { type: Date, default: null },
    extension_reason: { type: String, default: '' },
    on_trial: { type: Boolean, default: false }, // yangi o'quvchi sinovda (birinchi to'lovgacha); muhlat kunlari berilmaydi
    // Muzlatishlar tarixi. start/end bor yozuvlar — haqiqiy to'xtatish (end — qaytgan kun, shu kun dars bor). Ularsiz eski yozuvlar faqat to'lov sanasini surgan.
    freezes: [{
      _id: false, from: Date, days: Number, reason: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: Date,
      start: String, end: String, counted: Boolean, archived: Boolean, how: String, by_name: String,
      ended_at: Date, ended_by: String, ask_on: String, until: String, prev_end: Date, prev_ext: Date, new_end: Date,
    }],
    extensions: [{ _id: false, until: Date, reason: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: Date }],
    monthly_fee: { type: Number, min: 0, max: 1e9 },

    // To'lovlar tarixi (faqat o'qituvchi ko'radi). Oxirgi 24 ta saqlanadi.
    payments: {
      type: [
        {
          _id: false,
          paid_at: { type: Date, default: Date.now },
          paid_through: Date, // obuna shu sanagacha ochilgan
          kind: { type: String, enum: ['period', 'debt'] },
          start: Date, // 'period': darslar shu kundan ochiladi
          days: Number, // 'period': necha kunlik to'lov
          period: String, // 'YYYY-MM' — tushum qaysi oyga tegishli (boshlanish kuni oyi)
          expected: Number, // shu davr uchun to'lanishi kerak bo'lgan summa (qarz = expected - amount)
          method: { type: String, enum: ['cash', 'card', 'transfer'] },
          for_pid: String, // 'debt': qaysi to'lovning qarzi yopildi
          prev_ext: Date, // to'lovdan oldingi muhlat (bekor qilinsa qaytariladi)
          on_time_bonus: Number, // o'z vaqtida to'lov uchun berilgan bonus ball (bekor qilinsa qaytariladi)
          recorded_at: { type: Date, default: Date.now }, // to'lov yozilgan lahza (paid_at qo'lda o'zgartirilishi mumkin)
          pid: String, // to'lov identifikatori (bekor qilish uchun)
          prev_end: Date, // to'lovdan oldingi obuna muddati (bekor qilsa qaytariladi)
          prev_status: String,
          cancelled: { type: Boolean, default: false },
          cancelled_at: Date,
          months: Number,
          amount: Number, // naqd summa (so'm), ixtiyoriy — faqat o'qituvchi ko'radi
          note: String,
          by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        },
      ],
      default: [],
    },

    // O'yin tizimi (XP, tanga, streak, nishonlar, do'kon). Hammasi serverda hisoblanadi.
    xp: { type: Number, default: 0 },
    coins: { type: Number, default: 0 },
    week_key: { type: String, default: '' }, // "2026-W41" — haftalik XP shu hafta uchun
    week_xp: { type: Number, default: 0 },
    streak: { type: Number, default: 0 },
    best_streak: { type: Number, default: 0 },
    last_study_date: { type: String, default: '' }, // "YYYY-MM-DD" (Toshkent vaqti)
    streak_freezes: { type: Number, default: 0 },
    days_done: { type: Number, default: 0 },
    exams_passed: { type: Number, default: 0 },
    perfect_exams: { type: Number, default: 0 },
    games_played: { type: Number, default: 0 },
    game_xp_today: { type: Number, default: 0 },
    game_xp_date: { type: String, default: '' },
    badges: { type: [{ _id: false, id: String, at: { type: Date, default: Date.now } }], default: [] },
    owned_items: { type: [String], default: ['av_lion', 'av_cat'] },
    equipped: { _id: false, type: { avatar: String, frame: String, theme: String }, default: () => ({ avatar: 'av_lion' }) },

    // 360 kunlik kurs xulosasi (telefondan sinxronlanadi; to'liq holat CourseState'da)
    course_day: { type: Number, default: 0 },
    course_days_done: { type: Number, default: 0 },
    course_points: { type: Number, default: 0 },
    course_accuracy: { type: Number, default: null },
    course_last_date: { type: String, default: '' },

    legacy_id: { type: String }, // DIQQAT: default YO'Q — unique sparse indeksda null'lar to'qnashadi
    last_active_at: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

userSchema.index({ legacy_id: 1 }, { unique: true, sparse: true });
// Telefon bir markaz ichida takrorlanmaydi: ota-onaning bolalari ikki markazda o'qishi, ustoz ikki joyda ishlashi mumkin
userSchema.index({ org: 1, phone: 1 }, { unique: true, partialFilterExpression: { phone: { $type: 'string' } } });
userSchema.index({ phone: 1 }, { sparse: true });
userSchema.index({ uid: 1 }, { unique: true, sparse: true });
userSchema.index({ 'pause.from': 1 }, { sparse: true });

const nameKey = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
/** Telefonni bir xil ko'rinishga keltiradi: 90 123 45 67 / +998 90… -> 998901234567. Noto'g'ri bo'lsa null. */
const normPhone = (s) => { let d = String(s || '').replace(/\D/g, ''); if (d.length === 9) d = '998' + d; return /^998\d{9}$/.test(d) ? d : null; };

userSchema.pre('validate', function () {
  if (this.full_name) this.name_key = nameKey(this.full_name);
});
userSchema.pre('save', async function () {
  if (this.isNew && this.uid == null) this.uid = await require('../lib/uid').nextUid();
});

userSchema.plugin(tenant);
const User = mongoose.model('User', userSchema);
User.nameKey = nameKey;
User.normPhone = normPhone;
module.exports = User;
