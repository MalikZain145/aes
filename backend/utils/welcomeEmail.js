/**
 * Branded "Welcome to Abasyn Scheduler" email for a new account. One template, worded
 * for the person's role (Exam Cell staff, faculty, student, finance, student affairs).
 * Sent through utils/mailer (SMTP from the environment; dev mode saves .eml files).
 */
const { sendMail } = require('./mailer');

const ROLE = {
  admin: {
    label: 'Exam Cell',
    lead: 'Your Exam Cell account is ready. You can now plan and run examinations from one place.',
    points: ['Generate and publish class timetables and exam date sheets', 'Run the one-click Exam Engine and review the audit', 'Manage courses, faculty, rooms and registrations', 'Message faculty, send announcements and handle reported chats'],
  },
  // a FACULTY member who is given Exam Cell access (same account, two sign-in doors)
  examcell: {
    label: 'Exam Cell',
    lead: 'You now also have Exam Cell access in Abasyn Scheduler. Use your SAME faculty username and password: the faculty sign-in page (/login) opens your Faculty Portal, and the staff sign-in page (/admin) opens the Exam Cell.',
    points: ['Faculty Portal (/login): your timetable, attendance, marks and class groups — as before', 'Exam Cell (/admin): timetables, date sheets, the Exam Engine, admit cards and registrations', 'Sign out and use the other sign-in page to switch'],
    subject: 'Exam Cell access — Abasyn Scheduler',
  },
  faculty: {
    label: 'Faculty',
    lead: 'Your faculty account is ready.',
    points: ['See your own weekly timetable', 'Mark class attendance', 'Post assignments, enter marks and see submissions', 'Talk to your classes in class groups and to the Exam Cell'],
  },
  student: {
    label: 'Student',
    lead: 'Your student portal account is ready.',
    points: ['Register your courses', 'See your timetable and attendance', 'Submit assignments and follow your marks, SGPA and CGPA', 'Download your admit card'],
  },
  finance: {
    label: 'Finance Office',
    lead: 'Your Finance Office account is ready.',
    points: ['Generate admit cards', 'Clear fees and release cards to students', 'Print and email admit cards'],
  },
  affairs: {
    label: 'Student Affairs',
    lead: 'Your Student Affairs account is ready.',
    points: ['Create and print student ID cards', 'Verify cards with the scanner'],
  },
};

