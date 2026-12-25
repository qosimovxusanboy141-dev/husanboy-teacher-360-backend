const mongoose = require('mongoose');
/** Kitob kodi: bir marta ishlatiladi, ilovani belgilangan kunga ochadi. To'plam (batch) bilan yaratiladi va kitobga chop etiladi. */
const schema = new mongoose.Schema({
  code: { type: String, required: true, unique: true }, // chiziqchasiz, katta harf: HT7K94QM
  batch: { type: String, required: true }, // to'plam id si
  title: { type: String, default: '', maxlength: 60 }, // "A1 kitob, 1-nashr"
  days: { type: Number, required: true, min: 1, max: 365 },
  off: { type: Boolean, default: false }, // egasi bekor qilgan
  used_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  used_name: { type: String, default: '' },
  used_at: { type: Date, default: null },
}, { timestamps: true });
schema.index({ batch: 1 });
module.exports = mongoose.model('AccessCode', schema);
