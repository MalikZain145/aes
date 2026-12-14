/**
 * Marks & grading routes.
 *   /api/grades/settings      GET (any signed-in user) · PUT (Exam Cell)
 *   /api/grades/overview      GET (Exam Cell)
 *   /api/grades/files/:id     GET — an assignment / submission file (access-checked)
 *   /api/grades/faculty/...   teacher's classes, items, marks, submissions
 *   /api/grades/student/...   student's results and submissions
 */
const router = require('express').Router();
const ctrl = require('../controllers/gradesController');
const requireAuth = require('../middleware/auth');
const { requireRole } = require('../middleware/auth');
const { upload, uploadError } = require('../utils/uploadStore');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.use(requireAuth);

router.get('/settings', wrap(ctrl.getSettings));
router.put('/settings', requireRole('admin'), wrap(ctrl.saveSettings));
router.get('/overview', requireRole('admin'), wrap(ctrl.overview));
router.get('/files/:fileId', wrap(ctrl.file));

const fac = requireRole('faculty', 'admin');
router.get('/faculty/class', fac, wrap(ctrl.classSheet));
router.post('/faculty/defaults', fac, wrap(ctrl.addDefaults));
router.post('/faculty/items', fac, upload.array('files', 10), uploadError, wrap(ctrl.createItem));
router.put('/faculty/items/:id', fac, upload.array('files', 10), uploadError, wrap(ctrl.updateItem));
router.delete('/faculty/items/:id', fac, wrap(ctrl.deleteItem));
router.put('/faculty/items/:id/marks', fac, wrap(ctrl.saveMarks));
router.get('/faculty/items/:id/submissions', fac, wrap(ctrl.submissions));

const stu = requireRole('student');
router.get('/student/results', stu, wrap(ctrl.myResults));
router.post('/student/assignments/:id/submit', stu, upload.array('files', 10), uploadError, wrap(ctrl.submit));

module.exports = router;
