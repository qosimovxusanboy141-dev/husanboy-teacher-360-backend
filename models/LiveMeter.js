const mongoose = require('mongoose');
/** Onlayn bo'lim hisoblagichi: key='cfg' (sozlama) yoki 'YYYY-MM' (oylik trafik). */
const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  bytes: { type: Number, default: 0 }, // telefonlar haqiqiy o'lchab yuborgan (Cloudflare'dan kelgan) trafik
  est: { type: Number, default: 0 }, // vaqt va sifat bo'yicha taxminiy hisob (haqiqiysi bo'lmasa shu ishlatiladi)
  cap_gb: { type: Number, default: 1000 },
  warn_pct: { type: Number, default: 80 },
}, { timestamps: true });
module.exports = mongoose.model('LiveMeter', schema);
