/**
 * Marks & grading.
 *
 * Faculty (only for the classes they teach — matched by name like attendance):
 *   assignments (file + deadline + submissions), quizzes, mid, final, lab and custom
 *   items, each with total marks and a weight out of 100. Marks are scaled:
 *   obtained / total × weight (e.g. 10/10 on a 2.5-weight assignment → 2.5).
 * Students: their assessments, submissions before the deadline, and live SGPA / CGPA.
 * Exam Cell: the grading scale (marks → grade → points) and the CGPA scale (4 or 5).
 *
 * A class = (code, section, program, component) — the same key attendance uses.
 * A course's Lecture and Lab classes are combined into one result for the student.
 */
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Course = require('../models/Course');
const AcademicTerm = require('../models/AcademicTerm');
const StudentRegistration = require('../models/StudentRegistration');
const GradeItem = require('../models/GradeItem');
const Mark = require('../models/Mark');
const Submission = require('../models/Submission');
const store = require('../utils/uploadStore');
const { getGrading, setGrading, bandFor, standing, r2 } = require('../utils/grading');
const { logActivity } = require('../utils/logger');

const up = (s) => String(s || '').trim().toUpperCase();
const norm = (s) => String(s == null ? '' : s).replace(/[^a-z0-9]/gi, '').toLowerCase();
const digits = (s) => String(s == null ? '' : s).replace(/\D/g, '');
const TYPES = ['assignment', 'quiz', 'mid', 'final', 'lab', 'custom'];
const TYPE_LABEL = { assignment: 'Assignment', quiz: 'Quiz', mid: 'Mid Term', final: 'Final Term', lab: 'Lab', custom: 'Other' };

async function currentTerm() {
  const t = await AcademicTerm.findOne({ active: true }).sort({ createdAt: -1 }).lean();
  return t ? t.name : '';
}

// a teacher teaches a class when they are its teacher OR one of the section's teachers
// (an ERP section with two teachers: "T1 / T2" — both mark attendance for it)
const teaches = (c, nameSet) => nameSet.has(norm(c.teacher))
  || String(c.sectionTeachers || '').split(/\s*\/\s*/).some((t) => t && nameSet.has(norm(t)));

async function teacherNamesFor(req) {
  const u = await User.findById(req.user.id).lean();
  if (!u) return { user: null, names: [] };
  u.role = req.user.role || u.role;   // a faculty member working as the Exam Cell acts as admin
  const names = new Set();
  if (u.name) names.add(u.name);
  if (u.teacherId) {
    const t = await Teacher.findById(u.teacherId).lean();
    if (t && t.name) names.add(t.name);
  }
  if (u.email) {
    const t = await Teacher.findOne({ email: u.email }).lean();
    if (t && t.name) names.add(t.name);
  }
  return { user: u, names: [...names] };
}

function classKey(src) {
  return {
    code: up(src.code),
    section: up(src.section || ''),
    program: String(src.program || '').trim(),
    component: String(src.component || 'Lecture') === 'Lab' ? 'Lab' : 'Lecture',
  };
}

/** The teacher must teach this code + component (admins may open any class). */
async function authoriseClass(req, key) {
  const { user, names } = await teacherNamesFor(req);
  if (!user) return { error: [404, 'Profile not found.'] };
  if (!key.code) return { error: [400, 'A course code is required.'] };
  const courses = await Course.find({ code: key.code, active: true }).lean();
  if (!courses.length) return { error: [404, 'Course not found.'] };
  if (user.role !== 'admin') {
    const set = new Set(names.map(norm));
    const ok = courses.some((c) => teaches(c, set) && (c.component || 'Lecture') === key.component
      && (!key.section || !c.section || up(c.section) === key.section));
    if (!ok) return { error: [403, 'You do not teach this class.'] };
  }
  const course = courses.find((c) => (c.component || 'Lecture') === key.component) || courses[0];
  return { user, names, course, courses };
}

async function authoriseItem(req, id) {
  const item = await GradeItem.findById(id);
  if (!item) return { error: [404, 'Assessment not found.'] };
  const a = await authoriseClass(req, item);
  if (a.error) return a;
  return { ...a, item };
}

const fail = (res, e) => res.status(e[0]).json({ error: e[1] });

