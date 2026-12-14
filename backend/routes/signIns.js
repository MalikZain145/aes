/**
 * Sign-in Records — who signed in, when, and from which IP (students, faculty,
 * Exam Cell, Finance, Student Affairs). Main Controller account only.
 *   GET /api/sign-ins/users?group=&q=&page=      people with last sign-in, last IP and counts
 *   GET /api/sign-ins/users/:id                  one person's full sign-in history
 *   GET /api/sign-ins/recent?limit=              latest sign-in attempts (everyone)
 *   GET /api/sign-ins/report.xlsx?group=&user=&from=&to=   Excel: summary + every sign-in with IP
 */
const router = require('express').Router();
const XLSX = require('xlsx');
const requireAuth = require('../middleware/auth');
const { requireRole } = require('../middleware/auth');
const User = require('../models/User');
const LoginRecord = require('../models/LoginRecord');
const { isMainAccount, MAIN_CONTROLLER_EMAIL } = require('../utils/mainAccount');
const { logActivity } = require('../utils/logger');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const PAGE = 50;

router.use(requireAuth, requireRole('admin'), wrap(async (req, res, next) => {
  const me = await User.findById(req.user.id).select('username').lean();
  if (isMainAccount(me)) return next();
  return res.status(403).json({ error: `Sign-in records are available to the main Controller account (${MAIN_CONTROLLER_EMAIL}) only.` });
}));

// group → which accounts
function groupFilter(group) {
  switch (group) {
    case 'student': return { role: 'student' };
    case 'faculty': return { role: 'faculty' };
    case 'examcell': return { $or: [{ role: 'admin' }, { role: 'faculty', examCell: true }] };
    case 'finance': return { role: 'finance' };
    case 'affairs': return { role: 'affairs' };
    default: return {};
  }
}
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function searchFilter(q) {
  q = String(q || '').trim().slice(0, 60);
  if (!q) return {};
  const rx = new RegExp(esc(q), 'i');
  return { $or: [{ name: rx }, { username: rx }, { regNo: rx }, { email: rx }, { lastLoginIp: rx }] };
}
function dateRange(from, to) {
  const r = {};
  if (from && !Number.isNaN(Date.parse(from))) r.$gte = new Date(`${from}T00:00:00`);
  if (to && !Number.isNaN(Date.parse(to))) r.$lte = new Date(`${to}T23:59:59.999`);
  return Object.keys(r).length ? r : null;
}
const ROLE_LABEL = { admin: 'Exam Cell', faculty: 'Faculty', student: 'Student', finance: 'Finance', affairs: 'Student Affairs' };
const roleLabel = (u) => (u.role === 'faculty' && u.examCell ? 'Faculty + Exam Cell' : (ROLE_LABEL[u.role] || u.role));
const STATUS_LABEL = { success: 'Signed in', 'wrong-password': 'Wrong password', locked: 'Account locked', 'wrong-page': 'Wrong sign-in page' };

async function countsFor(ids) {
  if (!ids.length) return new Map();
  const rows = await LoginRecord.aggregate([
    { $match: { user: { $in: ids } } },
    { $group: { _id: '$user', ok: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } }, failed: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 0, 1] } } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}
const pubUser = (u, c) => ({
  id: String(u._id), name: u.name || u.username, username: u.username, regNo: u.regNo || '',
  role: u.role, roleLabel: roleLabel(u), designation: u.designation || '', examCellTitle: u.examCellTitle || '',
  active: u.active !== false, lastLogin: u.lastLogin || null, lastLoginIp: u.lastLoginIp || '',
  signIns: c ? c.ok : 0, failed: c ? c.failed : 0,
});
const pubRec = (r) => ({
  id: String(r._id), user: r.user ? String(r.user) : null, name: r.name, username: r.username, regNo: r.regNo,
  role: r.role, roleLabel: ROLE_LABEL[r.role] || r.role, opened: r.opened, status: r.status, statusLabel: STATUS_LABEL[r.status] || r.status,
  ip: r.ip, device: r.device, at: r.at,
});

