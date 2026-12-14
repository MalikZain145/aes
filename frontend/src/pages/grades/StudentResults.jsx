/**
 * Student → My Results (live SGPA / CGPA, per-course breakdown) and
 * Assignments (teacher's files, deadline, submit before it closes).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award, ChevronDown, ChevronRight, Loader2, RefreshCw, Paperclip, Upload, CheckCircle2,
  CalendarClock, Lock, FileText, X, Info,
} from 'lucide-react';
import api, { errMsg } from '../../api/client';
import { EmptyState } from '../../components/ui';
import ScrollX from '../../components/ScrollX';
import { FileChips } from './FacultyGrades';
import './grades.css';

const fmt = (n, d = 2) => (n == null ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d }));
const fixed = (n) => (n == null ? '—' : Number(n).toFixed(2));
const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const MAX_MB = 25;

function useResults(toast) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try { const r = await api.get('/grades/student/results'); setData(r.data); }
    catch (err) { if (!quiet) toast.error(errMsg(err, 'Could not load your results.')); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    load();
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 30000);   // live
    return () => clearInterval(id);
  }, []); // eslint-disable-line
  return { data, loading, load };
}

export function MyResultsTab({ toast }) {
  const { data, loading, load } = useResults(toast);
  const [open, setOpen] = useState({});
  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-faint)' }}><Loader2 size={22} className="spin" /> Loading…</div>;
  if (!data) return null;
  const scale = Number(data.scaleMax || 4).toFixed(2);

  return (
    <div className="gr-wrap">
      <div className="gr-stats">
        <div className="gr-stat hero">
          <div className="k">SGPA{data.term ? ` · ${data.term}` : ''}</div>
          <div className="v">{fixed(data.sgpa)} <small>/ {scale}</small></div>
          <div className="s">{data.finalised ? 'All courses finalised' : 'Based on marks entered so far'}</div>
        </div>
        <div className="gr-stat">
          <div className="k">CGPA</div>
          <div className="v" style={{ color: 'var(--ink-700)' }}>{fixed(data.cgpa)} <small>/ {scale}</small></div>
          <div className="s" style={{ color: 'var(--text-faint)' }}>No earlier semesters on record yet</div>
        </div>
        <div className="gr-stat">
          <div className="k">Credit hours</div>
          <div className="v" style={{ color: 'var(--text-strong)' }}>{fmt(data.credits, 1)}</div>
          <div className="s" style={{ color: 'var(--text-faint)' }}>{data.courses.length} course{data.courses.length === 1 ? '' : 's'} registered</div>
        </div>
        <div className="gr-stat" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <span className="gr-live"><i /> Live</span>
          <div className="s" style={{ color: 'var(--text-faint)' }}>Updates as your teachers enter marks.</div>
          <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => load()}><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      {data.courses.length === 0 ? (
        <div className="card" style={{ padding: 18 }}><EmptyState icon={Award} title="No courses yet" message="Your registered courses and their marks will appear here." /></div>
      ) : data.courses.map((c) => {
        const isOpen = open[c.code] ?? false;
        const pctW = c.planned ? Math.min(100, (c.assessed / c.planned) * 100) : 0;
        return (
          <div key={c.code} className="gr-course">
            <div className="gr-course-head" onClick={() => setOpen((o) => ({ ...o, [c.code]: !isOpen }))}>
              {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <div>
                <div className="gr-course-name">{c.code} — {c.name || 'Course'}</div>
                <div className="gr-course-sub">{c.teacher || 'TBA'}{c.hasLab ? ` · Lab: ${c.labTeacher || 'TBA'}` : ''} · {fmt(c.credits, 1)} credit hours</div>
              </div>
              <div className="gr-grade">
                <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--text-faint)' }}>
                  <div><b style={{ color: 'var(--text-strong)', fontSize: 14 }}>{fmt(c.earned)}</b> / {fmt(c.assessed)} assessed</div>
                  <div className="gr-prog" title={`${fmt(pctW, 0)}% of the course assessed`}><div style={{ width: `${pctW}%` }} /></div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div className={`gr-grade-badge ${c.grade === 'F' ? 'f' : ''}`}>{c.grade || '—'}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-faint)', marginTop: 3 }}>{c.percent == null ? 'no marks' : `${fmt(c.percent, 1)}%`}</div>
                </div>
              </div>
            </div>
            {isOpen && (
              c.items.length === 0 ? (
                <div style={{ padding: '10px 16px 16px', fontSize: 12.5, color: 'var(--text-faint)' }}>Your teacher has not added any assessment yet.</div>
              ) : (
                <ScrollX className="rsp-x">
                  <table className="gr-table">
                    <thead><tr><th>Assessment</th><th>Type</th><th className="num">Obtained</th><th className="num">Total</th><th className="num">Weight</th><th className="num">Counts as</th></tr></thead>
                    <tbody>
                      {c.items.map((it) => (
                        <tr key={it.id}>
                          <td style={{ fontWeight: 600 }}>{it.title}{it.component === 'Lab' && it.type !== 'lab' ? ' (Lab)' : ''}</td>
                          <td><span className={`gr-type ${it.type}`}>{it.typeLabel}</span></td>
                          <td className="num" style={{ fontWeight: 700 }}>{it.obtained == null ? <span style={{ color: 'var(--text-faint)', fontWeight: 400 }}>pending</span> : fmt(it.obtained)}</td>
                          <td className="num">{fmt(it.totalMarks)}</td>
                          <td className="num">{fmt(it.weight)}</td>
                          <td className="num" style={{ fontWeight: 700, color: 'var(--ink-700)' }}>{it.scaled == null ? '—' : `${fmt(it.scaled)} / ${fmt(it.weight)}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollX>
              )
            )}
          </div>
        );
      })}

      {data.bands && (
        <div className="card" style={{ padding: '12px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700, color: 'var(--text-soft)', marginBottom: 8 }}><Info size={14} /> Grading scale</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {data.bands.map((b) => <span key={b.grade + b.min} className="gr-pill muted">{b.grade} · {b.min}%+ · {Number(b.points).toFixed(2)}</span>)}
          </div>
        </div>
      )}
    </div>
  );
}

export function AssignmentsTab({ toast }) {
  const { data, loading, load } = useResults(toast);
  const list = useMemo(() => {
    if (!data) return [];
    const out = [];
    for (const c of data.courses) for (const it of c.items) if (it.type === 'assignment') out.push({ ...it, code: c.code, courseName: c.name });
    return out.sort((a, b) => new Date(b.deadline) - new Date(a.deadline));
  }, [data]);
  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-faint)' }}><Loader2 size={22} className="spin" /> Loading…</div>;
  if (!list.length) return <div className="card" style={{ padding: 18 }}><EmptyState icon={FileText} title="No assignments" message="Assignments your teachers post will appear here." /></div>;
  const now = Date.now();
  const openList = list.filter((a) => new Date(a.deadline).getTime() > now);
  const closed = list.filter((a) => new Date(a.deadline).getTime() <= now);
  return (
    <div className="gr-wrap">
      {openList.length > 0 && <h4 style={{ margin: 0, fontSize: 13, color: 'var(--text-soft)' }}>Open ({openList.length})</h4>}
      {openList.map((a) => <AssignmentCard key={a.id} a={a} toast={toast} onDone={() => load(true)} />)}
      {closed.length > 0 && <h4 style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-soft)' }}>Closed ({closed.length})</h4>}
      {closed.map((a) => <AssignmentCard key={a.id} a={a} toast={toast} onDone={() => load(true)} />)}
    </div>
  );
}

function left(deadline) {
  const ms = new Date(deadline).getTime() - Date.now();
  if (ms <= 0) return 'Closed';
  const h = Math.floor(ms / 3600000);
  if (h >= 48) return `${Math.floor(h / 24)} days left`;
  if (h >= 1) return `${h} h ${Math.floor((ms % 3600000) / 60000)} min left`;
  return `${Math.max(1, Math.floor(ms / 60000))} min left`;
}

function AssignmentCard({ a, toast, onDone }) {
  const [files, setFiles] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const closed = new Date(a.deadline).getTime() <= Date.now();

  const add = (fl) => {
    const arr = [...fl];
    const big = arr.find((f) => f.size > MAX_MB * 1048576);
    if (big) { toast.error(`${big.name} is larger than ${MAX_MB} MB.`); return; }
    setFiles((f) => [...f, ...arr].slice(0, 10));
  };
  const submit = async () => {
    if (!files.length) { toast.error('Attach at least one file.'); return; }
    const fd = new FormData(); for (const f of files) fd.append('files', f); fd.append('note', note);
    setBusy(true);
    try {
      const r = await api.post(`/grades/student/assignments/${a.id}/submit`, fd);
      toast.success(r.data.resubmitted ? 'Submission replaced.' : 'Assignment submitted.');
      setFiles([]); setNote(''); onDone();
    } catch (err) { toast.error(errMsg(err, 'Could not submit.')); }
    finally { setBusy(false); }
  };

  return (
    <div className="gr-asg">
      <div className="gr-asg-top">
        <div style={{ flex: 1, minWidth: 220 }}>
          <div className="gr-asg-title">{a.title}</div>
          <div className="gr-course-sub">{a.code} — {a.courseName} · out of {fmt(a.totalMarks)} · weight {fmt(a.weight)}</div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={`gr-pill ${closed ? 'muted' : 'warn'}`}><CalendarClock size={12} /> {fmtDate(a.deadline)} · {left(a.deadline)}</span>
          {a.submitted ? <span className="gr-pill ok"><CheckCircle2 size={12} /> Submitted {fmtDate(a.submittedAt)}</span> : closed ? <span className="gr-pill err">Not submitted</span> : null}
          {a.obtained != null && <span className="gr-pill ok">Marks {fmt(a.obtained)} / {fmt(a.totalMarks)} = {fmt(a.scaled)} / {fmt(a.weight)}</span>}
        </div>
      </div>
      {a.description && <div className="gr-asg-desc">{a.description}</div>}
      <FileChips files={a.files} toast={toast} />
      {closed ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-faint)' }}><Lock size={13} /> The deadline has passed — submissions are closed.</div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          <div className="gr-drop" onClick={() => ref.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add(e.dataTransfer.files); }}>
            <Paperclip size={15} /> {a.submitted ? 'Replace your submission — click or drop files' : 'Click or drop your files here'} (any type, up to {MAX_MB} MB each)
          </div>
          <input ref={ref} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          {files.length > 0 && (
            <div className="gr-files">
              {files.map((f, i) => <span key={i} className="gr-file"><Paperclip size={12} /><span>{f.name}</span><X size={12} style={{ cursor: 'pointer' }} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} /></span>)}
            </div>
          )}
          <div className="gr-row">
            <input className="input gr-grow" placeholder="Note to your teacher (optional)" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
            <button className="btn btn-primary" disabled={busy || !files.length} onClick={submit}>{busy ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} {a.submitted ? 'Resubmit' : 'Submit'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
