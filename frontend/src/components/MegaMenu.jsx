import { useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, ArrowUpRight } from 'lucide-react';

/**
 * Config-driven mega menu panel. Opens centred under the top bar.
 *
 * props:
 *   open    : boolean
 *   onClose : () => void
 *   width   : panel width in px (shrinks to the viewport)
 *   columns : [{ title, sub, items: [{ icon, label, desc, to?, onClick? }] }]
 *   footer  : optional { icon, title, desc, action: { label, to?, onClick? } }
 */
const EASE = [0.22, 1, 0.36, 1];

export default function MegaMenu({ open, onClose, width = 720, columns = [], footer }) {
  const navigate = useNavigate();
  const location = useLocation();
  const ref = useRef(null);
  const here = location.pathname + location.search;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      // a click on any top-bar menu button is handled by the button itself
      if (e.target.closest && e.target.closest('.tb-nav-btn')) return;
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const go = (item) => {
    if (item.onClick) item.onClick();
    else if (item.to) navigate(item.to);
    onClose();
  };

  let n = 0;
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          className="mega"
          style={{ width }}
          initial={{ opacity: 0, y: -6, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.99, transition: { duration: 0.12 } }}
          transition={{ duration: 0.22, ease: EASE }}
          role="menu"
        >
          <div className="mega-cols" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
            {columns.map((col, ci) => (
              <div className="mega-col" key={ci}>
                <div className="mega-col-head">
                  <span className="mega-col-title">{col.title}</span>
                  {col.sub && <span className="mega-col-sub">{col.sub}</span>}
                </div>
                <div className="mega-list">
                  {col.items.map((it, ii) => {
                    const Icon = it.icon;
                    const active = it.to && (here === it.to || location.pathname === it.to);
                    const delay = 0.03 + (n++) * 0.018;
                    return (
                      <motion.button
                        className={`mega-item ${active ? 'active' : ''}`}
                        key={ii}
                        onClick={() => go(it)}
                        role="menuitem"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay, duration: 0.22, ease: EASE }}
                      >
                        <span className="mega-item-ic">{Icon && <Icon size={17} />}</span>
                        <span className="mega-item-text">
                          <span className="mega-item-label">{it.label}</span>
                          {it.desc && <span className="mega-item-desc">{it.desc}</span>}
                        </span>
                        <ArrowUpRight size={15} className="mega-item-go" />
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {footer && (
            <div className="mega-footer">
              <span className="mega-footer-ic">{footer.icon && <footer.icon size={19} />}</span>
              <div className="mega-footer-text">
                <span className="mega-footer-title">{footer.title}</span>
                <span className="mega-footer-desc">{footer.desc}</span>
              </div>
              <button className="mega-footer-btn" onClick={() => go(footer.action)}>
                {footer.action.label} <ArrowRight size={15} />
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
