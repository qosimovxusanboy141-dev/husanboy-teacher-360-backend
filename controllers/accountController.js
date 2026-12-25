/**
 * Hisobni o'chirish (Play Market talabi): foydalanuvchi o'zi, parolni tasdiqlab, hisobini va unga tegishli
 * ma'lumotlarni butunlay o'chiradi. POST /api/auth/delete-account { password }
 * Rahbar (admin) hisobi bu yerdan o'chirilmaydi (tizim egasiz qolmasin).
 */
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const M = (n) => require(`../models/${n}`);
const { MockResult, MockAudio } = require('../models/Mock');

async function purgeUser(user) {
  const id = user._id;
  await Promise.all([
    M('CourseState').deleteMany({ user: id }),
    M('DayScore').deleteMany({ user: id }),
    M('KidsState').deleteMany({ user: id }),
    M('TestState').deleteMany({ user: id }),
    M('FocusLog').deleteMany({ user: id }),
    M('PronunciationAttempt').deleteMany({ user: id }),
    M('Attendance').deleteMany({ user: id }),
    M('HomeworkSubmission').deleteMany({ user: id }),
    M('Message').deleteMany({ $or: [{ from: id }, { to: id }] }),
    M('ParentCode').deleteMany({ $or: [{ student: id }, { created_by: id }] }),
    M('StoredImage').deleteMany({ owner: id }),
    M('Announcement').updateMany({}, { $pull: { views: id, going: id } }),
    M('BookScore').deleteMany({ user: id }),
    M('BookHomework').updateMany({ 'done.user': id }, { $pull: { done: { user: id } } }),
    M('JournalLog').deleteMany({ student: id }),
    M('Event').deleteMany({ student: id }),
    M('Broadcast').updateMany({ to: id }, { $pull: { to: id, read: { user: id } } }),
    M('VocabScore').deleteMany({ user: id }),
    M('KidsScore').deleteMany({ user: id }),
    MockResult.deleteMany({ user: id }),
    MockAudio.deleteMany({ user: id }),
    M('TaskSub').deleteMany({ user: id }),
    M('Honor').deleteMany({ user: id }),
    M('Post').deleteMany({ user: id }),
    M('Post').updateMany({ 'reactions.u': id }, { $pull: { reactions: { u: id } } }),
    M('Exam').updateMany({ 'attempts.user': id }, { $pull: { attempts: { user: id } } }),
    ...(user.org === 'solo' && user.phone ? [M('BookLead').deleteMany({ phone: user.phone })] : []),
    User.updateMany({ children: id }, { $pull: { children: id } }),
  ]);
  await User.deleteOne({ _id: id });
}

const deleteAccount = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(200).json({ ok: true });
    if (user.role === 'admin') return res.status(400).json({ message: "Rahbar hisobini ilovadan o'chirib bo'lmaydi" });
    const ok = await bcrypt.compare(String(req.body?.password || ''), user.password_hash);
    if (!ok) return res.status(400).json({ message: "Parol noto'g'ri" });
    await purgeUser(user);
    res.status(200).json({ ok: true, message: "Hisobingiz va ma'lumotlaringiz o'chirildi" });
  } catch (e) {
    console.error('deleteAccount xatosi:', e);
    res.status(500).json({ message: 'Server xatosi' });
  }
};

module.exports = { deleteAccount, purgeUser };