async function rosterFor(key) {
  const regs = await StudentRegistration.find({ courses: key.code }).select('studentId name program batch courses').lean();
  let list = regs.filter((r) => (r.courses || []).map(up).includes(key.code));
  const p = norm(key.program);
  if (p) {
    const narrowed = list.filter((r) => norm(r.program) === p);
    if (narrowed.length) list = narrowed;
  }
  const seen = new Set();
  list = list.filter((r) => { const k = String(r.studentId); if (seen.has(k)) return false; seen.add(k); return true; });
  list.sort((a, b) => {
    const na = Number(a.studentId); const nb = Number(b.studentId);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    return String(a.studentId).localeCompare(String(b.studentId));
  });
  return list.map((s) => ({ studentId: String(s.studentId), name: s.name || '', program: s.program || '', batch: s.batch || '' }));
}

function itemFilter(key, term) {
  const f = { code: key.code, section: key.section, program: key.program, component: key.component };
  if (term !== undefined) f.term = term;
  return f;
}

function cleanItem(it) {
  return {
    id: String(it._id), type: it.type, typeLabel: TYPE_LABEL[it.type] || it.type, title: it.title,
    description: it.description || '', totalMarks: it.totalMarks, weight: it.weight, order: it.order || 0,
    deadline: it.deadline, acceptSubmissions: !!it.acceptSubmissions, files: it.files || [],
    teacherName: it.teacherName || '', createdAt: it.createdAt,
  };
}

function weightWarning(items) {
  const total = r2(items.reduce((s, i) => s + (Number(i.weight) || 0), 0));
  return { totalWeight: total, overLimit: total > 100 + 1e-9, remaining: r2(100 - total) };
}

// ── GET /api/grading  (any signed-in user: the scale and default weights) ─────
exports.getSettings = async (_req, res) => { res.json(await getGrading()); };

// ── PUT /api/grading  (Exam Cell) ────────────────────────────────────────────
exports.saveSettings = async (req, res) => {
  const b = req.body || {};
  const next = await setGrading({ scaleMax: b.scaleMax, bands: b.bands, defaults: b.defaults });
  await logActivity('grading.settings', `Grading settings updated (CGPA scale ${next.scaleMax.toFixed(2)}).`, 'info');
  res.json(next);
};

// ── GET /api/faculty/grades/class?code=&section=&program=&component= ─────────
// Assessments, roster, the marks grid, submission counts and each student's total.
exports.classSheet = async (req, res) => {
  const key = classKey(req.query);
  const a = await authoriseClass(req, key);
  if (a.error) return fail(res, a.error);
  const items = await GradeItem.find(itemFilter(key)).sort({ order: 1, createdAt: 1 }).lean();
  const roster = await rosterFor(key);
  const ids = items.map((i) => i._id);
  const marks = await Mark.find({ itemId: { $in: ids } }).lean();
  const subs = await Submission.find({ itemId: { $in: ids } }).select('itemId studentId').lean();
  const grid = {};                                   // studentId -> itemId -> obtained
  for (const m of marks) (grid[m.studentId] || (grid[m.studentId] = {}))[String(m.itemId)] = m.obtained;
  const subCount = {};
  const subBy = {};
  for (const s of subs) {
    subCount[String(s.itemId)] = (subCount[String(s.itemId)] || 0) + 1;
    (subBy[s.studentId] || (subBy[s.studentId] = {}))[String(s.itemId)] = true;
  }
  const grading = await getGrading();
  const students = roster.map((s) => {
    const mp = new Map(Object.entries(grid[s.studentId] || {}));
    const st = standing(items, mp);
    return { ...s, marks: grid[s.studentId] || {}, submitted: subBy[s.studentId] || {}, total: st.earned, outOf: st.planned };
  });
  res.json({
    course: { code: key.code, name: a.course.name || '', section: key.section, program: key.program, component: key.component, creditHours: a.course.creditHours },
    items: items.map((i) => ({ ...cleanItem(i), submissions: subCount[String(i._id)] || 0 })),
    students, ...weightWarning(items), defaults: grading.defaults,
  });
};

