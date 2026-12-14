/**
 * Exam Cell → Grading. The CGPA scale (4.00 / 5.00), the grading bands
 * (marks % → grade → grade points), default weights, and each class's progress.
 */
import { useEffect, useState } from 'react';
import { Award, Plus, Trash2, Save, Loader2, RotateCcw, ClipboardCheck, AlertTriangle } from 'lucide-react';
import api, { errMsg } from '../api/client';
import { useToast } from '../context/ToastContext';
import { PageHeader, EmptyState } from '../components/ui';
import ScrollX from '../components/ScrollX';
import './grades/grades.css';

const DEFAULT_BANDS = [
  { min: 85, grade: 'A', points: 4.0 }, { min: 80, grade: 'A-', points: 3.67 }, { min: 75, grade: 'B+', points: 3.33 },
  { min: 71, grade: 'B', points: 3.0 }, { min: 68, grade: 'B-', points: 2.67 }, { min: 64, grade: 'C+', points: 2.33 },
  { min: 61, grade: 'C', points: 2.0 }, { min: 58, grade: 'C-', points: 1.67 }, { min: 54, grade: 'D+', points: 1.33 },
  { min: 50, grade: 'D', points: 1.0 }, { min: 0, grade: 'F', points: 0 },
];
const WEIGHTS = [
  ['assignment', 'Assignment weight'], ['quiz', 'Quiz weight'],
  ['mid', 'Mid weight'], ['midTotal', 'Mid total marks'],
  ['final', 'Final weight'], ['finalTotal', 'Final total marks'],
  ['lab', 'Lab weight'], ['labTotal', 'Lab total marks'],
];

