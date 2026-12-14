/**
 * The MAIN Controller of Examinations account (examination@abasynisb.edu.pk by default,
 * MAIN_CONTROLLER_EMAIL overrides). It is the master Exam Cell login: it creates the
 * Exam Cell staff accounts (Deputy Controller Examination etc.) and resolves issues,
 * but it does NOT use messaging — the staff accounts talk to faculty and students.
 */
const MAIN = String(process.env.MAIN_CONTROLLER_EMAIL || 'examination@abasynisb.edu.pk').trim().toLowerCase();
const isMainAccount = (u) => !!u && String(u.username || '').trim().toLowerCase() === MAIN;
module.exports = { MAIN_CONTROLLER_EMAIL: MAIN, isMainAccount };
