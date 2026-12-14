const mongoose = require('mongoose');

/**
 * One row per sign-in attempt on a KNOWN account (successful or not) — the
 * sign-in history shown on the "Sign-in Records" page and in its Excel report.
 * Attempts with an unknown username are not stored here (nothing to link them to).
 */
const loginRecordSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  username: { type: String, default: '' },
  name: { type: String, default: '' },
  regNo: { type: String, default: '' },
  role: { type: String, default: '', index: true },      // account role (admin, faculty, student …)
  opened: { type: String, default: '' },                  // what the sign-in opened, e.g. "Exam Cell", "Faculty Portal"
  status: { type: String, enum: ['success', 'wrong-password', 'locked', 'wrong-page'], default: 'success', index: true },
  ip: { type: String, default: '' },
  device: { type: String, default: '' },                  // short "Chrome on Windows"
  userAgent: { type: String, default: '' },
  at: { type: Date, default: Date.now, index: true },
}, { versionKey: false });

loginRecordSchema.index({ user: 1, at: -1 });
loginRecordSchema.index({ role: 1, at: -1 });

module.exports = mongoose.model('LoginRecord', loginRecordSchema);
