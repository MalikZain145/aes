import { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { useOutlet, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Menu, X, Bell, CalendarDays, LogOut, ChevronDown, ChevronRight, PanelLeftClose,
  PanelLeft, User as UserIcon, KeyRound, CheckCheck, ChevronLeft, Loader2, Settings,
  Sun, Moon, ChevronsUpDown, Check, Sparkles,
  ArrowLeftRight,
} from 'lucide-react';
import { APP_VERSION } from '../version';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import api from '../api/client';
import logoGreen from '../assets/abasyn-logo.png';
import markGreen from '../assets/abasyn-mark.png';
import { getTheme, setTheme } from '../utils/theme';
import MegaMenu from './MegaMenu';
import PasswordChange from './PasswordChange';
import { Modal, Loader } from './ui';
import PageBoundary from './PageBoundary';
import ChatDock from './chat/ChatDock';
import WhatsNew from './WhatsNew';
import { SIDEBAR, SIDEBAR_BY_ROLE, ROLE_LABEL, MENUS, DOWNLOADS } from './navConfig';
import './layout.css';

const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const READ_KEY = 'abasyn_notif_read';
const READ_IDS_KEY = 'abasyn_notif_read_ids';
const loadIds = () => { try { return new Set(JSON.parse(localStorage.getItem(READ_IDS_KEY) || '[]')); } catch { return new Set(); } };
const EASE = [0.22, 1, 0.36, 1];

function dotFor(level) {
  if (level === 'success') return 'ok';
  if (level === 'error' || level === 'warning') return 'warn';
  return 'info';
}
function timeAgo(date) {
  const s = Math.floor((Date.now() - new Date(date)) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Sidebar items grouped under their section headings. */
function groupNav(items) {
  const groups = [];
  let cur = { section: null, items: [] };
  items.forEach((it) => {
    if (it.section) {
      if (cur.items.length || cur.section) groups.push(cur);
      cur = { section: it.section, items: [] };
    } else cur.items.push(it);
  });
  if (cur.items.length || cur.section) groups.push(cur);
  return groups;
}

/** Page title + its section, for the breadcrumb in the top bar. */
function crumbFor(pathname, items) {
  let section = null;
  for (const it of items) {
    if (it.section) { section = it.section; continue; }
    if (pathname === it.to || pathname.startsWith(`${it.to}/`)) return { section, label: it.label };
  }
  return { section: null, label: '' };
}

const popMotion = {
  initial: { opacity: 0, y: 10, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 6, scale: 0.98 },
  transition: { duration: 0.18, ease: EASE },
};

export default function AppLayout() {
  const { admin, logout, updateProfile } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  // Faculty with Exam Cell access: one account, two doors (/login → Faculty, /admin → Exam Cell).
  const switchDoor = () => {
    const to = admin?.role === 'admin' ? 'campus' : 'staff';
    logout();
    localStorage.setItem('abasyn_portal', to);
    navigate(to === 'staff' ? '/admin' : '/login', { replace: true });
  };
  const outlet = useOutlet();
  const isAdmin = admin?.role === 'admin';
  // items marked mainOnly (e.g. Sign-in Records) show for the main Controller account only
  const navItems = useMemo(
    () => (SIDEBAR_BY_ROLE[admin?.role] || SIDEBAR).filter((i) => !i.mainOnly || admin?.isMain),
    [admin?.role, admin?.isMain],
  );
  const groups = useMemo(() => groupNav(navItems), [navItems]);
  const crumb = useMemo(() => crumbFor(location.pathname, navItems), [location.pathname, navItems]);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('abasyn_sidebar') === 'collapsed');
  const [menu, setMenu] = useState(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setThemeState] = useState(getTheme);
  const [openNotif, setOpenNotif] = useState(null);
  const [readIds, setReadIds] = useState(loadIds);
  const [pwOpen, setPwOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [routing, setRouting] = useState(false);

  const [notifs, setNotifs] = useState([]);
  const [lastRead, setLastRead] = useState(() => Number(localStorage.getItem(READ_KEY) || 0));
  const [now, setNow] = useState(new Date());
  const [calMonth, setCalMonth] = useState(() => new Date());

  const [editOpen, setEditOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const notifRef = useRef(null);
  const profileRef = useRef(null);
  const calRef = useRef(null);
  const userRef = useRef(null);

  useEffect(() => { localStorage.setItem('abasyn_sidebar', collapsed ? 'collapsed' : 'expanded'); }, [collapsed]);

  /* route change: close overlays, scroll to top, run the thin progress bar */
  useEffect(() => {
    setMobileOpen(false); setMenu(null); setNotifOpen(false); setProfileOpen(false); setCalOpen(false); setUserMenu(false);
    window.scrollTo(0, 0);
    setRouting(true);
    const t = setTimeout(() => setRouting(false), 450);
    return () => clearTimeout(t);
  }, [location.pathname, location.search]);

  /* elevated top bar once the page scrolls */
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);


  useEffect(() => {
    const onDown = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
      if (calRef.current && !calRef.current.contains(e.target)) setCalOpen(false);
      if (!(e.target.closest && e.target.closest('.sb-user-wrap'))) setUserMenu(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { setNotifOpen(false); setProfileOpen(false); setCalOpen(false); setMobileOpen(false); setUserMenu(false); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  /* Notifications are scoped to the signed-in role by the backend. */
  const loadNotifs = () => {
    api.get('/notifications')
      .then((res) => setNotifs((res.data.items || []).slice(0, 15)))
      .catch(() => { /* ignore */ });
  };
  useEffect(() => {
    loadNotifs();
    const t = setInterval(loadNotifs, 60000);
    return () => clearInterval(t);
  }, []);

  const isUnread = (n) => new Date(n.createdAt).getTime() > lastRead && !readIds.has(n._id);
  const unread = useMemo(() => notifs.filter(isUnread).length, [notifs, lastRead, readIds]); // eslint-disable-line
  const markAllRead = () => {
    const t = Date.now();
    localStorage.setItem(READ_KEY, String(t));
    setLastRead(t);
  };
  const openNotification = (n) => {
    if (n._id && !readIds.has(n._id)) {
      const next = new Set(readIds); next.add(n._id);
      localStorage.setItem(READ_IDS_KEY, JSON.stringify([...next].slice(-300)));
      setReadIds(next);
    }
    setNotifOpen(false);
    setOpenNotif(n);
  };
  const toggleTheme = (t) => setThemeState(setTheme(t || (theme === 'dark' ? 'light' : 'dark')));
  useEffect(() => {
    const on = (e) => setThemeState(e.detail);
    window.addEventListener('abasyn:theme', on);
    return () => window.removeEventListener('abasyn:theme', on);
  }, []);

  const initials = (admin?.displayName || 'Admin').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const roleLabel = admin?.designation || ROLE_LABEL[admin?.role] || 'User';
  const toggleMenu = (name) => setMenu((m) => (m === name ? null : name));
  const hoverMenu = (name) => setMenu((m) => (m && m !== name ? name : m));
  const NAV_TABS = ['Academics', 'Scheduling'];

  const openEdit = () => { setNameDraft(admin?.displayName || ''); setEditOpen(true); setProfileOpen(false); setUserMenu(false); };
  const openSettings = () => { setSettingsOpen(true); setProfileOpen(false); setUserMenu(false); };
  const saveName = async () => {
    const name = nameDraft.trim();
    if (!name) { toast.error('Name cannot be empty.'); return; }
    setSaving(true);
    const r = await updateProfile(name);
    setSaving(false);
    if (r.ok) { toast.success('Profile updated.'); setEditOpen(false); }
    else toast.error(r.error || 'Could not update profile.');
  };

  const cells = useMemo(() => {
    const y = calMonth.getFullYear(), m = calMonth.getMonth();
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const arr = [];
    for (let i = 0; i < first; i++) arr.push(null);
    for (let d = 1; d <= days; d++) arr.push(d);
    return arr;
  }, [calMonth]);
  const isToday = (d) => {
    const t = new Date();
    return d && d === t.getDate() && calMonth.getMonth() === t.getMonth() && calMonth.getFullYear() === t.getFullYear();
  };

  const renderNav = (mobile = false) => (
    <nav className="sb-nav" aria-label="Main">
      {groups.map((g, gi) => (
        <div className="sb-group" key={g.section || gi}>
          {g.section && <div className="sb-section"><span>{g.section}</span></div>}
          {g.items.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} end={item.end}
                className={({ isActive }) => `sb-link ${isActive ? 'active' : ''}`}
                data-tip={collapsed && !mobile ? item.label : undefined}>
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span layoutId={mobile ? 'sb-active-m' : 'sb-active'} className="sb-link-bg"
                        transition={{ type: 'spring', stiffness: 420, damping: 36 }} />
                    )}
                    <Icon size={18} className="sb-link-ic" />
                    <span className="sb-link-label">{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );

  const renderFoot = () => (
    <div className="sb-foot">
      <div className="sb-user-wrap">
        <AnimatePresence>
          {userMenu && (
            <motion.div className="sb-menu" role="menu"
              initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }} transition={{ duration: 0.18, ease: EASE }}>
              <div className="sb-menu-head">
                <span className="sb-menu-name">{admin?.displayName || 'Administrator'}</span>
                <span className="sb-menu-sub">{roleLabel} · {admin?.username || ''}</span>
              </div>
              <button className="sb-menu-row" onClick={openEdit}><UserIcon size={16} /> Edit profile name</button>
              <button className="sb-menu-row" onClick={openSettings}><Settings size={16} /> Settings</button>
              <button className="sb-menu-row" onClick={() => toggleTheme()}>
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />} {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </button>
              <div className="sb-menu-div" />
              <button className="sb-menu-row danger" onClick={logout}><LogOut size={16} /> Sign out</button>
            </motion.div>
          )}
        </AnimatePresence>
        <div className={`sb-user ${userMenu ? 'on' : ''}`}>
          <button className="sb-user-btn" onClick={() => setUserMenu((o) => !o)} aria-haspopup="menu" aria-expanded={userMenu}
            data-tip={collapsed ? 'Account' : undefined}>
            <span className="sb-avatar">{initials}</span>
            <span className="sb-user-text">
              <span className="sb-user-name">{admin?.displayName || 'Administrator'}</span>
              <span className="sb-user-role">{roleLabel}</span>
            </span>
            <ChevronsUpDown size={15} className="sb-user-chev" />
          </button>
          <button className="sb-logout" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
        </div>
      </div>
      <div className="sb-copy">© {new Date().getFullYear()} Abasyn University Islamabad Campus</div>
    </div>
  );

  return (
    <div className={`shell ${collapsed ? 'is-collapsed' : ''} ${isAdmin ? 'has-sidebar' : 'no-sidebar'}`}>
      <div className={`route-bar ${routing ? 'on' : ''}`} aria-hidden />

      {/* ══ Desktop sidebar (Exam Cell) ══ */}
      {isAdmin && (
        <aside className="sb">
          <button className="sb-brand" onClick={() => navigate('/')} aria-label="Abasyn Scheduler home">
            <span className="sb-logo">
              <img src={logoGreen} alt="Abasyn University" className="sb-logo-full" />
              <img src={markGreen} alt="Abasyn" className="sb-logo-mark" />
            </span>
            <span className="sb-brand-text">
              <span className="sb-brand-name">Abasyn</span>
              <span className="sb-brand-sub">Scheduler</span>
            </span>
          </button>
          {renderNav(false)}
          {renderFoot()}
        </aside>
      )}

      {/* ══ Mobile / tablet drawer (every role) ══ */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div className="drawer-scrim" onClick={() => setMobileOpen(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
            <motion.aside className="sb sb-drawer" role="dialog" aria-modal="true"
              initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }}
              transition={{ duration: 0.32, ease: EASE }}>
              <div className="sb-drawer-head">
                <button className="sb-brand" onClick={() => navigate('/')} aria-label="Home">
                  <span className="sb-logo"><img src={logoGreen} alt="Abasyn University" className="sb-logo-full" /></span>
                  <span className="sb-brand-text">
                    <span className="sb-brand-name">Abasyn</span>
                    <span className="sb-brand-sub">{isAdmin ? 'Scheduler' : roleLabel}</span>
                  </span>
                </button>
                <button className="sb-close" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={20} /></button>
              </div>
              {renderNav(true)}
              {renderFoot()}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* ══ Main column ══ */}
      <div className="main">
        <header className={`tb ${scrolled ? 'is-scrolled' : ''}`}>
          <div className="tb-left">
            <button className="tb-icon tb-burger" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
            {isAdmin && (
              <button className="tb-icon tb-collapse" onClick={() => setCollapsed((c) => !c)} aria-label="Toggle sidebar">
                {collapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
              </button>
            )}
            {!isAdmin && (
              <button className="tb-brand" onClick={() => navigate('/')} aria-label="Home">
                <span className="tb-logo-box"><img src={logoGreen} alt="Abasyn University" /></span>
                <span className="tb-brand-text">
                  <span className="tb-brand-name">Abasyn</span>
                  <span className="tb-brand-sub">{roleLabel}</span>
                </span>
              </button>
            )}
            {isAdmin && crumb.label && (
              <div className="tb-crumb" key={crumb.label}>
                {crumb.section && <><span className="tb-crumb-sec">{crumb.section}</span><ChevronRight size={14} className="tb-crumb-sep" /></>}
                <span className="tb-crumb-page">{crumb.label}</span>
              </div>
            )}
          </div>

          {/* mega menus (admin, desktop) */}
          {isAdmin && (
            <nav className="tb-nav">
              {NAV_TABS.map((name) => (
                <div className="tb-nav-item" key={name} onMouseEnter={() => hoverMenu(name)}>
                  <button className={`tb-nav-btn ${menu === name ? 'open' : ''}`} onClick={() => toggleMenu(name)} aria-expanded={menu === name}>
                    {name} <ChevronDown size={14} className="tb-nav-chev" />
                  </button>
                  <MegaMenu open={menu === name} onClose={() => setMenu(null)} width={MENUS[name].width} columns={MENUS[name].columns} />
                </div>
              ))}
              <div className="tb-nav-item" onMouseEnter={() => hoverMenu('Downloads')}>
                <button className={`tb-nav-btn tb-nav-accent ${menu === 'Downloads' ? 'open' : ''}`} onClick={() => toggleMenu('Downloads')} aria-expanded={menu === 'Downloads'}>
                  Downloads <ChevronDown size={14} className="tb-nav-chev" />
                </button>
                <MegaMenu open={menu === 'Downloads'} onClose={() => setMenu(null)} width={DOWNLOADS.width} columns={DOWNLOADS.columns} footer={DOWNLOADS.footer} />
              </div>
            </nav>
          )}

          {/* role pages as top tabs (no sidebar) */}
          {!isAdmin && navItems.filter((i) => !i.section).length > 1 && (
            <nav className="tb-tabs">
              {navItems.filter((i) => !i.section).map((it) => (
                <NavLink key={it.to} to={it.to} className={({ isActive }) => `tb-tab ${isActive ? 'active' : ''}`}>
                  {({ isActive }) => (
                    <>
                      {it.label}
                      {isActive && <motion.span layoutId="tb-tab-line" className="tb-tab-line" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
                    </>
                  )}
                </NavLink>
              ))}
            </nav>
          )}

          <div className="tb-right">
            <button className="tb-icon" onClick={() => toggleTheme()} title={theme === 'dark' ? 'Light mode' : 'Dark mode'} aria-label="Toggle dark mode">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span key={theme} style={{ display: 'grid' }}
                  initial={{ opacity: 0, rotate: -60, scale: 0.6 }} animate={{ opacity: 1, rotate: 0, scale: 1 }}
                  exit={{ opacity: 0, rotate: 60, scale: 0.6 }} transition={{ duration: 0.22 }}>
                  {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
                </motion.span>
              </AnimatePresence>
            </button>
            <div className="tb-pop" ref={calRef}>
              <button className={`tb-icon ${calOpen ? 'on' : ''}`} title="Calendar" onClick={() => { setCalMonth(new Date()); setCalOpen((o) => !o); }}>
                <CalendarDays size={18} />
              </button>
              <AnimatePresence>
                {calOpen && (
                  <motion.div className="pop pop-cal" {...popMotion}>
                    <div className="pop-cal-now">
                      <span className="pop-cal-date">{now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
                      <span className="pop-cal-time">{now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="cal">
                      <div className="cal-head">
                        <span className="cal-title">{MONTHS[calMonth.getMonth()]} {calMonth.getFullYear()}</span>
                        <div className="cal-nav">
                          <button onClick={() => setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1))} aria-label="Previous month"><ChevronLeft size={16} /></button>
                          <button onClick={() => setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1))} aria-label="Next month"><ChevronRight size={16} /></button>
                        </div>
                      </div>
                      <div className="cal-grid cal-dow">{DAY_LABELS.map((d) => <span key={d}>{d}</span>)}</div>
                      <div className="cal-grid">
                        {cells.map((d, i) => <span key={i} className={`cal-cell ${d ? '' : 'empty'} ${isToday(d) ? 'today' : ''}`}>{d || ''}</span>)}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="tb-pop" ref={notifRef}>
              <button className={`tb-icon ${notifOpen ? 'on' : ''}`} onClick={() => { setNotifOpen((o) => !o); loadNotifs(); }} aria-label="Notifications">
                <Bell size={18} />
                {unread > 0 && <span className="tb-badge">{unread > 9 ? '9+' : unread}</span>}
              </button>
              <AnimatePresence>
                {notifOpen && (
                  <motion.div className="pop pop-notif" {...popMotion}>
                    <div className="pop-head">
                      <span>Notifications {unread > 0 && <span className="pop-count">{unread}</span>}</span>
                      <button className="pop-head-action" onClick={markAllRead} disabled={unread === 0}><CheckCheck size={14} /> Mark all read</button>
                    </div>
                    <div className="pop-list">
                      {notifs.length === 0 ? (
                        <div className="pop-empty"><Bell size={22} /><span>You're all caught up.</span></div>
                      ) : notifs.map((n, i) => {
                        const un = isUnread(n);
                        return (
                          <motion.button type="button" className={`pop-notif-item ${un ? 'unread' : ''}`} key={n._id || i}
                            onClick={() => openNotification(n)} title="Open notification"
                            initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.02, duration: 0.18 }}>
                            <span className={`pop-dot pop-dot-${dotFor(n.level)} ${un ? '' : 'read'}`} />
                            <span className="pop-notif-title">{n.message}</span>
                            <span className="pop-notif-time">{timeAgo(n.createdAt)}</span>
                          </motion.button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {!isAdmin && (
            <div className="tb-pop" ref={profileRef}>
              <button className={`tb-user ${profileOpen ? 'on' : ''}`} onClick={() => setProfileOpen((o) => !o)}>
                <span className="tb-avatar">{initials}</span>
                <span className="tb-user-text">
                  <span className="tb-user-name">{admin?.displayName || 'Administrator'}</span>
                  <span className="tb-user-role">{roleLabel}</span>
                </span>
                <ChevronDown size={14} className="tb-user-chev" />
              </button>
              <AnimatePresence>
                {profileOpen && (
                  <motion.div className="pop pop-profile" {...popMotion}>
                    <div className="pop-profile-head">
                      <span className="tb-avatar lg">{initials}</span>
                      <div>
                        <div className="pop-profile-name">{admin?.displayName || 'Administrator'}</div>
                        <div className="pop-profile-mail">{roleLabel} · {admin?.username || ''}</div>
                      </div>
                    </div>
                    <button className="pop-row" onClick={openEdit}><UserIcon size={16} /> Edit profile name</button>
                    <button className="pop-row" onClick={openSettings}><Settings size={16} /> Settings</button>
                    {admin?.examCell && (
                      <button className="pop-row" onClick={switchDoor} title="Signs you out here; sign in again with the same username and password">
                        <ArrowLeftRight size={16} /> {admin?.role === 'admin' ? 'Switch to Faculty Portal' : 'Switch to Exam Cell'}
                      </button>
                    )}
                    <div className="pop-divider" />
                    <button className="pop-row pop-row-danger" onClick={logout}><LogOut size={16} /> Sign out</button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            )}
          </div>
        </header>

        <main className="content">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              className="page"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.26, ease: EASE }}
            >
              <PageBoundary key={location.pathname}><Suspense fallback={<Loader label="Loading…" minHeight={360} />}>{outlet}</Suspense></PageBoundary>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <AnimatePresence>{pwOpen && <PasswordChange key="pwc-opt" onClose={() => setPwOpen(false)} />}</AnimatePresence>
      <ChatDock />
      <WhatsNew />

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Settings" width={480}>
        <div className="set">
          <div className="set-sec">
            <div className="set-label">Appearance</div>
            <div className="set-themes">
              {[['light', 'Light', Sun], ['dark', 'Dark', Moon]].map(([k, label, Ic]) => (
                <button key={k} className={`set-theme set-theme-${k} ${theme === k ? 'on' : ''}`} onClick={() => toggleTheme(k)}>
                  <span className="set-theme-prev"><span /><span /><span /></span>
                  <span className="set-theme-name"><Ic size={15} /> {label}</span>
                  {theme === k && <span className="set-theme-check"><Check size={13} /></span>}
                </button>
              ))}
            </div>
          </div>
          <div className="set-sec">
            <div className="set-label">Account</div>
            <button className="set-row" onClick={() => { setSettingsOpen(false); openEdit(); }}>
              <span className="set-row-ic"><UserIcon size={17} /></span>
              <span className="set-row-text"><b>Profile name</b><small>{admin?.displayName || 'Administrator'}</small></span>
              <ChevronRight size={16} />
            </button>
            <button className="set-row" onClick={() => { setSettingsOpen(false); setPwOpen(true); }}>
              <span className="set-row-ic"><KeyRound size={17} /></span>
              <span className="set-row-text"><b>Change password</b><small>Signs you out on other devices</small></span>
              <ChevronRight size={16} />
            </button>
            <button className="set-row" onClick={() => { setSettingsOpen(false); window.dispatchEvent(new CustomEvent('abasyn:whats-new')); }}>
              <span className="set-row-ic"><Sparkles size={17} /></span>
              <span className="set-row-text"><b>What’s new</b><small>Changes in {APP_VERSION}</small></span>
              <ChevronRight size={16} />
            </button>
            <button className="set-row danger" onClick={logout}>
              <span className="set-row-ic"><LogOut size={17} /></span>
              <span className="set-row-text"><b>Sign out</b><small>{roleLabel} · {admin?.username || ''}</small></span>
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!openNotif} onClose={() => setOpenNotif(null)} title="Notification" width={520}>
        {openNotif && (
          <div className="notif-full">
            <div className="notif-full-meta">
              <span className={`pop-dot pop-dot-${dotFor(openNotif.level)}`} />
              <span>{new Date(openNotif.createdAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              <span className="faint">· {timeAgo(openNotif.createdAt)}</span>
            </div>
            <p className="notif-full-msg">{openNotif.message}</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn btn-primary" onClick={() => setOpenNotif(null)}>Close</button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit profile" width={420}>
        <div className="field" style={{ marginBottom: 18 }}>
          <label>Display name</label>
          <input className="input" value={nameDraft} maxLength={60} autoFocus
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') saveName(); }}
            placeholder="Your name" />
          <span className="faint" style={{ fontSize: 12, marginTop: 6 }}>This replaces the name shown across the app. Your role stays “{roleLabel}”.</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button className="btn btn-ghost" onClick={() => setEditOpen(false)} disabled={saving}>Cancel</button>
          <button className="btn btn-primary" onClick={saveName} disabled={saving}>
            {saving ? <><Loader2 size={16} className="spin" /> Saving…</> : 'Save'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
