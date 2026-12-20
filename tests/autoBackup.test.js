const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const mongoose = require('mongoose');
const H = require('./helpers');
const { maybeBackup } = require('../lib/autoBackup');
let t;
before(async () => { t = await H.setup(); });
after(async () => { await t.teardown(); });

test('kunlik zaxira: bir kunda bir marta, fayl gzip EJSON, xato bo\'lsa qayta urinadi', async () => {
  await t.call('POST', '/api/auth/register', { body: { full_name: 'Zaxira Bola', password: 'pass1234' } });
  const db = mongoose.connection.db, EJSON = mongoose.mongo.BSON.EJSON;
  const sent = [];
  const okFetch = async (url, opt) => { sent.push({ url, file: opt.body.get('document'), chat: opt.body.get('chat_id') }); return { status: 200, json: async () => ({ ok: true }) }; };
  assert.deepEqual(await maybeBackup({ db, EJSON, token: '', chatId: '1', fetchFn: okFetch }), { skipped: 'sozlanmagan' });
  const now = Date.parse('2026-12-18T10:00:00Z');
  const badFetch = async () => ({ status: 500, json: async () => ({ ok: false, description: 'xato' }) });
  assert.equal((await maybeBackup({ db, EJSON, token: 'T', chatId: '42', fetchFn: badFetch, now })).error, 'xato');
  const r = await maybeBackup({ db, EJSON, token: 'T', chatId: '42', fetchFn: okFetch, now });
  assert.equal(r.ok, true);
  assert.equal((await maybeBackup({ db, EJSON, token: 'T', chatId: '42', fetchFn: okFetch, now })).skipped, 'bugun bor');
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /sendDocument$/);
  assert.equal(sent[0].chat, '42');
  const data = EJSON.parse(zlib.gunzipSync(Buffer.from(await sent[0].file.arrayBuffer())).toString());
  assert.ok(data.users.some((u) => u.full_name === 'Zaxira Bola'));
});
