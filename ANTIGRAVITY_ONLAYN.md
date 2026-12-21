# Onlayn bo'lim — Antigravity uchun yo'riqnoma (Cloudflare Realtime SFU)

Husanboy Teacher ilovasida "Onlayn" bo'limi **tayyor**: ro'yxat, uchrashuv yaratish (jonli dars / ota-onalar majlisi / shaxsiy suhbat),
xona ekrani, qo'l ko'tarish, so'z berish, hammani o'chirish, chiqarish, sifat sozlamasi, davomat, eslatmalar, trafik hisoblagichi.
**Qolgan yagona ish — video/ovozni Cloudflare Realtime SFU orqali ulash (WebRTC).** Faqat shu qismga teging.

## 0. Qoida
- Faqat `liveMedia.js` dagi 3 ta `ANTIGRAVITY` funksiyasini to'ldiring: `publish()`, `syncPeople()`, `reportUsage()`.
- `Live.jsx`, backend (`controllers/liveController.js`, `lib/cfRealtime.js`) — **o'zgartirmang**. Kerak bo'lsa, faqat xatoni tuzating.
- RealtimeKit EMAS, **Realtime SFU** ishlatiladi (oyiga 1 000 GB bepul). Darslar yozib olinmaydi.

## 1. Cloudflare sozlash
1. Cloudflare Dashboard → Realtime → SFU → "Create application".
2. **App ID** va **App Secret** ni oling.
3. Render (backend) → Environment:
   - `CF_REALTIME_APP_ID` = App ID
   - `CF_REALTIME_APP_SECRET` = App Secret
   Kalit **hech qachon** telefon kodiga yozilmaydi — server o'zi Cloudflare bilan gaplashadi.

## 2. Server tayyor endpointlari (hammasi `Authorization: Bearer <token>` bilan; `api.js` da tayyor funksiyalar bor)
| Ilova funksiyasi | So'rov | Vazifasi |
|---|---|---|
| `api.liveMediaSession(roomId)` | POST `/api/live/:id/media/session` | Cloudflare `sessions/new`; javob `{ sessionId }` (shu foydalanuvchiga bog'lanadi) |
| `api.liveMediaTracks(roomId, body)` | POST `/api/live/:id/media/tracks` | Cloudflare `tracks/new` ga o'tkazadi. Body: `{ sessionDescription?, tracks:[...] }` |
| `api.liveMediaRenegotiate(roomId, body)` | PUT `/api/live/:id/media/renegotiate` | Cloudflare `renegotiate`. Body: `{ sessionDescription }` |
| `api.liveMediaClose(roomId, body)` | PUT `/api/live/:id/media/close` | Cloudflare `tracks/close`. Body: `{ tracks:[{mid}], trackNames:[...], force? }` |
| `api.liveUsage(roomId, bytes)` | POST `/api/live/:id/usage` | qabul qilingan baytlar (GB hisobi uchun) |
| `api.liveState(roomId)` / ping javobi | GET `/api/live/:id/state` | `people:[{ id, name, cf_session, tracks:[{name,kind}], cam, mic, can_speak }]` |

Server tekshiradi:
- `tracks` ichida hammasi `location: "local"` yoki hammasi `"remote"` bo'lsin.
- **local** (yuborish): har trekka `kind: "video" | "audio"` qo'shing (server Cloudflare'ga yubormasdan olib tashlaydi). Video faqat `can_cam` bo'lsa, audio faqat so'z berilgan bo'lsa qabul qilinadi (aks holda 403).
- **remote** (olish): `sessionId` shu xonadagi ishtirokchiniki bo'lishi shart (aks holda 403).
- Trek nomlari: **`video`** va **`audio`** (server shu nomlarni `people[].tracks` da boshqalarga e'lon qiladi).

## 3. `liveMedia.js` — nima qilish kerak
**publish()** — kamera/mikrofon yoqilganda chaqiriladi:
1. `st.pc` bo'lmasa: `new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }], bundlePolicy: "max-bundle" })`, keyin `const s = await api.liveMediaSession(roomId); st.sessionId = s.sessionId`.
2. Yangi local treklarni `pc.addTransceiver(track, { direction: "sendonly", sendEncodings })` bilan qo'shing.
   Video bitreyti: `QUALITY[resolveQ(sendQ, me.send_max)].kbps * 1000`. (Ustoz/rahbar 1080p gacha, o'quvchi/ota-ona 480p gacha — `me.send_max` dan oshmang.)
3. `offer` → `setLocalDescription` → `api.liveMediaTracks(roomId, { sessionDescription: {type:"offer", sdp}, tracks:[{ location:"local", mid, trackName:"video", kind:"video" }, ...] })` → javobdagi `sessionDescription` ni `setRemoteDescription`.
4. Kamera o'chirilsa: transceiver'ni to'xtating va `api.liveMediaClose` bilan yoping (`trackNames:["video"]`).

**syncPeople(people, myId)** — har 5 soniyada chaqiriladi:
- Har bir boshqa ishtirokchining hali olinmagan treklari uchun `api.liveMediaTracks(roomId, { tracks:[{ location:"remote", sessionId: p.cf_session, trackName: t.name }] })`.
- Javobda `requiresImmediateRenegotiation` bo'lsa: `setRemoteDescription(offer)` → `createAnswer` → `setLocalDescription` → `api.liveMediaRenegotiate(roomId, { sessionDescription: {type:"answer", sdp} })`.
- `pc.ontrack` da kelgan oqimni `onRemote(p.id, stream)` bilan bering. Xonadan chiqqanlar uchun `onRemote(id, null)`.
- `recvQ === "audio"` bo'lsa video treklarni olmang (trafik tejaladi). Ko'p ishtirokchida faqat ustoz videosi va gapirayotganlar videosini oling.

**reportUsage()** — har 60 soniyada: `pc.getStats()` → `inbound-rtp` `bytesReceived` yig'indisining o'sishini `api.liveUsage(roomId, delta)` bilan yuboring.

## 4. Android
- `AndroidManifest.xml` da `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` bor. Capacitor WebView `getUserMedia` ruxsatini o'zi so'raydi.
- Telefondan ekran ulashish ishlamaydi (Android WebView `getDisplayMedia` ni qo'llamaydi) — buni qo'shmang.

## 5. Tekshirish ro'yxati
1. Ustoz: Onlayn → Yangi uchrashuv → Jonli dars → Boshlash → Kamera.
2. O'quvchi (boshqa telefon): Onlayn → Kirish → ustoz videosi ko'rinadi, ovoz eshitiladi.
3. O'quvchi "Qo'l" → ustoz "Odamlar" → "So'z berish" → o'quvchi mikrofoni ishlaydi.
4. Sifat → "Faqat ovoz" → video to'xtaydi, ovoz qoladi.
5. Rahbar: Onlayn → "Oylik trafik" GB o'sib boradi.
6. 3G/sekin internetda: "Avto" 360p ga tushadi.
