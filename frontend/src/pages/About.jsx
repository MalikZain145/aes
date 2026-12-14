import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CalendarRange, CalendarClock, Armchair, ScanLine, Sparkles, ClipboardCheck, Award, MessagesSquare,
  Contact, FileBarChart2, Database, Cpu, Building2, ShieldCheck, CheckCircle2, ArrowRight, GraduationCap,
  Users, BookOpen, DoorOpen, UserCheck, Landmark, Wallet, School, UserRound, Layers, Zap, Lock,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { PageHeader } from '../components/ui';
import logo from '../assets/abasyn-logo.png';
import './about.css';
import { APP_VERSION } from '../version';

const MODULES = [
  { icon: CalendarRange, title: 'Class Timetable', desc: 'A clash-free weekly timetable for BS and MS — no teacher, room or student in two places at once. Rooms are matched to class size.' },
  { icon: CalendarClock, title: 'Exam Date Sheets', desc: 'Mid and final term date sheets built from real registrations. In finals no student writes two papers on one day.' },
  { icon: Armchair, title: 'Seating Plans', desc: 'Every sitting is placed in the fewest rooms that hold it, two different papers on every bench and merged papers kept apart.' },
  { icon: Contact, title: 'Admit Cards', desc: 'One card per student with date, time, room and seat — signed with a QR code that the scanner app verifies at the door.' },
  { icon: Sparkles, title: 'One-click Exam Engine', desc: 'Upload the exam-office reports and get date sheets, seating, admit cards, ID sheets and the invigilation roster — after an independent audit.' },
  { icon: ScanLine, title: 'Exam Attendance', desc: 'Invigilators scan admit cards on a phone; attendance, absentees and wrong-room entries are recorded live.' },
  { icon: Award, title: 'Marks & CGPA', desc: 'Assignments with deadlines and submissions, quizzes, mid, final, lab and custom items — students see their SGPA and CGPA in real time.' },
  { icon: MessagesSquare, title: 'Messaging', desc: 'Live chat between faculty and the Exam Cell, class groups with teachers, announcements, files and voice notes — with built-in moderation.' },
  { icon: ClipboardCheck, title: 'Registrations', desc: 'Course registration forms with advisor and HoD approval, student courses and class attendance in one place.' },
  { icon: FileBarChart2, title: 'Reports & Archive', desc: 'Every generated file in one place, timetable views by program, teacher and room, and previous semesters kept safely.' },
];

const PIPELINE = [
  { icon: Database, title: 'Live data', desc: 'Courses, registrations, teachers, rooms and labs come straight from the database at the moment you generate.' },
  { icon: Cpu, title: 'Optimisation', desc: 'Google OR-Tools CP-SAT models every rule and searches for the best arrangement, not just any arrangement.' },
  { icon: Building2, title: 'Room matching', desc: 'Sessions are matched to rooms by size (Hungarian algorithm), and exam sittings are packed into the fewest rooms.' },
  { icon: ShieldCheck, title: 'Verification', desc: 'An independent check re-reads the result against every hard rule before anything is published.' },
];

const GUARANTEES = [
  'No teacher, room or student double-booked in the timetable',
  'No student with two papers at the same time',
  'Finals: at most one paper per student per day',
  'Two different papers on every exam bench — merged papers never side by side',
  'No room filled beyond its exam capacity',
  'No teacher invigilates a room where their own paper is written',
  'Admit card, seating plan and ID sheet always show the same room and seat',
  'QR codes are signed — a hand-made code is rejected',
];

const PORTALS = [
  { icon: Landmark, title: 'Exam Cell', desc: 'Data, timetables, date sheets, the exam engine, grading rules and moderation.' },
  { icon: Wallet, title: 'Finance Office', desc: 'Admit cards, fee clearance, printing and emailing cards.' },
  { icon: School, title: 'Faculty', desc: 'Own timetable, class attendance, marks, assignments and class groups.' },
  { icon: UserRound, title: 'Students', desc: 'Registration, timetable, attendance, results, assignments and admit card.' },
  { icon: Contact, title: 'Student Affairs', desc: 'Student ID cards with a scanner-ready QR.' },
];

const STACK = ['React + Vite', 'Node.js / Express', 'MongoDB + GridFS', 'Python', 'Google OR-Tools (CP-SAT)', 'Socket.IO', 'ReportLab PDF', 'React Native scanner'];

