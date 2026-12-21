const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const DayScore = require('../models/DayScore');
const D = require('../lib/dayStatus');
let t, admin, teacher, st1, st2, par, U;
const login = async (body) => (await t.call('POST', '/api/auth/login', { body })).data.token;
const due = (h = 24) => new Date(Date.now() + h * 3600e3).toISOString();
before(async () => {
  t = await H.setup(); admin = await t.makeAdmin();
  await t.call('POST', '/api/staff/teachers', { token: admin, body: { full_name: 'Vazifa Ustoz', password: 'pass12345', phone: '90 717 17 20', groups: ['1-guruh'] } });
  teacher = await login({ login: '907171720', password: 'pass12345' });
  await t.makeStudent('Lola Nazarova'); await t.makeStudent('Bobur Aliyev'); await t.makeStudent('Jasur Toirov', 'pass1234', '2-guruh');
  U = Object.fromEntries((await H.User.find({ role: 'student' }).lean()).map((u) => [u.full_name.split(' ')[0], u]));
  st1 = await login({ full_name: 'Lola Nazarova', password: 'pass1234' }); st2 = await login({ full_name: 'Jasur Toirov', password: 'pass1234' });
  await t.call('POST', '/api/auth/register', { body: { full_name: 'Lola Ona', password: 'pass1234' } });
  await H.User.updateOne({ full_name: 'Lola Ona' }, { $set: { role: 'parent', children: [U.Lola._id] } });
  par = await login({ full_name: 'Lola Ona', password: 'pass1234' });
});
after(async () => { await t.teardown(); });

test('yozma vazifa: berish, topshirish, baholash, qaytarish, ota-ona ko\'radi', async () => {
  assert.equal((await t.call('POST', '/api/tasks', { token: teacher, body: { kind: 'written', group: '2-guruh', title: 'Insho', due_at: due() } })).status, 403);
  const c = await t.call('POST', '/api/tasks', { token: teacher, body: { kind: 'written', group: '1-guruh', title: 'My family insho', description: '80 so\'z', due_at: due(), save_template: true } });
  assert.equal(c.status, 201); const id = c.data.task.id;
  assert.equal((await t.call('GET', '/api/tasks', { token: st2 })).data.tasks.length, 0);
  let l = await t.call('GET', '/api/tasks', { token: st1 }); assert.equal(l.data.tasks[0].state, 'todo'); assert.equal(l.data.pending, 1);
  assert.equal((await t.call('POST', `/api/tasks/${id}/submit`, { token: st1, body: {} })).status, 400);
  assert.equal((await t.call('POST', `/api/tasks/${id}/submit`, { token: st1, body: { text: 'I have a big family.' } })).status, 200);
  let d = await t.call('GET', `/api/tasks/${id}`, { token: teacher });
  assert.equal(d.data.students.find((s) => s.name === 'Lola Nazarova').state, 'submitted');
  assert.equal(d.data.students.find((s) => s.name === 'Bobur Aliyev').state, 'todo');
  assert.equal((await t.call('GET', '/api/tasks', { token: teacher })).data.tasks[0].review, 1);
  assert.equal((await t.call('POST', `/api/tasks/${id}/grade/${U.Lola._id}`, { token: teacher, body: { action: 'return', feedback: "Ko'proq yozing" } })).status, 200);
  l = await t.call('GET', '/api/tasks', { token: st1 }); assert.equal(l.data.tasks[0].state, 'returned');
  await t.call('POST', `/api/tasks/${id}/submit`, { token: st1, body: { text: 'I have a big family. My father is a doctor.' } });
  assert.equal((await t.call('POST', `/api/tasks/${id}/grade/${U.Lola._id}`, { token: teacher, body: { grade: 5, feedback: 'Zo\'r!' } })).status, 200);
  const p = await t.call('GET', '/api/tasks', { token: par });
  assert.equal(p.data.tasks[0].state, 'graded'); assert.equal(p.data.tasks[0].grade, 5); assert.equal(p.data.tasks[0].child, 'Lola Nazarova');
  const s = await t.call('GET', `/api/tasks/${id}/sub/${U.Lola._id}`, { token: par }); assert.match(s.data.sub.text, /doctor/);
  assert.equal((await t.call('GET', `/api/tasks/${id}/sub/${U.Bobur._id}`, { token: par })).status, 403);
  assert.equal((await t.call('GET', '/api/tasks/templates', { token: teacher })).data.templates.length, 1);
  assert.equal((await t.call('POST', `/api/tasks/${id}/remind`, { token: teacher })).data.sent, 1); // Bobur
});

test("kurs kuni vazifasi o'zi belgilanadi; tanlangan o'quvchilar; rahbar statistikasi va ustoz topshirig'i", async () => {
  const c = await t.call('POST', '/api/tasks', { token: teacher, body: { kind: 'course', group: '1-guruh', title: '23-kun darsi', course_day: 23, due_at: due(), targets: [String(U.Bobur._id)] } });
  assert.equal(c.status, 201);
  assert.equal((await t.call('GET', '/api/tasks', { token: st1 })).data.tasks.filter((x) => x.kind === 'course').length, 0); // faqat Boburga
  await DayScore.create({ user: U.Bobur._id, date: D.tashkentNow().date, day: 23, score: 91, group_name: '1-guruh' });
  const d = await t.call('GET', `/api/tasks/${c.data.task.id}`, { token: teacher });
  assert.deepEqual(d.data.students.map((s) => [s.name, s.state, s.auto_value]), [['Bobur Aliyev', 'done', 91]]);
  const bob = await login({ full_name: 'Bobur Aliyev', password: 'pass1234' });
  assert.equal((await t.call('POST', `/api/tasks/${c.data.task.id}/submit`, { token: bob, body: { text: 'x' } })).status, 400);
  const stt = await t.call('GET', '/api/tasks/stats', { token: admin });
  assert.equal(stt.data.teachers[0].name, 'Vazifa Ustoz');
  const tid = String((await H.User.findOne({ role: 'teacher' }))._id);
  assert.equal((await t.call('POST', '/api/tasks/staff', { token: admin, body: { title: 'Dars rejasini yuklash', due_at: due(48), assignees: [tid] } })).status, 201);
  const sl = await t.call('GET', '/api/tasks/staff', { token: teacher });
  assert.equal(sl.data.tasks.length, 1); assert.equal(sl.data.tasks[0].mine_done, false);
  await t.call('POST', `/api/tasks/staff/${sl.data.tasks[0].id}/done`, { token: teacher, body: { note: 'Yukladim' } });
  assert.equal((await t.call('GET', '/api/tasks/staff', { token: admin })).data.tasks[0].assignees[0].done.note, 'Yukladim');
  // muddat o'tdi — ota-onaga xabar
  const TaskM = require('../models/Task');
  const old = await TaskM.findOne({ kind: 'written' }); old.due_at = new Date(Date.now() - 60e3); await old.save();
  const r = await require('../controllers/taskController').taskTick();
  assert.ok(r.settled >= 1);
});
