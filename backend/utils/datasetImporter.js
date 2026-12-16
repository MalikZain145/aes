/**
 * Parses a course dataset into course + teacher records.
 *
 * Supports TWO dataset shapes automatically:
 *
 *  A) Timetable format — columns: Code, Name, Component, Program Batch,
 *     Primary Faculty, Enrolled Students, Credit Hours, Class Section.
 *     One row per course-component.
 *
 *  B) Student-wise registration format — columns: Student ID, Academic Program,
 *     Batch Intake, "Courses with Names", Credit Hours. One row per student,
 *     whose courses are listed like:
 *        "CS313 - Operating Systems Concepts - 3.0, CS242 - Computer Arch - 3.0"
 *     Enrolment counts and per-student sets are derived by tallying students.
 *
 * Both produce the same output: { courses, teachers }.
 * Large classes (>50) are auto-sectioned into A, B, C…  (timetable shape).
 */
const fs = require('fs');
const xlsx = require('xlsx');

const { pbToProgram, parseFaculty, resolveDepartment, isPostgradCode } = require('./programMap');

const SECTION_LIMIT = 50;
const SECTION_LETTERS = 'ABCDEFGHIJ'.split('');

// ── helpers ─────────────────────────────────────────────────────────────────
function norm(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function extractCode(raw) {
  const s = norm(raw);
  const m = s.match(/^([A-Za-z]{2,6}[-\s]?\d{3,4}(?:\[\d+\])?(?:-II|-I)?)/);
  if (m) return m[1].replace(/\s/g, '').toUpperCase();
  return s.split(/[\s-]/)[0].toUpperCase();
}

/** Turn "CS313 - Operating Systems Concepts - 3.0" into
 *  { code:'CS313', name:'Operating Systems Concepts', credit:3 } */
function parseCourseEntry(raw) {
  let s = norm(raw);
  if (!s) return null;
  // strip a trailing credit like "- 3.0" or "- 3"
  let credit = 3;
  const cm = s.match(/-\s*(\d+(?:\.\d+)?)\s*$/);
  if (cm) {
    credit = parseFloat(cm[1]);
    s = s.slice(0, cm.index).trim();
  }
  // strip a trailing bracketed credit like "(3.00)"
  s = s.replace(/\s*\(\d+(?:\.\d+)?\)\s*$/, '').trim();
  const code = extractCode(s);
  // remove the leading code (and separator) to get the name
  let name = s;
  const nm = s.match(/^[A-Za-z]{2,6}[-\s]?\d{3,4}(?:\[\d+\])?(?:-II|-I)?\s*[-–:]?\s*(.*)$/);
  if (nm && nm[1]) name = nm[1].trim();
  name = name.replace(/\s*\(\d+(?:\.\d+)?\)\s*$/, '').trim();
  return { code, name: norm(name), credit: Number.isNaN(credit) ? 3 : credit };
}

/** Split a "Courses with Names" cell into individual course entries. */
function splitCourses(raw) {
  const s = norm(raw);
  if (!s) return [];
  // Courses are separated by commas, but names themselves contain " - ".
  // Split on a comma that is followed by a course code pattern (or end).
  const parts = s.split(/,\s*(?=[A-Za-z]{2,6}[-\s]?\d{3,4}|$)/);
  return parts.map((p) => p.replace(/,+\s*$/, '').trim()).filter(Boolean);
}

// ── shape detection ─────────────────────────────────────────────────────────
function detectShape(rows) {
  if (!rows.length) return 'unknown';
  const keys = Object.keys(rows[0]).map((k) => k.toLowerCase().trim());
  const has = (needle) => keys.some((k) => k.includes(needle));
  if (has('courses with names')) return 'student';
  // ERP class list (odoocms.class): Code "CS313-Fall 26-01-Section-A-lecture" + Primary
  // Faculty + Program Batch, one row per class (section × component), no Component column.
  if (keys.includes('code') && has('primary faculty') && has('program batch') && !keys.includes('component')) return 'classlist';
  // Course-wise enrolment report: Course Code + Course Title + Meta Details
  // (per-section "Section-X - n - Teacher"). No per-student data.
  if ((has('course code') || has('course title')) && (has('meta details') || has('enrolled students')) && !has('courses with names')) return 'coursewise';
  if (keys.includes('component') || (keys.includes('code') && keys.includes('name'))) return 'timetable';
  // last-ditch: a bare Code/Title table with Meta Details still parses as coursewise
  if (has('meta details') && (has('code') || has('title'))) return 'coursewise';
  return 'unknown';
}

// Courses that carry NO formal exam (project/thesis/internship/etc.) — excluded
// from the DATESHEET. Also excluded from the TIMETABLE when they are not taught
// in a class slot (the same list — FYP/thesis/internship/dissertation/seminar).
const NON_CLASS_RE = /(final\s*year\s*project|\bfyp\b|\bthesis\b|internship|dissertation|capstone|comprehensive\s*exam|\bviva\b)/i;
// NOTE: a bare `\bproject\b` used to be here — it wrongly flagged real THEORY papers
// such as "Software Project Management" (SE424), "Project Scope, Time and Cost
// Management" (PM615/CE611), "AI and Computer Applications in Project Management"
// (PM616/CE614) as no-exam, so they silently vanished from every datesheet. Only a
// course that IS a project (named "Project", "Project-I/II", "Engineering Project",
// "Research Project", "Term/Semester Project", FYP …) is now treated as no-exam.
const NON_EXAM_RE = /(final\s*year\s*project|\bfyp\b|\bthesis\b|internship|dissertation|capstone|\bseminar\b|research\s*(project|thesis|work)|term\s*paper|(term|semester|mini|design|engineering)\s+project|\bproject\s*[-–]?\s*(i{1,3}|[1-3])\b(?!\s*[a-z])|^\s*project\s*$|supervised\s+(industrial|field)|field\s+training|industrial\s+training)/i;

// ── course-wise enrolment parser ────────────────────────────────────────────
// rows: sheet_to_json rows. `yellowCodes`: Set of Course Codes highlighted yellow
// in the sheet (→ removed from the datesheet). Produces courses + teachers only.
function parseCourseWise(rows, yellowCodes = new Set()) {
  const col = {};
  Object.keys(rows[0]).forEach((k) => { col[k.toLowerCase().trim()] = k; });
  const cCode = col['course code'] || col['code'];
  const cTitle = col['course title'] || col['title'] || col['name'];
  const cCredit = col['credit hours'] || col['credit'] || col['cr'];
  const cMeta = col['meta details'] || col['meta'] || col['sections details'];
  if (!cCode || !cTitle) throw new Error('Course-wise sheet needs Course Code and Course Title columns.');

  const teacherMap = new Map();
  const finalCourses = [];
  const seen = new Set();

  const isLab = (code, name) => /\blab\b|practical/i.test(name) || /[A-Z]{2,}L\d/i.test(code);

  for (const row of rows) {
    const rawCode = norm(row[cCode]);
    const name = norm(row[cTitle]);
    if (!rawCode || !name || /course\s*code/i.test(rawCode)) continue;
    const code = extractCode(rawCode);
    let credit = parseFloat(row[cCredit]); if (Number.isNaN(credit)) credit = 3;
    const totalEnrolled = parseInt(row[col['enrolled students']] || row[col['enrolled']] || 0, 10) || 0;

    // Meta Details → one entry per section: "Section-C - 0 - Mr. Asad Hanif,"
    const metaRaw = cMeta ? String(row[cMeta] || '') : '';
    const segments = metaRaw.split(/[\n\r]+/).map((s) => s.trim()).filter(Boolean);
    const sections = [];
    for (const seg of segments) {
      const parts = seg.split(/\s+-\s+/);   // ["Section-C","0","Mr. Asad Hanif,"]
      let section = norm(parts[0] || '').replace(/section\s*-?\s*/i, '').toUpperCase();
      if (!/^[A-Z]$/.test(section)) section = section.slice(0, 1);
      const teacher = norm((parts.slice(2).join(' - ') || '').replace(/,+\s*$/, ''));
      sections.push({ section: /^[A-Z]$/.test(section) ? section : '', teacher });
    }
    if (!sections.length) sections.push({ section: '', teacher: '' });

    const per = Math.max(1, Math.round(totalEnrolled / sections.length)) || totalEnrolled || 1;
    const component = isLab(code, name) ? 'Lab' : 'Lecture';
    // LAB-ONLY courses have no written exam → excluded from the DATESHEET (noExam),
    // but they MAY appear in the TIMETABLE for labs (noTimetable stays false).
    const noExam = yellowCodes.has(code) || yellowCodes.has(rawCode.toUpperCase()) || NON_EXAM_RE.test(name) || component === 'Lab';
    const noTimetable = NON_CLASS_RE.test(name);
    // No program column in this format → derive the DEPARTMENT and LEVEL from the
    // course code (CS→cs, CE→civil, DP→dpt, MG→bba, SS→common, code>=500 → PG),
    // so the datesheet builder's department-wise filter works.
    let department = ''; try { department = resolveDepartment(code, name, '') || ''; } catch { department = ''; }
    let level = 'UG'; try { level = isPostgradCode(code) ? 'PG' : 'UG'; } catch { level = 'UG'; }

    for (const s of sections) {
      const teacher = s.teacher || 'TBA';
      if (teacher && teacher !== 'TBA' && !teacherMap.has(teacher)) teacherMap.set(teacher, { name: teacher, email: '', facultyId: '' });
      const fullCode = `${code}-${s.section || 'X'}-${component}`.replace(/\s+/g, '_');
      if (seen.has(fullCode)) continue; seen.add(fullCode);
      finalCourses.push({
        fullCode,
        code, name, component, section: s.section || '',
        programBatch: '', program: '', academicTerm: '', department, level,
        teacher, enrolled: totalEnrolled ? per : 0, creditHours: credit,
        noExam, noTimetable,
      });
    }
  }
  return { courses: finalCourses, teachers: Array.from(teacherMap.values()), studentRegistrations: [] };
}

// ── student-wise parser ─────────────────────────────────────────────────────
function parseStudentWise(rows) {
  // course key -> { code, name, batches:Set, students:Set, credit }
  const courses = new Map();
  // raw per-student registrations (needed for clash-free scheduling)
  const studentRegs = new Map(); // studentId -> { batch, courses:Set }

  const col = {};
  Object.keys(rows[0]).forEach((k) => { col[k.toLowerCase().trim()] = k; });
  const cCourses = col['courses with names'];
  const cProg = col['academic program'];
  const cBatch = col['batch intake'];
  const cSid = col['student id'];
  const cName = col['student name'] || col['name'];

  for (const row of rows) {
    const sid = cSid ? norm(row[cSid]) : '';
    const prog = cProg ? norm(row[cProg]) : '';
    const batch = cBatch ? norm(row[cBatch]) : '';
    const name = cName ? norm(row[cName]) : '';
    const batchLabel = [prog, batch].filter(Boolean).join(' ') || prog || batch;

    for (const entry of splitCourses(row[cCourses])) {
      const parsed = parseCourseEntry(entry);
      if (!parsed || !parsed.code) continue;
      // NOTE: FYP / thesis / project / internship courses are NOT filtered at
      // import — they are real offered courses and must appear in the Courses
      // tab. They are skipped only at DATESHEET/TIMETABLE generation time.
      const key = `${parsed.code}||${parsed.name.toLowerCase()}`;
      let c = courses.get(key);
      if (!c) {
        c = { code: parsed.code, name: parsed.name, credit: parsed.credit,
              batches: new Set(), students: new Set() };
        courses.set(key, c);
      }
      if (batchLabel) c.batches.add(batchLabel);
      if (sid) c.students.add(sid);

      // record this course under the student (raw registration)
      if (sid) {
        let reg = studentRegs.get(sid);
        if (!reg) { reg = { name, program: prog, batch: batchLabel, courses: new Set() }; studentRegs.set(sid, reg); }
        if (name && !reg.name) reg.name = name;
        if (prog && !reg.program) reg.program = prog;
        reg.courses.add(parsed.code);
      }
    }
  }

  // Build course records. Enrollment = number of students taking it.
  // A single logical course may span several batches; we emit one Lecture
  // record per (course), and auto-section by enrolment.
  const finalCourses = [];
  for (const c of courses.values()) {
    const enrolled = c.students.size || c.batches.size || 1;
    const primaryBatch = [...c.batches][0] || '';
    const base = {
      code: c.code,
      name: c.name,
      component: 'Lecture',
      section: '',
      programBatch: primaryBatch,
      program: pbToProgram(primaryBatch) || (primaryBatch.split(/\s+/).slice(0, -2).join(' ') || primaryBatch),
      academicTerm: '',
      teacher: 'TBA',
      enrolled,
      creditHours: c.credit || 3,
      students: [...c.students],
      allBatches: [...c.batches],
    };
    // auto-section by enrolment
    if (enrolled > SECTION_LIMIT) {
      const n = Math.ceil(enrolled / SECTION_LIMIT);
      let rem = enrolled;
      for (let i = 0; i < n; i++) {
        const take = Math.min(SECTION_LIMIT, rem); rem -= take;
        const letter = SECTION_LETTERS[i] || `S${i + 1}`;
        finalCourses.push({
          ...base, section: letter, enrolled: take,
          fullCode: `${c.code}-${letter}`.replace(/\s+/g, '_'),
          autoSectioned: n > 1,
        });
      }
    } else {
      finalCourses.push({ ...base, fullCode: `${c.code}`.replace(/\s+/g, '_') });
    }
  }

  const studentRegistrations = [];
  for (const [sid, reg] of studentRegs.entries()) {
    studentRegistrations.push({
      studentId: sid, name: reg.name || '', program: reg.program || '',
      batch: reg.batch, courses: [...reg.courses],
    });
  }

  return { courses: finalCourses, teachers: [], studentRegistrations };
}

// ── ERP student course list WITH SECTIONS (one row per registered course) ──────
// Columns: Department/Center | Academic Program | Code (= Registration No) | Name |
// Student Status | Registered Courses. The student's cells are filled on their FIRST
// row only; the next rows (blank) belong to the same student. Each course line is
//   "<RegNo>-<CODE>-<Offered term>-<Program>-<Batch intake>-[Section-]<X>-<Course name>"
// e.g. "10007-OT215-Fall 26-BSOT-Spring 25-Section-A-Operating Room Skills-II (Lab)",
//      "10009-SS106-Fall 26-BSENG-Spring 25-A-Pakistan Foreign Policy",
//      "10034-SS218-Fall 26-CC-Computing-Fall 26-Section-A-Introduction to Psychology".
// The program part may itself contain "-" (CC-Computing, PHARM-D), so the line is read
// from both ends: code + term from the left, batch + section from the right.
const TERM_WORD = { FALL: 'Fall', FA: 'Fall', FL: 'Fall', F: 'Fall', SPRING: 'Spring', SP: 'Spring', SG: 'Spring', S: 'Spring', SUMMER: 'Summer', SU: 'Summer', SM: 'Summer', WINTER: 'Winter', W: 'Winter' };
// the code may carry a part number ("MG499-II" Research Thesis II) — read as MG499, like the class list
const REG_HEAD = /^(.+?)-\s*([A-Za-z]{2,6}\s?\d{3,4}[A-Za-z]?)(?:-(?:I{1,3}|IV|V))?\s*-\s*((?:Fall|Spring|Summer|Winter)\s*\d{2,4})\s*-(.+)$/i;
const REG_TAIL = /^(.*?)-\s*((?:Fall|Spring|Summer|Winter)\s*\d{2,4}|(?:SP|FA|FL|SG|SU|SM|F|S)\s*\d{2,4})\s*-\s*(?:Section\s*-?\s*)?([A-Za-z])\s*-\s*(.+)$/i;
const REG_TAIL_NOBATCH = /^(.*?)-\s*Section\s*-?\s*([A-Za-z])\s*-\s*(.+)$/i;
const looksLikeRegLine = (v) => REG_HEAD.test(norm(v));

// "Spring 25" / "SP25" / "F24" / "Fall 2026" → "Spring 2025"
function termLabel(tok) {
  const m = norm(tok).match(/^([A-Za-z]+)\s*(\d{2,4})$/);
  if (!m) return norm(tok);
  const w = TERM_WORD[m[1].toUpperCase()] || m[1];
  const y = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
  return `${w} ${y}`;
}
const stripDeptNo = (s) => norm(s).replace(/\s*-\s*\d{1,3}\s*$/, '').trim();

function parseRegLine(raw) {
  const s = norm(raw);
  const h = s.match(REG_HEAD);
  if (!h) return null;
  const out = { sid: norm(h[1]), code: extractCode(h[2].replace(/\s+/g, '')), term: termLabel(h[3]), prog: '', intake: '', section: '', name: '' };
  const rest = h[4];
  let t = rest.match(REG_TAIL);
  if (t) { out.prog = norm(t[1]); out.intake = termLabel(t[2]); out.section = t[3].toUpperCase(); out.name = norm(t[4]); return out; }
  t = rest.match(REG_TAIL_NOBATCH);
  if (t) { out.prog = norm(t[1]); out.section = t[2].toUpperCase(); out.name = norm(t[3]); return out; }
  out.name = norm(rest);
  return out;
}

const INACTIVE_STATUS = /withdraw|drop|cancel|struck|left|freez|suspend|expel|graduat|alumni/i;

function parseErpRegistrations(rows) {
  const lines = [];             // every course line with its student
  let cur = null; let inactive = 0; let unread = 0; const unreadEx = [];
  for (const row of rows) {
    const sid = norm(row['Student ID']);
    if (sid) {
      cur = {
        sid, name: norm(row['Student Name']), program: stripDeptNo(row['Academic Program']),
        department: stripDeptNo(row.Department), status: norm(row['Student Status']),
      };
      if (cur.status && INACTIVE_STATUS.test(cur.status)) inactive++;
    }
    const cell = norm(row['Registered Courses']);
    if (!cell || !cur) continue;
    if (cur.status && INACTIVE_STATUS.test(cur.status)) continue;
    const p = parseRegLine(cell);
    if (!p || !/^[A-Z]{2,6}\d{3,4}/.test(p.code)) { unread++; if (unreadEx.length < 3) unreadEx.push(cell.slice(0, 60)); continue; }
    lines.push({ ...p, st: cur });
  }
  // the CURRENT term = the term most course lines belong to (e.g. Fall 2026);
  // lines offered in other terms are still registered courses and are imported the same way
  const tc = new Map();
  for (const l of lines) tc.set(l.term, (tc.get(l.term) || 0) + 1);
  const term = [...tc.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';

  const students = new Map();   // sid → registration
  const groups = new Map();     // CODE|SECTION|component → course record
  const common = (p) => /^(cc\b|general)/i.test(p);
  for (const l of lines) {
    let r = students.get(l.st.sid);
    if (!r) {
      r = { studentId: l.st.sid, name: l.st.name, program: l.st.program, department: l.st.department, status: l.st.status,
        courses: [], sections: {}, otherTerm: [], _intakes: new Map(), _all: new Map() };
      students.set(l.st.sid, r);
    }
    if (l.intake) {
      const m = common(l.prog) ? r._all : r._intakes;
      m.set(l.intake, (m.get(l.intake) || 0) + 1);
    }
    // EVERY registered course counts — also one whose class was offered in another term
    // (e.g. a Spring 2026 course still registered in the Fall 2026 list): it needs a paper too.
    if (!r.courses.includes(l.code)) r.courses.push(l.code);
    // a course listed twice keeps the section of the current term's line
    if (l.section && (l.term === term || !r.sections[l.code])) r.sections[l.code] = l.section;
    const component = /\(\s*lab\s*\)\s*$/i.test(l.name) ? 'Lab' : 'Lecture';
    const key = `${l.code}|${l.section}|${component}`;
    let g = groups.get(key);
    if (!g) { g = { code: l.code, section: l.section, component, names: new Map(), students: new Set(), batches: new Map() }; groups.set(key, g); }
    g.names.set(l.name, (g.names.get(l.name) || 0) + 1);
    g.students.add(l.st.sid);
    r._groupsHint = true;
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  // The batch on a course line is the CLASS's batch. A student repeating a course sits with a
  // junior batch, never an older one — so the student's own intake is the OLDEST batch among
  // the classes of their own program (common "CC-" / general classes only as a fallback).
  const TERM_ORDER = { Spring: 1, Summer: 2, Fall: 3, Winter: 4 };
  const termRank = (t) => { const m = String(t).match(/^(\w+)\s+(\d{4})$/); return m ? Number(m[2]) * 10 + (TERM_ORDER[m[1]] || 0) : Infinity; };
  const oldest = (m) => [...m.keys()].sort((a, b) => termRank(a) - termRank(b))[0] || '';
  const studentRegistrations = [];
  for (const r of students.values()) {
    const intake = oldest(r._intakes) || oldest(r._all);
    r.batch = [r.program, intake].filter(Boolean).join(' ');
    const { _intakes, _all, _groupsHint, ...keep } = r;
    studentRegistrations.push(keep);
  }
  const batchOf = new Map(studentRegistrations.map((r) => [r.studentId, r.batch]));
  const progOf = new Map(studentRegistrations.map((r) => [r.studentId, r.program]));
  const all = [...groups.values()];
  const lectureCodes = new Set(all.filter((g) => g.component === 'Lecture').map((g) => g.code));
  const courses = all.map((g) => {
    for (const sid of g.students) { const b = batchOf.get(sid); if (b) g.batches.set(b, (g.batches.get(b) || 0) + 1); }
    const name = top(g.names).replace(/\s*\(\s*lab\s*\)\s*$/i, g.component === 'Lab' ? ' (Lab)' : '').trim() || g.code;
    const programBatches = [...g.batches.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b);
    const programBatch = programBatches[0] || '';
    const program = progOf.get([...g.students][0]) || '';
    let department = ''; try { department = resolveDepartment(g.code, name, program) || ''; } catch { department = ''; }
    let level = 'UG'; try { level = isPostgradCode(g.code) ? 'PG' : 'UG'; } catch { level = 'UG'; }
    return {
      fullCode: `${g.code}-${g.section || 'X'}-${g.component}`, code: g.code, name, component: g.component, section: g.section,
      programBatch, programBatches, program, academicTerm: term, teacher: 'TBA', enrolled: g.students.size,
      creditHours: null, department, level, fromRegistrations: true,
      noExam: g.component === 'Lab' ? !lectureCodes.has(g.code) || NON_EXAM_RE.test(name) : NON_EXAM_RE.test(name),
      noTimetable: NON_CLASS_RE.test(name),
    };
  });
  const otherTerms = [...tc.entries()].filter(([t]) => t !== term).map(([t, n]) => ({ term: t, lines: n }));
  return { courses, teachers: [], studentRegistrations, regMeta: { term, otherTerms, inactive, unread, unreadEx } };
}

// ── ERP class-list parser (odoocms.class export) ────────────────────────────
// One row per class: "CS313-Fall 26-01-Section-A-lecture" | name | term | faculty |
// enrolled | "BSCS-Fall 24". Sections are taken EXACTLY as written (never invented):
// every class with the same code + letter + component is one Course row; its program
// batches are kept (programBatches) so students sit with the section of their batch.
// ── ERP class list with the student list of every class ─────────────────────
//   Code | Name | … | Program Batch | Primary Faculty | Enrolled Students | Student
//   "CS106-Fall 26-01-Section-B-lecture" …                               | "11595 - Ahmad Hussain"
//                                                                        | "11594 - Siraj Ud Din" …
// Sections exactly as the ERP writes them — nothing invented, nothing renumbered:
// every class of a course with the same section letter is ONE section (SS118 written
// three times as "Section-A" = section A, its students added up); different letters
// are never joined. A class and its lab share the section. Each student keeps the
// section they are listed in.
function parseClassRoster(rows, col) {
  const cCode = col.code; const cName = col.name; const cStu = col.student; const cEn = col['enrolled students'] || col.enrolled;
  const cPB = col['program batch']; const cFac = col['primary faculty']; const cTerm = col['academic term'];
  const cDept = col['program batch/department/center'] || col['department/center'] || col.department;
  const cProg = col['program batch/program'] || col['academic program'] || col.program;
  const strip = (v) => norm(v).replace(/\s*-\s*(?:GP-)?\d{1,3}\s*$/i, '').trim();
  // "…-01-Section-B-lecture" → B ; "…-04-B-lab" → B ; "…-Section B CE-lecture" → B ; "…-Section-Technology-lecture" → ''
  // "…-01-Section-B-lecture" → B ; "…-04-B-lab" → B ; "…-Section B CE-lecture" → B ;
  // "…-Section-Technology -lecture" → Technology (written as is) ; no section → ''
  const letterOf = (raw) => {
    const m = raw.match(/-\s*Section\s*-?\s*([^-]+?)\s*-\s*(?:lecture|lab)$/i);
    if (m) { const t = m[1].trim(); const L = t.match(/^([A-Za-z])(?:\s|$)/); return L ? L[1].toUpperCase() : t; }
    const n = raw.match(/-\s*([A-Za-z])\s*-\s*(?:lecture|lab)$/i);
    return n ? n[1].toUpperCase() : '';
  };
  const classKeyOf = (raw) => raw.replace(/\s*-\s*(lecture|lab)\s*$/i, '').replace(/\s+/g, ' ').trim().toUpperCase();
  const classes = new Map();   // raw class code → class
  let cur = null; let studentLines = 0; let joinedRows = 0; const teacherSeen = new Map();
  for (const row of rows) {
    const raw = norm(row[cCode]);
    if (raw) {
      const m = raw.match(/-\s*(lecture|lab)\s*$/i);
      if (!m) { cur = null; continue; }   // a "Fall 2026 (1086)" group heading
      const key = raw.replace(/\s+/g, ' ').toUpperCase();
      cur = classes.get(key);
      if (cur) joinedRows++;
      else {
        cur = { raw, code: extractCode(raw), component: /lab/i.test(m[1]) ? 'Lab' : 'Lecture', letter: letterOf(raw), classKey: classKeyOf(raw),
          name: norm(row[cName]).replace(/\s*\(\d+(?:\.\d+)?\)\s*$/, '').replace(/\s*\(\d\+\d\)\s*$/, '').trim(), term: norm(row[cTerm]),
          pbs: [], dept: strip(row[cDept]), prog: strip(row[cProg]), fac: null, facN: -1, facs: new Map(), erp: 0, students: new Map() };
        classes.set(key, cur);
      }
      const pb = norm(row[cPB]); const en = parseInt(row[cEn], 10) || 0;
      cur.erp += en;
      if (pb && !cur.pbs.includes(pb)) cur.pbs.push(pb);
      const fac = parseFaculty(row[cFac]);
      if (fac.name && fac.name !== 'TBA' && en > cur.facN) { cur.fac = fac; cur.facN = en; }
      // one class line per program batch — each line can name its own teacher
      if (fac.name && fac.name !== 'TBA') {
        cur.facs.set(fac.name, (cur.facs.get(fac.name) || 0) + Math.max(1, en));
        if (!teacherSeen.has(fac.name)) teacherSeen.set(fac.name, fac);
      }
      if (!cur.dept) cur.dept = strip(row[cDept]);
      if (!cur.prog) cur.prog = strip(row[cProg]);
    }
    const st = norm(row[cStu]);
    if (st && cur) {
      const sm = st.match(/^\s*([^\s].*?)\s*-\s*(.+)$/);
      const sid = (sm ? sm[1] : st).replace(/[.\s]+$/, '').trim();   // "11444." → 11444
      if (sid) { cur.students.set(sid, sm ? norm(sm[2]) : ''); studentLines++; }
    }
  }
  const all = [...classes.values()];

  // the section is the letter written in the class code (no renumbering)
  const labelOf = new Map();   // code|classKey → label
  for (const c of all) labelOf.set(`${c.code}|${c.classKey}`, c.letter);
  const perSec = new Map();
  for (const c of all) { const k = `${c.code}|${c.letter}|${c.component}`; if (!perSec.has(k)) perSec.set(k, new Set()); perSec.get(k).add(c.classKey); }
  const renumbered = [...perSec.values()].filter((x) => x.size > 1).reduce((n, x) => n + x.size, 0);

  const teacherMap = new Map();
  const lectureCodes = new Set(all.filter((c) => c.component === 'Lecture').map((c) => c.code));
  const courseRows = new Map();   // fullCode → course
  for (const c of all) {
    const section = labelOf.get(`${c.code}|${c.classKey}`) || '';
    const fullCode = `${c.code}-${section || 'X'}-${c.component}`;
    for (const f of [c.fac, ...[...c.facs.keys()].map((n) => teacherSeen.get(n))]) if (f && !teacherMap.has(f.name)) teacherMap.set(f.name, { name: f.name, email: f.email || '', facultyId: f.facultyId || '' });
    let g = courseRows.get(fullCode);
    if (!g) {
      g = { fullCode, code: c.code, name: c.name || c.code, component: c.component, section, programBatch: c.pbs[0] || '', programBatches: [],
        program: c.pbs[0] ? pbToProgram(c.pbs[0]) : '', academicTerm: c.term, teacher: c.fac ? c.fac.name : 'TBA', enrolled: 0, creditHours: null,
        erpClass: c.raw, _students: new Set(), _tv: new Map() };
      courseRows.set(fullCode, g);
    }
    for (const sid of c.students.keys()) g._students.add(sid);
    for (const pb of c.pbs) if (!g.programBatches.includes(pb)) g.programBatches.push(pb);
    if (!g.erpClass.split(' | ').includes(c.raw)) g.erpClass += ` | ${c.raw}`;
    // the section's teacher = the one teaching most of its students
    for (const [n, w] of c.facs) g._tv.set(n, (g._tv.get(n) || 0) + w);
    if (g._tv.size) {
      const ts = [...g._tv].sort((x, y) => y[1] - x[1]).map(([t]) => t);
      g.teacher = ts[0];                                   // the faculty portal's owner of the class
      g.sectionTeachers = ts.length > 1 ? ts.join(' / ') : '';
    }
    g.enrolled = g._students.size || Math.max(g.enrolled, c.erp);
  }
  const lectureNoExam = new Set([...courseRows.values()].filter((c) => c.component === 'Lecture' && NON_EXAM_RE.test(c.name)).map((c) => c.code));
  const courses = [...courseRows.values()].map(({ _students, _tv, ...c }) => {
    let department = ''; try { department = resolveDepartment(c.code, c.name, c.program) || ''; } catch { department = ''; }
    let level = 'UG'; try { level = isPostgradCode(c.code) ? 'PG' : 'UG'; } catch { level = 'UG'; }
    return { ...c, department, level,
      noExam: c.component === 'Lab' ? (!lectureCodes.has(c.code) || lectureNoExam.has(c.code)) : NON_EXAM_RE.test(c.name),
      noTimetable: NON_CLASS_RE.test(c.name) };
  });

  // students: every class they are listed in
  const termOf = (pb) => { const t = String(pb || '').replace(/\s+/g, ' ').trim().match(/((?:Fall|Spring|Summer|Winter|SP|FA|FL|SG|SU|SM|F|S)\s*\d{2,4})\s*$/i); return t ? termLabel(t[1]) : ''; };
  const TERM_ORDER = { Spring: 1, Summer: 2, Fall: 3, Winter: 4 };
  const rank = (t) => { const m = String(t).match(/^(\w+)\s+(\d{4})$/); return m ? Number(m[2]) * 10 + (TERM_ORDER[m[1]] || 0) : Infinity; };
  const common = (c) => /^(postgraduate|common)/i.test(c.prog) || c.pbs.every((pb) => /^\s*cc\b/i.test(pb));
  const stud = new Map();
  for (const c of all) {
    const label = labelOf.get(`${c.code}|${c.classKey}`) || '';
    for (const [sid, nm] of c.students) {
      if (!stud.has(sid)) stud.set(sid, { name: nm, cls: [] });
      const x = stud.get(sid); if (!x.name && nm) x.name = nm;
      x.cls.push({ c, label });
    }
  }
  let twoSections = 0; const twoEx = [];
  const studentRegistrations = [];
  for (const [sid, x] of stud) {
    const courses = []; const sections = {}; const lectureSec = {};
    for (const { c, label } of x.cls) {
      if (!courses.includes(c.code)) courses.push(c.code);
      if (!label) continue;
      if (c.component === 'Lecture') {
        if (lectureSec[c.code] && lectureSec[c.code] !== label) { twoSections++; if (twoEx.length < 3) twoEx.push(`${sid} ${c.code} ${lectureSec[c.code]}/${label}`); continue; }
        lectureSec[c.code] = label; sections[c.code] = label;
      } else if (!sections[c.code]) sections[c.code] = label;
    }
    for (const [k, v] of Object.entries(lectureSec)) sections[k] = v;   // the lecture's section wins over a lab's
    // own program = the program of most of the student's own (non-common) classes;
    // own intake = the OLDEST batch among those classes (a repeater joins junior batches, never older ones)
    const own = x.cls.filter(({ c }) => !common(c));
    const pool = own.length ? own : x.cls;
    const pc = new Map(); for (const { c } of pool) if (c.prog) pc.set(c.prog, (pc.get(c.prog) || 0) + 1);
    let program = [...pc.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const mine = pool.filter(({ c }) => !program || c.prog === program);
    const terms = mine.flatMap(({ c }) => c.pbs.filter((pb) => !/^\s*cc\b/i.test(pb)).map(termOf)).filter(Boolean);
    const intake = terms.sort((a, b) => rank(a) - rank(b))[0] || '';
    const dept = (mine.find(({ c }) => c.dept) || pool.find(({ c }) => c.dept) || { c: {} }).c.dept || '';
    if (/^postgraduate/i.test(program)) {
      const abbr = (mine.flatMap(({ c }) => c.pbs).find((pb) => !/^\s*cc\b/i.test(pb)) || '').replace(/\s*-\s*[^-]*$/, '').trim();
      program = abbr ? `${abbr} (Postgraduate)` : program;
    }
    studentRegistrations.push({ studentId: sid, name: x.name, program, department: dept, batch: [program, intake].filter(Boolean).join(' '), courses, sections });
  }
  return {
    courses, teachers: [...teacherMap.values()], studentRegistrations, classList: true,
    regMeta: { term: all[0]?.term || '', otherTerms: [], inactive: 0, unread: 0, unreadEx: [],
      roster: { classes: all.length, joinedRows, renumbered, studentLines, twoSections, twoEx } },
  };
}

function parseClassList(rows) {
  const col = {};
  for (const r of rows.slice(0, 50)) Object.keys(r).forEach((k) => { if (!col[k.toLowerCase().trim()]) col[k.toLowerCase().trim()] = k; });
  // ERP class list WITH the students of every class (one "Student" line per student
  // under the class line): every class stays its own section and every student keeps
  // exactly the section they are listed in.
  if (col.student && rows.some((r) => !filled(r[col.code]) && filled(r[col.student]))) return parseClassRoster(rows, col);
  const cEn = col['enrolled students'] || col['enrolled'];
  const groups = new Map();   // fullCode → merged row
  const teacherMap = new Map();
  // A class written WITHOUT a section letter next to lettered classes of the same course
  // (MG403 "…-01-CE-lecture" beside "…-02-Section-A-lecture") is its own section: it gets
  // the next free letter (→ B), so its students are never merged into section A.
  const tokOf = (raw) => { const t = raw.match(/-([^-]+)-(?:lecture|lab)$/i); return t ? t[1].toUpperCase() : ''; };
  const letterOf = (raw) => { const sm = raw.match(/-(?:Section-)?([A-Za-z])-(?:lecture|lab)$/i); return sm ? sm[1].toUpperCase() : ''; };
  const extraLetter = new Map();   // CODE|TOKEN → letter
  {
    const used = new Map(); const loose = new Map();
    for (const row of rows) {
      const raw = norm(row[col.code]);
      if (!/-(lecture|lab)$/i.test(raw)) continue;
      const code = extractCode(raw); const L = letterOf(raw);
      if (L) { if (!used.has(code)) used.set(code, new Set()); used.get(code).add(L); }
      else { if (!loose.has(code)) loose.set(code, new Set()); loose.get(code).add(tokOf(raw)); }
    }
    for (const [code, toks] of loose) {
      const u = used.get(code); if (!u || !u.size) continue;   // no lettered class → stays one section
      const taken = new Set(u);
      for (const tok of [...toks].sort()) {
        const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((x) => !taken.has(x));
        taken.add(L); extraLetter.set(`${code}|${tok}`, L);
      }
    }
  }
  for (const row of rows) {
    const raw = norm(row[col.code]);
    const m = raw.match(/-(lecture|lab)$/i);
    if (!m) continue;   // the "Fall 2026 (1066)" group header etc.
    const component = /lab/i.test(m[1]) ? 'Lab' : 'Lecture';
    const code = extractCode(raw);
    const section = letterOf(raw) || extraLetter.get(`${code}|${tokOf(raw)}`) || '';
    const name = norm(row[col.name]).replace(/\s*\(\d+(?:\.\d+)?\)\s*$/, '').replace(/\s*\(\d\+\d\)\s*$/, '').trim() || code;
    const enrolled = parseInt(row[cEn], 10) || 0;
    const pb = norm(row[col['program batch']]);
    const fac = parseFaculty(row[col['primary faculty']]);
    if (fac.name && fac.name !== 'TBA' && !teacherMap.has(fac.name)) teacherMap.set(fac.name, { name: fac.name, email: fac.email || '', facultyId: fac.facultyId || '' });
    const fullCode = `${code}-${section || 'X'}-${component}`;
    let g = groups.get(fullCode);
    if (!g) {
      g = { fullCode, code, name, component, section, programBatch: '', programBatches: [], program: '', academicTerm: norm(row[col['academic term']]) || '',
        teacher: 'TBA', enrolled: 0, creditHours: null, _best: -1, _bestT: -1 };
      groups.set(fullCode, g);
    }
    g.enrolled += enrolled;
    if (pb && enrolled > 0 && !g.programBatches.includes(pb)) g.programBatches.push(pb);
    if (enrolled > g._best) { g._best = enrolled; g.name = name; if (pb) { g.programBatch = pb; g.program = pbToProgram(pb); } }
    if (fac.name && fac.name !== 'TBA' && enrolled > g._bestT) { g._bestT = enrolled; g.teacher = fac.name; }
    if (fac.name && fac.name !== 'TBA') { g._tv = g._tv || new Map(); g._tv.set(fac.name, (g._tv.get(fac.name) || 0) + Math.max(1, enrolled)); }
  }
  const all = [...groups.values()];
  const lectureCodes = new Set(all.filter((c) => c.component === 'Lecture').map((c) => c.code));
  const lectureNoExam = new Set(all.filter((c) => c.component === 'Lecture' && NON_EXAM_RE.test(c.name)).map((c) => c.code));
  const courses = all.map((c) => {
    const { _best, _bestT, _tv, ...rest } = c;
    // one section letter taught by two or more teachers: all of them ("T1 / T2", most students first)
    if (_tv && _tv.size > 1) rest.sectionTeachers = [rest.teacher, ...[..._tv].sort((x, y) => y[1] - x[1]).map(([t]) => t).filter((t) => t !== rest.teacher)].join(' / ');
    let department = ''; try { department = resolveDepartment(c.code, c.name, c.program) || ''; } catch { department = ''; }
    let level = 'UG'; try { level = isPostgradCode(c.code) ? 'PG' : 'UG'; } catch { level = 'UG'; }
    return {
      ...rest, department, level,
      // a Lab row never removes its course's written paper; a LAB-ONLY course has none
      noExam: c.component === 'Lab' ? (!lectureCodes.has(c.code) || lectureNoExam.has(c.code)) : NON_EXAM_RE.test(c.name),
      noTimetable: NON_CLASS_RE.test(c.name),
    };
  });
  return { courses, teachers: Array.from(teacherMap.values()), studentRegistrations: [], classList: true };
}

// ── timetable parser (original) ─────────────────────────────────────────────
function parseTimetable(rows) {
  const teacherMap = new Map();
  const baseCourses = [];

  for (const row of rows) {
    const component = norm(row['Component']);
    if (!['Lecture', 'Lab'].includes(component)) continue;

    const rawCode = norm(row['Code']);
    const name = norm(row['Name']);
    if (!rawCode || !name) continue;
    // Keep FYP/thesis/project/internship — real offered courses; they are only
    // dropped at datesheet/timetable generation, not at import.

    const code = extractCode(rawCode);
    let section = norm(row['Class Section']).toUpperCase();
    if (!/^[A-J]$/.test(section)) {
      const m = rawCode.match(/-(?:Section-)?([A-J])-(?:lecture|lab)$/i);
      section = m ? m[1].toUpperCase() : '';
    }
    const enrolled = parseInt(row['Enrolled Students'], 10) || 0;
    if (enrolled <= 0) continue;

    const programBatch = norm(row['Program Batch']);
    const fac = parseFaculty(row['Primary Faculty']);
    const teacher = fac.name;
    if (teacher && teacher !== 'TBA') {
      if (!teacherMap.has(teacher)) {
        teacherMap.set(teacher, { name: teacher, email: fac.email || '', facultyId: fac.facultyId || '' });
      } else {
        const ex = teacherMap.get(teacher);
        if (!ex.email && fac.email) ex.email = fac.email;
        if (!ex.facultyId && fac.facultyId) ex.facultyId = fac.facultyId;
      }
    }
    let creditHours = parseFloat(row['Credit Hours']);
    if (Number.isNaN(creditHours)) creditHours = 3;

    baseCourses.push({
      code, name, component, section, programBatch,
      program: pbToProgram(programBatch),
      academicTerm: norm(row['Academic Term']) || 'Spring 2026',
      teacher, enrolled, creditHours,
    });
  }

  const finalCourses = [];
  for (const c of baseCourses) {
    if (c.enrolled > SECTION_LIMIT) {
      const n = Math.ceil(c.enrolled / SECTION_LIMIT);
      let rem = c.enrolled;
      const startIdx = /^[A-J]$/.test(c.section) ? SECTION_LETTERS.indexOf(c.section) : 0;
      for (let i = 0; i < n; i++) {
        const take = Math.min(SECTION_LIMIT, rem); rem -= take;
        const letter = SECTION_LETTERS[startIdx + i] || `S${startIdx + i + 1}`;
        finalCourses.push({
          ...c, section: letter, enrolled: take,
          fullCode: `${c.code}-${c.programBatch}-${c.component}-${letter}`.replace(/\s+/g, '_'),
          autoSectioned: n > 1,
        });
      }
    } else {
      finalCourses.push({
        ...c,
        fullCode: `${c.code}-${c.programBatch}-${c.component}-${c.section || 'X'}`.replace(/\s+/g, '_'),
      });
    }
  }

  const seen = new Set();
  const unique = [];
  for (const r of finalCourses) {
    if (seen.has(r.fullCode)) continue;
    seen.add(r.fullCode);
    unique.push(r);
  }
  return { courses: unique, teachers: Array.from(teacherMap.values()), studentRegistrations: [] };
}

// ── column aliases, header-row / sheet detection and the import report ────
// Each report shape lists the columns its parser uses. A header is matched to a
// column by its name, ignoring case, spaces, "_", ".", ":" and "#" — and by a few
// common alternative names (e.g. "Reg No" for Student ID). Matched columns are
// renamed to the standard name before parsing, so the parsers stay unchanged.
const canonH = (s) => String(s == null ? '' : s).replace(/^﻿/, '').toLowerCase()
  .replace(/[_.:#*]+/g, ' ').replace(/\s+/g, ' ').trim();

const SCHEMAS = {
  student: {
    label: 'Student-wise registration report',
    fields: [
      { key: 'Student ID', required: true,
        aliases: ['student id', 'studentid', 'student reg no', 'reg no', 'registration no', 'registration number', 'reg number', 'roll no', 'roll number', 'enrollment no', 'enrolment no', 'student no', 'student number', 'reg id'],
        impact: 'Students cannot be saved: per-student clash checks, admit cards, seating and the student portal will not work for this file. Courses are still imported.' },
      { key: 'Student Name', aliases: ['student name', 'name', 'full name', 'student full name'],
        impact: 'Students are saved without names — admit cards, seating plans and lists will show blank names.' },
      { key: 'Academic Program', aliases: ['academic program', 'academic programme', 'program', 'programme', 'degree', 'degree program', 'program name'],
        impact: "Each student's program is unknown — BS/MS split, department lists and the degree on admit cards will be blank or less accurate." },
      { key: 'Batch Intake', aliases: ['batch intake', 'batch', 'intake', 'session', 'admission batch'],
        impact: 'Batch is unknown — seating cannot keep same-batch students apart and sections cannot be matched by batch.' },
      { key: 'Courses with Names', required: true,
        aliases: ['courses with names', 'courses', 'registered courses', 'course list', 'courses registered', 'enrolled courses', 'subjects', 'course names'],
        impact: 'No courses can be read.' },
    ],
    known: ['s no', 'sr no', 'serial no', 'number of courses', 'no of courses', 'credit hours', 'total credit hours'],
  },
  // One row per student PER COURSE (many ERP / LMS exports look like this):
  // Student ID + Course Code on every row. Rows are grouped per student and read
  // exactly like the student-wise report.
  studentcourse: {
    label: 'Student-course list (one row per student per course)',
    fields: [
      { key: 'Student ID', required: true,
        aliases: ['student id', 'studentid', 'student reg no', 'reg no', 'registration no', 'registration number', 'reg number', 'roll no', 'roll number', 'enrollment no', 'enrolment no', 'student no', 'student number', 'reg id'],
        impact: 'Students cannot be read.' },
      { key: 'Course Code', required: true, aliases: ['course code', 'subject code', 'code', 'course', 'course id', 'class code'], impact: 'No courses can be read.' },
      { key: 'Course Title', aliases: ['course title', 'course name', 'subject name', 'subject', 'title', 'course description'], impact: 'Course names are taken from the course code.' },
      { key: 'Student Name', aliases: ['student name', 'full name', 'student full name', 'name'], impact: 'Students are saved without names.' },
      { key: 'Academic Program', aliases: ['academic program', 'academic programme', 'program', 'programme', 'degree', 'degree program', 'program name'], impact: "Each student's program is unknown." },
      { key: 'Batch Intake', aliases: ['batch intake', 'batch', 'intake', 'session', 'admission batch', 'program batch'], impact: 'Batch is unknown.' },
      { key: 'Credit Hours', aliases: ['credit hours', 'credit', 'credits', 'cr', 'credit hrs'], impact: 'Every course is taken as 3 credit hours.' },
    ],
    known: ['s no', 'sr no', 'section', 'semester', 'term', 'academic term'],
  },
  erpregs: {
    label: 'ERP student course list with sections (one row per registered course)',
    fields: [
      { key: 'Student ID', required: true, aliases: ['code', 'student id', 'reg no', 'registration no', 'registration number', 'roll no', 'student code'],
        impact: 'Students cannot be read.' },
      { key: 'Student Name', aliases: ['name', 'student name', 'full name'], impact: 'Students are saved without names.' },
      { key: 'Academic Program', aliases: ['academic program', 'academic programme', 'program', 'programme'], impact: "Each student's program is unknown." },
      { key: 'Department', aliases: ['department/center', 'department / center', 'department', 'center', 'centre'], impact: 'Departments are worked out from the program.' },
      { key: 'Student Status', aliases: ['student status', 'status'], impact: 'Every student is taken as enrolled.' },
      { key: 'Registered Courses', required: true, aliases: ['registered courses', 'registered course', 'courses'], impact: 'No courses can be read.' },
    ],
    known: ['s no', 'sr no'],
  },
  classlist: {
    label: 'ERP class list (one row per class)',
    fields: [
      { key: 'Code', required: true, aliases: ['code', 'class code'], impact: 'No classes can be read.' },
      { key: 'Name', aliases: ['name', 'course name', 'course title', 'title'], impact: 'Course names are taken from the course code.' },
      { key: 'Academic Term', aliases: ['academic term', 'term'], impact: 'Academic term is left blank.' },
      { key: 'Primary Faculty', required: true, aliases: ['primary faculty', 'faculty', 'teacher', 'instructor'], impact: 'Teachers are unknown (TBA) — no teacher clash checks and no invigilation conflict-of-interest checks.' },
      { key: 'Enrolled Students', aliases: ['enrolled students', 'enrolled', 'strength', 'students'], impact: 'Section sizes are 0 and the batches sitting in each section are unknown.' },
      { key: 'Program Batch', aliases: ['program batch', 'programme batch', 'batch'], impact: 'The batches of each section are taken from the student course list (import it too).' },
      { key: 'Student', aliases: ['students/student', 'students / student', 'student', 'students', 'enrolled student'],
        impact: 'No student list per class — students come from a separate student course list.' },
    ],
    known: ['s no', 'sr no', 'class section', 'program batch/department/center', 'program batch/program'],
  },
  coursewise: {
    label: 'Course-wise enrolment report',
    fields: [
      { key: 'Course Code', required: true, aliases: ['course code', 'code'], impact: 'No courses can be read.' },
      { key: 'Course Title', required: true, aliases: ['course title', 'title', 'course name', 'name'], impact: 'No courses can be read.' },
      { key: 'Credit Hours', aliases: ['credit hours', 'credit', 'credits', 'cr', 'credit hrs'], impact: 'Every course is taken as 3 credit hours.' },
      { key: 'Enrolled Students', aliases: ['enrolled students', 'enrolled', 'students', 'strength'], impact: 'Course sizes are 0.' },
      { key: 'Meta Details', aliases: ['meta details', 'meta', 'sections details', 'section details'], impact: 'Sections and teachers are unknown — each course becomes one section with teacher TBA.' },
    ],
    known: ['s no', 'sr no', 'sections'],
  },
  timetable: {
    label: 'Timetable dataset (one row per class component)',
    fields: [
      { key: 'Code', required: true, aliases: ['code', 'course code'], impact: 'No courses can be read.' },
      { key: 'Name', required: true, aliases: ['name', 'course name', 'course title', 'title'], impact: 'No courses can be read.' },
      { key: 'Component', required: true, aliases: ['component', 'class type'], impact: 'Rows cannot be told apart as Lecture or Lab — none are imported.' },
      { key: 'Class Section', aliases: ['class section', 'section'], impact: 'Sections are taken from the class code, or left blank.' },
      { key: 'Academic Term', aliases: ['academic term', 'term'], impact: 'Academic term is set to a default.' },
      { key: 'Primary Faculty', aliases: ['primary faculty', 'faculty', 'teacher', 'instructor'], impact: 'Teachers are unknown (TBA) — no teacher clash checks.' },
      { key: 'Enrolled Students', required: true, aliases: ['enrolled students', 'enrolled', 'strength', 'students'], impact: 'Rows without a student count are skipped — nothing is imported.' },
      { key: 'Program Batch', aliases: ['program batch', 'programme batch', 'batch'], impact: 'Programs and batches are unknown.' },
      { key: 'Credit Hours', aliases: ['credit hours', 'credit', 'credits', 'cr', 'credit hrs'], impact: 'Every course is taken as 3 credit hours.' },
    ],
    known: ['s no', 'sr no'],
  },
};
const ALL_ALIASES = [...new Set(Object.values(SCHEMAS).flatMap((s) => s.fields.flatMap((f) => f.aliases)))];

// does header `h` (canonical) match alias `a`? exact, or a multi-word alias inside it
const aliasHit = (h, a) => h === a || (a.includes(' ') && h.includes(a));

function mapColumns(schema, headers) {
  const map = {};            // field key → original header
  const used = new Set();
  for (const f of schema.fields) {
    // exact matches first, then "contains" matches; aliases in priority order
    let hit = null;
    for (const a of f.aliases) { hit = headers.find((h) => !used.has(h) && canonH(h) === a); if (hit) break; }
    if (!hit) for (const a of f.aliases) { hit = headers.find((h) => !used.has(h) && a.includes(' ') && canonH(h).includes(a)); if (hit) break; }
    if (hit) { map[f.key] = hit; used.add(hit); }
  }
  return { map, used };
}

// which report is this? (same order and rules as before, now alias-aware)
function detectShapeMapped(headers) {
  const ch = headers.map(canonH);
  const m = {};
  for (const [k, s] of Object.entries(SCHEMAS)) m[k] = mapColumns(s, headers).map;
  // ERP student course list: "Registered Courses" + the reg no in a "Code" column
  if (m.erpregs['Registered Courses'] && m.erpregs['Student ID'] && !m.student['Student ID'] && ch.includes('code')) return 'erpregs';
  if (m.student['Courses with Names']) return 'student';
  // Student ID + a course-code column on each row (and no class/teacher columns)
  if (m.studentcourse['Student ID'] && m.studentcourse['Course Code'] && !m.classlist['Primary Faculty']) {
    const cc = canonH(m.studentcourse['Course Code']);
    if (cc !== 'code' || ch.includes('student id') || ch.some((h) => h.includes('reg'))) return 'studentcourse';
  }
  // ERP class list / teacher allocation ("CS106-Fall 26-01-Section-B-lecture" + Primary Faculty);
  // Program Batch is optional (the teacher-allocation export has none)
  if (m.classlist.Code && m.classlist['Primary Faculty'] && !m.timetable.Component) return 'classlist';
  const literalCourse = ch.some((h) => h.includes('course code') || h.includes('course title'));
  if (literalCourse && (m.coursewise['Meta Details'] || m.coursewise['Enrolled Students'])) return 'coursewise';
  if (m.timetable.Component || (m.timetable.Code && m.timetable.Name && ch.includes('code') && ch.includes('name'))) return 'timetable';
  if (m.coursewise['Meta Details'] && (m.coursewise['Course Code'] || m.coursewise['Course Title'])) return 'coursewise';
  return 'unknown';
}

// the header row: the row (among the first 25) with the most recognised column names
function findHeaderRow(sheet) {
  const aoa = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });
  let best = -1, bestScore = 0;
  const n = Math.min(aoa.length, 25);
  for (let i = 0; i < n; i++) {
    const score = (aoa[i] || []).filter((c) => { const h = canonH(c); return h && ALL_ALIASES.some((a) => aliasHit(h, a)); }).length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return bestScore >= 2 ? best : 0;
}

// rows of one sheet, read from its header row (absolute sheet row index)
function readRows(sheet) {
  const rel = findHeaderRow(sheet);
  const aoa = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false, raw: true });
  if (!aoa.length) return { rows: [], headerRow: 0 };
  // translate "nth non-blank row" into the absolute sheet row of that header
  const range = xlsx.utils.decode_range(sheet['!ref'] || 'A1');
  let absRow = range.s.r;
  if (rel > 0) {
    let seen = -1;
    for (let r = range.s.r; r <= range.e.r; r++) {
      let blank = true;
      for (let c = range.s.c; c <= range.e.c; c++) { const cell = sheet[xlsx.utils.encode_cell({ r, c })]; if (cell && cell.v !== '' && cell.v != null) { blank = false; break; } }
      if (!blank) seen++;
      if (seen === rel) { absRow = r; break; }
    }
  }
  const opts = { defval: '' };
  if (absRow > range.s.r) opts.range = absRow;
  return { rows: xlsx.utils.sheet_to_json(sheet, opts), headerRow: absRow };
}

const filled = (v) => !(v == null || String(v).trim() === '');
const rowNo = (r) => (r && typeof r.__rowNum__ === 'number' ? r.__rowNum__ + 1 : null);

// rename matched columns to the standard names (keeps the Excel row number)
function canonicalRows(rows, map) {
  const back = Object.fromEntries(Object.entries(map).map(([k, h]) => [h, k]));
  const stdLower = new Set(Object.keys(map).map((k) => k.toLowerCase()));
  return rows.map((r) => {
    const o = {};
    for (const [k, v] of Object.entries(r)) {
      if (back[k]) o[back[k]] = v;
      else if (!stdLower.has(String(k).toLowerCase().trim()) && !o[k]) o[k] = v;
    }
    Object.defineProperty(o, '__rowNum__', { value: r.__rowNum__, enumerable: false });
    return o;
  });
}

function addSkip(list, reason, r) {
  let s = list.find((x) => x.reason === reason);
  if (!s) { s = { reason, count: 0, rows: [] }; list.push(s); }
  s.count++;
  const n = rowNo(r);
  if (n && s.rows.length < 8) s.rows.push(n);
}

// row-level checks, mirroring what each parser keeps or drops
function checkRows(shape, rows) {
  const skipped = []; const notes = [];
  let used = 0;
  if (shape === 'student') {
    const seen = new Map(); let badEntries = 0; const badEx = [];
    for (const r of rows) {
      const entries = splitCourses(r['Courses with Names']);
      if (!entries.length) { addSkip(skipped, 'No courses listed in the row', r); continue; }
      used++;
      for (const e of entries) {
        const p = parseCourseEntry(e);
        if (!p || !/^[A-Z]{2,6}-?\d{3,4}/.test(p.code)) { badEntries++; if (badEx.length < 3) badEx.push(String(e).slice(0, 40)); }
      }
      const sid = norm(r['Student ID']);
      if (!sid) addSkip(notes, 'Courses read, but the student was not saved (no Student ID)', r);
      else seen.set(sid, (seen.get(sid) || 0) + 1);
      if (r['Student Name'] !== undefined && !filled(r['Student Name']) && sid) addSkip(notes, 'Student Name is empty', r);
      if (r['Academic Program'] !== undefined && !filled(r['Academic Program']) && sid) addSkip(notes, 'Academic Program is empty', r);
      if (r['Batch Intake'] !== undefined && !filled(r['Batch Intake']) && sid) addSkip(notes, 'Batch Intake is empty', r);
    }
    if (badEntries) notes.push({ reason: `Course entries that could not be read as "CODE - Name - Credit" (e.g. ${badEx.map((x) => `"${x}"`).join(', ')})`, count: badEntries, rows: [] });
    const dup = [...seen.values()].filter((c) => c > 1).length;
    if (dup) notes.push({ reason: 'Students listed in more than one row (their courses were merged)', count: dup, rows: [] });
  } else if (shape === 'erpregs') {
    let cur = '';
    for (const r of rows) {
      if (filled(r['Student ID'])) cur = norm(r['Student ID']);
      const cell = norm(r['Registered Courses']);
      if (!cell) { if (filled(r['Student ID'])) addSkip(notes, 'Student with no registered course', r); continue; }
      if (!cur) { addSkip(skipped, 'Course line before any student', r); continue; }
      if (!parseRegLine(cell)) { addSkip(skipped, 'Course line could not be read', r); continue; }
      used++;
    }
  } else if (shape === 'studentcourse') {
    for (const r of rows) {
      if (!norm(r['Student ID'])) { addSkip(skipped, 'No Student ID', r); continue; }
      if (!/^[A-Z]{2,6}-?\d{3,4}/.test(extractCode(r['Course Code']))) { addSkip(skipped, 'Course Code cannot be read', r); continue; }
      used++;
    }
  } else if (shape === 'classlist') {
    for (const r of rows) {
      const raw = norm(r.Code);
      if (!/-(lecture|lab)$/i.test(raw)) {
        if (!raw && norm(r.Student)) { used++; continue; }   // a student line under its class
        addSkip(skipped, 'Not a class row (heading / group total)', r); continue;
      }
      used++;
      const fac = norm(r['Primary Faculty']);
      if (!fac || /^tba$/i.test(fac)) addSkip(notes, 'Class without a teacher (TBA)', r);
      if (r['Enrolled Students'] !== undefined && !(parseInt(r['Enrolled Students'], 10) > 0)) addSkip(notes, 'Class with 0 students', r);
    }
  } else if (shape === 'coursewise') {
    for (const r of rows) {
      const code = norm(r['Course Code']); const name = norm(r['Course Title']);
      if (!code || !name || /course\s*code/i.test(code)) { addSkip(skipped, 'Course Code or Course Title is empty', r); continue; }
      used++;
      if (r['Meta Details'] !== undefined && !filled(r['Meta Details'])) addSkip(notes, 'No section / teacher details (one section, teacher TBA)', r);
    }
  } else if (shape === 'timetable') {
    for (const r of rows) {
      const comp = norm(r.Component);
      if (!['Lecture', 'Lab'].includes(comp)) { addSkip(skipped, 'Component is not "Lecture" or "Lab"', r); continue; }
      if (!norm(r.Code) || !norm(r.Name)) { addSkip(skipped, 'Code or Name is empty', r); continue; }
      if (!(parseInt(r['Enrolled Students'], 10) > 0)) { addSkip(skipped, 'Enrolled Students is 0 or empty', r); continue; }
      used++;
      if (r['Primary Faculty'] !== undefined && !filled(r['Primary Faculty'])) addSkip(notes, 'No teacher (TBA)', r);
    }
  }
  return { used, skipped, notes };
}

function buildReport({ sheetName, sheetNames, headerRow, shape, headers, map, rows, result }) {
  const schema = SCHEMAS[shape];
  const found = []; const missing = [];
  for (const f of schema.fields) {
    const col = map[f.key];
    if (col) {
      const n = rows.filter((r) => filled(r[f.key])).length;
      found.push({ field: f.key, column: col, renamed: canonH(col) !== canonH(f.key), required: !!f.required, filledRows: n, emptyRows: rows.length - n });
    } else {
      missing.push({ field: f.key, required: !!f.required, impact: f.impact });
    }
  }
  const usedHeaders = new Set(Object.values(map));
  const known = new Set(schema.known || []);
  const ignored = headers.filter((h) => !usedHeaders.has(h) && filled(h) && !/^__empty/i.test(h) && !known.has(canonH(h)));
  const chk = checkRows(shape, rows);
  const c = result.courses || []; const regs = result.studentRegistrations || [];
  const uniq = (a) => new Set(a.filter(Boolean)).size;
  const data = {
    courses: uniq(c.map((x) => x.code)),
    courseRecords: c.length,
    sections: c.filter((x) => x.section).length,
    teachers: (result.teachers || []).length,
    students: regs.length,
    programs: uniq(regs.length ? regs.map((r) => r.program) : c.map((x) => x.program)),
    batches: uniq(regs.length ? regs.map((r) => r.batch) : c.flatMap((x) => x.programBatches || [x.programBatch])),
    labs: c.filter((x) => x.component === 'Lab').length,
    noExam: c.filter((x) => x.noExam).length,
    noTimetable: c.filter((x) => x.noTimetable).length,
  };
  const warnings = [];
  if (result.regMeta) {
    const rm = result.regMeta;
    data.term = rm.term;
    data.sectionsTagged = regs.reduce((n, r) => n + Object.keys(r.sections || {}).length, 0);
    for (const o of rm.otherTerms) {
      chk.notes.push({ reason: `${o.lines} course line(s) were offered in ${o.term} (not ${rm.term}) — imported as registered courses like the rest`, count: o.lines, rows: [] });
    }
    if (rm.inactive) chk.notes.push({ reason: 'Students whose status is not enrolled (skipped)', count: rm.inactive, rows: [] });
    if (rm.unread) chk.notes.push({ reason: `Course lines that could not be read (e.g. ${rm.unreadEx.map((x) => `"${x}"`).join(', ')})`, count: rm.unread, rows: [] });
    if (rm.roster) {
      const ro = rm.roster;
      data.studentLines = ro.studentLines;
      chk.notes.push({ reason: `Student lines read from the class lists (every student keeps the section they are listed in)`, count: ro.studentLines, rows: [] });
      if (ro.renumbered) chk.notes.push({ reason: 'Classes written more than once with the same section letter (e.g. SS118 Section-A three times) — counted as one section, students added up', count: ro.renumbered, rows: [] });
      if (ro.joinedRows) chk.notes.push({ reason: 'Class lines repeated for another program batch — read as the same class', count: ro.joinedRows, rows: [] });
      if (ro.twoSections) chk.notes.push({ reason: `Students listed in two sections of one course — the first is used (e.g. ${ro.twoEx.join(', ')})`, count: ro.twoSections, rows: [] });
    }
  }
  for (const m of missing) if (m.required) warnings.push(`Required column "${m.field}" is missing: ${m.impact}`);
  for (const f of found) if (f.required && f.filledRows === 0) warnings.push(`Column "${f.column}" is present but empty in every row.`);
  return {
    sheet: sheetName, sheets: sheetNames, headerRow: headerRow + 1, shape, shapeLabel: schema.label,
    columns: { found, missing, ignored },
    rows: { total: rows.length, used: chk.used, skipped: chk.skipped, notes: chk.notes },
    data, warnings,
  };
}

// ── entry point ─────────────────────────────────────────────────────────────
function parseDataset(xlsxPath) {
  if (!fs.existsSync(xlsxPath)) {
    throw new Error(`Dataset not found at ${xlsxPath}`);
  }
  // cellStyles:true so we can read the YELLOW highlight (courses to drop from the
  // datesheet). Works for .xlsx, .xls and .csv.
  const wb = xlsx.readFile(xlsxPath, { cellStyles: true });
  // Use the first sheet whose columns are recognised (title rows above the header
  // are allowed); fall back to the first sheet that has data.
  const tried = [];
  let pick = null;
  for (const nm of wb.SheetNames) {
    const sh = wb.Sheets[nm];
    if (!sh || !sh['!ref']) continue;
    const { rows, headerRow } = readRows(sh);
    if (!rows.length) continue;
    const headers = Object.keys(rows[0]);
    let shape = detectShapeMapped(headers);
    if (shape === 'student') {
      const cm = mapColumns(SCHEMAS.erpregs, headers).map;
      const col = cm['Registered Courses'];
      const first = col ? rows.map((r) => r[col]).find((v) => filled(v)) : null;
      if (first && looksLikeRegLine(first) && cm['Student ID']) shape = 'erpregs';
    }
    tried.push({ sheet: nm, headerRow: headerRow + 1, columns: headers.filter((h) => !/^__empty/i.test(h)) });
    if (shape !== 'unknown') { pick = { nm, sheet: sh, rows, headerRow, headers, shape }; break; }
  }
  if (!pick) {
    if (!tried.length) throw new Error('The dataset is empty.');
    const err = new Error(
      'Unrecognised columns. Expected Code / Name / Registered Courses (ERP student course list), ' +
      'a "Courses with Names" column (student ' +
      'registration export), Student ID + Course Code on every row (student-course list), ' +
      'Code/Name/Component columns (timetable format), ' +
      'Code/Primary Faculty/Program Batch (ERP class list), or ' +
      'Course Code / Course Title / Meta Details columns (course-wise enrolment report).'
    );
    err.report = { shape: 'unknown', sheets: wb.SheetNames, tried };
    throw err;
  }

  const { nm, sheet, headerRow, headers, shape } = pick;
  const { map } = mapColumns(SCHEMAS[shape], headers);
  const rows = canonicalRows(pick.rows, map);

  let result;
  if (shape === 'studentcourse') {
    // group the per-course rows per student → the student-wise report's shape
    const by = new Map();
    for (const r of rows) {
      const sid = norm(r['Student ID']); const code = extractCode(r['Course Code']);
      if (!sid || !/^[A-Z]{2,6}-?\d{3,4}/.test(code)) continue;
      if (!by.has(sid)) by.set(sid, { 'Student ID': sid, 'Student Name': '', 'Academic Program': '', 'Batch Intake': '', _c: new Map() });
      const o = by.get(sid);
      for (const k of ['Student Name', 'Academic Program', 'Batch Intake']) if (!o[k] && filled(r[k])) o[k] = norm(r[k]);
      const cr = parseFloat(r['Credit Hours']);
      const nm = norm(r['Course Title']).replace(/,/g, ' ') || code;
      if (!o._c.has(code)) o._c.set(code, `${code} - ${nm} - ${Number.isNaN(cr) ? '3.0' : cr.toFixed(1)}`);
    }
    const grouped = [...by.values()].map(({ _c, ...o }) => ({ ...o, 'Courses with Names': [..._c.values()].join(', ') }));
    result = parseStudentWise(grouped);
  } else if (shape === 'erpregs') result = parseErpRegistrations(rows);
  else if (shape === 'student') result = parseStudentWise(rows);
  else if (shape === 'classlist') result = parseClassList(rows);
  else if (shape === 'timetable') result = parseTimetable(rows);
  else {
    // coursewise: collect codes whose cell fill is yellow (→ removed from the datesheet)
    const yellow = new Set();
    try {
      const range = xlsx.utils.decode_range(sheet['!ref']);
      const codeHeader = canonH(map['Course Code'] || 'course code');
      let codeCol = -1;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet[xlsx.utils.encode_cell({ r: headerRow, c })];
        if (cell && canonH(cell.v) === codeHeader) { codeCol = c; break; }
      }
      if (codeCol >= 0) {
        for (let r = headerRow + 1; r <= range.e.r; r++) {
          const cell = sheet[xlsx.utils.encode_cell({ r, c: codeCol })];
          if (!cell || cell.v == null || cell.v === '') continue;
          const rgb = cell.s && cell.s.fgColor && cell.s.fgColor.rgb;
          if (rgb && /^F{2}F{2}0{2}$/i.test(String(rgb))) {   // FFFF00 yellow
            yellow.add(extractCode(String(cell.v)));
            yellow.add(String(cell.v).trim().toUpperCase());
          }
        }
      }
    } catch { /* styles unavailable → fall back to keyword-only exclusion */ }
    result = parseCourseWise(rows, yellow);
  }
  // what was read, what is missing — shown to the Exam Cell after every import
  try {
    result.report = buildReport({ sheetName: nm, sheetNames: wb.SheetNames, headerRow, shape, headers, map, rows, result });
  } catch (e) { result.report = { shape, error: e.message }; }
  return result;
}

module.exports = { parseDataset, parseStudentWise, parseTimetable, parseClassList, parseErpRegistrations, parseRegLine, SECTION_LIMIT, SCHEMAS };
