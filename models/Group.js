const mongoose = require('mongoose');
const { tenant } = require('../lib/org');

const groupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },
    name_key: { type: String, required: true }, // markaz ichida takrorlanmaydi (pastdagi indeks)
    order: { type: Number, default: 0 },
    // Dars jadvali (Toshkent vaqti). Du=1 ... Ya=7. Bo'sh = Du–Sha.
    lesson_days: { type: [Number], default: undefined },
    deadline_hour: { type: Number, default: 20 }, // shu soatgacha vazifa bajarilmasa "qizil"
    off_dates: { type: [String], default: [] }, // "bugun dars yo'q" kunlari (YYYY-MM-DD)
    extra_dates: { type: [String], default: [] }, // qo'shimcha dars kunlari
    lesson_time: { type: String, default: '' }, // "15:00"
    lesson_minutes: { type: Number, default: 90, min: 20, max: 240 }, // dars davomiyligi (ustoz davomati va avtomatik yopish uchun)
    extra_times: { type: Map, of: String, default: {} }, // qo'shimcha/ko'chirilgan dars soati: { '2026-12-23': '16:00' }
    changes: [{ _id: false, date: String, kind: String, to_date: String, time: String, reason: String, by_name: String, at: Date }],
  },
  { timestamps: true }
);
groupSchema.statics.keyOf = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

groupSchema.index({ org: 1, name_key: 1 }, { unique: true });
groupSchema.plugin(tenant);
module.exports = mongoose.model('Group', groupSchema);
