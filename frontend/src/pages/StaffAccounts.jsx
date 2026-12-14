/**
 * Exam Cell accounts — the main Controller account (examination@abasynisb.edu.pk)
 * creates the Exam Cell staff logins (Deputy Controller Examination, Assistant
 * Controller …). Staff have the same Exam Cell rights; the main account does not use
 * messaging. Each new account gets a temporary password and a welcome email.
 *
 * A FACULTY member can also be given Exam Cell access (e.g. a teacher who is the Deputy
 * Controller): one account, two doors — /login opens the Faculty Portal, /admin opens
 * the Exam Cell with the same username and password.
 */
import { useEffect, useState } from 'react';
import { UserPlus, Loader2, Mail, ShieldCheck, Copy, Power, RefreshCw, CheckCircle2, Info, KeyRound, GraduationCap, Search, X, RotateCcw } from 'lucide-react';
import api, { errMsg } from '../api/client';
import { useToast } from '../context/ToastContext';
import { PageHeader, Modal, EmptyState } from '../components/ui';
import ScrollX from '../components/ScrollX';

const DESIGNATIONS = ['Deputy Controller Examination', 'Assistant Controller Examination', 'Exam Cell Officer', 'Exam Cell Assistant'];

export default function StaffAccounts() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', designation: DESIGNATIONS[0], sendWelcome: true });
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null);       // { name, email, tempPassword, mail }
  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await api.post('/staff/test-email', { to: testTo });
      if (r.data.ok) toast.success(`Test email sent to ${testTo} — check the inbox.`);
      else if (r.data.devMode) {
        const st = r.data.setup || {};
        toast.error(`Email is not set up on ${st.host || 'the server'} — missing: ${(st.gmailMissing || []).join(', ') || 'mail settings'}. The test was saved, not sent.`);
      }
      else toast.error(`Not sent: ${r.data.error || r.data.connection?.message || 'unknown error'}`);
    } catch (err) { toast.error(errMsg(err, 'Could not send the test.')); }
    finally { setTesting(false); }
  };

  const load = () => api.get('/staff').then((r) => setData(r.data)).catch((err) => { toast.error(errMsg(err, 'Could not load accounts.')); setData({ items: [] }); });
  useEffect(() => { load(); }, []); // eslint-disable-line

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post('/staff', form);
      setIssued({ name: form.name, email: form.email, tempPassword: r.data.tempPassword, mail: r.data.email });
      setForm({ name: '', email: '', designation: DESIGNATIONS[0], sendWelcome: true });
      load();
    } catch (err) { toast.error(errMsg(err, 'Could not create the account.')); }
    finally { setBusy(false); }
  };
  const toggle = async (u) => {
    try { await api.patch(`/staff/${u.id}`, { active: !u.active }); toast.success(u.active ? 'Account deactivated — signed out everywhere.' : 'Account re-activated.'); load(); }
    catch (err) { toast.error(errMsg(err, 'Could not update.')); }
  };
  const resend = async (u) => {
    try {
      const r = await api.post(`/staff/${u.id}/welcome`);
      setIssued({ name: u.name, email: u.email, tempPassword: r.data.tempPassword, mail: r.data.email });
      load();
    } catch (err) { toast.error(errMsg(err, 'Could not send.')); }
  };

  const isMain = !!data?.isMain;

  return (
    <div>
      <PageHeader eyebrow="Exam Cell" title="Exam Cell Accounts"
        subtitle="Logins for the Deputy Controller Examination and the Exam Cell team. They have the Exam Cell rights; the main Controller account manages them." />

      <div style={{ display: 'grid', gap: 18 }}>
        {data && !data.smtp && (
          <div className="card" style={{ padding: '12px 16px', display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, color: 'var(--text-soft)' }}>
            <Info size={16} style={{ color: 'var(--info)' }} />
            Email (SMTP) is not set up yet — welcome emails are saved on the server, not sent. The temporary password is shown to you once so you can hand it over.
          </div>
        )}

        {isMain && (
          <form className="card" style={{ padding: 18, display: 'grid', gap: 12 }} onSubmit={create}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}><UserPlus size={18} style={{ color: 'var(--ink-600)' }} /> New Exam Cell account</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <label><span className="ds-label" style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Full name</span>
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Dr. Ahmed Raza" required /></label>
              <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Email (username)</span>
                <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@abasynisb.edu.pk" required /></label>
              <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Designation</span>
                <input className="input" list="designations" value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} required />
                <datalist id="designations">{DESIGNATIONS.map((d) => <option key={d} value={d} />)}</datalist></label>
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={form.sendWelcome} onChange={(e) => setForm({ ...form, sendWelcome: e.target.checked })} />
              Send the welcome email with the sign-in details
            </label>
            <div><button className="btn btn-primary" disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <UserPlus size={15} />} Create account</button></div>
          </form>
        )}

        {isMain && (
          <div className="card" style={{ padding: 18, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Mail size={17} style={{ color: 'var(--ink-600)' }} /><b style={{ fontSize: 14 }}>Email test</b>
            <input className="input" type="email" style={{ flex: '1 1 240px' }} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="Send a test email to…" />
            <button type="button" className="btn btn-ghost" disabled={testing || !testTo} onClick={sendTest}>{testing ? <Loader2 size={15} className="spin" /> : <Mail size={15} />} Send test</button>
          </div>
        )}

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '13px 16px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700 }}>
            <ShieldCheck size={17} style={{ color: 'var(--ink-600)' }} /> Exam Cell accounts
            <span style={{ marginLeft: 'auto', fontWeight: 500, fontSize: 12, color: 'var(--text-faint)' }}>{data ? data.items.length : ''}</span>
          </div>
          {!data ? <div style={{ padding: 30, textAlign: 'center' }}><Loader2 size={20} className="spin" /></div>
            : data.items.length === 0 ? <EmptyState icon={ShieldCheck} title="No accounts" message="Create the first Exam Cell account above." />
              : (
                <ScrollX className="rsp-x">
                  <table className="data-table">
                    <thead><tr><th>Name</th><th>Designation</th><th>Email / username</th><th>Status</th><th>Last sign-in</th>{isMain && <th />}</tr></thead>
                    <tbody>
                      {data.items.map((u) => (
                        <tr key={u.id}>
                          <td style={{ fontWeight: 600 }}>{u.name || '—'}</td>
                          <td>{u.main ? 'Controller of Examinations (main account)' : (u.designation || 'Exam Cell')}</td>
                          <td>{u.email}</td>
                          <td>
                            {!u.active ? <span className="badge" style={{ background: 'var(--err-bg)', color: 'var(--err)' }}>Deactivated</span>
                              : u.mustChangePassword ? <span className="badge" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>Awaiting first sign-in</span>
                                : <span className="badge" style={{ background: 'var(--ok-bg)', color: 'var(--ok)' }}>Active</span>}
                            {u.main && <span className="badge" style={{ marginLeft: 6 }}>No messaging</span>}
                          </td>
                          <td style={{ fontSize: 12, color: 'var(--text-faint)' }}>{u.lastLogin ? new Date(u.lastLogin).toLocaleString() : '—'}</td>
                          {isMain && (
                            <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                              {!u.main && (
                                <>
                                  <button className="btn btn-ghost btn-sm" title="New temporary password + welcome email" onClick={() => resend(u)}><RefreshCw size={13} /> Re-send welcome</button>
                                  <button className="btn btn-ghost btn-sm" onClick={() => toggle(u)}><Power size={13} /> {u.active ? 'Deactivate' : 'Activate'}</button>
                                </>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollX>
              )}
        </div>
        {data && <FacultyExamCell isMain={isMain} list={data.faculty || []} reload={load} />}

        {isMain && <FacultyPasswordReset />}

        {!isMain && data && (
          <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>Only the main Controller account ({data.main}) can add or deactivate Exam Cell accounts.</div>
        )}
      </div>

      <Modal open={!!issued} onClose={() => setIssued(null)} title="Account ready" width={480}>
        {issued && (
          <div style={{ display: 'grid', gap: 12, fontSize: 13.5 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ok)', fontWeight: 700 }}><CheckCircle2 size={18} /> {issued.name} can now sign in.</div>
            <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '12px 14px', display: 'grid', gap: 6 }}>
              <div><span style={{ color: 'var(--text-faint)' }}>Username:</span> <b>{issued.email}</b></div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <KeyRound size={14} /> <span style={{ color: 'var(--text-faint)' }}>Temporary password:</span>
                <code style={{ fontWeight: 700, padding: '2px 8px', borderRadius: 6, background: 'var(--surface-2)' }}>{issued.tempPassword}</code>
                <button className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(issued.tempPassword); toast.success('Copied.'); }}><Copy size={13} /></button>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--text-soft)' }}>
              <Mail size={15} />
              {issued.mail == null ? 'No email was sent.'
                : issued.mail.sent ? 'The welcome email has been sent.'
                  : issued.mail.devMode ? 'Email is not set up yet — the welcome email was saved on the server, not sent.'
                    : `The email could not be sent: ${issued.mail.error || 'unknown error'}.`}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>This password is shown only once. The person sets their own password at the first sign-in.</div>
            <div style={{ textAlign: 'right' }}><button className="btn btn-primary" onClick={() => setIssued(null)}>Done</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ── Faculty with Exam Cell access ──────────────────────────────────────────────
// Same account for both jobs: /login → Faculty Portal, /admin → Exam Cell.
function FacultyExamCell({ isMain, list, reload }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [searching, setSearching] = useState(false);
  const [title, setTitle] = useState(DESIGNATIONS[0]);
  const [notify, setNotify] = useState(true);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    if (!isMain || q.trim().length < 2) { setHits([]); return undefined; }
    const t = setTimeout(() => {
      setSearching(true);
      api.get('/staff/faculty-search', { params: { q: q.trim() } })
        .then((r) => setHits(r.data.items || []))
        .catch(() => setHits([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q, isMain]);

  const give = async (f) => {
    if (!title.trim()) { toast.error('Enter the Exam Cell designation.'); return; }
    setBusyId(f.id);
    try {
      const r = await api.patch(`/staff/faculty/${f.id}`, { examCell: true, examCellTitle: title.trim(), notify });
      const m = r.data.email;
      toast.success(`${f.name} now has Exam Cell access as ${title.trim()}.${m ? (m.sent ? ' Email sent.' : m.devMode ? ' (Email not set up — saved on the server.)' : ` Email failed: ${m.error || 'unknown error'}.`) : ''}`);
      setQ(''); setHits([]); reload();
    } catch (err) { toast.error(errMsg(err, 'Could not give access.')); }
    finally { setBusyId(null); }
  };
  const remove = async (f) => {
    setBusyId(f.id);
    try {
      await api.patch(`/staff/faculty/${f.id}`, { examCell: false });
      toast.success(`Exam Cell access removed for ${f.name}. Their Faculty Portal is unchanged.`);
      reload();
    } catch (err) { toast.error(errMsg(err, 'Could not remove access.')); }
    finally { setBusyId(null); }
  };

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '13px 16px', borderBottom: '1px solid var(--line)', display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700 }}>
        <GraduationCap size={17} style={{ color: 'var(--ink-600)' }} /> Faculty with Exam Cell access
        <span style={{ marginLeft: 'auto', fontWeight: 500, fontSize: 12, color: 'var(--text-faint)' }}>{list.length}</span>
      </div>
      <div style={{ padding: '12px 16px', fontSize: 13, color: 'var(--text-soft)', display: 'flex', gap: 8, alignItems: 'flex-start', borderBottom: '1px solid var(--line)' }}>
        <Info size={15} style={{ color: 'var(--info)', flex: 'none', marginTop: 2 }} />
        <span>For a teacher who also works in the Exam Cell (e.g. the Deputy Controller Examination). They keep ONE account:
          signing in at <b>/login</b> opens their Faculty Portal, signing in at <b>/admin</b> with the same username and password opens the Exam Cell.</span>
      </div>

      {isMain && (
        <div style={{ padding: 16, display: 'grid', gap: 10, borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Find the faculty member</span>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-faint)' }} />
                <input className="input" style={{ paddingLeft: 30 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email, e.g. Abdul Basit" />
              </div></label>
            <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Exam Cell designation</span>
              <input className="input" list="designations-fac" value={title} onChange={(e) => setTitle(e.target.value)} />
              <datalist id="designations-fac">{DESIGNATIONS.map((d) => <option key={d} value={d} />)}</datalist></label>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Email them how to sign in to the Exam Cell (no new password — they use their faculty password)
          </label>
          {searching && <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}><Loader2 size={13} className="spin" /> Searching…</div>}
          {!searching && q.trim().length >= 2 && hits.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>No faculty account matches “{q.trim()}”.</div>}
          {hits.length > 0 && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
              {hits.map((f) => (
                <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderTop: '1px solid var(--line)', fontSize: 13 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{f.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>{[f.email || f.username, f.designation, f.department].filter(Boolean).join(' · ')}</div>
                  </div>
                  <div style={{ marginLeft: 'auto' }}>
                    {f.examCell
                      ? <span className="badge" style={{ background: 'var(--ok-bg)', color: 'var(--ok)' }}>Has access · {f.examCellTitle}</span>
                      : <button className="btn btn-primary btn-sm" disabled={busyId === f.id} onClick={() => give(f)}>
                          {busyId === f.id ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />} Give Exam Cell access</button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {list.length === 0
        ? <div style={{ padding: '18px 16px', fontSize: 13, color: 'var(--text-faint)' }}>No faculty member has Exam Cell access yet.</div>
        : (
          <ScrollX className="rsp-x">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Exam Cell designation</th><th>Faculty designation</th><th>Email / username</th><th>Last sign-in</th>{isMain && <th />}</tr></thead>
              <tbody>
                {list.map((f) => (
                  <tr key={f.id}>
                    <td style={{ fontWeight: 600 }}>{f.name}{!f.active && <span className="badge" style={{ marginLeft: 6, background: 'var(--err-bg)', color: 'var(--err)' }}>Deactivated</span>}</td>
                    <td>{f.examCellTitle || 'Exam Cell'}</td>
                    <td>{f.designation || 'Faculty'}</td>
                    <td>{f.email || f.username}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-faint)' }}>{f.lastLogin ? new Date(f.lastLogin).toLocaleString() : '—'}</td>
                    {isMain && (
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <button className="btn btn-ghost btn-sm" disabled={busyId === f.id} title="Their Faculty Portal stays as it is" onClick={() => remove(f)}>
                          {busyId === f.id ? <Loader2 size={13} className="spin" /> : <X size={13} />} Remove Exam Cell access</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        )}
    </div>
  );
}

// ── Faculty passwords back to the default ──────────────────────────────────────
function FacultyPasswordReset() {
  const toast = useToast();
  const [info, setInfo] = useState(null);       // { total, changed, default }
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async () => {
    setChecking(true);
    try { const r = await api.get('/staff/faculty-passwords'); setInfo(r.data); }
    catch (err) { toast.error(errMsg(err, 'Could not check faculty passwords.')); }
    finally { setChecking(false); }
  };
  const reset = async () => {
    setBusy(true);
    try {
      const r = await api.post('/staff/faculty-passwords/reset', { confirm: word });
      toast.success(`${r.data.reset} faculty password${r.data.reset === 1 ? '' : 's'} reset to the default.`);
      setOpen(false); setWord(''); check();
    } catch (err) { toast.error(errMsg(err, 'Could not reset the passwords.')); }
    finally { setBusy(false); }
  };

  return (
    <div className="card" style={{ padding: 18, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}><RotateCcw size={17} style={{ color: 'var(--ink-600)' }} /> Faculty passwords</div>
      <div style={{ fontSize: 13, color: 'var(--text-soft)' }}>
        Put every faculty password that was changed back to the default password. Those faculty are signed out and must set their own password at the next sign-in.
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-ghost" disabled={checking} onClick={check}>{checking ? <Loader2 size={15} className="spin" /> : <Search size={15} />} Check faculty passwords</button>
        {info && (
          <span style={{ fontSize: 13 }}>
            <b>{info.changed}</b> of {info.total} faculty account{info.total === 1 ? '' : 's'} no longer use the default password.
          </span>
        )}
        {info && info.changed > 0 && (
          <button className="btn btn-primary" onClick={() => setOpen(true)}><RotateCcw size={15} /> Reset {info.changed} to default</button>
        )}
      </div>
      <Modal open={open} onClose={() => { setOpen(false); setWord(''); }} title="Reset faculty passwords" width={460}>
        <div style={{ display: 'grid', gap: 12, fontSize: 13.5 }}>
          <div><b>{info?.changed}</b> faculty account{info?.changed === 1 ? '' : 's'} will get the default password <code>{info?.default}</code>, be signed out everywhere, and have to set a new password at the next sign-in. This includes faculty with Exam Cell access. It cannot be undone.</div>
          <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Type RESET to confirm</span>
            <input className="input" value={word} onChange={(e) => setWord(e.target.value)} placeholder="RESET" /></label>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost" onClick={() => { setOpen(false); setWord(''); }}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || word !== 'RESET'} onClick={reset}>{busy ? <Loader2 size={15} className="spin" /> : <RotateCcw size={15} />} Reset passwords</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
