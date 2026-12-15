/**
 * ProgressBar — the navy → gold gradient bar (same look as Student Affairs' photo import),
 * used for every long task: date sheets, admit cards, the exam engine, data import.
 *
 *   <ProgressBar pct={42} label="Generating date sheet" stage="Placing papers…" right="42%" />
 *   pct = null → an animated "working" bar (the length of the step is not known yet)
 *
 *   <JobProgressBar match={/generate\/datesheet/} label="Generating date sheet" />
 *   follows the live progress the server reports for a background job (api/client.js).
 */
import { useEffect, useRef, useState } from 'react';

export default function ProgressBar({ pct, label, stage, right, seconds }) {
  const known = typeof pct === 'number' && pct >= 0;
  const p = known ? Math.max(2, Math.min(100, pct)) : null;
  return (
    <div className="gp-wrap" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(p) : undefined} aria-label={label}>
      {(label || right) && (
        <div className="gp-head">
          <span className="gp-label">{label}</span>
          <span className="gp-right">{right != null ? right : known ? `${Math.round(p)}%` : ''}</span>
        </div>
      )}
      <div className={`gp-bar${known ? '' : ' gp-indet'}`}><i style={known ? { width: `${p}%` } : undefined} /></div>
      {(stage || seconds != null) && (
        <div className="gp-stage">
          <span>{stage}</span>
          {seconds != null && <span className="gp-time">{fmtTime(seconds)}</span>}
        </div>
      )}
    </div>
  );
}

const fmtTime = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`);

/** Latest progress of the running background job whose URL matches `match`. */
export function useJobProgress(match) {
  const [p, setP] = useState(null);
  const re = useRef(match);
  re.current = match;
  useEffect(() => {
    const on = (e) => {
      const d = e.detail || {};
      if (!re.current.test(String(d.url || ''))) return;
      setP(d.state === 'start' ? { state: 'running', progress: null, seconds: 0 } : d);
    };
    window.addEventListener('abasyn:job', on);
    return () => window.removeEventListener('abasyn:job', on);
  }, []);
  return p;
}

export function JobProgressBar({ match, label, active }) {
  const j = useJobProgress(match);
  // the clock starts when the task starts and ticks between server polls
  const t0 = useRef(Date.now());
  const [, force] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    t0.current = Date.now();
    const i = setInterval(() => force((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, [active]);
  if (!active) return null;
  const prog = j && j.progress;
  const pct = prog && typeof prog === 'object' && typeof prog.pct === 'number' ? prog.pct : null;
  const stage = prog ? (typeof prog === 'string' ? prog : prog.stage) : 'Starting…';
  const seconds = Math.round((Date.now() - t0.current) / 1000);
  return <ProgressBar pct={pct} label={label} stage={stage} seconds={seconds} />;
}
