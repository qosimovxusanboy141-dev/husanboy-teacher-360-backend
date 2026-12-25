const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
const Id = mongoose.Schema.Types.ObjectId;
/** Ilova ichidagi xabar (ustoz/rahbar -> guruh, o'quvchilar, ota-onalar yoki bitta odam). Ovoz bazada (≤ 1 daqiqa). */
const schema = new mongoose.Schema({
  by: { type: Id, ref: 'User', required: true },
  by_name: { type: String, default: '' },
  by_role: { type: String, default: '' },
  groups: [String],
  roles: [String], // student | parent
  label: { type: String, default: '' }, // "1-guruh · ota-onalar"
  text: { type: String, default: '', maxlength: 1000 },
  voice: { mime: String, data: Buffer, sec: Number },
  has_voice: { type: Boolean, default: false },
  to: [{ type: Id, ref: 'User' }],
  read: [{ user: { type: Id, ref: 'User' }, at: Date, _id: false }],
}, { timestamps: true });
schema.index({ to: 1, createdAt: -1 });
schema.index({ by: 1, createdAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 200 * 86400 });
schema.plugin(tenant);
module.exports = mongoose.model('Broadcast', schema);
