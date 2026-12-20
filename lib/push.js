/**
 * Push xabarnomalar (Firebase Cloud Messaging, HTTP v1). Qo'shimcha paket kerak emas.
 * O'chiq holat: FIREBASE_SERVICE_ACCOUNT env bo'lmasa hech narsa yubormaydi (ilova odatdagidek ishlaydi).
 * FIREBASE_SERVICE_ACCOUNT = Firebase konsolidan olingan service account JSON (butun matni, bir qatorda yoki base64).
 */
const crypto = require('crypto');
const User = require('../models/User');

let creds; let tok = null; let tokExp = 0;
function account() {
  if (creds !== undefined) return creds;
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  creds = null;
  if (!raw) return creds;
  try {
    const j = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    if (j.client_email && j.private_key && j.project_id) creds = { email: j.client_email, key: j.private_key.replace(/\\n/g, '\n'), project: j.project_id };
    else console.error('push: FIREBASE_SERVICE_ACCOUNT to\'liq emas');
  } catch (e) { console.error('push: FIREBASE_SERVICE_ACCOUNT o\'qilmadi'); }
  return creds;
}
const enabled = () => !!account();
const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

async function accessToken() {
  const c = account();
  if (tok && Date.now() < tokExp - 60e3) return tok;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64u({ alg: 'RS256', typ: 'JWT' })}.${b64u({ iss: c.email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(c.key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }) });
  if (!r.ok) throw new Error(`token ${r.status}`);
  const j = await r.json();
  tok = j.access_token; tokExp = Date.now() + (j.expires_in || 3600) * 1000;
  return tok;
}

/** Foydalanuvchilarga push yuboradi. Hech qachon xato otmaydi. Yaroqsiz tokenlar bazadan o'chiriladi. */
async function pushTo(userIds, { title, body, data } = {}) {
  try {
    if (!enabled() || !userIds || !userIds.length) return { sent: 0 };
    const users = await User.find({ _id: { $in: userIds }, 'push_tokens.0': { $exists: true } }).select('+push_tokens').lean();
    const tokens = [...new Set(users.flatMap((u) => u.push_tokens || []))].slice(0, 500);
    if (!tokens.length) return { sent: 0 };
    const at = await accessToken();
    const c = account();
    const dead = []; let sent = 0;
    const strData = {}; for (const [k, v] of Object.entries(data || {})) if (v != null) strData[k] = String(v).slice(0, 200);
    for (let i = 0; i < tokens.length; i += 20) {
      await Promise.all(tokens.slice(i, i + 20).map(async (t) => {
        const r = await fetch(`https://fcm.googleapis.com/v1/projects/${c.project}/messages:send`, {
          method: 'POST', headers: { Authorization: `Bearer ${at}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: t, notification: { title: String(title || '').slice(0, 120), body: String(body || '').slice(0, 240) }, data: strData, android: { priority: 'high', notification: { channel_id: 'main', sound: 'default' } } } }),
        }).catch(() => null);
        if (r && r.ok) sent++;
        else if (r && (r.status === 404 || r.status === 400)) dead.push(t);
      }));
    }
    if (dead.length) await User.updateMany({ push_tokens: { $in: dead } }, { $pull: { push_tokens: { $in: dead } } });
    return { sent };
  } catch (e) { console.error('push xatosi:', e.message); return { sent: 0 }; }
}

module.exports = { pushTo, enabled, _reset: () => { creds = undefined; tok = null; } };
