/**
 * Faculty → Marks & Assignments.
 * Pick a class you teach, add assessments (assignment / quiz / mid / final / lab /
 * custom) with total marks and a weight out of 100, enter marks, and review
 * assignment submissions. Marks scale automatically: 10/10 on a 2.5 item = 2.5.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, Plus, Loader2, Pencil, Trash2, Save, ClipboardCheck, FileText, Paperclip,
  AlertTriangle, CalendarClock, Users, Inbox, X, Sparkles, Info,
} from 'lucide-react';
import api, { errMsg } from '../../api/client';
import { EmptyState, Modal, ConfirmDialog } from '../../components/ui';
import FancySelect from '../../components/FancySelect';
import ScrollX from '../../components/ScrollX';
import './grades.css';

export const TYPE_LABEL = { assignment: 'Assignment', quiz: 'Quiz', mid: 'Mid Term', final: 'Final Term', lab: 'Lab', custom: 'Other' };
const keyOf = (c) => `${c.code}|${c.section || ''}|${c.program || ''}|${c.component || 'Lecture'}`;
const fmt = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const sizeOf = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const MAX_MB = 25;

/** Open (or download) a stored file with the user's auth token. */
export async function openFile(f, toast, download = false) {
  try {
    const r = await api.get(`/grades/files/${f.fileId}`, { params: download ? { download: 1 } : {}, responseType: 'blob' });
    const url = URL.createObjectURL(new Blob([r.data], { type: f.mime || r.data.type }));
    if (download || !/^(image|audio|video)\/|application\/pdf/.test(f.mime || '')) {
      const a = document.createElement('a'); a.href = url; a.download = f.name || 'file'; document.body.appendChild(a); a.click(); a.remove();
    } else {
      window.open(url, '_blank');
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) { toast.error(errMsg(err, 'Could not open the file.')); }
}

export function FileChips({ files, toast }) {
  if (!files || !files.length) return null;
  return (
    <div className="gr-files">
      {files.map((f) => (
        <button key={f.fileId} type="button" className="gr-file" onClick={() => openFile(f, toast)} title={`${f.name} · ${sizeOf(f.size || 0)}`}>
          <Paperclip size={12} /><span>{f.name}</span>
        </button>
      ))}
    </div>
  );
}

export default function FacultyGrades({ toast }) {
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState('');
  const [sheet, setSheet] = useState(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [editItem, setEditItem] = useState(null);       // item being marked (column edit)
  const [draft, setDraft] = useState({});               // studentId -> value
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(null);               // create / edit modal
  const [subsFor, setSubsFor] = useState(null);         // submissions modal (item)
  const [confirmDel, setConfirmDel] = useState(null);

  useEffect(() => {
    (async () => {
      try { const r = await api.get('/faculty/my-courses'); setCourses(r.data.items || []); }
      catch (err) { toast.error(errMsg(err, 'Could not load your courses.')); }
      finally { setLoading(false); }
    })();
  }, []); // eslint-disable-line

  const selected = useMemo(() => courses.find((c) => keyOf(c) === sel) || null, [courses, sel]);

  const loadSheet = async (cls = selected) => {
    if (!cls) return;
    setLoadingSheet(true);
    try {
      const r = await api.get('/grades/faculty/class', { params: { code: cls.code, section: cls.section, program: cls.program, component: cls.component } });
      setSheet(r.data);
    } catch (err) { toast.error(errMsg(err, 'Could not load the class.')); setSheet(null); }
    finally { setLoadingSheet(false); }
  };

  const pick = (k) => {
    setSel(k); setEditItem(null); setSheet(null);
    const c = courses.find((x) => keyOf(x) === k);
    if (c) loadSheet(c);
  };

  const startMarking = (item) => {
    const d = {};
    for (const s of sheet.students) { const v = s.marks[item.id]; d[s.studentId] = v == null ? '' : String(v); }
    setDraft(d); setEditItem(item);
  };

  const badOf = (v) => v !== '' && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > editItem.totalMarks);

  const saveMarks = async () => {
    if (!editItem) return;
    if (Object.values(draft).some(badOf)) { toast.error(`Marks must be between 0 and ${editItem.totalMarks}.`); return; }
    setSaving(true);
    try {
      const marks = Object.entries(draft).map(([studentId, v]) => ({ studentId, obtained: v === '' ? null : Number(v) }));
      const r = await api.put(`/grades/faculty/items/${editItem.id}/marks`, { marks });
      toast.success(`Marks saved for ${r.data.saved} student${r.data.saved === 1 ? '' : 's'}.`);
      setEditItem(null);
      await loadSheet();
    } catch (err) { toast.error(errMsg(err, 'Could not save marks.')); }
    finally { setSaving(false); }
  };

  const addDefaults = async () => {
    try {
      const r = await api.post('/grades/faculty/defaults', { code: selected.code, section: selected.section, program: selected.program, component: selected.component });
      toast.success(r.data.created ? `Added ${r.data.created} standard item${r.data.created === 1 ? '' : 's'}.` : 'The standard items are already there.');
      await loadSheet();
    } catch (err) { toast.error(errMsg(err, 'Could not add the standard items.')); }
  };

  const doDelete = async () => {
    const it = confirmDel; if (!it) return;
    try { await api.delete(`/grades/faculty/items/${it.id}`); toast.success(`${it.title} removed.`); setConfirmDel(null); await loadSheet(); }
    catch (err) { toast.error(errMsg(err, 'Could not delete.')); }
  };

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-faint)' }}><Loader2 size={22} className="spin" /> Loading…</div>;

  const items = sheet?.items || [];
  const has = (t) => items.some((i) => i.type === t);
  const needsDefaults = selected && (selected.component === 'Lab' ? !has('lab') : (!has('mid') || !has('final')));
  const pct = Math.min(100, sheet?.totalWeight || 0);

  return (
    <div className="gr-wrap">
      <div className="card" style={{ padding: 18 }}>
        <div className="gr-head"><BookOpen size={18} style={{ color: 'var(--ink-600)' }} /><h3>Marks &amp; Assignments</h3></div>
        {courses.length === 0 ? (
          <EmptyState icon={BookOpen} title="No courses assigned to you" message="Only the courses you teach appear here. Contact the Exam Cell if one is missing." />
        ) : (
          <div className="gr-row">
            <label className="gr-grow">
              <span className="gr-label">Class</span>
              <FancySelect value={sel} onChange={pick} allLabel="Select a class you teach…" placeholder="Select a class you teach…" width="100%"
                options={courses.map((c) => ({ value: keyOf(c), label: `${c.code}${c.section ? ` (${c.section})` : ''} — ${c.name}${c.component === 'Lab' ? ' · Lab' : ''}${c.program ? ` · ${c.program}` : ''} · ${c.registered} students` }))} />
            </label>
          </div>
        )}
      </div>

      {loadingSheet && <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-faint)' }}><Loader2 size={20} className="spin" /> Loading class…</div>}

      {sheet && selected && !loadingSheet && (
        <>
          <div className="card" style={{ display: 'grid', gap: 14, padding: 18 }}>
            <div className="gr-head" style={{ marginBottom: 0 }}>
              <ClipboardCheck size={17} style={{ color: 'var(--ink-600)' }} />
              <h3>Assessments</h3>
              <div className={`gr-meter ${sheet.overLimit ? 'over' : ''}`} style={{ marginLeft: 'auto' }}>
                Weight used <b>{fmt(sheet.totalWeight)}</b> / 100
                <div className="gr-meter-bar"><div className="gr-meter-fill" style={{ width: `${pct}%` }} /></div>
              </div>
            </div>
            {sheet.overLimit && (
              <div className="gr-warn"><AlertTriangle size={15} /> The weights add up to {fmt(sheet.totalWeight)} — more than 100. Lower a weight or remove an item.</div>
            )}
            <div className="gr-row">
              <button className="btn btn-primary" onClick={() => setForm({ mode: 'new', type: selected.component === 'Lab' ? 'lab' : 'assignment' })}><Plus size={15} /> Add assessment</button>
              {needsDefaults && <button className="btn btn-ghost" onClick={addDefaults}><Sparkles size={15} /> {selected.component === 'Lab' ? 'Add standard Lab (25)' : 'Add standard Mid (30) & Final (50)'}</button>}
            </div>
            {items.length === 0 ? (
              <EmptyState icon={Inbox} title="No assessments yet" message="Add assignments, quizzes, the mid and the final. Each has total marks and a weight out of 100." />
            ) : (
              <div className="gr-items">
                {items.map((it) => (
                  <div key={it.id} className={`gr-item ${editItem?.id === it.id ? 'active' : ''}`}>
                    <div className="gr-item-top">
                      <span className={`gr-type ${it.type}`}>{it.typeLabel}</span>
                      <span className="gr-item-title" title={it.title}>{it.title}</span>
                    </div>
                    <div className="gr-item-meta">
                      <span>Total <b>{fmt(it.totalMarks)}</b></span>
                      <span>Weight <b>{fmt(it.weight)}</b></span>
                      {it.type === 'assignment' && <span>{it.submissions} submitted</span>}
                    </div>
                    {it.type === 'assignment' && (
                      <div className="gr-item-meta"><CalendarClock size={12} /> Due {fmtDate(it.deadline)}
                        {new Date(it.deadline) < new Date() && <span className="gr-pill muted">Closed</span>}
                      </div>
                    )}
                    <div className="gr-item-actions">
                      <button className="btn btn-ghost btn-sm" onClick={() => startMarking(it)}><Pencil size={12} /> Marks</button>
                      {it.type === 'assignment' && <button className="btn btn-ghost btn-sm" onClick={() => setSubsFor(it)}><Inbox size={12} /> Submissions</button>}
                      <button className="btn btn-ghost btn-sm" onClick={() => setForm({ mode: 'edit', item: it, type: it.type })}><FileText size={12} /> Edit</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setConfirmDel(it)} aria-label="Delete"><Trash2 size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="gr-head" style={{ padding: '13px 16px', margin: 0, borderBottom: '1px solid var(--line)' }}>
              <Users size={16} style={{ color: 'var(--ink-600)' }} />
              <h3 style={{ fontSize: 14 }}>{selected.code}{selected.section ? ` (${selected.section})` : ''} — {sheet.course.name}</h3>
              <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>{sheet.students.length} students</span>
              {editItem && <span className="gr-pill warn" style={{ marginLeft: 'auto' }}>Entering marks: {editItem.title} (out of {fmt(editItem.totalMarks)})</span>}
            </div>
            {sheet.students.length === 0 ? (
              <EmptyState icon={Users} title="No registered students" message="No students are registered in this class yet." />
            ) : (
              <ScrollX className="rsp-x">
                <table className="gr-table">
                  <thead>
                    <tr>
                      <th>#</th><th>Reg No</th><th>Name</th>
                      {items.map((it) => (
                        <th key={it.id} className={`num ${editItem?.id === it.id ? 'gr-col-edit' : ''}`}>{it.title}<small>/{fmt(it.totalMarks)} · w {fmt(it.weight)}</small></th>
                      ))}
                      <th className="num">Total<small>/{fmt(sheet.totalWeight)}</small></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.students.map((s, i) => (
                      <tr key={s.studentId}>
                        <td style={{ color: 'var(--text-faint)' }}>{i + 1}</td>
                        <td className="mono">{s.studentId}</td>
                        <td>{s.name || '—'}</td>
                        {items.map((it) => (
                          <td key={it.id} className={`num ${editItem?.id === it.id ? 'gr-col-edit' : ''}`}>
                            {editItem?.id === it.id ? (
                              <input className={`gr-input ${badOf(draft[s.studentId] ?? '') ? 'bad' : ''}`} inputMode="decimal"
                                value={draft[s.studentId] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.studentId]: e.target.value.trim() }))} />
                            ) : (
                              <>
                                {fmt(s.marks[it.id])}
                                {it.type === 'assignment' && s.submitted[it.id] && <Paperclip size={11} style={{ marginLeft: 4, color: 'var(--ok)' }} />}
                              </>
                            )}
                          </td>
                        ))}
                        <td className="num" style={{ fontWeight: 800, color: 'var(--ink-700)' }}>{fmt(s.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollX>
            )}
            {editItem && (
              <div className="gr-foot">
                <span style={{ marginRight: 'auto', fontSize: 12, color: 'var(--text-faint)', display: 'flex', alignItems: 'center', gap: 6 }}><Info size={13} /> Leave a box empty for "not marked". Students see their marks right away.</span>
                <button className="btn btn-ghost" onClick={() => setEditItem(null)}>Cancel</button>
                <button className="btn btn-primary" disabled={saving} onClick={saveMarks}>{saving ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save marks</button>
              </div>
            )}
          </div>
        </>
      )}

      {form && selected && (
        <ItemForm form={form} cls={selected} defaults={sheet?.defaults} usedWeight={sheet?.totalWeight || 0} toast={toast}
          onClose={() => setForm(null)} onSaved={async () => { setForm(null); await loadSheet(); }} />
      )}
      {subsFor && <SubmissionsModal item={subsFor} toast={toast} onClose={() => setSubsFor(null)} onChanged={loadSheet} />}
      <ConfirmDialog open={!!confirmDel} onClose={() => setConfirmDel(null)} onConfirm={doDelete}
        title="Delete assessment?" message={confirmDel ? `“${confirmDel.title}” and all its marks${confirmDel.type === 'assignment' ? ' and submissions' : ''} will be removed.` : ''} />
    </div>
  );
}

/* ── create / edit an assessment ─────────────────────────────────────────── */
function ItemForm({ form, cls, defaults = {}, usedWeight, toast, onClose, onSaved }) {
  const editing = form.mode === 'edit';
  const it = form.item || {};
  const [type, setType] = useState(form.type);
  const dw = (t) => ({ assignment: defaults.assignment, quiz: defaults.quiz, mid: defaults.mid, final: defaults.final, lab: defaults.lab, custom: '' }[t] ?? '');
  const dt = (t) => ({ mid: defaults.midTotal, final: defaults.finalTotal, lab: defaults.labTotal }[t] ?? '');
  const [title, setTitle] = useState(it.title || '');
  const [totalMarks, setTotal] = useState(it.totalMarks ?? dt(form.type));
  const [weight, setWeight] = useState(it.weight ?? dw(form.type));
  const [deadline, setDeadline] = useState(it.deadline ? toLocalInput(it.deadline) : '');
  const [description, setDesc] = useState(it.description || '');
  const [files, setFiles] = useState([]);
  const [removeFiles, setRemove] = useState([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const chooseType = (t) => { setType(t); if (!editing) { setWeight(dw(t)); setTotal(dt(t)); } };
  const after = usedWeight - (editing ? Number(it.weight) || 0 : 0) + (Number(weight) || 0);

  const addFiles = (list) => {
    const arr = [...list];
    const big = arr.find((f) => f.size > MAX_MB * 1048576);
    if (big) { toast.error(`${big.name} is larger than ${MAX_MB} MB.`); return; }
    setFiles((f) => [...f, ...arr].slice(0, 10));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!(Number(totalMarks) > 0)) { toast.error('Enter the total marks.'); return; }
    if (weight === '' || Number(weight) < 0) { toast.error('Enter the weight (out of 100).'); return; }
    if (type === 'assignment' && !deadline) { toast.error('Set a deadline for the assignment.'); return; }
    const fd = new FormData();
    fd.append('code', cls.code); fd.append('section', cls.section || ''); fd.append('program', cls.program || ''); fd.append('component', cls.component || 'Lecture');
    fd.append('type', type); fd.append('title', title); fd.append('totalMarks', totalMarks); fd.append('weight', weight);
    fd.append('description', description);
    if (type === 'assignment') fd.append('deadline', new Date(deadline).toISOString());
    if (removeFiles.length) fd.append('removeFiles', removeFiles.join(','));
    for (const f of files) fd.append('files', f);
    setBusy(true);
    try {
      const r = editing ? await api.put(`/grades/faculty/items/${it.id}`, fd) : await api.post('/grades/faculty/items', fd);
      if (r.data.overLimit) toast.error(`Saved — but the weights now add up to ${r.data.totalWeight}, more than 100.`);
      else toast.success(editing ? 'Assessment updated.' : 'Assessment added.');
      await onSaved();
    } catch (err) { toast.error(errMsg(err, 'Could not save.')); }
    finally { setBusy(false); }
  };

  const types = cls.component === 'Lab' ? ['lab', 'quiz', 'assignment', 'custom'] : ['assignment', 'quiz', 'mid', 'final', 'custom'];

  return (
    <Modal open onClose={onClose} title={editing ? `Edit ${it.title}` : 'Add assessment'} width={560}>
      <form className="gr-form" onSubmit={submit}>
        {!editing && (
          <div>
            <span className="gr-label">Type</span>
            <div className="gr-types">
              {types.map((t) => (
                <button key={t} type="button" className={type === t ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'} onClick={() => chooseType(t)}>{t === 'custom' ? 'Other (project, presentation…)' : TYPE_LABEL[t]}</button>
              ))}
            </div>
          </div>
        )}
        <label>
          <span className="gr-label">Title {type === 'assignment' || type === 'quiz' ? '(optional — numbered automatically)' : ''}</span>
          <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)}
            placeholder={type === 'custom' ? 'e.g. Project, Presentation' : TYPE_LABEL[type]} required={type === 'custom'} />
        </label>
        <div className="two">
          <label>
            <span className="gr-label">Total marks</span>
            <input className="input" type="number" min="0.5" step="0.5" value={totalMarks} onChange={(e) => setTotal(e.target.value)} required />
          </label>
          <label>
            <span className="gr-label">Weight (out of 100)</span>
            <input className="input" type="number" min="0" max="100" step="0.5" value={weight} onChange={(e) => setWeight(e.target.value)} required />
          </label>
        </div>
        {Number(totalMarks) > 0 && weight !== '' && (
          <div className="gr-note"><Info size={14} /> Full marks ({fmt(totalMarks)}/{fmt(totalMarks)}) count as {fmt(weight)} of the course's 100.</div>
        )}
        {after > 100 && <div className="gr-warn"><AlertTriangle size={14} /> With this item the weights add up to {fmt(after)} — more than 100.</div>}
        {type === 'assignment' && (
          <>
            <label>
              <span className="gr-label">Deadline</span>
              <input className="input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} required />
            </label>
            <label>
              <span className="gr-label">Instructions (optional)</span>
              <textarea className="input" rows={3} value={description} maxLength={4000} onChange={(e) => setDesc(e.target.value)} />
            </label>
            <div>
              <span className="gr-label">Files (any type, up to {MAX_MB} MB each)</span>
              {editing && (it.files || []).filter((f) => !removeFiles.includes(String(f.fileId))).map((f) => (
                <span key={f.fileId} className="gr-file" style={{ marginRight: 6, marginBottom: 6 }}>
                  <Paperclip size={12} /><span>{f.name}</span>
                  <X size={12} onClick={() => setRemove((r) => [...r, String(f.fileId)])} style={{ cursor: 'pointer' }} />
                </span>
              ))}
              <div className="gr-drop" onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
                <Paperclip size={15} /> Click or drop files here
              </div>
              <input ref={fileRef} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              {files.length > 0 && (
                <div className="gr-files" style={{ marginTop: 8 }}>
                  {files.map((f, i) => (
                    <span key={i} className="gr-file"><Paperclip size={12} /><span>{f.name}</span>
                      <X size={12} style={{ cursor: 'pointer' }} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} /></span>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} {editing ? 'Save changes' : 'Add'}</button>
        </div>
      </form>
    </Modal>
  );
}

function toLocalInput(d) {
  const x = new Date(d); const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`;
}

/* ── submissions of one assignment (+ mark them inline) ──────────────────── */
function SubmissionsModal({ item, toast, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');

  const load = async () => {
    try {
      const r = await api.get(`/grades/faculty/items/${item.id}/submissions`);
      setData(r.data);
      const d = {}; for (const s of r.data.students) d[s.studentId] = s.obtained == null ? '' : String(s.obtained);
      setDraft(d);
    } catch (err) { toast.error(errMsg(err, 'Could not load submissions.')); onClose(); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line

  const bad = (v) => v !== '' && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > item.totalMarks);
  const save = async () => {
    if (Object.values(draft).some(bad)) { toast.error(`Marks must be between 0 and ${item.totalMarks}.`); return; }
    setBusy(true);
    try {
      await api.put(`/grades/faculty/items/${item.id}/marks`, { marks: Object.entries(draft).map(([studentId, v]) => ({ studentId, obtained: v === '' ? null : Number(v) })) });
      toast.success('Marks saved.'); await onChanged(); onClose();
    } catch (err) { toast.error(errMsg(err, 'Could not save marks.')); }
    finally { setBusy(false); }
  };

  const list = (data?.students || []).filter((s) => filter === 'all' || (filter === 'in' ? s.submitted : !s.submitted));
  const nIn = (data?.students || []).filter((s) => s.submitted).length;

  return (
    <Modal open onClose={onClose} title={`${item.title} — submissions`} width={860}>
      {!data ? <div style={{ padding: 30, textAlign: 'center' }}><Loader2 size={20} className="spin" /></div> : (
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="gr-row" style={{ alignItems: 'center' }}>
            <span className="gr-pill ok">{nIn} submitted</span>
            <span className="gr-pill muted">{data.students.length - nIn} not submitted</span>
            <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>Due {fmtDate(item.deadline)} · out of {fmt(item.totalMarks)}</span>
            <div className="gr-scale" style={{ marginLeft: 'auto' }}>
              {[['all', 'All'], ['in', 'Submitted'], ['out', 'Missing']].map(([k, l]) => (
                <button key={k} className={filter === k ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'} style={{ minWidth: 0 }} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
          </div>
          <ScrollX className="rsp-x">
            <table className="gr-table">
              <thead><tr><th>Reg No</th><th>Name</th><th>Submission</th><th>Submitted</th><th className="num">Marks</th></tr></thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.studentId}>
                    <td className="mono">{s.studentId}</td>
                    <td>{s.name || '—'}</td>
                    <td>{s.submitted ? <FileChips files={s.files} toast={toast} /> : <span className="gr-pill muted">Not submitted</span>}
                      {s.note && <div style={{ fontSize: 11.5, color: 'var(--text-soft)', marginTop: 4 }}>{s.note}</div>}</td>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{s.submitted ? fmtDate(s.submittedAt) : '—'} {s.late && <span className="gr-pill err">Late</span>}</td>
                    <td className="num"><input className={`gr-input ${bad(draft[s.studentId] ?? '') ? 'bad' : ''}`} inputMode="decimal" value={draft[s.studentId] ?? ''}
                      onChange={(e) => setDraft((d) => ({ ...d, [s.studentId]: e.target.value.trim() }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button className="btn btn-ghost" onClick={onClose}>Close</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save marks</button>
          </div>
        </div>
      )}
    </Modal>
  );
}


