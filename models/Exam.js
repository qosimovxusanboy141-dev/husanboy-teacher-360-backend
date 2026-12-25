const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Oylik nazorat imtihoni: savollar kitobdan (server tanlaydi va server tekshiradi), bir urinish, 80% — o'tdi. */
const schema = new mongoose.Schema({
  group: { type: String, required: true },
  level: { type: String, enum: ['A1', 'A2', 'B1', 'B2'], required: true },
  unit_from: Number, unit_to: Number,
  title: { type: String, default: '' },
  minutes: { type: Number, default: 30 },
  pass_pct: { type: Number, default: 80 },
  closes: { type: Date, required: true },
  items: [{ _id: false, sec: String, ins: String, q: String, opts: [String], a: String, ref: String }],
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  by_name: { type: String, default: '' },
  attempts: [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, started: Date, finished: Date, answers: [String], ok: [Boolean], correct: Number, total: Number, pct: Number, passed: Boolean, late: Boolean }],
}, { timestamps: true });
schema.index({ group: 1, createdAt: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('Exam', schema);
