/**
 * Exam Cell accounts — the main Controller account (examination@abasynisb.edu.pk)
 * creates the Exam Cell staff logins (Deputy Controller Examination, Assistant
 * Controller …). Staff have the same Exam Cell rights; the main account does not use
 * messaging. Each new account gets a temporary password and a welcome email.
 */
import { useEffect, useState } from 'react';
import { UserPlus, Loader2, Mail, ShieldCheck, Copy, Power, RefreshCw, CheckCircle2, Info, KeyRound } from 'lucide-react';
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
