/**
 * Cloudflare Realtime SFU (Connection API) — faqat backend chaqiradi, kalit telefonga bormaydi.
 * Muhit: CF_REALTIME_APP_ID, CF_REALTIME_APP_SECRET. Berilmagan bo'lsa ready() = false (ilova "video hali ulanmagan" deydi).
 * Ixtiyoriy: CF_TURN_KEY_ID, CF_TURN_KEY_TOKEN — video taqiqlangan tarmoqlarda (ba'zi maktab va ofis Wi-Fi) ham o'tishi uchun.
 */
const HOST = process.env.CF_REALTIME_BASE || 'https://rtc.live.cloudflare.com/v1'; // boshqa manzil faqat sinovda
const env = (k) => String(process.env[k] || '').trim();
const ready = () => !!(env('CF_REALTIME_APP_ID') && env('CF_REALTIME_APP_SECRET'));
let fetchImpl = (...a) => fetch(...a);
const setFetch = (f) => { fetchImpl = f; };
async function call(method, path, body) {
  if (!ready()) { const e = new Error('Cloudflare Realtime sozlanmagan'); e.status = 503; throw e; }
  // sessions/new tanasiz chaqiriladi: bo'sh {} yuborilsa Cloudflare rad etadi
  const r = await fetchImpl(`${HOST}/apps/${env('CF_REALTIME_APP_ID')}${path}`, {
    method, headers: { Authorization: `Bearer ${env('CF_REALTIME_APP_SECRET')}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.errorCode) { const e = new Error(data.errorDescription || `Cloudflare xatosi (${r.status})`); e.status = r.status === 410 ? 410 : 502; e.code = data.errorCode; throw e; }
  return data;
}
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
let turn = { at: 0, list: null };
/** Telefon ulanadigan yordamchi manzillar. TURN kaliti bo'lmasa oddiy STUN */
async function iceServers() {
  const id = env('CF_TURN_KEY_ID'), key = env('CF_TURN_KEY_TOKEN');
  if (!id || !key) return STUN;
  if (turn.list && Date.now() - turn.at < 3 * 3600e3) return turn.list;
  try {
    const r = await fetchImpl(`${HOST}/turn/keys/${id}/credentials/generate-ice-servers`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 12 * 3600 }), signal: AbortSignal.timeout(6000) });
    const d = await r.json();
    const list = [].concat(d.iceServers || []).map((x) => ({ ...x, urls: [].concat(x.urls || []).filter((u) => !/:53(\?|$)/.test(u)) })).filter((x) => x.urls.length); // 53-portni brauzer taqiqlaydi
    if (!r.ok || !list.length) return STUN;
    turn = { at: Date.now(), list }; return list;
  } catch (e) { return STUN; }
}
const S = (sid) => `/sessions/${encodeURIComponent(sid)}`;
module.exports = {
  ready, setFetch, iceServers,
  newSession: () => call('POST', '/sessions/new'),
  tracksNew: (sid, body) => call('POST', `${S(sid)}/tracks/new`, body),
  tracksUpdate: (sid, body) => call('PUT', `${S(sid)}/tracks/update`, body),
  renegotiate: (sid, body) => call('PUT', `${S(sid)}/renegotiate`, body),
  tracksClose: (sid, body) => call('PUT', `${S(sid)}/tracks/close`, body),
};
