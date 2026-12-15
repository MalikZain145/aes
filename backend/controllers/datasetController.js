const fs = require('fs');
const path = require('path');
const os = require('os');

const Course = require('../models/Course');
const Teacher = require('../models/Teacher');
const StudentRegistration = require('../models/StudentRegistration');
const { parseDataset } = require('../utils/datasetImporter');
const { logActivity } = require('../utils/logger');
const { mergeTeacher, isRealTeacher, note } = require('../utils/courseMerge');

/**
 * POST /api/dataset/upload   (multipart, field "dataset")
 * Body (optional): replace=true|false  — if true, wipe existing courses+teachers first.
 *
 * Parses the uploaded .xlsx (same format as the bundled dataset) and imports
 * courses + teachers (with emails / faculty IDs) into MongoDB. After this the
 * scheduler can generate timetables and datesheets from the new data with no
 * Excel file involved at generation time.
 */
exports.uploadDataset = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Attach an .xlsx dataset.' });
  }

  const tmpPath = req.file.path;
  const replace = String(req.body.replace) === 'true';
  // PREVIEW: work out exactly what this file would change, write nothing
  const preview = String(req.body.preview) === 'true';

  try {
    // Parse first so a bad file doesn't wipe the DB
    let parsed;
    try {
      parsed = parseDataset(tmpPath);
    } catch (err) {
      return res.status(400).json({ error: `Could not read the dataset: ${err.message}`, report: err.report || null });
    }

    const { courses, teachers, studentRegistrations = [], report = null } = parsed;
    if (!courses.length) {
      return res.status(400).json({ error: 'No valid courses found in the file. See the column report below for what was read and what is missing.', report });
    }

    // ── what this file changes (also the PREVIEW) ──
    const curCourses = await Course.find(replace ? {} : { fullCode: { $in: courses.map((c) => c.fullCode) } })
      .select('fullCode code section teacher teacherLocked').lean();
    const curByFull = new Map(curCourses.map((c) => [c.fullCode, c]));
    const plan = { coursesNew: 0, coursesExisting: 0, teacherFilled: [], teacherKept: [], teacherLocked: [], teacherFilledCount: 0, teacherKeptCount: 0, teacherLockedCount: 0 };
    const seenFull = new Set();
    for (const r of courses) {
      if (seenFull.has(r.fullCode)) continue;
      seenFull.add(r.fullCode);
      const cur = curByFull.get(r.fullCode);
      if (!cur) { plan.coursesNew++; continue; }
      plan.coursesExisting++;
      const m = mergeTeacher(cur, r.teacher);
      const row = { code: r.code, section: r.section || '', teacher: m.teacher, file: String(r.teacher || '') };
      if (m.action === 'fill') { plan.teacherFilledCount++; note(plan.teacherFilled, row); }
      else if (m.action === 'kept') { plan.teacherKeptCount++; note(plan.teacherKept, row); }
      else if (m.action === 'locked') { plan.teacherLockedCount++; note(plan.teacherLocked, row); }
    }
    const regIds = [...new Set(studentRegistrations.map((r) => String(r.studentId || '').trim()).filter(Boolean))];
    const curRegs = regIds.length ? await StudentRegistration.find({ studentId: { $in: regIds } }).select('studentId name program batch courses').lean() : [];
    const curRegBy = new Map(curRegs.map((r) => [String(r.studentId), r]));
    const sameList = (a, b) => { const x = [...(a || [])].map(String).sort(); const y = [...(b || [])].map(String).sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };
    let sNew = 0; let sChanged = 0; let sSame = 0;
    const seenReg = new Set();
    for (const r of studentRegistrations) {
      const sid = String(r.studentId || '').trim();
      if (!sid || seenReg.has(sid)) continue;
      seenReg.add(sid);
      const cur = curRegBy.get(sid);
      if (!cur) sNew++;
      else if ((cur.name || '') === (r.name || '') && (cur.program || '') === (r.program || '') && (cur.batch || '') === (r.batch || '') && sameList(cur.courses, r.courses)) sSame++;
      else sChanged++;
    }
    const sTotalDb = await StudentRegistration.estimatedDocumentCount();
    plan.students = { new: sNew, changed: sChanged, unchanged: sSame, inFile: seenReg.size, notInFileKept: Math.max(0, sTotalDb - (seenReg.size - sNew)) };

    if (preview) {
      return res.json({
        ok: true, preview: true, replace,
        courses: { inFile: seenFull.size, new: plan.coursesNew, existing: plan.coursesExisting },
        teachers: {
          filled: plan.teacherFilledCount, kept: plan.teacherKeptCount, locked: plan.teacherLockedCount,
          filledList: plan.teacherFilled, keptList: plan.teacherKept, lockedList: plan.teacherLocked,
        },
        students: plan.students,
        report,
      });
    }

    // REPLACE keeps every teacher the courses already have: remember them, wipe,
    // and give them back to the same course rows after the import.
    let keepTeachers = null;
    if (replace) {
      keepTeachers = new Map(curCourses.filter((c) => isRealTeacher(c.teacher)).map((c) => [c.fullCode, { teacher: c.teacher, teacherLocked: !!c.teacherLocked }]));
      // Teachers are NOT wiped: they carry Faculty IDs, faculty logins and invigilation
      // settings. New names from the report are added below.
      await Promise.all([Course.deleteMany({}), StudentRegistration.deleteMany({})]);
    }

    const progress = (pct, stage) => { try { if (req.job) req.job.progress({ pct, stage }); } catch { /* optional */ } };
    progress(15, 'Saving teachers and courses…');

    // Teachers — one read + one bulk write (was one round-trip per teacher)
    let tCreated = 0;
    // once the Faculty List is loaded it is the only source of teachers
    const rosterLoaded = await Teacher.exists({ inFacultyList: true });
    const tList = rosterLoaded ? [] : teachers.filter((t) => t && t.name);
    if (tList.length) {
      const have = new Map((await Teacher.find({ name: { $in: tList.map((t) => t.name) } }).lean()).map((t) => [t.name, t]));
      const toAdd = []; const toFix = []; const added = new Set();
      for (const t of tList) {
        const ex = have.get(t.name);
        if (!ex) {
          if (added.has(t.name)) continue;
          added.add(t.name);
          toAdd.push({ name: t.name, email: t.email || '', facultyId: t.facultyId || '' });
        } else {
          const set = {};
          if (!ex.email && t.email) set.email = t.email;
          if (!ex.facultyId && t.facultyId) set.facultyId = t.facultyId;
          if (Object.keys(set).length) { toFix.push({ updateOne: { filter: { _id: ex._id }, update: { $set: set } } }); Object.assign(ex, set); }
        }
      }
      if (toAdd.length) {
        try { tCreated = (await Teacher.insertMany(toAdd, { ordered: false })).length; }
        catch (e) { tCreated = (e.insertedDocs || []).length; if (!(e.code === 11000 || (e.writeErrors || []).length)) throw e; }
      }
      if (toFix.length) await Teacher.bulkWrite(toFix, { ordered: false });
    }

    // Courses — new rows are inserted (bulk). Existing rows keep everything they
    // have; only a missing teacher (empty / TBA) is filled from the file, never a
    // teacher the course already has, and never one set by hand.
    let cCreated = 0;
    let cSkipped = 0;
    let tFilled = 0;
    const autoSec = courses.filter((c) => c.autoSectioned).length;
    const existingDocs = replace ? [] : await Course.find({ fullCode: { $in: courses.map((c) => c.fullCode) } }).select('fullCode teacher teacherLocked').lean();
    const existing = new Map(existingDocs.map((c) => [c.fullCode, c]));
    const newDocs = []; const queued = new Set(); const fills = [];
    for (const r of courses) {
      if (queued.has(r.fullCode)) { cSkipped++; continue; }
      const ex = existing.get(r.fullCode);
      if (ex) {
        queued.add(r.fullCode);
        cSkipped++;
        const m = mergeTeacher(ex, r.teacher);
        if (m.action === 'fill') fills.push({ updateOne: { filter: { _id: ex._id }, update: { $set: { teacher: m.teacher, teacherSource: 'import' } } } });
        continue;
      }
      queued.add(r.fullCode);
      const kept = keepTeachers && keepTeachers.get(r.fullCode);
      const teacher = kept && (kept.teacherLocked || !isRealTeacher(r.teacher)) ? kept.teacher : r.teacher;
      newDocs.push({
        ...(kept ? { teacherLocked: kept.teacherLocked, teacherSource: kept.teacherLocked ? 'manual' : 'import' } : (isRealTeacher(r.teacher) ? { teacherSource: 'import' } : {})),
        fullCode: r.fullCode, code: r.code, name: r.name, component: r.component,
        section: r.section, programBatch: r.programBatch, program: r.program,
        academicTerm: r.academicTerm, teacher, enrolled: r.enrolled,
        creditHours: r.creditHours != null ? r.creditHours : 3,
        ...(r.department ? { department: r.department } : {}),
        ...(r.level ? { level: r.level } : {}),
        noExam: !!r.noExam, noTimetable: !!r.noTimetable,
        // ERP class list: the section's program batches + its ERP size (seating by section)
        ...(Array.isArray(r.programBatches) ? { programBatches: r.programBatches, erpEnrolled: Number(r.enrolled) || 0 } : {}),
      });
    }
    if (newDocs.length) {
      try { cCreated = (await Course.insertMany(newDocs, { ordered: false })).length; }
      catch (e) {
        cCreated = (e.insertedDocs || []).length || (e.result && e.result.insertedCount) || 0;
        if (!(e.code === 11000 || (e.writeErrors || []).length)) throw e;
      }
    }
    if (fills.length) { const bw = await Course.bulkWrite(fills, { ordered: false }); tFilled = bw.modifiedCount || 0; }
    progress(45, 'Saving student registrations…');

    // Student registrations (per-student name + program + courses) — this is what
    // lets the scheduler AND admit cards run straight from the database, with no
    // Excel upload at generation time. Upsert by studentId so re-imports refresh.
    let rCreated = 0, rUpdated = 0;
    if (studentRegistrations.length) {
      const ops = studentRegistrations
        .filter((r) => r.studentId)
        .map((r) => ({
          updateOne: {
            filter: { studentId: r.studentId },
            update: { $set: { name: r.name || '', program: r.program || '', batch: r.batch || '', courses: r.courses || [] } },
            upsert: true,
          },
        }));
      if (ops.length) {
        const bw = await StudentRegistration.bulkWrite(ops, { ordered: false });
        rCreated = bw.upsertedCount || 0;
        rUpdated = bw.modifiedCount || 0;
      }
    }

    progress(80, 'Creating portal logins and refreshing enrollment…');
    // New reg numbers → their Student Portal logins are created right away.
    let studentLogins = null;
    if (studentRegistrations.length) {
      try { studentLogins = await require('../utils/studentAccounts').kickStudentAccountSync(); } catch (e) { console.error('student logins:', e.message); }
    }
    // enrollment = students actually registered in each course (fresh count)
    if (studentRegistrations.length) { try { await require('../utils/enrollment').recomputeEnrollment(); } catch (e) { console.error('enrollment:', e.message); } }
    // every teacher gets a 4-digit Faculty ID + Faculty Portal login (faculty123)
    try { await require('../utils/facultyImport').ensureFacultyAccounts(); } catch (e) { console.error('faculty logins:', e.message); }

    // Always derive program/department/level from the student data so BS/MS
    // department lists are correct (program-driven, not code-number driven).
    try { const { deriveCourseMeta } = require('../utils/deriveCourseMeta'); await deriveCourseMeta(); } catch (e) { console.error('deriveCourseMeta:', e.message); }

    await logActivity(
      'dataset.upload',
      `Dataset imported: ${cCreated} courses, ${tCreated} teachers, ${tFilled} missing course teachers filled (${plan.teacherKeptCount} kept, ${plan.teacherLockedCount} locked), ${rCreated + rUpdated} student registrations${replace ? ' (replaced existing)' : ''}`,
      'success'
    );

    res.json({
      ok: true,
      replaced: replace,
      coursesCreated: cCreated,
      coursesSkipped: cSkipped,
      teachersCreated: tCreated,
      teachersFilled: tFilled,
      teachersKept: plan.teacherKeptCount,
      teachersLocked: plan.teacherLockedCount,
      autoSectioned: autoSec,
      registrationsCreated: rCreated,
      registrationsUpdated: rUpdated,
      totalRegistrations: studentRegistrations.length,
      totalCourses: courses.length,
      totalTeachers: teachers.length,
      studentLoginsCreated: (studentLogins && studentLogins.created) || 0,
      report,   // columns found / missing, rows used / skipped, what data came in
    });
  } catch (err) {
    console.error('Dataset upload error:', err);
    res.status(500).json({ error: err.message || 'Dataset import failed.' });
  } finally {
    // Always clean up the temp upload
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
  }
};
