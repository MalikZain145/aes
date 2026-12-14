/**
 * Sign-in Records — every student, faculty member and Exam Cell / Finance / Student
 * Affairs account with the last sign-in and its IP address; click a person for the full
 * history; download an Excel report (summary + every sign-in with IP and device).
 * Main Controller account only.
 */
import { useEffect, useState } from 'react';
import { History, Search, Download, Loader2, Globe, Monitor, ShieldAlert, Users, CalendarClock, ChevronLeft, ChevronRight, Activity } from 'lucide-react';
import api, { errMsg } from '../api/client';
import { downloadFile } from '../api/download';
import { PageHeader, Modal, EmptyState } from '../components/ui';
import ScrollX from '../components/ScrollX';

const GROUPS = [
  { key: 'all', label: 'Everyone' },
  { key: 'student', label: 'Students' },
  { key: 'faculty', label: 'Faculty' },
  { key: 'examcell', label: 'Exam Cell' },
  { key: 'finance', label: 'Finance' },
  { key: 'affairs', label: 'Student Affairs' },
  { key: 'recent', label: 'Live log' },
];
const when = (d) => (d ? new Date(d).toLocaleString() : 'Never');
function ago(d) {
  if (!d) return '';
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
const STATUS_STYLE = {
  success: { background: 'var(--ok-bg)', color: 'var(--ok)' },
  'wrong-password': { background: 'var(--warn-bg)', color: 'var(--warn)' },
  'wrong-page': { background: 'var(--warn-bg)', color: 'var(--warn)' },
  locked: { background: 'var(--err-bg)', color: 'var(--err)' },
};
const Status = ({ r }) => <span className="badge" style={STATUS_STYLE[r.status] || {}}>{r.statusLabel}</span>;

export default function SignInRecords() {
  const [group, setGroup] = useState('all');
  const [q, setQ] = useState('');
  const [qLive, setQLive] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [person, setPerson] = useState(null);      // { user, items } | 'loading'
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [busyDl, setBusyDl] = useState(false);

  useEffect(() => { const t = setTimeout(() => { setQLive(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);

  useEffect(() => {
    let off = false;
    setData(null); setError('');
    const req = group === 'recent'
      ? api.get('/sign-ins/recent', { params: { limit: 200, failed: failedOnly ? 1 : 0 } })
      : api.get('/sign-ins/users', { params: { group, q: qLive, page } });
    req.then((r) => { if (!off) setData(r.data); })
      .catch((err) => { if (!off) setError(errMsg(err, 'Could not load sign-in records.')); });
    return () => { off = true; };
  }, [group, qLive, page, failedOnly]);

  const openPerson = async (id) => {
    setPerson('loading');
    try { const r = await api.get(`/sign-ins/users/${id}`); setPerson(r.data); }
    catch (err) { setPerson(null); setError(errMsg(err, 'Could not load the history.')); }
  };

  const download = async (userId) => {
    setBusyDl(true);
    const p = new URLSearchParams();
    if (userId) p.set('user', userId);
    else { p.set('group', group === 'recent' ? 'all' : group); if (qLive) p.set('q', qLive); }
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    try { await downloadFile(`/sign-ins/report.xlsx?${p.toString()}`, 'Sign-in_Records.xlsx'); }
    finally { setBusyDl(false); }
  };

  const s = data?.summary;

  return (
    <div>
      <PageHeader eyebrow="Security" title="Sign-in Records"
        subtitle="Who signed in, when and from which IP address — students, faculty, Exam Cell, Finance and Student Affairs. Download the full history as an Excel report." />

      <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {GROUPS.map((g) => (
            <button key={g.key} className={`btn btn-sm ${group === g.key ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setGroup(g.key); setPage(1); }}>
              {g.key === 'recent' && <Activity size={13} />} {g.label}
            </button>
          ))}
        </div>

        {group !== 'recent' && s && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
            {[
              { label: 'Accounts', value: s.accounts, icon: Users },
              { label: 'Signed in (24 h)', value: s.today, icon: CalendarClock },
              { label: 'Signed in (7 days)', value: s.week, icon: History },
              { label: 'Never signed in', value: s.never, icon: Users },
              { label: 'Failed attempts (24 h)', value: s.failedToday, icon: ShieldAlert },
            ].map((c) => (
              <div key={c.label} className="card" style={{ padding: '12px 14px' }}>
                <div style={{ fontSize: 12, color: 'var(--text-faint)', display: 'flex', gap: 6, alignItems: 'center' }}><c.icon size={13} /> {c.label}</div>
                <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{c.value.toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}

        <div className="card" style={{ padding: 14, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          {group !== 'recent' ? (
            <label style={{ flex: '1 1 240px' }}><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Search</span>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-faint)' }} />
                <input className="input" style={{ paddingLeft: 30 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, username, reg. no. or IP" />
              </div></label>
          ) : (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flex: '1 1 240px' }}>
              <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} /> Show failed attempts only
            </label>
          )}
          <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Report from</span>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label><span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>to</span>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <button className="btn btn-primary" disabled={busyDl} onClick={() => download()}>
            {busyDl ? <Loader2 size={15} className="spin" /> : <Download size={15} />} Download report
          </button>
        </div>

        {error && <div className="card" style={{ padding: 14, color: 'var(--err)', fontSize: 13.5 }}>{error}</div>}

        {!error && (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {!data ? <div style={{ padding: 30, textAlign: 'center' }}><Loader2 size={20} className="spin" /></div>
              : group === 'recent' ? (
                data.items.length === 0 ? <EmptyState icon={History} title="No sign-ins yet" message="Sign-ins appear here as people sign in." />
                  : (
                    <ScrollX className="rsp-x">
                      <table className="data-table">
                        <thead><tr><th>When</th><th>Name</th><th>Username / Reg. No.</th><th>Role</th><th>Result</th><th>Opened</th><th>IP address</th><th>Device</th></tr></thead>
                        <tbody>
                          {data.items.map((r) => (
                            <tr key={r.id} style={{ cursor: r.user ? 'pointer' : 'default' }} onClick={() => r.user && openPerson(r.user)}>
                              <td style={{ whiteSpace: 'nowrap' }}>{when(r.at)}<div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>{ago(r.at)}</div></td>
                              <td style={{ fontWeight: 600 }}>{r.name || '—'}</td>
                              <td>{r.regNo || r.username}</td>
                              <td>{r.roleLabel}</td>
                              <td><Status r={r} /></td>
                              <td>{r.opened || '—'}</td>
                              <td style={{ fontFamily: 'Consolas, monospace', fontSize: 12.5 }}>{r.ip || '—'}</td>
                              <td style={{ fontSize: 12.5, color: 'var(--text-soft)' }}>{r.device || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollX>
                  )
              ) : data.items.length === 0 ? <EmptyState icon={Users} title="No accounts" message={qLive ? `Nothing matches “${qLive}”.` : 'No accounts in this group.'} />
                : (
                  <>
                    <ScrollX className="rsp-x">
                      <table className="data-table">
                        <thead><tr><th>Name</th><th>Username / Reg. No.</th><th>Role</th><th>Last sign-in</th><th>Last IP</th><th style={{ textAlign: 'right' }}>Sign-ins</th><th style={{ textAlign: 'right' }}>Failed</th></tr></thead>
                        <tbody>
                          {data.items.map((u) => (
                            <tr key={u.id} style={{ cursor: 'pointer' }} onClick={() => openPerson(u.id)} title="Show the full sign-in history">
                              <td style={{ fontWeight: 600 }}>{u.name}{!u.active && <span className="badge" style={{ marginLeft: 6, background: 'var(--err-bg)', color: 'var(--err)' }}>Deactivated</span>}</td>
                              <td>{u.regNo || u.username}</td>
                              <td>{u.roleLabel}{u.examCellTitle && u.role === 'faculty' ? <div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>{u.examCellTitle}</div> : u.designation ? <div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>{u.designation}</div> : null}</td>
                              <td style={{ whiteSpace: 'nowrap' }}>{u.lastLogin ? <>{when(u.lastLogin)}<div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>{ago(u.lastLogin)}</div></> : <span style={{ color: 'var(--text-faint)' }}>Never</span>}</td>
                              <td style={{ fontFamily: 'Consolas, monospace', fontSize: 12.5 }}>{u.lastLoginIp || '—'}</td>
                              <td style={{ textAlign: 'right' }}>{u.signIns}</td>
                              <td style={{ textAlign: 'right', color: u.failed ? 'var(--warn)' : undefined }}>{u.failed}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollX>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderTop: '1px solid var(--line)', fontSize: 12.5, color: 'var(--text-faint)' }}>
                      {data.total.toLocaleString()} accounts · page {data.page} of {data.pages}
                      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                        <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /> Previous</button>
                        <button className="btn btn-ghost btn-sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next <ChevronRight size={14} /></button>
                      </span>
                    </div>
                  </>
                )}
          </div>
        )}
        <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>
          Every sign-in to a known account is recorded — successful ones, wrong passwords, locked accounts and use of the wrong sign-in page. The report has two sheets: a summary per person and every sign-in with its IP address and device.
        </div>
      </div>

      <Modal open={!!person} onClose={() => setPerson(null)} title="Sign-in history" width={820}>
        {person === 'loading' ? <div style={{ padding: 30, textAlign: 'center' }}><Loader2 size={20} className="spin" /></div>
          : person && (
            <div style={{ display: 'grid', gap: 12, fontSize: 13.5 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 16 }}>{person.user.name}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>{person.user.regNo || person.user.username} · {person.user.roleLabel}</div>
                </div>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 14, fontSize: 12.5, color: 'var(--text-soft)' }}>
                  <span><Globe size={13} /> Last IP <b style={{ fontFamily: 'Consolas, monospace' }}>{person.user.lastLoginIp || '—'}</b></span>
                  <span>{person.user.signIns} sign-ins · {person.user.failed} failed</span>
                </div>
                <button className="btn btn-primary btn-sm" disabled={busyDl} onClick={() => download(person.user.id)}><Download size={13} /> Download</button>
              </div>
              {person.items.length === 0 ? <div style={{ color: 'var(--text-faint)', padding: '10px 0' }}>No sign-ins recorded yet{person.user.lastLogin ? ` (last sign-in ${when(person.user.lastLogin)}, before records were kept)` : ''}.</div>
                : (
                  <ScrollX className="rsp-x" style={{ maxHeight: 420, overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead><tr><th>When</th><th>Result</th><th>Opened</th><th>IP address</th><th>Device</th></tr></thead>
                      <tbody>
                        {person.items.map((r) => (
                          <tr key={r.id}>
                            <td style={{ whiteSpace: 'nowrap' }}>{when(r.at)}</td>
                            <td><Status r={r} /></td>
                            <td>{r.opened || '—'}</td>
                            <td style={{ fontFamily: 'Consolas, monospace', fontSize: 12.5 }}>{r.ip || '—'}</td>
                            <td style={{ fontSize: 12.5 }}><Monitor size={12} /> {r.device || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollX>
                )}
              {person.more && <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>Showing the latest 1,000 — the downloaded report has all of them.</div>}
            </div>
          )}
      </Modal>
    </div>
  );
}
