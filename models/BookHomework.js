const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Kitob mashqlaridan uy vazifasi: ustoz guruhga beradi, o'quvchi ilovada ishlaydi, ilova tekshiradi. */
const schema = new mongoose.Schema({
  group: { type: String, required: true },
  level: { type: String, enum: ['A1', 'A2', 'B1', 'B2'], required: true },
  unit: { type: Number, required: true, min: 1, max: 20 },
  day: { type: Number, required: true, min: 1, max: 10 },
  ex_ids: [String],
  title: { type: String, default: '' },
  due: { type: String, required: true }, // YYYY-MM-DD
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  by_name: { type: String, default: '' },
  done: [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: Date, correct: Number, total: Number, pct: Number }],
}, { timestamps: true });
schema.index({ group: 1, createdAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86400 });
schema.plugin(tenant);
module.exports = mongoose.model('BookHomework', schema);
