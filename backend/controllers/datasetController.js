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
    const curRegs = regIds.length ? await StudentRegistration.find({ studentId: { $in: regIds } }).select('studentId name program batch department courses sections').lean() : [];
    const curRegBy = new Map(curRegs.map((r) => [String(r.studentId), r]));
    // A class list with students has no program / intake per student (only per class):
    // a student already on record keeps the program, batch and department the ERP
    // student file gave; only new students get the ones read from their classes.
    if (parsed.regMeta && parsed.regMeta.roster) {
      let kept = 0;
      for (const r of studentRegistrations) {
        const cur = curRegBy.get(String(r.studentId || '').trim());
        if (!cur || !cur.program || !cur.batch) continue;
        r.program = cur.program; r.batch = cur.batch;
        if (cur.department) r.department = cur.department;
        kept++;
      }
      if (report && kept) {
        report.rows = report.rows || {};
        (report.rows.notes = report.rows.notes || []).push({ reason: 'Students already on record — their program and batch are kept (the class list does not give them)', count: kept, rows: [] });
      }
    }
    const sameList = (a, b) => { const x = [...(a || [])].map(String).sort(); const y = [...(b || [])].map(String).sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };
    let sNew = 0; let sChanged = 0; let sSame = 0;
    const seenReg = new Set();
    for (const r of studentRegistrations) {
      const sid = String(r.studentId || '').trim();
      if (!sid || seenReg.has(sid)) continue;
      seenReg.add(sid);
      const cur = curRegBy.get(sid);
      if (!cur) sNew++;
      else if ((cur.name || '') === (r.name || '') && (cur.program || '') === (r.program || '') && (cur.batch || '') === (r.batch || '') && sameList(cur.courses, r.courses)
        && (!r.sections || JSON.stringify(Object.entries(cur.sections || {}).sort()) === JSON.stringify(Object.entries(r.sections).sort()))) sSame++;
      else sChanged++;
    }
    const sTotalDb = await StudentRegistration.estimatedDocumentCount();
    plan.students = { new: sNew, changed: sChanged, unchanged: sSame, inFile: seenReg.size, notInFileKept: Math.max(0, sTotalDb - (seenReg.size - sNew)) };

    // REPLACE with a class list / teacher allocation: the teacher list becomes exactly the file's teachers
    const freshTeachers = replace && parsed.classList && teachers.length > 0;
    const tKey = (n) => String(n || '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\b(dr|mr|mrs|ms|miss|engr|prof|professor|sir)\b/g, ' ').replace(/\s+/g, '');
    const fileEmails = new Set(teachers.map((t) => String(t.email || '').toLowerCase()).filter(Boolean));
    const fileKeys = new Set(teachers.map((t) => tKey(t.name)).filter(Boolean));
    const inFile = (t) => (t.email && fileEmails.has(String(t.email).toLowerCase())) || fileKeys.has(tKey(t.name)) || (t.aliases || []).some((a) => fileKeys.has(tKey(a)));
    if (freshTeachers) {
      const act = await Teacher.find({ active: { $ne: false } }).select('name email aliases').lean();
      plan.teachersRetired = act.filter((t) => !inFile(t)).length;
      // nothing old is kept on the classes in a fresh replace
      plan.coursesNew = seenFull.size; plan.coursesExisting = 0;
      plan.teacherKeptCount = 0; plan.teacherLockedCount = 0; plan.teacherFilledCount = 0;
      plan.teacherKept = []; plan.teacherLocked = []; plan.teacherFilled = [];
    }

    if (preview) {
      return res.json({
        ok: true, preview: true, replace,
        courses: { inFile: seenFull.size, new: plan.coursesNew, existing: plan.coursesExisting },
        teachers: {
          filled: plan.teacherFilledCount, kept: plan.teacherKeptCount, locked: plan.teacherLockedCount,
          filledList: plan.teacherFilled, keptList: plan.teacherKept, lockedList: plan.teacherLocked,
        },
        students: plan.students,
        teachersRetired: plan.teachersRetired || 0,
        report,
      });
    }

    // REPLACE keeps every teacher the courses already have: remember them, wipe,
    // and give them back to the same course rows after the import.
    let keepTeachers = null;
    if (replace && !freshTeachers) {
      keepTeachers = new Map(curCourses.filter((c) => isRealTeacher(c.teacher)).map((c) => [c.fullCode, { teacher: c.teacher, teacherLocked: !!c.teacherLocked }]));
      // Teachers are NOT wiped: they carry Faculty IDs, faculty logins and invigilation
      // settings. New names from the report are added below.
      await Promise.all([Course.deleteMany({}), StudentRegistration.deleteMany({})]);
    } else if (replace) {
      // fresh start: old courses + registrations go, and no old teacher is carried onto the new classes
      await Promise.all([Course.deleteMany({}), StudentRegistration.deleteMany({})]);
    }

    const progress = (pct, stage) => { try { if (req.job) req.job.progress({ pct, stage }); } catch { /* optional */ } };
    progress(15, 'Saving teachers and courses…');

    // Teachers — one read + one bulk write (was one round-trip per teacher)
    let tCreated = 0;
    let tRetired = 0;
    let tReactivated = 0;
    if (freshTeachers) {
      const all = await Teacher.find({}).select('_id name email aliases active').lean();
      const byEmail = new Map(all.filter((t) => t.email).map((t) => [String(t.email).toLowerCase(), t]));
      const byKey = new Map();
      for (const t of all) for (const n of [t.name, ...(t.aliases || [])]) { const k = tKey(n); if (k && !byKey.has(k)) byKey.set(k, t); }
      const keep = new Set(); const toAdd = []; const fix = [];
      for (const t of teachers.filter((x) => x && x.name)) {
        const ex = (t.email && byEmail.get(String(t.email).toLowerCase())) || byKey.get(tKey(t.name));
        if (ex) {
          if (keep.has(String(ex._id))) continue;
          keep.add(String(ex._id));
          const set = { active: true };
          if (!ex.email && t.email) set.email = String(t.email).toLowerCase();
          if (ex.active === false) tReactivated++;
          fix.push({ updateOne: { filter: { _id: ex._id }, update: { $set: set } } });
        } else if (!toAdd.some((a) => tKey(a.name) === tKey(t.name))) {
          toAdd.push({ name: t.name, email: t.email || '', facultyId: t.facultyId || '', active: true });
        }
      }
      // teachers not in the new file are retired: kept (Faculty ID, login, history) but no longer
      // in the teacher list, the invigilation pool or new faculty logins
      for (const t of all) {
        if (!keep.has(String(t._id)) && t.active !== false) { fix.push({ updateOne: { filter: { _id: t._id }, update: { $set: { active: false } } } }); tRetired++; }
      }
      if (fix.length) await Teacher.bulkWrite(fix, { ordered: false });
      if (toAdd.length) {
        try { tCreated = (await Teacher.insertMany(toAdd, { ordered: false })).length; }
        catch (e) { tCreated = (e.insertedDocs || []).length; if (!(e.code === 11000 || (e.writeErrors || []).length)) throw e; }
      }
    }
    // once the Faculty List is loaded it is the only source of teachers (not in a fresh replace)
    const rosterLoaded = freshTeachers ? true : await Teacher.exists({ inFacultyList: true });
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
    let placeholdersReplaced = 0;
    const autoSec = courses.filter((c) => c.autoSectioned).length;
    // ERP class list (teacher allocation): classes that were made from the student course list
    // only as stand-ins (no teacher, never edited by hand) give way to the real classes —
    // same code + component, different section naming (e.g. "X" in the class list, "A" in the student list).
    if (parsed.classList && !replace) {
      const realFull = new Set(courses.map((c) => c.fullCode));
      const keys = [...new Set(courses.map((c) => `${c.code}|${c.component}`))];
      const ph = await Course.find({ fromRegistrations: true, teacherLocked: { $ne: true }, code: { $in: [...new Set(courses.map((c) => c.code))] } })
        .select('_id fullCode code component teacher').lean();
      const drop = ph.filter((c) => keys.includes(`${c.code}|${c.component}`) && !realFull.has(c.fullCode) && !isRealTeacher(c.teacher)).map((c) => c._id);
      if (drop.length) placeholdersReplaced = (await Course.deleteMany({ _id: { $in: drop } })).deletedCount || 0;
      // the placeholders that match a real class exactly become real classes
      await Course.updateMany({ fromRegistrations: true, fullCode: { $in: [...realFull] } }, { $set: { fromRegistrations: false } });
    }
    // student course list: a class is only made when no class of that course + component exists yet
    const regOnly = courses.some((c) => c.fromRegistrations);
    const haveCodeComp = new Set();
    if (regOnly && !replace) {
      for (const c of await Course.find({ code: { $in: [...new Set(courses.map((x) => x.code))] } }).select('code component').lean()) haveCodeComp.add(`${c.code}|${c.component || 'Lecture'}`);
    }
    const existingDocs = replace ? [] : await Course.find({ fullCode: { $in: courses.map((c) => c.fullCode) } }).select('fullCode teacher teacherLocked').lean();
    const existing = new Map(existingDocs.map((c) => [c.fullCode, c]));
    const newDocs = []; const queued = new Set(); const fills = []; const secT = [];
    for (const r of courses) {
      if (queued.has(r.fullCode)) { cSkipped++; continue; }
      const ex = existing.get(r.fullCode);
      if (ex) {
        queued.add(r.fullCode);
        cSkipped++;
        const m = mergeTeacher(ex, r.teacher);
        if (m.action === 'fill') fills.push({ updateOne: { filter: { _id: ex._id }, update: { $set: { teacher: m.teacher, teacherSource: 'import' } } } });
        // a class list says who teaches each section: both names when a section has two teachers
        if (parsed.classList && !ex.teacherLocked) secT.push({ updateOne: { filter: { _id: ex._id }, update: { $set: { sectionTeachers: r.sectionTeachers || '' } } } });
        continue;
      }
      if (r.fromRegistrations && haveCodeComp.has(`${r.code}|${r.component}`)) { queued.add(r.fullCode); cSkipped++; continue; }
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
        ...(r.sectionTeachers ? { sectionTeachers: r.sectionTeachers } : {}),
        ...(r.fromRegistrations ? { fromRegistrations: true } : {}),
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
    if (secT.length) await Course.bulkWrite(secT, { ordered: false });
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
            update: { $set: {
              name: r.name || '', program: r.program || '', batch: r.batch || '', courses: r.courses || [],
              // ERP student course list: the student's section in each course (+ department, status, other-term courses)
              ...(r.sections ? { sections: r.sections } : {}),
              ...(r.department !== undefined ? { department: r.department || '' } : {}),
              ...(r.status !== undefined ? { status: r.status || '' } : {}),
              ...(Array.isArray(r.otherTerm) ? { otherTerm: r.otherTerm } : {}),
            } },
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
    // (also after a class list: its sections take their exact sizes and batches from the students' sections)
    // (a class list WITH its students already gives every class its exact size: no recount)
    const roster = !!(parsed.regMeta && parsed.regMeta.roster);
    const recount = !roster && (studentRegistrations.length || (parsed.classList && await StudentRegistration.exists({ sections: { $exists: true, $ne: {} } })));
    if (recount) { try { await require('../utils/enrollment').recomputeEnrollment(); } catch (e) { console.error('enrollment:', e.message); } }
    // every teacher gets a 4-digit Faculty ID + Faculty Portal login (faculty123)
    try { await require('../utils/facultyImport').ensureFacultyAccounts(); } catch (e) { console.error('faculty logins:', e.message); }

    // Always derive program/department/level from the student data so BS/MS
    // department lists are correct (program-driven, not code-number driven).
    try { const { deriveCourseMeta } = require('../utils/deriveCourseMeta'); await deriveCourseMeta(); } catch (e) { console.error('deriveCourseMeta:', e.message); }

    await logActivity(
      'dataset.upload',
      `Dataset imported: ${cCreated} courses, ${tCreated} teachers, ${tFilled} missing course teachers filled (${plan.teacherKeptCount} kept, ${plan.teacherLockedCount} locked), ${rCreated + rUpdated} student registrations${placeholdersReplaced ? `, ${placeholdersReplaced} stand-in classes replaced by the class list` : ''}${freshTeachers ? `, teacher list replaced (${tRetired} old teachers retired)` : ''}${replace ? ' (replaced existing)' : ''}`,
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
      placeholdersReplaced,
      teachersRetired: tRetired,
      teachersReactivated: tReactivated,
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
