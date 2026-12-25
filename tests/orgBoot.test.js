/** Eski baza (markaz belgisi yo'q, eski "yagona" indekslar) yangi serverda: hech narsa yo'qolmaydi, hammasi 1-markazniki bo'ladi */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const H = require('./helpers');
const O = require('../lib/org');
const P = require('../lib/platform');

test("eski ma'lumot 1-markazga o'tadi, eski indekslar almashadi, takror ishga tushsa o'zgarmaydi", async () => {
  const t = await H.setup(), db = mongoose.connection;
  try {
    const { User } = H, Group = require('../models/Group'), Event = require('../models/Event');
    await User.init(); await Group.init(); await Event.init();
    // eski holat: org maydoni yo'q, indekslar umumiy yagona
    for (const [c, k, n] of [['users', { phone: 1 }, 'phone_1'], ['groups', { name_key: 1 }, 'name_key_1'], ['events', { key: 1 }, 'key_1']]) { await db.collection(c).dropIndex(n).catch(() => {}); await db.collection(c).createIndex(k, { unique: true, sparse: true, name: n }); }
    const hash = bcrypt.hashSync('pass12345', 4), at = new Date('2026-10-01');
    const ids = (await db.collection('users').insertMany([
      { full_name: 'Eski Rahbar', name_key: 'eski rahbar', role: 'admin', uid: 200001, phone: '998901000001', password_hash: hash, status: 'active', subscription_end_date: at, createdAt: at },
      { full_name: 'Ikkinchi Rahbar', name_key: 'ikkinchi rahbar', role: 'admin', uid: 200002, password_hash: hash, status: 'active', subscription_end_date: at, createdAt: new Date('2026-11-01') },
      { full_name: 'Eski Bola', name_key: 'eski bola', role: 'student', group_name: 'Alpha', uid: 200003, password_hash: hash, status: 'active', subscription_end_date: new Date(Date.now() + 9e8), createdAt: at },
    ])).insertedIds;
    await db.collection('groups').insertOne({ name: 'Alpha', name_key: 'alpha', order: 0 });
    await db.collection('events').insertOne({ type: 'attendance', title: 'Eski xabar', key: 'k1', to: [ids[2]], createdAt: new Date() });
    // boot() dan oldin ham eski yozuvlar 1-markazda ko'rinadi, boshqa markazda ko'rinmaydi
    assert.equal(await User.countDocuments({ role: 'student' }), 1); assert.equal(await O.run('x1', () => User.countDocuments({})), 0);
    const n = await P.boot(); assert.equal(n, 5); assert.equal(await P.boot(), 0);
    assert.equal(await db.collection('users').countDocuments({ org: 'main' }), 3);
    const own = await User.find({ owner: true }).lean(); assert.deepEqual(own.map((u) => u.full_name), ['Eski Rahbar']); // eng birinchi rahbar — egasi
    const l = await t.call('POST', '/api/auth/login', { body: { login: "200003", password: 'pass12345' } }); assert.equal(l.status, 200); assert.equal(l.data.user.group_name, 'Alpha'); assert.equal(l.data.user.org.kind, 'main');
    // endi boshqa markazda xuddi shu guruh nomi, telefon va kalit bo'lishi mumkin; bitta markaz ichida — yo'q
    await O.run('x1', async () => { await Group.create({ name: 'Alpha', name_key: 'alpha' }); await User.create({ full_name: 'Boshqa Odam', role: 'teacher', phone: '998901000001', password_hash: hash }); await Event.create({ type: 'x', title: 'x', key: 'k1' }); });
    await assert.rejects(() => Group.create({ name: 'Alpha', name_key: 'alpha' }), (e) => e.code === 11000);
    await assert.rejects(() => User.create({ full_name: 'Takror', role: 'teacher', phone: '998901000001', password_hash: hash }), (e) => e.code === 11000);
    const idx = async (c) => (await db.collection(c).indexes()).filter((i) => i.unique).map((i) => i.name);
    assert.ok(!(await idx('users')).includes('phone_1')); assert.ok(!(await idx('groups')).includes('name_key_1')); assert.ok(!(await idx('events')).includes('key_1')); assert.ok((await idx('users')).includes('org_1_phone_1'));
  } finally { await t.teardown(); }
});
