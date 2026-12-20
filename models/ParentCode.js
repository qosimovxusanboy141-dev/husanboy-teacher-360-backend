const mongoose = require('mongoose');
/** Ota-onani farzandga ulash kodi: 6 raqam, 7 kun amal qiladi, bir marta ishlatiladi. Kod xesh ko'rinishida saqlanadi. */
const schema = new mongoose.Schema({
  code_hash: { type: String, required: true, unique: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  expires_at: { type: Date, required: true },
  used_at: { type: Date, default: null },
}, { timestamps: true });
module.exports = mongoose.model('ParentCode', schema);
