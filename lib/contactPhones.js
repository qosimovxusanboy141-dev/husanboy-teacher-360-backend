/** Jurnalda qo'ng'iroq uchun: o'quvchi yozgan raqam (bo'lmasa login raqami); ota-ona — yozilgani yoki bog'langan akkaunti */
const User = require('../models/User');

async function parentPhones(ids) {
  const m = new Map();
  for (const p of await User.find({ role: 'parent', children: { $in: ids }, phone: { $type: 'string' } }).select('phone children').lean()) for (const c of p.children || []) m.set(String(c), p.phone);
  return m;
}
const phonesOf = (s, parents) => ({ phone: s.contact_phone || s.phone || '', parent_phone: s.parent_contact || parents.get(String(s._id)) || '' });

module.exports = { parentPhones, phonesOf };