router.get('/users', wrap(async (req, res) => {
  const group = String(req.query.group || 'all');
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const f = { $and: [groupFilter(group), searchFilter(req.query.q)] };
  const sort = req.query.sort === 'name' ? { name: 1 } : { lastLogin: -1, name: 1 };
  const [total, list] = await Promise.all([
    User.countDocuments(f),
    User.find(f).select('name username regNo role designation examCell examCellTitle active lastLogin lastLoginIp')
      .sort(sort).skip((page - 1) * PAGE).limit(PAGE).lean(),
  ]);
  const counts = await countsFor(list.map((u) => u._id));
  const dayAgo = new Date(Date.now() - 24 * 3600e3);
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600e3);
  const [today, week, failedToday, never] = await Promise.all([
    User.countDocuments({ $and: [groupFilter(group), { lastLogin: { $gte: dayAgo } }] }),
    User.countDocuments({ $and: [groupFilter(group), { lastLogin: { $gte: weekAgo } }] }),
    LoginRecord.countDocuments({ status: { $ne: 'success' }, at: { $gte: dayAgo }, ...(group === 'all' || group === 'examcell' ? {} : { role: groupFilter(group).role }) }),
    User.countDocuments({ $and: [groupFilter(group), { $or: [{ lastLogin: null }, { lastLogin: { $exists: false } }] }] }),
  ]);
  res.json({
    items: list.map((u) => pubUser(u, counts.get(String(u._id)))),
    total, page, pages: Math.max(1, Math.ceil(total / PAGE)),
    summary: { accounts: await User.countDocuments(groupFilter(group)), today, week, failedToday, never },
  });
}));

router.get('/users/:id', wrap(async (req, res) => {
  const u = await User.findById(req.params.id).select('name username regNo role designation examCell examCellTitle active lastLogin lastLoginIp').lean();
  if (!u) return res.status(404).json({ error: 'Account not found.' });
  const recs = await LoginRecord.find({ user: u._id }).sort({ at: -1 }).limit(1000).lean();
  const counts = await countsFor([u._id]);
  res.json({ user: pubUser(u, counts.get(String(u._id))), items: recs.map(pubRec), more: recs.length === 1000 });
}));

router.get('/recent', wrap(async (req, res) => {
  const limit = Math.min(300, Math.max(10, parseInt(req.query.limit, 10) || 100));
  const q = {};
  if (req.query.failed === '1') q.status = { $ne: 'success' };
  const recs = await LoginRecord.find(q).sort({ at: -1 }).limit(limit).lean();
  res.json({ items: recs.map(pubRec) });
}));

const fmt = (d) => (d ? new Date(d).toLocaleString('en-GB', { timeZone: process.env.TZ_DISPLAY || 'Asia/Karachi', hour12: false }) : '');

router.get('/report.xlsx', wrap(async (req, res) => {
  const group = String(req.query.group || 'all');
  const range = dateRange(req.query.from, req.query.to);
  let users;
  if (req.query.user) {
    users = await User.find({ _id: req.query.user }).lean();
    if (!users.length) return res.status(404).json({ error: 'Account not found.' });
  } else {
    users = await User.find({ $and: [groupFilter(group), searchFilter(req.query.q)] }).sort({ role: 1, name: 1 }).lean();
  }
  const ids = users.map((u) => u._id);
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const counts = await countsFor(ids);

  const recQ = { user: { $in: ids } };
  if (range) recQ.at = range;
  const recs = await LoginRecord.find(recQ).sort({ at: -1 }).limit(300000).lean();

  const summary = users.map((u) => {
    const c = counts.get(String(u._id));
    return {
      Name: u.name || u.username, 'Username / Reg. No.': u.regNo || u.username, Role: roleLabel(u),
      Designation: u.role === 'faculty' && u.examCell ? `${u.designation || ''}${u.designation ? ' / ' : ''}${u.examCellTitle || ''}` : (u.designation || ''),
      'Last sign-in': fmt(u.lastLogin) || 'Never', 'Last sign-in IP': u.lastLoginIp || '',
      'Successful sign-ins': c ? c.ok : 0, 'Failed attempts': c ? c.failed : 0, Account: u.active === false ? 'Deactivated' : 'Active',
    };
  });
  const all = recs.map((r) => {
    const u = byId.get(String(r.user)) || {};
    return {
      'Date & time': fmt(r.at), Name: r.name || u.name || r.username, 'Username / Reg. No.': r.regNo || r.username,
      Role: ROLE_LABEL[r.role] || r.role, Result: STATUS_LABEL[r.status] || r.status, Opened: r.opened || '',
      'IP address': r.ip || '', Device: r.device || '',
    };
  });

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.json_to_sheet(summary.length ? summary : [{ Name: 'No accounts' }]);
  ws1['!cols'] = [28, 22, 18, 30, 20, 18, 12, 12, 12].map((w) => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws1, 'Summary');
  const ws2 = XLSX.utils.json_to_sheet(all.length ? all : [{ 'Date & time': 'No sign-ins recorded for this selection' }]);
  ws2['!cols'] = [20, 28, 22, 16, 18, 16, 18, 22].map((w) => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws2, 'All sign-ins');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const who = req.query.user ? (users[0].regNo || users[0].username) : (group === 'all' ? 'All' : group);
  const name = `Sign-in_Records_${String(who).replace(/[^A-Za-z0-9_-]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  await logActivity('signins.report', `Sign-in report downloaded (${who}${range ? `, ${req.query.from || '…'} to ${req.query.to || '…'}` : ''}) — ${all.length} records`, 'info');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(buf);
}));

module.exports = router;
