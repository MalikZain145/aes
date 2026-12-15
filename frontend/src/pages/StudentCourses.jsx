import { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Search, Pencil, Trash2, Check, X, ChevronLeft, ChevronRight, GraduationCap, Loader2, Download, FileText, Plus, SlidersHorizontal } from 'lucide-react';
import api, { errMsg } from '../api/client';
import { downloadFile } from '../api/download';
import { useToast } from '../context/ToastContext';
import useDebounce from '../api/useDebounce';
import { PageHeader, ConfirmDialog, EmptyState, Loader } from '../components/ui';
import '../styles/table.css';
import ScrollX from '../components/ScrollX';

export default function StudentCourses() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');           // `${reg}|${code}` being saved
  const [search, setSearch] = useState('');
  const dSearch = useDebounce(search, 350);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [edit, setEdit] = useState(null);         // { reg, code, value }
  const [confirm, setConfirm] = useState(null);   // { reg, code }
  const [adding, setAdding] = useState(null);     // { reg, value }
  const [updated, setUpdated] = useState(null);   // { reg, id, files:[{label,filename}] } — freshly re-printed PDFs
  // Filter panel: section · roll-number range · department · program · course
  const EMPTY_F = { section: '', regFrom: '', regTo: '', department: '', program: '', course: '' };
  const [showF, setShowF] = useState(false);
  const [f, setF] = useState(EMPTY_F);
  const dF = useDebounce(f, 350);
  const [opts, setOpts] = useState(null);
  const [all, setAll] = useState(0);
  const nF = Object.values(f).filter(Boolean).length;
  useEffect(() => {
    if (!showF || opts) return;
    api.get('/exam/student-courses/filters').then((r) => setOpts(r.data)).catch(() => setOpts({ departments: [], programs: [], courses: [], sections: [] }));
  }, [showF, opts]);
  const setOne = (k, v) => setF((x) => ({ ...x, [k]: v, ...(k === 'department' ? { program: '' } : {}) }));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { search: dSearch, page, limit: 40 };
      for (const [k, v] of Object.entries(dF)) if (v) params[k] = String(v).trim();
      const res = await api.get('/exam/student-courses', { params });
      setRows(res.data.items || []); setPages(res.data.pages || 1); setTotal(res.data.total || 0); setAll(res.data.all || res.data.total || 0);
    } catch (e) { toast.error(errMsg(e)); } finally { setLoading(false); }
  }, [dSearch, page, dF]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [dSearch, dF]);
  const fCourse = (dF.course || '').trim().toUpperCase();

  const doSave = async (reg, code, newCode) => {
    const nc = String(newCode || '').trim().toUpperCase();
    if (!nc) { toast.error('Enter the new course code.'); return; }
    setBusy(`${reg}|${code}`);
    try {
      const res = await api.post(`/exam/student-courses/${encodeURIComponent(reg)}/course`, { action: 'edit', code, newCode: nc });
      setEdit(null);
      toast.success(res.data.note || `${code} → ${nc}${res.data.admitUpdated ? ' — admit card updated' : ''}.`);
      if (res.data.downloads) setUpdated({ reg, syncing: res.data.financeSyncing, ...res.data.downloads });
      else if (res.data.pdfStale) toast.info('Re-generate the admit-card PDFs to refresh the printed documents.');
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };
  const doAdd = async (reg, code) => {
    const c = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!c) { toast.error('Enter the course code to add.'); return; }
    setBusy(`${reg}|+`);
    try {
      const res = await api.post(`/exam/student-courses/${encodeURIComponent(reg)}/course`, { action: 'add', code: c });
      setAdding(null);
      toast.success(res.data.note || `${c} added${res.data.admitUpdated ? ' — admit card updated' : ''}.`);
      if (res.data.downloads) setUpdated({ reg, syncing: res.data.financeSyncing, ...res.data.downloads });
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };
  const doDelete = async () => {
    const { reg, code } = confirm; setConfirm(null); setBusy(`${reg}|${code}`);
    try {
      const res = await api.post(`/exam/student-courses/${encodeURIComponent(reg)}/course`, { action: 'delete', code });
      toast.success(res.data.note || `${code} removed${res.data.admitUpdated ? ' — admit card updated' : ''}.`);
      if (res.data.downloads) setUpdated({ reg, syncing: res.data.financeSyncing, ...res.data.downloads });
      else if (res.data.pdfStale) toast.info('Re-generate the admit-card PDFs to refresh the printed documents.');
      load();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(''); }
  };

  return (
    <div>
      <PageHeader eyebrow="Exam Cell" title="Student Courses" icon={GraduationCap}
        subtitle="Every student's registered courses (registration-number order). Add, edit or delete a course — the admit card, seating plan, ID sheets & invigilation update for that student only." />

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '12px 0', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 'min(220px, 100%)' }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-faint)' }} />
          <input className="input" style={{ paddingLeft: 32 }} placeholder="Search reg no, name, program or course…"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button className={`btn btn-sm ${showF || nF ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setShowF((v) => !v)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <SlidersHorizontal size={14} /> Filter{nF ? ` (${nF})` : ''}
        </button>
        <span style={{ fontSize: 13, color: 'var(--text-faint)' }}>{nF ? `${total} of ${all} students` : `${total} students`}</span>
      </div>

      {showF && (
        <div className="card" style={{ padding: 14, margin: '0 0 14px', display: 'grid', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Department
              <select className="input" value={f.department} onChange={(e) => setOne('department', e.target.value)} style={{ marginTop: 4 }}>
                <option value="">All departments</option>
                {(opts?.departments || []).map((d) => <option key={d.name} value={d.name}>{d.name} ({d.n})</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Program
              <select className="input" value={f.program} onChange={(e) => setOne('program', e.target.value)} style={{ marginTop: 4 }}>
                <option value="">All programs</option>
                {(opts?.programs || []).filter((p) => !f.department || p.department === f.department).map((p) => <option key={p.program} value={p.program}>{p.program} ({p.n})</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Course
              <input className="input" list="sc-course-list" placeholder="Code, e.g. CS304" value={f.course}
                onChange={(e) => setOne('course', e.target.value.toUpperCase().split(' ')[0])} style={{ marginTop: 4 }} />
              <datalist id="sc-course-list">{(opts?.courses || []).map((c) => <option key={c.code} value={c.code}>{c.name} ({c.n})</option>)}</datalist>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Section
              <select className="input" value={f.section} onChange={(e) => setOne('section', e.target.value)} style={{ marginTop: 4 }}>
                <option value="">All sections</option>
                {(opts?.sections || []).map((x) => <option key={x} value={x}>Section {x}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Roll no from
              <input className="input" placeholder="e.g. 10000" value={f.regFrom} onChange={(e) => setOne('regFrom', e.target.value)} style={{ marginTop: 4 }} />
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Roll no to
              <input className="input" placeholder="e.g. 10500" value={f.regTo} onChange={(e) => setOne('regTo', e.target.value)} style={{ marginTop: 4 }} />
            </label>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--text-faint)' }}>
            <span>{f.course && f.section ? `Students in ${f.course} section ${f.section}.` : f.section ? `Students with at least one course in section ${f.section}.` : 'Filters work together — e.g. a course and a section shows that section of the course.'}</span>
            {nF > 0 && <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setF(EMPTY_F)}><X size={13} /> Clear filters</button>}
          </div>
        </div>
      )}

      {updated && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '0 0 14px', padding: '10px 14px', borderRadius: 10, background: 'var(--surface-2,#eef8f1)', border: '1px solid var(--brass,#198754)' }}>
          <FileText size={16} color="#198754" />
          <span style={{ fontSize: 13.5 }}>
            <b>{updated.reg}</b>'s updated admit card is ready — Finance's per-student card, print and email now serve this version too. Only this student's seat changed; no one else was moved.
            {updated.syncing ? " Finance's full batch PDF, seating plan, ID sheets and invigilation roster are refreshing in the background (~1 min)." : ''}
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
            {(updated.files || []).map((f) => (
              <button key={f.filename} className="btn btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => downloadFile(`/generate/files/${updated.id}/download/${encodeURIComponent(f.filename)}`, f.filename)}>
                <Download size={13} /> {f.label}
              </button>
            ))}
            <button className="icon-btn" title="Dismiss" onClick={() => setUpdated(null)}><X size={14} /></button>
          </div>
        </div>
      )}

      {loading ? <Loader /> : rows.length === 0 ? (
        <EmptyState title="No students" message={nF || dSearch ? 'No student matches these filters.' : 'Import the registration report under Import Data.'} />
      ) : (
        <ScrollX className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th style={{ width: 90 }}>Reg No</th><th style={{ width: 170 }}>Name</th><th style={{ width: 170 }}>Program / Batch</th><th>Registered courses (with section)</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.studentId}>
                  <td style={{ fontWeight: 700 }}>{r.studentId}</td>
                  <td>{r.name || '—'}</td>
                  <td style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>
                    {r.program || '—'}
                    {r.batch && r.batch !== r.program && <div style={{ fontSize: 11.5 }}>{r.batch.replace(r.program, '').trim() || r.batch}</div>}
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {(r.courses || []).map((c) => {
                        const code = c.code; const cname = c.name;
                        const isEditing = edit && edit.reg === r.studentId && edit.code === code;
                        const isBusy = busy === `${r.studentId}|${code}`;
                        if (isEditing) {
                          return (
                            <span key={code} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'var(--surface-2,#f2f8f5)', border: '1px solid var(--brass,#a97142)', borderRadius: 8, padding: '2px 6px' }}>
                              <input autoFocus className="input" style={{ height: 26, width: 92, fontSize: 12 }}
                                placeholder="New code" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value.toUpperCase() })}
                                onKeyDown={(e) => { if (e.key === 'Enter') doSave(r.studentId, code, edit.value); if (e.key === 'Escape') setEdit(null); }} />
                              <button className="icon-btn" title="Save (name attaches automatically)" disabled={isBusy} onClick={() => doSave(r.studentId, code, edit.value)}>
                                {isBusy ? <Loader2 size={13} className="spin" /> : <Check size={13} color="#198754" />}
                              </button>
                              <button className="icon-btn" title="Cancel" onClick={() => setEdit(null)}><X size={13} /></button>
                            </span>
                          );
                        }
                        return (
                          <span key={code} className="course-chip" title={cname} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'var(--surface-2,#f2f8f5)', border: fCourse && String(code).toUpperCase() === fCourse ? '2px solid var(--brass-600, #c9a227)' : '1px solid var(--border)', borderRadius: 8, padding: '3px 8px', fontSize: 12.5 }}>
                            <b>{code}</b>
                            {c.section && <span title={`Section ${c.section}`} style={{ fontSize: 11, fontWeight: 700, padding: '0 6px', borderRadius: 6, background: 'var(--ink-50, #e8f3ed)', color: 'var(--ink-700, #0b4a2e)' }}>Sec {c.section}</span>}
                            {cname ? <span style={{ color: 'var(--text-faint)' }}>— {cname}</span> : null}
                            <button className="icon-btn" title="Edit — type the new course code, its name attaches automatically" disabled={!!busy} onClick={() => setEdit({ reg: r.studentId, code, value: code })}><Pencil size={12} /></button>
                            <button className="icon-btn" title="Delete course" disabled={!!busy} onClick={() => setConfirm({ reg: r.studentId, code })}>
                              {isBusy ? <Loader2 size={12} className="spin" /> : <Trash2 size={12} color="#c53030" />}
                            </button>
                          </span>
                        );
                      })}
                      {(r.courses || []).length === 0 && <span style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>— none —</span>}
                      {(r.otherTerm || []).length > 0 && (
                        <span style={{ flexBasis: '100%', fontSize: 11.5, color: 'var(--text-faint)' }} title="Listed for this student from another term — not an exam this term">
                          Other terms: {r.otherTerm.map((o) => `${o.code}${o.section ? ` (${o.section})` : ''} · ${o.term}`).join(', ')}
                        </span>
                      )}
                      {adding && adding.reg === r.studentId ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'var(--surface-2,#f2f8f5)', border: '1px solid var(--brass,#198754)', borderRadius: 8, padding: '2px 6px' }}>
                          <input autoFocus className="input" style={{ height: 26, width: 104, fontSize: 12 }} placeholder="Course code"
                            value={adding.value} onChange={(e) => setAdding({ ...adding, value: e.target.value.toUpperCase() })}
                            onKeyDown={(e) => { if (e.key === 'Enter') doAdd(r.studentId, adding.value); if (e.key === 'Escape') setAdding(null); }} />
                          <button className="icon-btn" title="Add — seats the paper on this student's admit card, seating plan, ID sheet & invigilation" disabled={busy === `${r.studentId}|+`} onClick={() => doAdd(r.studentId, adding.value)}>
                            {busy === `${r.studentId}|+` ? <Loader2 size={13} className="spin" /> : <Check size={13} color="#198754" />}
                          </button>
                          <button className="icon-btn" title="Cancel" onClick={() => setAdding(null)}><X size={13} /></button>
                        </span>
                      ) : (
                        <button className="btn btn-ghost btn-sm" style={{ height: 28, padding: '0 10px', fontSize: 12, borderStyle: 'dashed' }} disabled={!!busy}
                          title="Add a course to this student — the admit card, seating plan, ID sheet and invigilation update"
                          onClick={() => { setEdit(null); setAdding({ reg: r.studentId, value: '' }); }}>
                          <Plus size={13} /> Add course
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollX>
      )}

      {pages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 14 }}>
          <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={14} /> Prev</button>
          <span style={{ fontSize: 13 }}>Page {page} of {pages}</span>
          <button className="btn btn-ghost btn-sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight size={14} /></button>
        </div>
      )}

      {confirm && (
        <ConfirmDialog
          open={!!confirm}
          title="Delete this course?"
          message={`Remove ${confirm.code} from student ${confirm.reg}? If admit cards exist and the paper hasn't been sat yet, that paper is removed from this student's admit card and their seat is freed.`}
          confirmText="Delete course" onConfirm={doDelete} onClose={() => setConfirm(null)} />
      )}
    </div>
  );
}
