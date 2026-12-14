const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

/**
 * Unified account for every portal role.
 *   role: 'admin'    → Exam Cell (scheduling, datesheets, invigilation, etc.)
 *         'finance'  → Finance Office (admit-card generation + fee-gated email)
 *         'faculty'  → Faculty (advisor / HoD review of registration forms)
 *         'student'  → Student (digital course-registration & add/drop forms)
 *         'affairs'  → Office of Student Affairs (digital student ID cards)
 *
 * `username` is what you sign in with: an email for staff, the registration
 * number (lower-cased) for students. Profile fields are role-dependent and
 * simply left blank when not applicable.
 */
const userSchema = new mongoose.Schema(
  {
    role: { type: String, required: true, enum: ['admin', 'finance', 'faculty', 'student', 'affairs'], index: true },
    username: { type: String, required: true, unique: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true },

    name: { type: String, default: '' },
    email: { type: String, default: '', trim: true, lowercase: true },
    phone: { type: String, default: '' },

    // Student / faculty context
    regNo: { type: String, default: '', trim: true, index: true },
    department: { type: String, default: '' },
    // Exam Cell staff: designation shown in the app and in emails (e.g. Deputy Controller Examination)
    designation: { type: String, default: '', trim: true },
    // A FACULTY member who also works in the Exam Cell (e.g. a teacher who is the Deputy
    // Controller). Signing in at /login opens the Faculty Portal; signing in at /admin with
    // the SAME username and password opens the Exam Cell. Granted by the main Controller.
    examCell: { type: Boolean, default: false },
    examCellTitle: { type: String, default: '', trim: true },
    batch: { type: String, default: '' },
    degree: { type: String, default: '' },

    // Faculty may also be linked to a Teacher record (advisor/HoD assignment).
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null },

    mustChangePassword: { type: Boolean, default: false },
    passwordChangedAt: { type: Date },

    // Security: bumping tokenVersion instantly signs the account out everywhere
    // (used after a password change). failedLogins / lockUntil = brute-force lockout.
    tokenVersion: { type: Number, default: 0 },
    failedLogins: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    active: { type: Boolean, default: true },
    lastLogin: { type: Date },
    lastLoginIp: { type: String, default: '' },
  },
  { timestamps: true }
);

// bcrypt cost 12 for passwords people choose themselves. Default passwords
// (bulk-created student / faculty logins) keep cost 10 so creating thousands of
// accounts stays fast — they must be changed on first sign-in anyway.
userSchema.methods.setPassword = async function (plain, { fast = false } = {}) {
  const salt = await bcrypt.genSalt(fast ? 10 : 12);
  this.passwordHash = await bcrypt.hash(String(plain), salt);
  this.passwordChangedAt = new Date();
};

userSchema.methods.isLocked = function () {
  return !!(this.lockUntil && this.lockUntil.getTime() > Date.now());
};

userSchema.methods.verifyPassword = function (plain) {
  return bcrypt.compare(plain, this.passwordHash);
};

/** Safe public projection (never leak the hash). */
// `as` = the role of THIS session. A faculty member with Exam Cell access who signed
// in at /admin gets as='admin': the app shows the Exam Cell, titled with examCellTitle.
userSchema.methods.toPublic = function (as) {
  const examMode = as === 'admin' && this.role === 'faculty' && !!this.examCell;
  return {
    id: this._id,
    role: examMode ? 'admin' : this.role,
    homeRole: this.role,
    examCell: this.role === 'faculty' && !!this.examCell,
    username: this.username,
    name: this.name || this.username,
    displayName: this.name || this.username,   // back-compat with the old admin shape
    email: this.email,
    phone: this.phone,
    regNo: this.regNo,
    department: this.department,
    batch: this.batch,
    degree: this.degree,
    designation: examMode ? (this.examCellTitle || 'Exam Cell') : this.designation,
    isMain: require('../utils/mainAccount').isMainAccount(this),
    mustChangePassword: this.mustChangePassword,
  };
};

module.exports = mongoose.model('User', userSchema);
