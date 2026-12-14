/**
 * courseMerge.js — who owns which field when a file is imported.
 *
 *   Student registrations  ← the ERP student report: a student in the file is
 *                            replaced by the file; students not in it are kept.
 *   Course rows            ← the ERP class list / dataset: new rows are added.
 *   Course TEACHER         ← filled from a file ONLY when the course has none
 *                            (empty / TBA). A teacher already on the course stays,
 *                            and a teacher set by hand (teacherLocked) never changes.
 *
 * So re-importing a newer ERP file can never wipe the teacher who teaches a course.
 * Every importer (Data Import page, ERP class-list import, one-time tasks) uses
 * these rules, so they all behave the same.
 */
const NO_TEACHER = /^(|tba|t\.b\.a\.?|—|–|-|n\/?a|none|no teacher|not assigned|to be announced)$/i;

/** A real teacher name (not blank / TBA / a dash). */
function isRealTeacher(t) {
  return !NO_TEACHER.test(String(t == null ? '' : t).trim());
}

/**
 * Decide the teacher of an EXISTING course when a file brings `incoming`.
 * Returns { teacher, action } — action is one of
 *   'fill'     course had none, the file has one → take the file's
 *   'locked'   set by hand → kept, whatever the file says
 *   'kept'     course already has a teacher → kept (file differs: reported)
 *   'same'     nothing to change
 */
function mergeTeacher(existing, incoming) {
  const cur = String((existing && existing.teacher) || '').trim();
  const inc = String(incoming == null ? '' : incoming).trim();
  if (existing && existing.teacherLocked && isRealTeacher(cur)) {
    return { teacher: cur || 'TBA', action: isRealTeacher(inc) && inc !== cur ? 'locked' : 'same' };
  }
  if (!isRealTeacher(cur)) {
    if (isRealTeacher(inc)) return { teacher: inc, action: 'fill' };
    return { teacher: cur || 'TBA', action: 'same' };
  }
  if (isRealTeacher(inc) && inc.toLowerCase() !== cur.toLowerCase()) return { teacher: cur, action: 'kept' };
  return { teacher: cur, action: 'same' };
}

/** Collect a preview line for the report (capped lists). */
function note(list, item, cap = 300) { if (list.length < cap) list.push(item); }

module.exports = { isRealTeacher, mergeTeacher, note };
