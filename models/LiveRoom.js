const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/**
 * Onlayn uchrashuv (ilova ichida, Cloudflare Realtime SFU orqali):
 *  lesson  — jonli dars: ustoz/rahbar + guruh o'quvchilari
 *  meeting — ota-onalar majlisi: ustoz/rahbar/administrator + guruh ota-onalari
 *  private — shaxsiy suhbat: ustoz/rahbar/administrator + bitta ota-ona
 * Yozib olinmaydi. Kim qachon kirdi-chiqdi saqlanadi (davomat).
 */
const part = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, default: '' },
  name: { type: String, default: '' },
  first_join: { type: Date, default: null },
  last_seen: { type: Date, default: null },
  total_sec: { type: Number, default: 0 },
  cam: { type: Boolean, default: false },
  mic: { type: Boolean, default: false },
  hand: { type: Boolean, default: false },
  can_speak: { type: Boolean, default: false },
  kicked: { type: Boolean, default: false },
  quality: { type: String, default: 'auto' },
  cf_session: { type: String, default: '' }, // Cloudflare SFU: men yuboradigan ulanish
  cf_recv: { type: String, default: '' }, // Cloudflare SFU: men oladigan ulanish
  tracks: { type: [{ _id: false, name: String, kind: String, mid: String, h: Number, layers: String }], default: [] }, // e'lon qilingan treklar (boshqalar shu bo'yicha tortib oladi)
}, { _id: false });

const schema = new mongoose.Schema({
  kind: { type: String, enum: ['lesson', 'meeting', 'private'], required: true },
  title: { type: String, default: '', maxlength: 80 },
  group_name: { type: String, default: '' },
  parent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // private
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // private: qaysi bola haqida
  host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  host_role: { type: String, default: '' },
  host_name: { type: String, default: '' },
  starts_at: { type: Date, required: true },
  minutes: { type: Number, default: 60, min: 10, max: 240 },
  status: { type: String, enum: ['scheduled', 'live', 'ended', 'canceled'], default: 'scheduled' },
  started_at: { type: Date, default: null },
  ended_at: { type: Date, default: null },
  muted_all_at: { type: Date, default: null },
  reminded: { type: Boolean, default: false },
  participants: { type: [part], default: [] },
}, { timestamps: true });
schema.index({ status: 1, starts_at: 1 });
schema.index({ group_name: 1, starts_at: -1 });
schema.index({ parent: 1, starts_at: -1 });
schema.plugin(tenant);
module.exports = mongoose.model('LiveRoom', schema);
