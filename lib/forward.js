/**
 * Yangi serverga ko'chish davri. Telefonlardagi 1-versiya eski manzilga ulanib qolgan bo'ladi:
 * eski serverda FORWARD_TO=https://domen.uz yozilsa, u bazaga tegmaydi va taymerlarni yurgizmaydi, faqat har bir so'rovni yangi serverga o'tkazadi.
 * Hamma ilovani yangilagach, eski server o'chiriladi.
 * Foydalanuvchining haqiqiy IP manzili imzo bilan beriladi (ikkala serverda JWT_SECRET bir xil bo'lishi kerak):
 * aks holda parol tanlashdan himoya hammani bitta odam deb sanab, bekorga to'sib qo'yardi.
 */
const http = require('http'), https = require('https'), crypto = require('crypto');

const sign = (ip) => crypto.createHmac('sha256', String(process.env.JWT_SECRET || '')).update(`fwd|${ip}`).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** Yangi serverda: imzosi to'g'ri bo'lsa, so'rov egasining haqiqiy IP si tiklanadi */
function realIp(req, res, next) {
  const ip = req.headers['x-ht-ip'];
  if (ip && same(req.headers['x-ht-imzo'], sign(ip))) req.headers['x-forwarded-for'] = ip;
  delete req.headers['x-ht-ip']; delete req.headers['x-ht-imzo'];
  next();
}

/** Eski serverda: hamma so'rov yangi manzilga o'tadi */
function forward(to, port, host) {
  const t = new URL(to), mod = t.protocol === 'https:' ? https : http, agent = new mod.Agent({ keepAlive: true, maxSockets: 200 });
  return http.createServer((req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '';
    const headers = { ...req.headers, host: t.host, 'x-ht-ip': ip, 'x-ht-imzo': sign(ip) };
    for (const h of ['connection', 'keep-alive', 'upgrade', 'proxy-connection', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto']) delete headers[h];
    const out = mod.request({ hostname: t.hostname, port: t.port || undefined, path: req.url, method: req.method, headers, agent, timeout: 110000 }, (r) => {
      const h = { ...r.headers }; delete h.connection; delete h['keep-alive'];
      res.writeHead(r.statusCode, h); r.pipe(res); r.on('error', () => res.destroy());
    });
    out.on('timeout', () => out.destroy(new Error('javob kelmadi')));
    out.on('error', (e) => {
      if (res.destroyed) return;
      if (res.headersSent) { res.destroy(); return; }
      console.error('yangi server:', e.code || e.message);
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' }); res.end(JSON.stringify({ message: "Server yangilanmoqda. Birozdan keyin qayta urinib ko'ring." }));
    });
    res.on('close', () => { if (!res.writableEnded) out.destroy(); });
    req.pipe(out);
  }).listen(port, host);
}

module.exports = { forward, realIp };
