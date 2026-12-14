import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { useEffect, useState, lazy } from 'react';
import { useAuth } from './context/AuthContext';
import PasswordChange from './components/PasswordChange';

import BootScreen from './components/BootScreen';
import AppLayout from './components/AppLayout';
import Login from './pages/Login';
const Dashboard = lazy(() => import('./pages/Dashboard'));
const GradingSettings = lazy(() => import('./pages/GradingSettings'));
const StaffAccounts = lazy(() => import('./pages/StaffAccounts'));
const SignInRecords = lazy(() => import('./pages/SignInRecords'));
const Courses = lazy(() => import('./pages/Courses'));
const Teachers = lazy(() => import('./pages/Teachers'));
const RoomsLabs = lazy(() => import('./pages/RoomsLabs'));
const DataImport = lazy(() => import('./pages/DataImport'));
const ExamPipeline = lazy(() => import('./pages/ExamPipeline'));
const DateSheets = lazy(() => import('./pages/DateSheets'));
const ClassTimetable = lazy(() => import('./pages/ClassTimetable'));
const Attendance = lazy(() => import('./pages/Attendance'));
const PreviousSemesters = lazy(() => import('./pages/PreviousSemesters'));
const AdmitCards = lazy(() => import('./pages/AdmitCards'));
const Reports = lazy(() => import('./pages/Reports'));
const TimetableViews = lazy(() => import('./pages/TimetableViews'));
const RegistrationForms = lazy(() => import('./pages/RegistrationForms'));
const StudentCourses = lazy(() => import('./pages/StudentCourses'));
const People = lazy(() => import('./pages/People'));
const StudentPortal = lazy(() => import('./pages/StudentPortal'));
const FacultyPortal = lazy(() => import('./pages/FacultyPortal'));
const About = lazy(() => import('./pages/About'));
const StudentAffairs = lazy(() => import('./pages/StudentAffairs'));

// Sign-in page for the door this browser last used: /admin (Exam Cell, Finance)
// or /login (students, faculty).
export const loginPath = () => (localStorage.getItem('abasyn_portal') === 'staff' ? '/admin' : '/login');

function Protected({ children }) {
  const { admin, booting } = useAuth();
  const location = useLocation();
  if (booting) return <BootScreen />;
  if (!admin) return <Navigate to={loginPath()} state={{ from: location }} replace />;
  return children;
}

// Where each role lands after login / on the index route.
const HOME_BY_ROLE = { admin: '/dashboard', finance: '/admit-cards', faculty: '/faculty', student: '/student', affairs: '/student-affairs' };

// Restrict a route to specific roles; anyone else is bounced to their own home.
function Guard({ roles, children }) {
  const { role } = useAuth();
  if (roles && !roles.includes(role)) return <Navigate to={HOME_BY_ROLE[role] || loginPath()} replace />;
  return children;
}

function RoleHome() {
  const { role } = useAuth();
  return <Navigate to={HOME_BY_ROLE[role] || loginPath()} replace />;
}

function ComingSoon({ title }) {
  return (
    <div style={{ padding: 40, textAlign: 'center', color: '#5c6b63' }}>
      <h2 style={{ color: '#0f3d2e', marginBottom: 8 }}>{title}</h2>
      <p>This portal is being set up. Check back shortly.</p>
    </div>
  );
}

export default function App() {
  const { admin, booting } = useAuth();
  const location = useLocation();

  // Accounts on a default password must set their own before using anything.
  const [forcePw, setForcePw] = useState(false);
  useEffect(() => { if (admin?.mustChangePassword) setForcePw(true); }, [admin?.mustChangePassword]);
  useEffect(() => { if (!admin) setForcePw(false); }, [admin]);
  useEffect(() => {
    const on = () => { if (localStorage.getItem('abasyn_token')) setForcePw(true); };
    window.addEventListener('abasyn:password-change-required', on);
    return () => window.removeEventListener('abasyn:password-change-required', on);
  }, []);

  return (
    <>
      <AnimatePresence>{!booting && admin && forcePw && <PasswordChange key="pwc" forced onClose={() => { setForcePw(false); window.location.reload(); }} />}</AnimatePresence>
      <AnimatePresence>{booting && <BootScreen key="boot" />}</AnimatePresence>
      {!booting && (
        // No exit-wait here: when the session ends the app shell unmounts at once and the
        // sign-in page shows immediately (waiting for the shell's exit left a blank screen).
          <Routes location={location} key={['/login', '/admin'].includes(location.pathname) ? location.pathname : 'app'}>
            <Route
              path="/login"
              element={admin ? <Navigate to="/" replace /> : <Login key="campus" portal="campus" />}
            />
            <Route
              path="/admin"
              element={admin ? <Navigate to="/" replace /> : <Login key="staff" portal="staff" />}
            />
            <Route
              path="/"
              element={
                <Protected>
                  <AppLayout />
                </Protected>
              }
            >
              <Route index element={<RoleHome />} />
              {/* Admin (Exam Cell) */}
              <Route path="dashboard" element={<Guard roles={['admin']}><Dashboard /></Guard>} />
              <Route path="courses" element={<Guard roles={['admin']}><Courses /></Guard>} />
              <Route path="teachers" element={<Guard roles={['admin']}><Teachers /></Guard>} />
              <Route path="rooms-labs" element={<Guard roles={['admin']}><RoomsLabs /></Guard>} />
              <Route path="import" element={<Guard roles={['admin']}><DataImport /></Guard>} />
              <Route path="datesheets" element={<Guard roles={['admin']}><DateSheets /></Guard>} />
              <Route path="exam-engine" element={<Guard roles={['admin']}><ExamPipeline /></Guard>} />
              <Route path="class-timetable" element={<Guard roles={['admin']}><ClassTimetable /></Guard>} />
              <Route path="attendance" element={<Guard roles={['admin']}><Attendance /></Guard>} />
              <Route path="views" element={<Guard roles={['admin']}><TimetableViews /></Guard>} />
              <Route path="archive" element={<Guard roles={['admin']}><PreviousSemesters /></Guard>} />
              <Route path="registrations" element={<Guard roles={['admin']}><RegistrationForms /></Guard>} />
              <Route path="student-courses" element={<Guard roles={['admin']}><StudentCourses /></Guard>} />
              <Route path="people" element={<Guard roles={['admin']}><People /></Guard>} />
              <Route path="reports" element={<Guard roles={['admin']}><Reports /></Guard>} />
              <Route path="grading" element={<Guard roles={['admin']}><GradingSettings /></Guard>} />
              <Route path="staff" element={<Guard roles={['admin']}><StaffAccounts /></Guard>} />
              <Route path="sign-ins" element={<Guard roles={['admin']}><SignInRecords /></Guard>} />
              <Route path="about" element={<About />} />
              {/* Admit cards — Finance GENERATES + EMAILS. Admin only views the
                  4 download buttons via a strip on its dashboard (no generate). */}
              <Route path="admit-cards" element={<Guard roles={['finance']}><AdmitCards /></Guard>} />
              {/* Faculty & Student portals (built in later phases) */}
              <Route path="faculty" element={<Guard roles={['faculty']}><FacultyPortal /></Guard>} />
              <Route path="student" element={<Guard roles={['student']}><StudentPortal /></Guard>} />
              {/* Office of Student Affairs — digital student ID cards */}
              <Route path="student-affairs" element={<Guard roles={['affairs']}><StudentAffairs /></Guard>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
      )}
    </>
  );
}
