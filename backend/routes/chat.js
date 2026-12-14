/** Messaging routes — see controllers/chatController.js for the rules. */
const router = require('express').Router();
const ctrl = require('../controllers/chatController');
const requireAuth = require('../middleware/auth');
const { requireRole } = require('../middleware/auth');
const { upload, uploadError } = require('../utils/uploadStore');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const chatRoles = requireRole('admin', 'faculty', 'student');

router.use(requireAuth, chatRoles);

// The main Controller account does not use messaging (its staff accounts do).
const User = require('../models/User');
const { isMainAccount } = require('../utils/mainAccount');
router.use(wrap(async (req, res, next) => {
  if (req.user.role !== 'admin') return next();
  const u = await User.findById(req.user.id).select('username').lean();
  if (!isMainAccount(u)) return next();
  if (req.method === 'GET' && req.path === '/me') return res.json({ disabled: true, reason: 'The main Controller account does not use messaging.' });
  return res.status(403).json({ error: 'The main Controller account does not use messaging.' });
}));

router.get('/me', wrap(ctrl.mine));
router.get('/unread', wrap(ctrl.unread));
router.get('/conversations', wrap(ctrl.list));
router.get('/people', wrap(ctrl.people));
router.post('/dm', wrap(ctrl.openDm));
router.post('/groups', requireRole('faculty', 'admin'), wrap(ctrl.createGroup));
router.post('/groups/:id/sync', wrap(ctrl.syncGroup));
router.post('/groups/:id/admins', wrap(ctrl.setAdmin));
router.delete('/groups/:id/members/:userId', wrap(ctrl.removeMember));
router.get('/conversations/:id/members', wrap(ctrl.members));
router.get('/conversations/:id/messages', wrap(ctrl.messages));
router.post('/conversations/:id/messages', upload.array('files', 10), uploadError, wrap(ctrl.send));
router.post('/conversations/:id/read', wrap(ctrl.markRead));
router.delete('/messages/:id', wrap(ctrl.deleteMessage));
router.post('/messages/:id/report', wrap(ctrl.report));
router.post('/broadcast', requireRole('admin'), upload.array('files', 10), uploadError, wrap(ctrl.broadcast));
router.get('/moderation', requireRole('admin'), wrap(ctrl.moderation));
router.post('/moderation/:userId/lift', requireRole('admin'), wrap(ctrl.lift));
router.get('/files/:fileId', wrap(ctrl.file));

module.exports = router;
