const mongoose = require('mongoose');
const { tenant } = require('../lib/org');

/** Kitob mashqlari natijasi: bitta o'quvchi, bitta kitob kuni (masalan A1 · Unit 1 · 2-kun) */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    group_name: { type: String, default: null },
    level: { type: String, enum: ['A1', 'A2', 'B1', 'B2', 'K1', 'K2'], required: true },
    unit: { type: Number, required: true, min: 1, max: 20 },
    day: { type: Number, required: true, min: 1, max: 10 },
    date: { type: String, required: true }, // kiritilgan kun (Toshkent)
    items: [{ ex: String, title: String, total: Number, correct: Number }],
    total: { type: Number, default: 0 },
    correct: { type: Number, default: 0 },
    pct: { type: Number, default: 0 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    src: { type: String, enum: ['class', 'home'], default: 'class' }, // darsda (ustoz baholagan) yoki uyda (ilova tekshirgan)
    dirty: { type: Boolean, default: false }, // saqlangan, lekin ota-onaga hisobot hali ketmagan
  },
  { timestamps: true }
);
schema.index({ user: 1, level: 1, unit: 1, day: 1, src: 1 }, { unique: true });
schema.index({ group_name: 1, date: -1 });
schema.index({ updatedAt: 1 }, { partialFilterExpression: { dirty: true } });

schema.plugin(tenant);
module.exports = mongoose.model('BookScore', schema);