// ── POST /api/faculty/grades/defaults  { code, section, program, component } ──
// Adds the standard Mid / Final (or Lab) items the class does not have yet.
exports.addDefaults = async (req, res) => {
  const key = classKey(req.body || {});
  const a = await authoriseClass(req, key);
  if (a.error) return fail(res, a.error);
  const { defaults } = await getGrading();
  const have = new Set((await GradeItem.find(itemFilter(key)).select('type').lean()).map((i) => i.type));
  const want = key.component === 'Lab'
    ? [{ type: 'lab', title: 'Lab', totalMarks: defaults.labTotal, weight: defaults.lab, order: 50 }]
    : [
      { type: 'mid', title: 'Mid Term', totalMarks: defaults.midTotal, weight: defaults.mid, order: 80 },
      { type: 'final', title: 'Final Term', totalMarks: defaults.finalTotal, weight: defaults.final, order: 90 },
    ];
  const term = await currentTerm();
  const created = [];
  for (const w of want) {
    if (have.has(w.type)) continue;
    created.push(await GradeItem.create({ ...key, ...w, term, courseName: a.course.name || '', teacherName: a.names[0] || a.user.name || '', createdBy: a.user._id }));
  }
  res.json({ ok: true, created: created.length });
};

function parseItemBody(b, defaults, existing) {
  const type = TYPES.includes(b.type) ? b.type : (existing ? existing.type : 'custom');
  const out = { type };
  const title = String(b.title == null ? (existing ? existing.title : '') : b.title).trim().slice(0, 120);
  out.title = title || TYPE_LABEL[type];
  if (b.description !== undefined) out.description = String(b.description || '').slice(0, 4000);
  const tm = b.totalMarks !== undefined && b.totalMarks !== '' ? Number(b.totalMarks) : (existing ? existing.totalMarks : NaN);
  if (!Number.isFinite(tm) || tm <= 0 || tm > 1000) return { error: 'Total marks must be a number above 0.' };
  out.totalMarks = tm;
  const dw = { assignment: defaults.assignment, quiz: defaults.quiz, mid: defaults.mid, final: defaults.final, lab: defaults.lab, custom: 0 }[type];
  const w = b.weight !== undefined && b.weight !== '' ? Number(b.weight) : (existing ? existing.weight : dw);
  if (!Number.isFinite(w) || w < 0 || w > 100) return { error: 'Weight must be between 0 and 100.' };
  out.weight = w;
  if (type === 'assignment') {
    const dl = b.deadline !== undefined ? b.deadline : (existing ? existing.deadline : null);
    const d = dl ? new Date(dl) : null;
    if (!d || Number.isNaN(d.getTime())) return { error: 'An assignment needs a deadline.' };
    out.deadline = d;
    out.acceptSubmissions = true;
  } else {
    out.deadline = null;
    out.acceptSubmissions = false;
  }
  if (b.order !== undefined) out.order = Number(b.order) || 0;
  return { value: out };
}

// ── POST /api/faculty/grades/items  (multipart: fields + files[]) ─────────────
exports.createItem = async (req, res) => {
  const b = req.body || {};
  const key = classKey(b);
  const a = await authoriseClass(req, key);
  if (a.error) return fail(res, a.error);
  const { defaults } = await getGrading();
  const p = parseItemBody(b, defaults, null);
  if (p.error) return res.status(400).json({ error: p.error });
  if (p.value.type !== 'assignment' && (req.files || []).length) return res.status(400).json({ error: 'Only assignments take files.' });
  const term = await currentTerm();
  const existing = await GradeItem.find(itemFilter(key)).lean();
  const typeCount = existing.filter((i) => i.type === p.value.type).length;
  if ((p.value.type === 'mid' || p.value.type === 'final') && typeCount) {
    return res.status(409).json({ error: `This class already has a ${TYPE_LABEL[p.value.type]}. Edit it instead.` });
  }
  if (!b.title && (p.value.type === 'assignment' || p.value.type === 'quiz')) p.value.title = `${TYPE_LABEL[p.value.type]} ${typeCount + 1}`;
  const order = p.value.order !== undefined ? p.value.order
    : { assignment: 10, quiz: 20, custom: 40, lab: 50, mid: 80, final: 90 }[p.value.type] + typeCount;
  const files = await store.saveAll(req.files, { kind: 'assignment', code: key.code });
  const item = await GradeItem.create({
    ...key, ...p.value, order, term, files,
    courseName: a.course.name || '', teacherName: a.names[0] || a.user.name || '', createdBy: a.user._id,
  });
  await logActivity('grades.item', `${item.teacherName} added ${item.title} (${item.totalMarks} marks, weight ${item.weight}) to ${key.code}${key.section ? ' ' + key.section : ''}.`, 'info');
  const all = [...existing, item];
  res.json({ ok: true, item: cleanItem(item), ...weightWarning(all) });
};

