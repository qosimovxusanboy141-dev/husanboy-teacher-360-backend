const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Kids kunini tugatish (yoki natijani yaxshilash) vaqti bilan — unvonlar shu yozuvlardan hisoblanadi */
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  n: { type: Number, required: true }, // kids kuni 1..200
  best: { type: Number, required: true }, // 0..100
  group_name: { type: String, default: null },
}, { timestamps: true });
schema.index({ createdAt: -1 });
schema.index({ user: 1, createdAt: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('KidsScore', schema);
