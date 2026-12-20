const express = require('express');
const router = express.Router();

const { protect, adminOnly } = require('../middleware/auth');
const {
  listStudents,
  unblockStudent,
  getStudentDetails,
  deleteStudent,
  studentCard,
  setStudentDay,
  placeStudent,
  adjustBonusBall,
  teacherPraiseStudent,
} = require('../controllers/adminController');

// Hamma admin marshrutlari: token (protect) + role === 'admin' (adminOnly).
router.use(protect, adminOnly);
const { audit } = require('../lib/audit');

router.get('/students', listStudents);
router.get('/students/:id', getStudentDetails);
router.get('/students/:id/card', studentCard);
router.post('/students/:id/placement', audit('student', "O'quvchi ma'lumoti o'zgartirildi"), placeStudent);
router.post('/students/:id/set-day', audit('student', 'Kurs kuni o\'zgartirildi'), setStudentDay);
router.post('/bonus-ball', audit('student', 'Bonus ball', { id: (r) => r.body && (r.body.student_id || r.body.user_id) }), adjustBonusBall);
router.post('/students/:id/teacher-praise', teacherPraiseStudent);
router.delete('/students/:id', audit('student', "O'quvchi o'chirildi"), deleteStudent);
router.post('/students/:id/unblock', audit('student', 'Blokdan chiqarildi'), unblockStudent);
const teacher = require('../controllers/teacherController');
router.get('/today', teacher.todayPanel);
const sched = require('../controllers/scheduleController');
router.get('/schedule', sched.adminSchedule);
const grp = require('../controllers/groupController');
router.get('/groups', grp.adminGroups);
router.post('/groups', audit('group', 'Guruh yaratildi'), grp.createGroup);
router.post('/groups/move', audit('group', "O'quvchilar boshqa guruhga ko'chirildi", { ids: (r) => r.body.student_ids, note: (r) => `${(r.body.student_ids || []).length} o'quvchi → ${r.body.to || 'guruhsiz'}` }), grp.moveStudents);
router.patch('/groups/:id', audit('group', 'Guruh nomi o\'zgartirildi'), grp.renameGroup);
const stat = require('../controllers/statusController');
router.get('/status', stat.statusTable);
router.patch('/groups/:id/schedule', audit('schedule', 'Guruh jadvali o\'zgartirildi'), stat.setSchedule);
router.post('/groups/:id/off', audit('schedule', "«Bugun dars yo'q» belgilandi"), stat.setOff);
router.post('/students/:id/excuse', audit('student', 'Sababli belgilandi'), stat.setExcuse);
router.delete('/groups/:id', audit('group', "Guruh o'chirildi"), grp.deleteGroup);

module.exports = router;
