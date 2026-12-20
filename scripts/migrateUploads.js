/**
 * Diskdagi eski rasmlarni (uploads/) bazaga ko'chiradi. Takror ishga tushirish xavfsiz.
 * Ishlatish:  MONGO_URI="..." node scripts/migrateUploads.js
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { UPLOAD_DIR, sniff, NAME_RE, MIME } = require('../lib/imageUpload');
const StoredImage = require('../models/StoredImage');
const User = require('../models/User');
const HomeworkSubmission = require('../models/HomeworkSubmission');

(async () => {
  if (!process.env.MONGO_URI) { console.error('MONGO_URI kerak'); process.exit(1); }
  await mongoose.connect(process.env.MONGO_URI);
  const files = fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => NAME_RE.test(f)) : [];
  let added = 0, skipped = 0, bad = 0;
  for (const name of files) {
    if (await StoredImage.exists({ name })) { skipped++; continue; }
    const buf = fs.readFileSync(path.join(UPLOAD_DIR, name));
    const ext = sniff(buf);
    if (!ext) { bad++; continue; }
    const url = `/uploads/${name}`;
    const u = await User.findOne({ avatar: url }).select('_id').lean();
    const h = u ? null : await HomeworkSubmission.findOne({ image_url: url }).select('user').lean();
    await StoredImage.create({ name, mime: MIME[ext], data: buf, size: buf.length, kind: name.split('-')[0], owner: u ? u._id : (h ? h.user : null) });
    added++;
  }
  console.log(`Disk: ${files.length} ta rasm. Bazaga qo'shildi: ${added}, oldin bor edi: ${skipped}, rasm emas: ${bad}`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
