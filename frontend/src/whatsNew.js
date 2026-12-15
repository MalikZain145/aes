// "What's new" — shown once per account when a new version is released, worded for
// each role. Add a new block at the TOP for every release and bump version.js.
export const WHATS_NEW = {
  version: 'v2026.4',
  date: 'December 2026',
  admin: [
    { t: 'Live progress bars', d: 'Date sheets, admit cards, the Exam Engine and data import now show a progress bar that moves as the work is done — with the step being worked on and the time taken.' },
    { t: 'Teachers in the Exam Cell', d: 'A teacher who also works in the Exam Cell (e.g. the Deputy Controller) keeps one account: /login opens the Faculty Portal, /admin opens the Exam Cell.' },
    { t: 'Sign-in Records', d: 'The Controller account sees who signed in, when and from which IP address — students, faculty and staff — and can download the full history as Excel.' },
    { t: 'Faculty passwords', d: 'The Controller account can put every changed faculty password back to the default in one step; those teachers set a new one at the next sign-in.' },
    { t: 'Easier sign-in', d: 'A password copied from an email now works even if a space was copied with it.' },
    { t: 'Cleaner look', d: 'The white logo box is gone from the sidebar and the top bar.' },
  ],
  finance: [
    { t: 'Live progress bar', d: 'Generating admit cards shows a progress bar with the number of cards made so far.' },
    { t: 'Easier sign-in', d: 'A password copied from an email now works even if a space was copied with it.' },
    { t: 'Cleaner look', d: 'The white logo box is gone from the top bar.' },
  ],
  faculty: [
    { t: 'Exam Cell access', d: 'If you also work in the Exam Cell, sign in at /admin with your same username and password to open it; /login still opens your Faculty Portal.' },
    { t: 'Easier sign-in', d: 'A password copied from an email now works even if a space was copied with it.' },
    { t: 'Cleaner look', d: 'The white logo box is gone from the top bar.' },
  ],
  student: [
    { t: 'Digital Student ID Card', d: 'Your student ID card is now in your portal (ID Card tab) once the Office of Student Affairs adds your photo — view it and download it as a PDF or images. The QR on the back is checked at the gate.' },
    { t: 'Cleaner look', d: 'The white logo box is gone from the top bar.' },
  ],
  affairs: [
    { t: 'ID cards from the ERP data', d: 'Every student in the uploaded ERP data is listed, with who has a card and who still needs a photo — download the list as Excel.' },
    { t: 'Photos folder, one by one', d: 'Drop the photos folder or a ZIP: each photo is matched to its student by the file name (Registration No or its last digits) and the card goes straight to the student\'s portal. Files without an extension work too.' },
    { t: 'Recent gate scans', d: 'Verify / Block Card now lists the latest gate scans and, for a fake result, the reason.' },
    { t: 'Dark mode', d: 'The whole Student Affairs window now follows dark and light mode (Settings → Appearance).' },
  ],
};

export const whatsNewFor = (role) => WHATS_NEW[role] || [];
