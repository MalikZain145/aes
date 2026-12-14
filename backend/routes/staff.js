/**
 * Exam Cell staff accounts (Deputy Controller Examination, Assistant Controller …).
 * They have the same Exam Cell rights as the main Controller account; the MAIN account
 * (examination@abasynisb.edu.pk) creates and deactivates them. Each new account gets a
 * temporary password and a branded welcome email, and must set its own password at
 * the first sign-in.
 *   GET    /api/staff                      → { isMain, main, items }
 *   POST   /api/staff                      { name, email, designation, sendWelcome }   (main only)
 *   PATCH  /api/staff/:id                  { name, designation, active }                (main only)
 *   POST   /api/staff/:id/welcome          new temporary password + welcome email        (main only)
 */
const router = require('express').Router();
const crypto = require('crypto');
const requireAuth = require('../middleware/auth');
const { requireRole, forgetUser } = require('../middleware/auth');
const User = require('../models/User');
const { isMainAccount, MAIN_CONTROLLER_EMAIL } = require('../utils/mainAccount');
const { sendWelcome } = require('../utils/welcomeEmail');
const { isConfigured } = require('../utils/mailer');
const { logActivity } = require('../utils/logger');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function tempPassword() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(12);
  let s = '';
  for (let i = 0; i < 12; i += 1) s += A[b[i] % A.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
function loginUrl(req) {
  const base = (process.env.PUBLIC_BASE_URL || req.get('origin') || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  return `${base}/admin`;
}
const pub = (u) => ({
  id: String(u._id), name: u.name || '', email: u.email || u.username, username: u.username,
  designation: u.designation || '', active: u.active !== false, mustChangePassword: !!u.mustChangePassword,
  lastLogin: u.lastLogin || null, createdAt: u.createdAt, main: isMainAccount(u),
});

router.use(requireAuth, requireRole('admin'));

async function me(req) { return User.findById(req.user.id).select('username name').lean(); }
async function mainOnly(req, res, next) {
  if (isMainAccount(await me(req))) return next();
  return res.status(403).json({ error: `Only the main Controller account (${MAIN_CONTROLLER_EMAIL}) can manage Exam Cell accounts.` });
}

router.get('/', wrap(async (req, res) => {
  const list = await User.find({ role: 'admin' }).sort({ createdAt: 1 }).lean();
  res.json({ isMain: isMainAccount(await me(req)), main: MAIN_CONTROLLER_EMAIL, smtp: isConfigured(), items: list.map(pub) });
}));

router.post('/', mainOnly, wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const email = String(req.body?.email || '').trim().toLowerCase();
  const designation = String(req.body?.designation || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Enter the name.' });
  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Enter a valid email address — it is also the username.' });
  if (!designation) return res.status(400).json({ error: 'Enter the designation (e.g. Deputy Controller Examination).' });
  if (await User.exists({ username: email })) return res.status(409).json({ error: 'An account with this email already exists.' });
  const pw = tempPassword();
  const u = new User({ role: 'admin', username: email, email, name, designation, mustChangePassword: true });
  await u.setPassword(pw);
  await u.save();
  const by = (await me(req)).name || 'Controller of Examinations';
  await logActivity('staff.create', `Exam Cell account created for ${name} (${designation}) — ${email} by ${by}`, 'info');
  let mail = null;
  if (req.body?.sendWelcome !== false) {
    mail = await sendWelcome({ name, role: 'admin', designation, username: email, email, tempPassword: pw, loginUrl: loginUrl(req) });
  }
  // the temporary password is shown ONCE to the main account (for when email is not set up yet)
  res.json({ ok: true, item: pub(u.toObject()), tempPassword: pw, email: mail ? { sent: !!mail.ok && !mail.devMode, devMode: !!mail.devMode, error: mail.error || null } : null });
}));

router.patch('/:id', mainOnly, wrap(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u || u.role !== 'admin') return res.status(404).json({ error: 'Account not found.' });
  if (isMainAccount(u)) return res.status(400).json({ error: 'The main Controller account cannot be changed here.' });
  if (req.body?.name !== undefined) u.name = String(req.body.name).trim().slice(0, 80) || u.name;
  if (req.body?.designation !== undefined) u.designation = String(req.body.designation).trim().slice(0, 80);
  if (req.body?.active !== undefined) {
    u.active = !!req.body.active;
    if (!u.active) u.tokenVersion = (u.tokenVersion || 0) + 1;   // signed out everywhere at once
  }
  await u.save();
  forgetUser(u._id);
  await logActivity('staff.update', `Exam Cell account ${u.email || u.username}: ${u.active ? 'active' : 'deactivated'}${u.designation ? ` · ${u.designation}` : ''}`, 'info');
  res.json({ ok: true, item: pub(u.toObject()) });
}));

router.post('/:id/welcome', mainOnly, wrap(async (req, res) => {
  const u = await User.findById(req.params.id);
  if (!u || u.role !== 'admin' || isMainAccount(u)) return res.status(404).json({ error: 'Account not found.' });
  const pw = tempPassword();
  await u.setPassword(pw);
  u.mustChangePassword = true;
  u.tokenVersion = (u.tokenVersion || 0) + 1;
  await u.save();
  forgetUser(u._id);
  const mail = await sendWelcome({ name: u.name, role: 'admin', designation: u.designation, username: u.username, email: u.email || u.username, tempPassword: pw, loginUrl: loginUrl(req) });
  await logActivity('staff.welcome', `Welcome email re-sent to ${u.email || u.username} (new temporary password)`, 'info');
  res.json({ ok: true, tempPassword: pw, email: { sent: !!mail.ok && !mail.devMode, devMode: !!mail.devMode, error: mail.error || null } });
}));

// POST /api/staff/test-email { to } — check the email setup (main account only)
router.post('/test-email', mainOnly, wrap(async (req, res) => {
  const to = String(req.body?.to || '').trim().toLowerCase();
  if (!EMAIL.test(to)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const { verifyConnection } = require('../utils/mailer');
  const check = await verifyConnection();
  const mail = await sendWelcome({ name: 'Test', role: 'admin', designation: 'Email test', username: to, email: to, tempPassword: '', loginUrl: loginUrl(req) });
  res.json({ ok: !!mail.ok && !mail.devMode, devMode: !!mail.devMode, error: mail.error || null, connection: check, setup: require('../utils/mailer').mailSetup() });
}));

module.exports = router;
