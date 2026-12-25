/** Guruhlar: bazadagi ro'yxat. Bo'sh bo'lsa, eski 5 guruh bilan to'ldiriladi (bir marta). */
const Group = require('../models/Group');
const User = require('../models/User');

const DEFAULT_GROUPS = ['1-guruh', '2-guruh', '3-guruh', '4-guruh', 'Qizlar guruhi'];
const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

async function listGroups() {
  // Toza boshlash: guruhlarni rahbar o'zi yaratadi. Standart guruhlar faqat SEED_DEFAULT_GROUPS=1 bo'lsa (testlar uchun).
  if (process.env.SEED_DEFAULT_GROUPS === '1' && (await Group.estimatedDocumentCount()) === 0) {
    await Group.insertMany(DEFAULT_GROUPS.map((name, i) => ({ name, name_key: Group.keyOf(name), order: i })), { ordered: false }).catch(() => {});
  }
  return Group.find().sort({ order: 1, name: 1 }).lean();
}
async function groupNames() { return (await listGroups()).map((g) => g.name); }
async function isValidGroup(name) { return (await groupNames()).includes(name); }

/** Guruhlar + har birida nechta o'quvchi (guruhsiz ham sanaladi) */
async function groupsWithCounts() {
  // muzlatilgan o'quvchining guruhdagi joyi turadi (alohida ko'rsatiladi), arxivdagilar sanalmaydi
  const [groups, counts] = await Promise.all([listGroups(), User.aggregate([{ $match: { role: 'student', status: { $ne: 'archived' } } }, { $group: { _id: '$group_name', n: { $sum: 1 }, f: { $sum: { $cond: [{ $eq: ['$status', 'frozen'] }, 1, 0] } } } }])]);
  const by = new Map(); for (const c of counts) { const k = c._id || '', o = by.get(k) || { n: 0, f: 0 }; by.set(k, { n: o.n + c.n, f: o.f + c.f }); }
  const get = (k) => by.get(k) || { n: 0, f: 0 };
  return { groups: groups.map((g) => ({ id: g._id, name: g.name, students: get(g.name).n, frozen: get(g.name).f })), ungrouped: get('').n };
}

module.exports = { DEFAULT_GROUPS, cleanName, listGroups, groupNames, isValidGroup, groupsWithCounts };
