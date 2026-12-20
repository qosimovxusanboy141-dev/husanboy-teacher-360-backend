const mongoose = require('mongoose');

/**
 * Yuklangan rasm (avatar, uy vazifasi) — bazada saqlanadi.
 * Render kabi xizmatlarda disk vaqtinchalik: server qayta ishga tushsa fayllar o'chadi, baza esa saqlanadi.
 * Rasm telefonda oldindan kichraytiriladi (odatda 30–300 KB).
 */
const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true }, // avatar-<hex>.webp
    mime: { type: String, required: true },
    data: { type: Buffer, required: true },
    size: { type: Number, required: true },
    kind: { type: String, default: 'img' },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
schema.index({ owner: 1, kind: 1 });

module.exports = mongoose.model('StoredImage', schema);
