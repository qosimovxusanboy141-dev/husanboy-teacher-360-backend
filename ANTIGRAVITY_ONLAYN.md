# Onlayn dars (video va ovoz): tayyor, faqat kalit kerak

Kamera, ovoz, qo'l ko'tarish, so'z berish, sifat tanlash, qayta ulanish va trafik hisobi **yozilgan va sinovdan o'tgan**.
Antigravity bu yerda **kod yozmaydi**. Qilinadigan ish bitta: Cloudflare kalitini serverga yozish.

## Kalitni olish (5 daqiqa)
1. dash.cloudflare.com → **Realtime** → **SFU** → Create application (nomi: Husanboy Teacher). RealtimeKit EMAS, aynan **SFU**.
2. Chiqqan **App ID** va **App Secret** ni serverdagi `/opt/husanboy/.env` ga yozing:
   ```
   CF_REALTIME_APP_ID=
   CF_REALTIME_APP_SECRET=
   ```
3. `sudo systemctl restart husanboy`

Kalit faqat serverda turadi: telefon ilovasiga, GitHub'ga yoki chatga yozilmaydi.

Ixtiyoriy: ba'zi maktab yoki ofis Wi-Fi'lari videoni to'sadi. Shunday joyda dars bo'lsa: Realtime → **TURN** → kalit yarating → `CF_TURN_KEY_ID`, `CF_TURN_KEY_TOKEN`.

## Tekshirish (2 ta telefon)
1. Ustoz: Onlayn → Yangi uchrashuv → Jonli dars → Boshlash → Kamera.
2. O'quvchi: Onlayn → Kirish. Ustoz ko'rinadi va eshitiladi.
3. O'quvchi "Qo'l" → ustoz "Odamlar" → "So'z berish" → o'quvchi eshitiladi. So'z qaytarib olinsa, ovoz serverda ham uziladi.
4. Sifat → "Faqat ovoz": video to'xtaydi, ovoz qoladi.
5. O'quvchi internetini o'chirib yoqing: 10-20 soniyada o'zi qayta ulanadi.
6. Rahbar: Onlayn → "Oylik trafik" o'sib boradi (buni faqat rahbar ko'radi).

## Qayerda nima
| Fayl | Vazifasi |
|---|---|
| `liveMedia.js` | WebRTC: yuborish, olish, qayta ulanish |
| `liveCore.js` | qaysi video qaysi sifatda olinishini tanlash (sinovi: `liveCore.test.mjs`) |
| `Live.jsx` | xona ekrani |
| server `controllers/liveController.js`, `lib/cfRealtime.js` | ruxsatlar va Cloudflare bilan gaplashish |

## Qoidalar (o'zgartirmang)
- Dars yozib olinmaydi. Kamera ixtiyoriy.
- Bolalar guruhida kamera faqat ota-ona ruxsati (`cam_ok`) bilan yoqiladi.
- O'quvchi faqat so'z berilganda gapira oladi.
- Telefondan ekran ulashish yo'q: Android WebView buni qo'llamaydi.
