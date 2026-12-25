const mongoose = require('mongoose');
const { tenant } = require('../lib/org');

/** Jurnal o'zgarishlari tarixi (kim, qachon, nimani o'zgartirdi) — rahbar ko'radi */
const schema = new mongoose.Schema(
  {
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    by_name: String,
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    student_name: String,
    group_name: String,
    date: String,
    field: String,
    from: String,
    to: String,
  },
  { timestamps: true }
);
schema.index({ group_name: 1, createdAt: -1 });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 24 * 3600 });

schema.plugin(tenant);
module.exports = mongoose.model('JournalLog', schema);
