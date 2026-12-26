const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
const O = mongoose.Schema.Types.ObjectId;
/** Haftalik mock: ustoz belgilagan kun (guruh + hafta = bitta yozuv) */
const session = new mongoose.Schema({
  group: { type: String, required: true }, week: { type: Number, required: true, min: 1, max: 60 }, at: { type: Date, required: true },
  by: { type: O, ref: 'User', default: null }, by_name: { type: String, default: '' }, auto: { type: Boolean, default: false },
}, { timestamps: true });
session.index({ org: 1, group: 1, week: 1 }, { unique: true });
session.index({ at: -1 });
/** O'quvchining mock natijasi: bir haftaga bir marta. s — foizlar; W avtomatik, S ustoz baholagandan keyin */
const result = new mongoose.Schema({
  user: { type: O, ref: 'User', required: true }, week: { type: Number, required: true }, level: { type: String, required: true }, group: { type: String, default: null },
  answers: { type: mongoose.Schema.Types.Mixed, default: {} }, writing: { type: String, default: '' },
  speaking: { type: mongoose.Schema.Types.Mixed, default: null }, // [{ k, text, conf }] telefonda matnga aylantirilgan javoblar
  s: { L: Number, R: Number, G: Number, W: Number, S: Number }, zaif: { type: [String], default: [] },
  marks: { type: mongoose.Schema.Types.Mixed, default: null }, status: { type: String, enum: ['sent', 'done'], default: 'sent' },
  avg: { type: Number, default: null }, graded_by: { type: O, ref: 'User', default: null }, graded_at: { type: Date, default: null },
}, { timestamps: true, minimize: false });
result.index({ user: 1, week: 1 }, { unique: true });
result.index({ group: 1, week: 1 });
/** Speaking yozuvi: 7 kundan keyin o'zi o'chadi */
const audio = new mongoose.Schema({
  user: { type: O, ref: 'User', required: true }, week: { type: Number, required: true }, k: { type: String, required: true }, mime: String, data: Buffer,
  createdAt: { type: Date, default: Date.now, expires: 7 * 86400 },
});
audio.index({ user: 1, week: 1, k: 1 }, { unique: true });
session.plugin(tenant); result.plugin(tenant); audio.plugin(tenant);
module.exports = { MockSession: mongoose.model('MockSession', session), MockResult: mongoose.model('MockResult', result), MockAudio: mongoose.model('MockAudio', audio) };