export default function GradingSettings() {
  const toast = useToast();
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState([]);

  const load = async () => {
    try {
      const [g, o] = await Promise.all([api.get('/grades/settings'), api.get('/grades/overview')]);
      setCfg({ ...g.data, bands: g.data.bands.map((b) => ({ ...b })) });
      setOverview(o.data.classes || []);
    } catch (err) { toast.error(errMsg(err, 'Could not load the grading settings.')); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line

  if (!cfg) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-faint)' }}><Loader2 size={22} className="spin" /> Loading…</div>;

  const setBand = (i, k, v) => setCfg((c) => ({ ...c, bands: c.bands.map((b, j) => (j === i ? { ...b, [k]: v } : b)) }));
  const changeScale = (s) => setCfg((c) => (c.scaleMax === s ? c : {
    ...c, scaleMax: s,
    bands: c.bands.map((b) => ({ ...b, points: Math.round(Number(b.points) * (s / c.scaleMax) * 100) / 100 })),
  }));
  const sorted = [...cfg.bands].map((b) => Number(b.min)).sort((a, b) => b - a);
  const dupMin = sorted.some((m, i) => i && m === sorted[i - 1]);
  const overPts = cfg.bands.some((b) => Number(b.points) > cfg.scaleMax);
  const defWeight = ['assignment', 'quiz', 'mid', 'final'].reduce((s, k) => s + (Number(cfg.defaults[k]) || 0), 0);

  const save = async () => {
    if (dupMin) { toast.error('Two grades start at the same percentage.'); return; }
    if (overPts) { toast.error(`Grade points cannot be above ${cfg.scaleMax.toFixed(2)}.`); return; }
    setBusy(true);
    try {
      const r = await api.put('/grades/settings', {
        scaleMax: cfg.scaleMax,
        bands: cfg.bands.map((b) => ({ min: Number(b.min), grade: b.grade, points: Number(b.points) })),
        defaults: Object.fromEntries(WEIGHTS.map(([k]) => [k, Number(cfg.defaults[k]) || 0])),
      });
      setCfg({ ...r.data, bands: r.data.bands.map((b) => ({ ...b })) });
      toast.success('Grading settings saved — students see the new scale right away.');
    } catch (err) { toast.error(errMsg(err, 'Could not save.')); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader eyebrow="Academics" title="Grading & CGPA"
        subtitle="Set the CGPA scale, the marks-to-grade bands and the default weights teachers start with."
        actions={<button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save settings</button>} />

      <div className="gr-wrap">
        <div className="card" style={{ display: 'grid', gap: 14, padding: 18 }}>
          <div className="gr-head" style={{ marginBottom: 0 }}><Award size={17} style={{ color: 'var(--ink-600)' }} /><h3>CGPA scale</h3></div>
          <div className="gr-scale">
            {[4, 5].map((s) => <button key={s} className={cfg.scaleMax === s ? 'btn btn-primary' : 'btn btn-ghost'} onClick={() => changeScale(s)}>{s.toFixed(2)}</button>)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>Changing the scale re-scales the grade points below; you can still edit each one.</div>
        </div>

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="gr-head" style={{ padding: '13px 16px', margin: 0, borderBottom: '1px solid var(--line)' }}>
            <ClipboardCheck size={16} style={{ color: 'var(--ink-600)' }} /><h3 style={{ fontSize: 14 }}>Grading bands</h3>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setCfg((c) => ({ ...c, bands: DEFAULT_BANDS.map((b) => ({ ...b, points: Math.round(b.points * (c.scaleMax / 4) * 100) / 100 })) }))}><RotateCcw size={13} /> Default bands</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setCfg((c) => ({ ...c, bands: [...c.bands, { min: '', grade: '', points: '' }] }))}><Plus size={13} /> Add grade</button>
            </div>
          </div>
          {(dupMin || overPts) && <div className="gr-warn" style={{ margin: 12 }}><AlertTriangle size={14} /> {dupMin ? 'Two grades start at the same percentage.' : `Grade points must be ${cfg.scaleMax.toFixed(2)} or less.`}</div>}
          <ScrollX className="rsp-x">
            <table className="gr-table">
              <thead><tr><th>From marks (%)</th><th>Grade</th><th>Grade points</th><th /></tr></thead>
              <tbody>
                {cfg.bands.map((b, i) => (
                  <tr key={i}>
                    <td><input className="gr-input" type="number" min="0" max="100" step="0.5" value={b.min} onChange={(e) => setBand(i, 'min', e.target.value)} /> and above</td>
                    <td><input className="gr-input" maxLength={4} value={b.grade} onChange={(e) => setBand(i, 'grade', e.target.value.toUpperCase())} /></td>
                    <td><input className={`gr-input ${Number(b.points) > cfg.scaleMax ? 'bad' : ''}`} type="number" min="0" max={cfg.scaleMax} step="0.01" value={b.points} onChange={(e) => setBand(i, 'points', e.target.value)} /></td>
                    <td style={{ textAlign: 'right' }}><button className="btn btn-ghost btn-sm" aria-label="Remove" onClick={() => setCfg((c) => ({ ...c, bands: c.bands.filter((_, j) => j !== i) }))}><Trash2 size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </div>

        <div className="card" style={{ display: 'grid', gap: 14, padding: 18 }}>
          <div className="gr-head" style={{ marginBottom: 0 }}><ClipboardCheck size={17} style={{ color: 'var(--ink-600)' }} /><h3>Default weights (out of 100)</h3></div>
          <div className="gr-weights">
            {WEIGHTS.map(([k, label]) => (
              <label key={k}><span className="gr-label">{label}</span>
                <input className="input" type="number" min="0" max="100" step="0.5" value={cfg.defaults[k] ?? ''} onChange={(e) => setCfg((c) => ({ ...c, defaults: { ...c.defaults, [k]: e.target.value } }))} />
              </label>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>
            Teachers start from these and may change them per class. One assignment + one quiz + mid + final = {defWeight}; the rest of the 100 is filled by more assignments, quizzes or custom items (project, presentation). Courses with a lab (3+1, 2+1) add the lab part, entered by the lab instructor.
          </div>
        </div>

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="gr-head" style={{ padding: '13px 16px', margin: 0, borderBottom: '1px solid var(--line)' }}><ClipboardCheck size={16} style={{ color: 'var(--ink-600)' }} /><h3 style={{ fontSize: 14 }}>Class progress</h3><span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-faint)' }}>{overview.length} classes</span></div>
          {overview.length === 0 ? <EmptyState icon={ClipboardCheck} title="No assessments yet" message="Classes appear here once teachers add assessments." /> : (
            <ScrollX className="rsp-x">
              <table className="gr-table">
                <thead><tr><th>Course</th><th>Section</th><th>Program</th><th>Teacher</th><th className="num">Items</th><th className="num">Marked</th><th className="num">Weight</th></tr></thead>
                <tbody>
                  {overview.map((c) => (
                    <tr key={`${c.code}|${c.section}|${c.program}|${c.component}`}>
                      <td><b>{c.code}</b> {c.name}{c.component === 'Lab' ? ' (Lab)' : ''}</td>
                      <td>{c.section || '—'}</td><td style={{ fontSize: 12 }}>{c.program || '—'}</td><td>{c.teacher || '—'}</td>
                      <td className="num">{c.items}</td><td className="num">{c.marked}/{c.items}</td>
                      <td className="num"><span className={`gr-pill ${c.weight > 100 ? 'err' : c.weight === 100 ? 'ok' : 'muted'}`}>{c.weight}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollX>
          )}
        </div>
      </div>
    </div>
  );
}
