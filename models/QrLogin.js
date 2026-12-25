const mongoose = require('mongoose');
/** QR bilan kirish. screen — kompyuter ekranidagi kod (telefon tasdiqlaydi); link — bir martalik havola (iPhone kamerasi ochadi). Muddati o'tgani o'zi o'chadi. */
const schema = new mongoose.Schema({
  kind: { type: String, enum: ['screen', 'link'], required: true },
  code: { type: String, required: true, unique: true }, // screen: qisqa kod; link: uzun kalitning xeshi
  secret_hash: { type: String, default: '' }, // screen: faqat kodni so'ragan kompyuterda bor — QR rasmini ko'rgan odam token ololmaydi
  device: { type: String, default: '' }, // "Chrome, Windows"
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  used_at: { type: Date, default: null },
  expires_at: { type: Date, required: true },
}, { timestamps: true });
schema.index({ expires_at: 1 }, { expireAfterSeconds: 3600 });
module.exports = mongoose.model('QrLogin', schema);
