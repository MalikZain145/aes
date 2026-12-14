/**
 * "What's new" — opens once per account for every new version, with the changes for
 * that person's role. It can be opened again from Settings.
 */
import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, X, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { WHATS_NEW, whatsNewFor } from '../whatsNew';

const ROLE_TITLE = { admin: 'Exam Cell', finance: 'Finance Office', faculty: 'Faculty', student: 'Students', affairs: 'Student Affairs' };

export default function WhatsNew() {
  const { user } = useAuth();
  const role = user?.role;
  const items = whatsNewFor(role);
  const key = user ? `abasyn_whatsnew_${user.username || user.id}` : null;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!key || !items.length || user?.mustChangePassword) return;
    if (localStorage.getItem(key) !== WHATS_NEW.version) {
      const t = setTimeout(() => setOpen(true), 900);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [key]); // eslint-disable-line

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('abasyn:whats-new', show);
    return () => window.removeEventListener('abasyn:whats-new', show);
  }, []);

  const close = () => { if (key) localStorage.setItem(key, WHATS_NEW.version); setOpen(false); };
  if (!items.length) return null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="wn-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close}>
          <motion.div className="wn" role="dialog" aria-label="What's new"
            initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }} onClick={(e) => e.stopPropagation()}>
            <div className="wn-head">
              <span className="wn-ic"><Sparkles size={20} /></span>
              <div style={{ flex: 1 }}>
                <div className="wn-eyebrow">What’s new · {WHATS_NEW.version}</div>
                <div className="wn-title">New for {ROLE_TITLE[role] || 'you'}</div>
              </div>
              <button className="wn-x" onClick={close} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="wn-list">
              {items.map((it, i) => (
                <motion.div key={it.t} className="wn-item" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 + i * 0.04 }}>
                  <CheckCircle2 size={17} />
                  <div><b>{it.t}</b><span>{it.d}</span></div>
                </motion.div>
              ))}
            </div>
            <div className="wn-foot">
              <span>{WHATS_NEW.date}</span>
              <button className="btn btn-primary" onClick={close}>Got it</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
