const mongoose = require('mongoose');
const { tenant } = require('../lib/org');

/**
 * Kun natijasi (kurs kunining oxirida telefondan yuboriladi): ball, aniqlik, vaqtida tugatildimi.
 * Guruhdagi kunlik o'rin shu yozuvlardan hisoblanadi. date — Toshkent vaqti bo'yicha 'YYYY-MM-DD'.
 */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
    day: { type: Number, required: true }, // kurs kuni 1..360
    score: { type: Number, required: true }, // 0..100
    acc: { type: Number, default: null },
    on_time: { type: Boolean, default: true },
    sec: { type: Number, default: null }, // ishlangan vaqt, soniya (teng ballda kam vaqt yuqorida)
    group_name: { type: String, default: null },
  },
  { timestamps: true }
);
schema.index({ user: 1, date: 1, day: 1 }, { unique: true });
schema.index({ group_name: 1, date: 1 });

schema.plugin(tenant);
module.exports = mongoose.model('DayScore', schema);
