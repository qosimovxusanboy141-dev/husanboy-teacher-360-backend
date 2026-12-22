const mongoose = require('mongoose');

const crmLeadSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['trial', 'book', 'course'], default: 'trial', index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, maxlength: 30, index: true },
    age: { type: String, trim: true, maxlength: 30, default: '' },
    level: { type: String, trim: true, maxlength: 50, default: '' },
    source: { type: String, trim: true, maxlength: 80, default: 'website' },
    book_slug: { type: String, trim: true, maxlength: 60, default: '' },
    book_title: { type: String, trim: true, maxlength: 140, default: '' },
    book_price: { type: Number, min: 0, default: 0 },
    quantity: { type: Number, min: 1, max: 100, default: 1 },
    total_amount: { type: Number, min: 0, default: 0 },
    address: { type: String, trim: true, maxlength: 240, default: '' },
    status: {
      type: String,
      enum: ['new', 'called', 'trial_set', 'enrolled', 'shipped', 'cancelled'],
      default: 'new',
      index: true,
    },
    note: { type: String, trim: true, maxlength: 1000, default: '' },
    assigned_to: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updated_by_name: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { timestamps: true }
);

crmLeadSchema.index({ createdAt: -1 });

module.exports = mongoose.model('CrmLead', crmLeadSchema);
