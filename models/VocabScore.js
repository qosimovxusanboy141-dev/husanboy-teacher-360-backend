const mongoose = require('mongoose');
/** Kunlik lug'at testi natijasi (kurs kunidagi "Kun lug'ati va testi"). Har kurs kuni uchun birinchi natija saqlanadi. */
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  date: { type: String, required: true }, // Toshkent 'YYYY-MM-DD'
  day: { type: Number, required: true }, // kurs kuni
  pct: { type: Number, required: true }, // 0..100
  words: { type: Number, default: 0 },
  group_name: { type: String, default: null },
}, { timestamps: true });
schema.index({ user: 1, day: 1 }, { unique: true });
schema.index({ createdAt: -1 });
schema.index({ user: 1, date: 1 });
module.exports = mongoose.model('VocabScore', schema);
