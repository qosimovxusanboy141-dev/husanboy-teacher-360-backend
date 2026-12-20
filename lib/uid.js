/**
 * ID raqamlar: har bir foydalanuvchiga takrorlanmas raqam (100001, 100002, …).
 * Bir xil ism-familiyali o'quvchilar shu raqam bilan ajratiladi va shu raqam bilan kiradi.
 */
const mongoose = require('mongoose');
const Counter = mongoose.models.Counter || mongoose.model('Counter', new mongoose.Schema({ _id: String, seq: Number }, { versionKey: false }));
const START = 100000;

async function nextUid() {
  await Counter.updateOne({ _id: 'uid' }, { $setOnInsert: { seq: START } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
  const c = await Counter.findOneAndUpdate({ _id: 'uid' }, { $inc: { seq: 1 } }, { new: true });
  return c.seq;
}

/** Ishga tushganda: eski «ism yagona» indeksini olib tashlash, ID indeksini yaratish, ID'si yo'qlarga ID berish. Takror ishga tushsa zarar yo'q. */
async function ensureUids() {
  const User = require('../models/User');
  try {
    const idx = await User.collection.indexes();
    const nk = idx.find((i) => i.key && i.key.name_key === 1 && i.unique);
    if (nk) await User.collection.dropIndex(nk.name);
  } catch (e) { if (e.codeName !== 'NamespaceNotFound') console.error('uid indeks:', e.message); }
  await User.createIndexes().catch((e) => console.error('uid createIndexes:', e.message));
  const miss = await User.find({ uid: null }).select('_id').sort({ createdAt: 1 }).lean();
  for (const u of miss) await User.updateOne({ _id: u._id, uid: null }, { $set: { uid: await nextUid() } });
  return miss.length;
}

module.exports = { nextUid, ensureUids };
