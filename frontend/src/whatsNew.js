// "What's new" — shown once per account when a new version is released, worded for
// each role. Add a new block at the TOP for every release and bump version.js.
export const WHATS_NEW = {
  version: 'v2026.3',
  date: 'December 2026',
  admin: [
    { t: 'Finals: one paper a day', d: 'No student writes two finals on one day — if the chosen days are not enough, exam days are added automatically. A batch is also kept to one paper a day.' },
    { t: 'Fixed afternoon papers', d: 'CS313, AI252, CS390, CS304 and Entrepreneurship are always in the 01:00 slot in finals.' },
    { t: 'Smarter room picking', d: 'Admit Cards and the Exam Engine show the seats each sitting needs; rooms turn green when enough are picked, and “Pick fewest rooms” does it for you.' },
    { t: 'ID sheets by course', d: 'Every admit-card run now also gives a ZIP with one identification-sheet PDF per course — merged courses get separate files.' },
    { t: 'Keep apart & extra seats', d: 'Keep chosen students in different rooms, and a course added to an admit card always gets a seat (an Extra seat when rooms are full).' },
    { t: 'Grading & CGPA', d: 'Set the CGPA scale (4.00 / 5.00), grade bands and default weights; teachers enter marks and students see SGPA / CGPA live.' },
    { t: 'Messaging', d: 'Chat with faculty, send announcements to students and/or faculty, and handle reported messages under Moderation.' },
    { t: 'Exam Cell accounts', d: 'The Controller account creates logins for the Deputy Controller and the Exam Cell team, each with a welcome email.' },
    { t: 'Timetable', d: 'Full teacher names in the PDF and Excel, fewer clashes, and the MS timetable is always produced.' },
  ],
  finance: [
    { t: 'Smarter room picking', d: 'See the seats each sitting needs; rooms turn green when enough are picked, and “Pick fewest rooms” does it for you.' },
    { t: 'ID sheets by course', d: 'Every admit-card run now also gives a ZIP with one identification-sheet PDF per course.' },
    { t: 'Extra seats', d: 'A course added to a student’s admit card always gets a seat — an Extra seat when the rooms are full.' },
    { t: 'New look', d: 'A cleaner design and dark mode (Settings → Appearance).' },
  ],
  faculty: [
    { t: 'Marks & Assignments', d: 'Post assignments with a file and a deadline, add quizzes, mid, final and project marks, see submissions and mark them — students see their marks at once.' },
    { t: 'Messages & class groups', d: 'Create a group for each class you teach (students are added automatically) and message the Exam Cell and colleagues.' },
    { t: 'Timetable', d: 'Your timetable shows full names and the downloads match the screen.' },
    { t: 'New look', d: 'A cleaner design and dark mode (Settings → Appearance).' },
  ],
  student: [
    { t: 'My Results', d: 'See every assessment, your marks and weightage, and your SGPA and CGPA — updated live as teachers enter marks.' },
    { t: 'Assignments', d: 'Download assignment files and submit your work before the deadline, right from your portal.' },
    { t: 'Class groups & announcements', d: 'Talk to your teachers in class groups and read Exam Cell announcements in Messages.' },
    { t: 'New look', d: 'A cleaner design and dark mode (Settings → Appearance).' },
  ],
  affairs: [
    { t: 'New look', d: 'A cleaner design and dark mode (Settings → Appearance).' },
  ],
};

export const whatsNewFor = (role) => WHATS_NEW[role] || [];
