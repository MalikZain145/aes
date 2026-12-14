/**
 * Writes the sign-in history (models/LoginRecord). Never throws: a failed write
 * must not stop anybody from signing in.
 */
const LoginRecord = require('../models/LoginRecord');
const { clientIp } = require('./security');

const OPENED = { admin: 'Exam Cell', faculty: 'Faculty Portal', student: 'Student Portal', finance: 'Finance Office', affairs: 'Student Affairs' };

function device(ua) {
  const s = String(ua || '');
  if (!s) return '';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iPod/.test(s) ? 'iPhone / iPad' : /Windows/.test(s) ? 'Windows'
    : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : 'Unknown OS';
  return `${browser} on ${os}`;
}

// status: success | wrong-password | locked | wrong-page ; as: the role this session opened
async function recordSignIn(req, user, status = 'success', as) {
  try {
    const ua = String(req.headers['user-agent'] || '').slice(0, 300);
    await LoginRecord.create({
      user: user._id, username: user.username, name: user.name || '', regNo: user.regNo || '',
      role: user.role, opened: status === 'success' ? (OPENED[as || user.role] || '') : '',
      status, ip: clientIp(req), device: device(ua), userAgent: ua, at: new Date(),
    });
  } catch (err) {
    console.warn('Sign-in record failed:', err.message);
  }
}

module.exports = { recordSignIn, device, OPENED };
