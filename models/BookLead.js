const mongoose = require('mongoose');
/** Kitobdagi QR orqali saytga kirib, raqamini qoldirgan odam. Chegirma shu raqamga bog'lanadi: birinchi oy, bir marta. */
const schema = new mongoose.Schema({
  phone: { type: String, required: true, unique: true },
  name: { type: String, default: '', maxlength: 60 },
  used_at: { type: Date, default: null }, // chegirmali to'lov qilingan
  used_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });
schema.index({ createdAt: -1 });
module.exports = mongoose.model('BookLead', schema);