// Developer support contact (shown in every email)
const DEV_EMAIL = process.env.DEVELOPER_EMAIL || 'mzainulabideen918@gmail.com';
const DEV_WHATSAPP = (process.env.DEVELOPER_WHATSAPP || '+923025070761').replace(/[^0-9]/g, '');
const DEV_PHONE_LABEL = process.env.DEVELOPER_PHONE_LABEL || '+92 302 5070761';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function buildWelcome({ name, role, designation, username, tempPassword, loginUrl }) {
  const r = ROLE[role] || ROLE.admin;
  const who = designation ? `${esc(designation)}` : r.label;
  const subject = r.subject ? `${r.subject}${designation ? ` — ${designation}` : ''}` : `Welcome to Abasyn Scheduler${designation ? ` — ${designation}` : ''}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f3f6f4;font-family:Segoe UI,Arial,sans-serif;color:#13261c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f4;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dfe8e2">
<tr><td style="background:linear-gradient(135deg,#0b3d26,#14663f);background-color:#0f5132;padding:28px 32px;color:#ffffff">
  <div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#e0b75a;font-weight:700">Abasyn University Islamabad Campus</div>
  <div style="font-size:26px;font-weight:800;margin-top:6px">Welcome to Abasyn Scheduler</div>
  <div style="font-size:14px;opacity:.85;margin-top:4px">Smart Scheduling, Better Education</div>
</td></tr>
<tr><td style="padding:28px 32px">
  <p style="font-size:16px;margin:0 0 6px">Dear ${esc(name || 'Colleague')},</p>
  <p style="font-size:14px;line-height:1.7;margin:0 0 16px;color:#33493d">${esc(r.lead)} You have been added as <b>${who}</b>.</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f8f5;border:1px solid #cfe3d7;border-radius:12px;margin:0 0 18px">
    <tr><td style="padding:16px 18px;font-size:14px;line-height:1.9">
      <div><span style="color:#5c6b63">Sign-in page:</span> <a href="${esc(loginUrl)}" style="color:#0f5132;font-weight:700">${esc(loginUrl)}</a></div>
      <div><span style="color:#5c6b63">Username:</span> <b>${esc(username)}</b></div>
      ${tempPassword ? `<div><span style="color:#5c6b63">Temporary password:</span> <b style="font-family:Consolas,monospace;background:#fff;border:1px solid #cfe3d7;border-radius:6px;padding:2px 8px">${esc(tempPassword)}</b></div>` : ''}
    </td></tr>
  </table>
  ${tempPassword ? '<p style="font-size:13px;line-height:1.6;margin:0 0 18px;color:#8a5a00;background:#fff7e6;border:1px solid #f3dfb3;border-radius:10px;padding:10px 14px">For your security you will be asked to set your own password the first time you sign in. Please do not share this email.</p>' : ''}
  <p style="font-size:14px;font-weight:700;margin:0 0 8px">With your account you can:</p>
  <ul style="margin:0 0 20px;padding-left:20px;font-size:14px;line-height:1.8;color:#33493d">${r.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
  <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#c9962f;border-radius:10px">
    <a href="${esc(loginUrl)}" style="display:inline-block;padding:12px 22px;color:#1b1405;font-weight:800;font-size:14px;text-decoration:none">Sign in to Abasyn Scheduler</a>
  </td></tr></table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0;border-top:1px solid #e3ebe6"><tr><td style="padding-top:16px;font-size:13px;line-height:1.7;color:#5c6b63">
    Need help, or did not expect this email? Please contact the <b style="color:#13261c">Developer, Abasyn Scheduler</b>:<br/>
    <a href="mailto:${esc(DEV_EMAIL)}?subject=${encodeURIComponent('Abasyn Scheduler — help')}" style="display:inline-block;margin:8px 8px 0 0;padding:8px 14px;border-radius:8px;background:#0f5132;color:#ffffff;text-decoration:none;font-weight:700">&#9993; Email the developer</a>
    <a href="https://wa.me/${esc(DEV_WHATSAPP)}?text=${encodeURIComponent('Assalam o Alaikum, I need help with Abasyn Scheduler.')}" style="display:inline-block;margin:8px 0 0;padding:8px 14px;border-radius:8px;background:#25d366;color:#ffffff;text-decoration:none;font-weight:700">WhatsApp ${esc(DEV_PHONE_LABEL)}</a>
  </td></tr></table>
</td></tr>
<tr><td style="background:#f3f8f5;padding:16px 32px;font-size:12px;color:#5c6b63;border-top:1px solid #dfe8e2">
  Office of the Controller · Abasyn Scheduler · Abasyn University Islamabad Campus<br/>This is an automated message from Abasyn Scheduler.
</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    `Dear ${name || 'Colleague'},`, '', `${r.lead} You have been added as ${designation || r.label}.`, '',
    `Sign-in page: ${loginUrl}`, `Username: ${username}`, tempPassword ? `Temporary password: ${tempPassword}` : '',
    tempPassword ? 'You will be asked to set your own password the first time you sign in.' : '', '',
    'With your account you can:', ...r.points.map((p) => `- ${p}`), '',
    `Need help? Contact the Developer, Abasyn Scheduler: ${DEV_EMAIL} · WhatsApp ${DEV_PHONE_LABEL} (https://wa.me/${DEV_WHATSAPP})`, '',
    'Office of the Controller · Abasyn Scheduler, Abasyn University Islamabad Campus',
  ].filter((x) => x !== undefined).join('\n');
  return { subject, html, text };
}

async function sendWelcome(opts) {
  const to = opts.email || opts.username;
  const { subject, html, text } = buildWelcome(opts);
  return sendMail({ to, subject, html, text, replyTo: DEV_EMAIL });
}

module.exports = { buildWelcome, sendWelcome };
