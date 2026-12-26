/** O'quvchining aloqa raqamlari: o'zi va ota-onasi. Ko'rish: o'zi, guruh ustozi va rahbar (jurnal orqali). */
const User = require('../models/User');

const view = (u) => ({ own: u.contact_phone || '', parent: u.parent_contact || '' });

async function get(req, res) {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ message: "Faqat o'quvchi uchun" });
    const u = await User.findById(req.user._id).select('contact_phone parent_contact').lean();
    res.status(200).json(view(u || {}));
  } catch (e) { console.error('contacts:', e.message); res.status(500).json({ message: 'Server xatosi' }); }
}

async function save(req, res) {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ message: "Faqat o'quvchi uchun" });
    const set = {}, unset = {};
    for (const [from, to, label] of [['own', 'contact_phone', "O'z raqamingiz"], ['parent', 'parent_contact', 'Ota-ona raqami']]) {
      const raw = String((req.body || {})[from] ?? '').trim();
      if (!raw) { unset[to] = 1; continue; }
      const p = User.normPhone(raw);
      if (!p) return res.status(400).json({ message: `${label} noto'g'ri. Masalan: 90 123 45 67` });
      set[to] = p;
    }
    const u = await User.findByIdAndUpdate(req.user._id, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { returnDocument: 'after' }).select('contact_phone parent_contact').lean();
    res.status(200).json(view(u || {}));
  } catch (e) { console.error('contacts:', e.message); res.status(500).json({ message: 'Server xatosi' }); }
}

module.exports = { get, save };
