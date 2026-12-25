const mongoose = require('mongoose');
const { tenant } = require('../lib/org');
/** Rahbar uchun amallar tarixi: kim, qachon, kimga, nimani o'zgartirdi (to'lov, o'chirish, guruh, parol, jadval ...). 2 yil saqlanadi. */
const schema = new mongoose.Schema({
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  by_name: { type: String, default: '' },
  by_role: { type: String, default: '' },
  kind: { type: String, default: 'other' }, // payment | student | group | password | teacher | schedule | content | account
  action: { type: String, required: true }, // o'zbekcha qisqa nom
  target_name: { type: String, default: '' },
  group: { type: String, default: '' },
  changes: [{ _id: false, field: String, from: String, to: String }],
  note: { type: String, default: '' },
}, { timestamps: true });
schema.index({ createdAt: -1 });
schema.index({ kind: 1, createdAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 730 * 86400 });
schema.plugin(tenant);
module.exports = mongoose.model('AuditLog', schema);
