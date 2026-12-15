/**
 * enrollment.js — course enrollment straight from the students' registrations.
 *
 * Course.enrolled (shown on Courses, Timetable views, the dashboard) is the number of
 * students registered in that course code. A code with several section rows keeps the
 * report's split between its sections, scaled to the new total (largest-remainder
 * rounding, so the sections always add up exactly); if every section had 0 they share evenly.
 *
 * When the registrations carry each student's SECTION (ERP student course list), a lettered
 * section row gets exactly its own students; only students without a known section are
 * shared out as before. A section row with no batches yet (teacher-allocation export) gets
 * the batches of its own students, so seating can keep each batch with its section.
 *
 *   recomputeEnrollment()             → every course, from all registrations ("fresh")
 *   recomputeEnrollment(['CS114',…])  → only those codes (after one student's change)
 */
const Course = require('../models/Course');
const StudentRegistration = require('../models/StudentRegistration');

const up = (s) => String(s || '').trim().toUpperCase();

function split(total, weights) {
  const n = weights.length;
  if (!n) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  const w = sum > 0 ? weights : weights.map(() => 1);
  const ws = sum > 0 ? sum : n;
  const raw = w.map((x) => (total * x) / ws);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < order.length && left > 0; k++, left--) out[order[k][1]]++;
  return out;
}

async function recomputeEnrollment(codes = null) {
  const only = codes ? new Set(codes.map(up).filter(Boolean)) : null;
  if (only && !only.size) return { courses: 0, changed: 0 };
  const q = only ? { courses: { $in: [...only, ...[...only].map((c) => c.toLowerCase())] } } : { studentId: { $ne: '' } };
  const regs = await StudentRegistration.find(q).select('studentId courses sections batch').lean();
  const count = new Map();
  const bySec = new Map();     // CODE → Map(letter → [students])
  for (const r of regs) {
    const secs = r.sections || {};
    const secUp = {};
    for (const [k, v] of Object.entries(secs)) secUp[up(k)] = up(v);
    for (const c of new Set((r.courses || []).map(up))) {
      if (only && !only.has(c)) continue;
      if (!count.has(c)) count.set(c, new Set());
      count.get(c).add(String(r.studentId));
      const L = secUp[c];
      if (L) {
        if (!bySec.has(c)) bySec.set(c, new Map());
        const m = bySec.get(c);
        if (!m.has(L)) m.set(L, []);
        m.get(L).push(r);
      }
    }
  }
  const rows = await Course.find(only ? { code: { $in: [...only] } } : {}).select('_id code component section enrolled active programBatches').lean();
  // one group per code + component (Lecture rows and Lab rows each carry the class size)
  const groups = new Map();
  for (const c of rows) {
    const k = `${up(c.code)}|${c.component || 'Lecture'}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const ops = [];
  let changed = 0;
  for (const [k, list] of groups) {
    const code = k.split('|')[0];
    const total = (count.get(code) || new Set()).size;
    const act = list.filter((c) => c.active !== false);
    const target = act.length ? act : list;
    const secMap = bySec.get(code);
    // exact per-section counts when the students' sections are known and match the rows
    if (secMap && target.some((c) => secMap.has(up(c.section)))) {
      const exact = target.map((c) => (secMap.get(up(c.section)) || []).length);
      const known = new Set(target.flatMap((c) => (secMap.get(up(c.section)) || []).map((r) => String(r.studentId))));
      const rest = Math.max(0, total - known.size);           // students with no (matching) section
      const extra = rest ? split(rest, exact.map((n) => n || 0)) : target.map(() => 0);
      target.forEach((c, i) => {
        const n = exact[i] + extra[i];
        const set = {};
        if ((Number(c.enrolled) || 0) !== n) set.enrolled = n;
        // the section's batches, from its own students (only when the class has none yet)
        if (!(c.programBatches && c.programBatches.length)) {
          const bc = new Map();
          for (const r of secMap.get(up(c.section)) || []) if (r.batch) bc.set(r.batch, (bc.get(r.batch) || 0) + 1);
          const pbs = [...bc.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b);
          if (pbs.length) { set.programBatches = pbs; set.programBatch = pbs[0]; }
        }
        if (Object.keys(set).length) { changed++; ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: set } } }); }
      });
      for (const c of list) {
        if (!target.includes(c) && Number(c.enrolled)) { changed++; ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: { enrolled: 0 } } } }); }
      }
      continue;
    }
    const parts = split(total, target.map((c) => Math.max(0, Number(c.enrolled) || 0)));
    target.forEach((c, i) => {
      if ((Number(c.enrolled) || 0) !== parts[i]) {
        changed++;
        ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: { enrolled: parts[i] } } } });
      }
    });
    for (const c of list) {
      if (!target.includes(c) && Number(c.enrolled)) { changed++; ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: { enrolled: 0 } } } }); }
    }
  }
  if (ops.length) await Course.bulkWrite(ops, { ordered: false });
  return { courses: groups.size, changed, students: regs.length };
}

module.exports = { recomputeEnrollment, split };
