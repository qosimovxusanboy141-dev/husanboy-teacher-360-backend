const { test } = require('node:test');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_test_secret_123';
const assert = require('node:assert/strict');

test('CORS: ALLOWED_ORIGINS berilsa begona sayt rad etiladi, ilova va ruxsatli sayt o\'tadi', async () => {
  process.env.ALLOWED_ORIGINS = 'https://husanboyteacher.uz';
  delete require.cache[require.resolve('../server')];
  const app = require('../server');
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const h = async (origin) => (await fetch(base + '/', { headers: { Origin: origin } })).headers.get('access-control-allow-origin');
  assert.equal(await h('https://husanboyteacher.uz'), 'https://husanboyteacher.uz');
  assert.equal(await h('capacitor://localhost'), 'capacitor://localhost');
  assert.equal(await h('https://yomon-sayt.com'), null);
  srv.close(); delete process.env.ALLOWED_ORIGINS; delete require.cache[require.resolve('../server')];
});
