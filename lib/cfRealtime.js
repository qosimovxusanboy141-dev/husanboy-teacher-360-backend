/**
 * Cloudflare Realtime SFU (Connection API) — faqat backend chaqiradi, kalit telefonga bormaydi.
 * Muhit: CF_REALTIME_APP_ID, CF_REALTIME_APP_SECRET. Berilmagan bo'lsa ready() = false (ilova "video hali ulanmagan" deydi).
 * Base: https://rtc.live.cloudflare.com/v1/apps/{appId}
 */
const BASE = 'https://rtc.live.cloudflare.com/v1/apps';
const ready = () => !!(process.env.CF_REALTIME_APP_ID && process.env.CF_REALTIME_APP_SECRET);
let fetchImpl = (...a) => fetch(...a);
const setFetch = (f) => { fetchImpl = f; };
async function call(method, path, body) {
  if (!ready()) { const e = new Error('Cloudflare Realtime sozlanmagan'); e.status = 503; throw e; }
  const headers = { Authorization: `Bearer ${process.env.CF_REALTIME_APP_SECRET}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetchImpl(`${BASE}/${process.env.CF_REALTIME_APP_ID}${path}`, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.errorDescription || `Cloudflare xatosi (${r.status})`); e.status = 502; throw e; }
  return data;
}
module.exports = {
  ready, setFetch,
  newSession: () => call('POST', '/sessions/new'),
  tracksNew: (sid, body) => call('POST', `/sessions/${encodeURIComponent(sid)}/tracks/new`, body),
  renegotiate: (sid, body) => call('PUT', `/sessions/${encodeURIComponent(sid)}/renegotiate`, body),
  tracksClose: (sid, body) => call('PUT', `/sessions/${encodeURIComponent(sid)}/tracks/close`, body),
};
