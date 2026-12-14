/**
 * Exam Office seating rules — "keep apart" groups.
 * Students in one group are never seated in the same room of a sitting (admit cards
 * and the one-click exam engine). Only the Exam Cell (admin) can see or change it;
 * every change is logged.
 *   GET    /api/seating-rules            → { groups: [...] }
 *   POST   /api/seating-rules            { students: ['7828', ...], reason }
 *   DELETE /api/seating-rules/:id
 */
const router = require('express').Router();
const crypto = require('crypto');
const requireAuth = require('../middleware/auth');
const { requireRole } = require('../middleware/auth');
const Setting = require('../models/Setting');
const StudentRegistration = require('../models/StudentRegistration');
const User = require('../models/User');
const { logActivity } = require('../utils/logger');

const KEY = 'seating_keep_apart';
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function load() {
  const s = await Setting.findOne({ key: KEY }).lean();
  return Array.isArray(s && s.value) ? s.value : [];
}
async function save(groups) {
  await Setting.updateOne({ key: KEY }, { $set: { value: groups } }, { upsert: true });
}

/** the keep-apart groups as plain lists of registration numbers (for the seating engine) */
async function keepApartGroups() {
  return (await load()).map((g) => (g.students || []).map(String)).filter((g) => g.length >= 2);
}

router.use(requireAuth, requireRole('admin'));

router.get('/', wrap(async (_req, res) => {
  const groups = await load();
  const ids = [...new Set(groups.flatMap((g) => g.students || []))];
  const regs = await StudentRegistration.find({ studentId: { $in: ids } }).select('studentId name program batch').lean();
  const info = Object.fromEntries(regs.map((r) => [String(r.studentId), r]));
  res.json({
    groups: groups.map((g) => ({
      ...g,
      members: (g.students || []).map((sid) => ({ sid, name: info[sid]?.name || '', program: info[sid]?.program || '', batch: info[sid]?.batch || '', found: !!info[sid] })),
    })),
  });
}));

router.post('/', wrap(async (req, res) => {
  const raw = Array.isArray(req.body?.students) ? req.body.students : String(req.body?.students || '').split(/[\s,;]+/);
  const students = [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))].slice(0, 50);
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (students.length < 2) return res.status(400).json({ error: 'Enter at least two registration numbers.' });
  if (!reason) return res.status(400).json({ error: 'Write the reason (e.g. reported by an invigilator).' });
  const found = await StudentRegistration.find({ studentId: { $in: students } }).distinct('studentId');
  const missing = students.filter((s) => !found.map(String).includes(s));
  if (missing.length) return res.status(400).json({ error: `Not found in student registrations: ${missing.join(', ')}` });
  const u = await User.findById(req.user.id).select('name username').lean();
  const by = (u && (u.name || u.username)) || 'Exam Cell';
  const groups = await load();
  const g = { id: crypto.randomBytes(6).toString('hex'), students, reason, addedBy: by, addedAt: new Date().toISOString() };
  groups.push(g);
  await save(groups);
  await logActivity('seating.keep_apart', `Keep-apart group added by ${by}: ${students.join(', ')} — ${reason}`, 'info');
  res.json({ ok: true, group: g });
}));

router.delete('/:id', wrap(async (req, res) => {
  const groups = await load();
  const g = groups.find((x) => x.id === req.params.id);
  if (!g) return res.status(404).json({ error: 'Group not found.' });
  await save(groups.filter((x) => x.id !== req.params.id));
  const u = await User.findById(req.user.id).select('name username').lean();
  await logActivity('seating.keep_apart', `Keep-apart group removed by ${(u && (u.name || u.username)) || 'Exam Cell'}: ${(g.students || []).join(', ')}`, 'info');
  res.json({ ok: true });
}));

module.exports = router;
module.exports.keepApartGroups = keepApartGroups;