// ── PUT /api/faculty/grades/items/:id  (multipart; new files are added) ───────
exports.updateItem = async (req, res) => {
  const a = await authoriseItem(req, req.params.id);
  if (a.error) return fail(res, a.error);
  const { defaults } = await getGrading();
  const p = parseItemBody({ ...req.body, type: a.item.type }, defaults, a.item);
  if (p.error) return res.status(400).json({ error: p.error });
  Object.assign(a.item, p.value);
  const removeIds = String((req.body || {}).removeFiles || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (removeIds.length) {
    a.item.files = a.item.files.filter((f) => !removeIds.includes(String(f.fileId)));
    for (const id of removeIds) await store.remove(id);
  }
  if ((req.files || []).length) {
    if (a.item.type !== 'assignment') return res.status(400).json({ error: 'Only assignments take files.' });
    a.item.files.push(...await store.saveAll(req.files, { kind: 'assignment', code: a.item.code }));
  }
  await a.item.save();
  const all = await GradeItem.find(itemFilter(classKey(a.item))).lean();
  res.json({ ok: true, item: cleanItem(a.item), ...weightWarning(all) });
};

// ── DELETE /api/faculty/grades/items/:id ─────────────────────────────────────
exports.deleteItem = async (req, res) => {
  const a = await authoriseItem(req, req.params.id);
  if (a.error) return fail(res, a.error);
  const subs = await Submission.find({ itemId: a.item._id }).lean();
  for (const s of subs) for (const f of s.files || []) await store.remove(f.fileId);
  for (const f of a.item.files || []) await store.remove(f.fileId);
  await Submission.deleteMany({ itemId: a.item._id });
  await Mark.deleteMany({ itemId: a.item._id });
  await a.item.deleteOne();
  await logActivity('grades.item', `${a.item.title} removed from ${a.item.code}.`, 'warning');
  res.json({ ok: true });
};

// ── PUT /api/faculty/grades/items/:id/marks  { marks:[{studentId, obtained}] } ─
// obtained: number (0 … total) or null/'' to clear.
exports.saveMarks = async (req, res) => {
  const a = await authoriseItem(req, req.params.id);
  if (a.error) return fail(res, a.error);
  const rows = Array.isArray((req.body || {}).marks) ? req.body.marks : [];
  const roster = new Set((await rosterFor(classKey(a.item))).map((s) => s.studentId));
  const bad = [];
  let saved = 0;
  for (const r of rows) {
    const sid = String(r.studentId || '').trim();
    if (!sid || !roster.has(sid)) continue;
    const raw = r.obtained;
    if (raw === null || raw === '' || raw === undefined) {
      await Mark.deleteOne({ itemId: a.item._id, studentId: sid });
      continue;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > a.item.totalMarks) { bad.push(sid); continue; }
    await Mark.updateOne({ itemId: a.item._id, studentId: sid },
      { $set: { obtained: r2(v), by: a.user._id, remarks: String(r.remarks || '').slice(0, 300) } }, { upsert: true });
    saved += 1;
  }
  if (bad.length) {
    return res.status(400).json({ error: `Marks must be between 0 and ${a.item.totalMarks}. Check: ${bad.slice(0, 8).join(', ')}${bad.length > 8 ? '…' : ''}`, saved });
  }
  res.json({ ok: true, saved });
};

// ── GET /api/faculty/grades/items/:id/submissions ────────────────────────────
exports.submissions = async (req, res) => {
  const a = await authoriseItem(req, req.params.id);
  if (a.error) return fail(res, a.error);
  const roster = await rosterFor(classKey(a.item));
  const subs = await Submission.find({ itemId: a.item._id }).lean();
  const marks = await Mark.find({ itemId: a.item._id }).lean();
  const subOf = Object.fromEntries(subs.map((s) => [s.studentId, s]));
  const markOf = Object.fromEntries(marks.map((m) => [m.studentId, m.obtained]));
  res.json({
    item: cleanItem(a.item),
    students: roster.map((s) => {
      const sub = subOf[s.studentId];
      return {
        ...s,
        submitted: !!sub,
        submittedAt: sub ? sub.submittedAt : null,
        late: !!(sub && a.item.deadline && sub.submittedAt > a.item.deadline),
        files: sub ? sub.files : [],
        note: sub ? sub.note : '',
        obtained: markOf[s.studentId] ?? null,
      };
    }),
  });
};

// ── student side ─────────────────────────────────────────────────────────────
async function studentRecord(req) {
  const u = await User.findById(req.user.id).lean();
  if (!u) return null;
  const reg = u.regNo || u.username || '';
  const key = norm(reg); const dig = digits(reg);
  let r = await StudentRegistration.findOne({ studentId: reg }).lean();
  if (!r && dig) r = await StudentRegistration.findOne({ studentId: dig }).lean();
  if (!r) {
    const cands = await StudentRegistration.find({ studentId: { $regex: dig || key, $options: 'i' } }).limit(20).lean();
    r = cands.find((c) => norm(c.studentId) === key || (dig && digits(c.studentId) === dig)) || null;
  }
  return { user: u, reg: r };
}

/** Every class item that belongs to this student's registered courses (lecture + lab). */
async function itemsForStudent(reg) {
  const codes = [...new Set((reg.courses || []).map(up))];
  if (!codes.length) return [];
  const items = await GradeItem.find({ code: { $in: codes } }).sort({ order: 1, createdAt: 1 }).lean();
  // a code taught to several programs/sections: keep the classes whose program matches
  const p = norm(reg.program);
  const byCode = {};
  for (const it of items) (byCode[it.code] || (byCode[it.code] = [])).push(it);
  const out = [];
  for (const code of Object.keys(byCode)) {
    const list = byCode[code];
    const mine = list.filter((it) => !it.program || norm(it.program) === p);
    out.push(...(mine.length ? mine : list));
  }
  return out;
}

// ── GET /api/student/results ─────────────────────────────────────────────────
exports.myResults = async (req, res) => {
  const s = await studentRecord(req);
  if (!s) return res.status(404).json({ error: 'Student profile not found.' });
  const grading = await getGrading();
  if (!s.reg) return res.json({ scaleMax: grading.scaleMax, courses: [], sgpa: null, cgpa: null, credits: 0, term: await currentTerm() });
  const items = await itemsForStudent(s.reg);
  const marks = await Mark.find({ itemId: { $in: items.map((i) => i._id) }, studentId: String(s.reg.studentId) }).lean();
  const mp = new Map(marks.map((m) => [String(m.itemId), m.obtained]));
  const subs = await Submission.find({ itemId: { $in: items.map((i) => i._id) }, studentId: String(s.reg.studentId) }).lean();
  const subOf = Object.fromEntries(subs.map((x) => [String(x.itemId), x]));

  const codes = [...new Set((s.reg.courses || []).map(up))];
  const courses = await Course.find({ code: { $in: codes } }).lean();
  const info = {};
  for (const c of courses) {
    const k = up(c.code);
    const x = info[k] || (info[k] = { name: '', lecture: 0, lab: 0, teacher: '', labTeacher: '' });
    if (!x.name && c.name) x.name = c.name;
    if ((c.component || 'Lecture') === 'Lab') { x.lab = Math.max(x.lab, Number(c.creditHours) || 0); if (!x.labTeacher) x.labTeacher = c.teacher || ''; }
    else { x.lecture = Math.max(x.lecture, Number(c.creditHours) || 0); if (!x.teacher) x.teacher = c.teacher || ''; }
  }

  let qp = 0; let cr = 0; let finalQp = 0; let finalCr = 0;
  const out = codes.sort().map((code) => {
    const its = items.filter((i) => i.code === code);
    const st = standing(its, mp);
    const ci = info[code] || { name: '', lecture: 3, lab: 0 };
    const credits = (ci.lecture || 0) + (ci.lab || 0) || 3;
    const pct = st.assessed > 0 ? (st.complete ? st.percent : st.current) : null;
    const band = bandFor(pct, grading.bands);
    if (band) { qp += band.points * credits; cr += credits; }
    if (band && st.complete) { finalQp += band.points * credits; finalCr += credits; }
    return {
      code, name: ci.name || (its[0] && its[0].courseName) || '', teacher: ci.teacher || '', labTeacher: ci.labTeacher || '',
      credits, hasLab: (ci.lab || 0) > 0,
      items: st.rows.map((r) => ({
        ...r,
        component: (its.find((i) => String(i._id) === r.id) || {}).component || 'Lecture',
        typeLabel: TYPE_LABEL[r.type] || r.type,
        submitted: !!subOf[r.id], submittedAt: subOf[r.id] ? subOf[r.id].submittedAt : null,
      })),
      earned: st.earned, assessed: st.assessed, planned: st.planned,
      percent: pct, complete: st.complete,
      grade: band ? band.grade : null, points: band ? band.points : null,
    };
  });
  const sgpa = cr ? r2(qp / cr) : null;
  res.json({
    term: await currentTerm(), scaleMax: grading.scaleMax, bands: grading.bands,
    courses: out, credits: cr, sgpa,
    // no earlier semesters are on record yet, so the CGPA is this semester's GPA
    cgpa: sgpa, finalised: finalCr === cr && cr > 0,
  });
};

// ── POST /api/student/assignments/:id/submit  (multipart files[], note) ──────
exports.submit = async (req, res) => {
  const s = await studentRecord(req);
  if (!s || !s.reg) return res.status(404).json({ error: 'Your registration record was not found.' });
  const item = await GradeItem.findById(req.params.id).lean();
  if (!item || item.type !== 'assignment') return res.status(404).json({ error: 'Assignment not found.' });
  const items = await itemsForStudent(s.reg);
  if (!items.some((i) => String(i._id) === String(item._id))) return res.status(403).json({ error: 'This assignment is not for your class.' });
  if (item.deadline && Date.now() > new Date(item.deadline).getTime()) return res.status(403).json({ error: 'The deadline has passed. Submissions are closed.' });
  if (!(req.files || []).length) return res.status(400).json({ error: 'Attach at least one file.' });
  const sid = String(s.reg.studentId);
  const prev = await Submission.findOne({ itemId: item._id, studentId: sid });
  const files = await store.saveAll(req.files, { kind: 'submission', item: String(item._id), student: sid });
  if (prev) for (const f of prev.files || []) await store.remove(f.fileId);
  await Submission.updateOne({ itemId: item._id, studentId: sid },
    { $set: { files, note: String((req.body || {}).note || '').slice(0, 1000), studentName: s.reg.name || s.user.name || '', submittedAt: new Date() } },
    { upsert: true });
  res.json({ ok: true, files, resubmitted: !!prev });
};

// ── GET /api/grades/files/:fileId  (any role; only if the file is theirs to see) ─
exports.file = async (req, res) => {
  const id = String(req.params.fileId);
  const role = req.user.role;
  const item = await GradeItem.findOne({ 'files.fileId': id }).lean();
  const sub = item ? null : await Submission.findOne({ 'files.fileId': id }).lean();
  if (!item && !sub) return res.status(404).json({ error: 'File not found.' });
  if (role === 'student') {
    const s = await studentRecord(req);
    if (!s || !s.reg) return res.status(403).json({ error: 'Not allowed.' });
    if (sub && String(sub.studentId) !== String(s.reg.studentId)) return res.status(403).json({ error: 'Not allowed.' });
    if (item) {
      const mine = await itemsForStudent(s.reg);
      if (!mine.some((i) => String(i._id) === String(item._id))) return res.status(403).json({ error: 'Not allowed.' });
    }
  } else if (role === 'faculty') {
    const parent = item || await GradeItem.findById(sub.itemId).lean();
    const a = parent ? await authoriseClass(req, parent) : { error: [404, 'File not found.'] };
    if (a.error) return fail(res, a.error);
  } else if (role !== 'admin') {
    return res.status(403).json({ error: 'Not allowed.' });
  }
  return store.send(res, id, { download: req.query.download === '1' });
};

// ── GET /api/admin/grades/overview — Exam Cell: every class's progress ───────
exports.overview = async (_req, res) => {
  const items = await GradeItem.find({}).lean();
  const counts = await Mark.aggregate([{ $group: { _id: '$itemId', n: { $sum: 1 } } }]);
  const nOf = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
  const classes = {};
  for (const it of items) {
    const k = `${it.code}|${it.section}|${it.program}|${it.component}`;
    const c = classes[k] || (classes[k] = { code: it.code, name: it.courseName, section: it.section, program: it.program, component: it.component, teacher: it.teacherName, items: 0, weight: 0, marked: 0 });
    c.items += 1; c.weight = r2(c.weight + it.weight); c.marked += nOf[String(it._id)] ? 1 : 0;
  }
  res.json({ classes: Object.values(classes).sort((a, b) => a.code.localeCompare(b.code)) });
};

// shared with the chat module (class groups use the same class key, roster and checks)
exports._classKey = classKey;
exports._authoriseClass = authoriseClass;
exports._rosterFor = rosterFor;