const fade = (i = 0) => ({
  initial: { opacity: 0, y: 14 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-40px' },
  transition: { duration: 0.4, delay: i * 0.05 },
});

export default function About() {
  const navigate = useNavigate();
  const { role } = useAuth();
  const isAdmin = role === 'admin';
  const [counts, setCounts] = useState(null);

  useEffect(() => {
    if (!isAdmin) return;
    api.get('/dashboard/summary').then((r) => setCounts(r.data.counts || null)).catch(() => setCounts(null));
  }, [isAdmin]);

  const STATS = counts ? [
    { icon: Users, n: counts.students, l: 'students' },
    { icon: BookOpen, n: counts.courses, l: 'course sections' },
    { icon: UserCheck, n: counts.teachers, l: 'faculty' },
    { icon: DoorOpen, n: counts.rooms, l: 'rooms & labs' },
  ] : null;

  return (
    <div className="ab">
      <PageHeader eyebrow="About" title="About Abasyn Scheduler" />

      {/* Hero */}
      <motion.div className="ab-hero" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <div className="ab-hero-content">
          <div className="ab-hero-badge"><GraduationCap size={15} /> Abasyn University Islamabad Campus</div>
          <h1 className="ab-hero-title font-display">One system for the whole academic term.</h1>
          <p className="ab-hero-text">
            Abasyn Scheduler plans and runs the academic term end to end — the weekly class
            timetable, mid and final exam date sheets, seating plans, admit cards, exam
            attendance, marks and CGPA, and the messaging between faculty, students and the
            Exam Cell. It works from the university's live data, and every result is checked
            against the rules before it is published.
          </p>
          <div className="ab-hero-actions">
            {isAdmin && (
              <button className="btn btn-brass" onClick={() => navigate('/class-timetable')}>
                <Sparkles size={17} /> Open the timetable
              </button>
            )}
            {isAdmin && (
              <button className="btn btn-ghost" onClick={() => navigate('/datesheets')}>
                View date sheets <ArrowRight size={16} />
              </button>
            )}
          </div>
        </div>
        <div className="ab-hero-art" aria-hidden><Layers size={150} strokeWidth={0.9} /></div>
      </motion.div>

      {/* Live stats (Exam Cell) */}
      {STATS && (
        <motion.div className="ab-stats" {...fade()}>
          {STATS.map((s) => (
            <div className="ab-stat" key={s.l}>
              <span className="ab-stat-ic"><s.icon size={19} /></span>
              <div><span className="ab-stat-num">{Number(s.n || 0).toLocaleString()}</span><span className="ab-stat-lbl">{s.l}</span></div>
            </div>
          ))}
        </motion.div>
      )}

      {/* Modules */}
      <section className="ab-section">
        <div className="ab-section-head">
          <h2 className="ab-section-title font-display">What it does</h2>
          <p className="ab-section-sub">Ten modules that share one database — change something once and every module sees it.</p>
        </div>
        <div className="ab-modules">
          {MODULES.map((m, i) => (
            <motion.div className="ab-module" key={m.title} {...fade(i)}>
              <span className="ab-module-ic"><m.icon size={21} /></span>
              <div className="ab-module-title">{m.title}</div>
              <div className="ab-module-desc">{m.desc}</div>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Pipeline */}
      <section className="ab-section">
        <div className="ab-section-head">
          <h2 className="ab-section-title font-display">How the engine works</h2>
          <p className="ab-section-sub">Timetabling and exam scheduling are NP-hard problems — the possible arrangements grow exponentially. The system uses a constraint-programming solver instead of trial and error.</p>
        </div>
        <div className="ab-flow">
          {PIPELINE.map((f, i) => (
            <div className="ab-flow-wrap" key={f.title}>
              <motion.div className="ab-flow-card" {...fade(i)}>
                <div className="ab-flow-top">
                  <div className="ab-flow-icon"><f.icon size={22} /></div>
                  <div className="ab-flow-step">Step {i + 1}</div>
                </div>
                <div className="ab-flow-title">{f.title}</div>
                <div className="ab-flow-desc">{f.desc}</div>
              </motion.div>
              {i < PIPELINE.length - 1 && <div className="ab-flow-arrow"><ArrowRight size={18} /></div>}
            </div>
          ))}
        </div>
      </section>

      {/* Guarantees + portals */}
      <section className="ab-section ab-two">
        <motion.div className="ab-panel" {...fade()}>
          <div className="ab-panel-head"><ShieldCheck size={18} /> Rules it always keeps</div>
          <ul className="ab-checks">
            {GUARANTEES.map((g) => <li key={g}><CheckCircle2 size={16} /> <span>{g}</span></li>)}
          </ul>
        </motion.div>
        <motion.div className="ab-panel" {...fade(1)}>
          <div className="ab-panel-head"><Users size={18} /> One portal per role</div>
          <div className="ab-portals">
            {PORTALS.map((p) => (
              <div className="ab-portal" key={p.title}>
                <span className="ab-portal-ic"><p.icon size={17} /></span>
                <div><b>{p.title}</b><span>{p.desc}</span></div>
              </div>
            ))}
          </div>
        </motion.div>
      </section>

      {/* Built with */}
      <section className="ab-section">
        <motion.div className="ab-panel ab-stack" {...fade()}>
          <div className="ab-panel-head"><Zap size={18} /> Built with</div>
          <div className="ab-chips">{STACK.map((t) => <span key={t} className="ab-chip">{t}</span>)}</div>
          <div className="ab-note"><Lock size={14} /> Passwords are hashed, every request is checked against the live account, and student data stays inside the university's own database.</div>
        </motion.div>
      </section>

      {/* Credits */}
      <motion.div className="ab-foot" {...fade()}>
        <div className="ab-foot-brand">
          <span className="ab-foot-logo"><img src={logo} alt="Abasyn University" /></span>
          <div>
            <div className="ab-foot-name font-display">Abasyn Scheduler</div>
            <div className="ab-foot-tag">Smart Scheduling, Better Education</div>
          </div>
        </div>
        <div className="ab-credits">
          <div><span>Developed by</span><b>Muhammad Zain Ul Abideen</b><small>BS Computer Science, AUIC</small>
            <span className="ab-contact">
              <a href="mailto:mzainulabideen918@gmail.com?subject=Abasyn%20Scheduler%20%E2%80%94%20help">Email</a>
              <a href="https://wa.me/923025070761?text=Assalam%20o%20Alaikum%2C%20I%20need%20help%20with%20Abasyn%20Scheduler." target="_blank" rel="noreferrer">WhatsApp</a>
            </span>
          </div>
          <div><span>Supervised by</span><b>Mr. Abdul Basit Tanoli</b><small>Assistant Professor, AUIC</small></div>
          <div><span>Version</span><b>{APP_VERSION}</b><small>Abasyn University Islamabad Campus</small></div>
        </div>
      </motion.div>
    </div>
  );
}
