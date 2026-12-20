/**
 * Kunlik avtomatik zaxira: butun baza (EJSON) -> gzip -> Telegram'da BACKUP_CHAT_ID ga fayl.
 * Kuniga bir marta (Toshkent sanasi bo'yicha), cron chaqirganda ishlaydi. BACKUP_CHAT_ID yoki bot token bo'lmasa — o'tkazib yuboriladi.
 * DIQQAT: faylda parol xeshlari bor — faqat egasining shaxsiy chatiga yuboriladi.
 */
const zlib = require('zlib');
const TZ = 5 * 3600000;
const todayKey = (now = Date.now()) => new Date(now + TZ).toISOString().slice(0, 10);

async function dumpGz(db, EJSON) {
  const cols = (await db.listCollections().toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.'));
  const out = {};
  let total = 0;
  for (const name of cols) { const docs = await db.collection(name).find({}).toArray(); out[name] = docs; total += docs.length; }
  return { buf: zlib.gzipSync(Buffer.from(EJSON.stringify(out, { relaxed: false }))), total, cols: cols.length };
}

async function maybeBackup({ db, EJSON, token, chatId, fetchFn = fetch, now = Date.now() }) {
  if (!token || !chatId) return { skipped: 'sozlanmagan' };
  const date = todayKey(now);
  const log = db.collection('backup_log');
  // bir kunda bir marta: avval belgini qo'yamiz (parallel cron ikki marta yubormasin)
  const r = await log.updateOne({ _id: date }, { $setOnInsert: { at: new Date(now), ok: false } }, { upsert: true });
  if (!r.upsertedCount) return { skipped: 'bugun bor' };
  try {
    const { buf, total, cols } = await dumpGz(db, EJSON);
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    fd.append('caption', `Zaxira ${date}: ${cols} kolleksiya, ${total} yozuv. Faylni hech kimga yubormang (parol xeshlari bor).`);
    fd.append('document', new Blob([buf], { type: 'application/gzip' }), `zaxira-${date}.json.gz`);
    const res = await fetchFn(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.description || `HTTP ${res.status}`);
    await log.updateOne({ _id: date }, { $set: { ok: true, bytes: buf.length, total } });
    return { ok: true, bytes: buf.length, total };
  } catch (e) {
    await log.deleteOne({ _id: date }); // keyingi cron qayta urinadi
    return { error: e.message };
  }
}
module.exports = { maybeBackup, dumpGz, todayKey };
