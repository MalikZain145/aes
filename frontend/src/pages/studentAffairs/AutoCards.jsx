/**
 * Student Affairs → "Student ID Cards (ERP)".
 *  • The list = the students in the uploaded ERP data (Student Courses / registration report).
 *  • A student's card is MADE when their photo is on it; only then is it on their portal.
 *  • Drop / choose the photos folder (or a ZIP): every photo is taken one by one, matched to
 *    the student by its file name (Registration No, its last digits, or the student's name),
 *    and the card with the secure QR is made and sent to the student's portal.
 * Photos are recognised by their content, so files without an extension work too.
 */
import { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import api, { errMsg } from '../../api/client';
import { loadAffairsLibs } from './libs';
import { photoForUpload, saveBlob } from './cardRender';

/* ---------- what is this file? (by its first bytes, not its name) ---------- */
function sniff(b) {
  if (!b || b.length < 4) return '';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    return /hei|hev|mif/.test(brand) ? 'image/heic' : /avif|avis/.test(brand) ? 'image/avif' : '';
  }
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2A) || (b[0] === 0x4D && b[1] === 0x4D && b[3] === 0x2A)) return 'image/tiff';
  if (b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04) return 'zip';
  return '';
}
const head = async (blob) => new Uint8Array(await blob.slice(0, 16).arrayBuffer());
const baseName = (n) => String(n).replace(/^.*[\\/]/, '');

/* every File inside dropped folders (drag & drop of a folder gives only the folder itself) */
async function filesFromDrop(dt) {
  const entries = [...(dt.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
  if (!entries.length) return [...(dt.files || [])];
  const out = [];
  const walk = async (en) => {
    if (en.isFile) { out.push(await new Promise((res, rej) => en.file(res, rej))); return; }
    if (en.isDirectory) {
      const reader = en.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

export default function AutoCards({ toast }) {
  const [info, setInfo] = useState(null);
  const [expiry, setExpiry] = useState('');
  const [saving, setSaving] = useState(false);
  const [run, setRun] = useState(null);
  const [log, setLog] = useState([]);
  const [over, setOver] = useState(false);
  const [list, setList] = useState(null);
  const [status, setStatus] = useState('missing');
  const [q, setQ] = useState(''); const [qLive, setQLive] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const cancel = useRef(false);
  const folderRef = useRef(null); const filesRef = useRef(null);

  const loadInfo = async () => {
    try { const r = await api.get('/affairs/auto/status'); setInfo(r.data); if (r.data.expiry) setExpiry((e) => e || r.data.expiry); }
    catch (e) { toast.error(errMsg(e, 'Could not load the students.')); }
  };
  const loadList = async () => {
    try { const r = await api.get('/affairs/auto/students', { params: { status, q: qLive, page } }); setList(r.data); }
    catch (e) { toast.error(errMsg(e, 'Could not load the list.')); setList({ items: [], total: 0, page: 1, pages: 1 }); }
  };
  useEffect(() => { loadInfo(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => { setQLive(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { loadList(); }, [status, qLive, page]);   // eslint-disable-line react-hooks/exhaustive-deps

  const saveExpiry = async () => {
    setSaving(true);
    try { await api.post('/affairs/auto/settings', { expiry }); toast.success('Saved.'); loadInfo(); }
    catch (e) { toast.error(errMsg(e)); }
    finally { setSaving(false); }
  };
  const addLog = (msg, cls) => setLog((l) => [{ id: Math.random(), msg, cls }, ...l].slice(0, 500));

  /* collect photos from files / folders / zips — recognised by content */
  async function collect(files) {
    const items = []; const other = [];
    for (const f of files) {
      if (/(^|\/)(__MACOSX|\.)/.test(f.webkitRelativePath || '') || baseName(f.name).startsWith('.')) continue;
      let kind = '';
      try { kind = sniff(await head(f)); } catch { /* unreadable */ }
      if (kind === 'zip' || (!kind && /\.zip$/i.test(f.name))) {
        try {
          const { JSZip } = await loadAffairsLibs();
          const zip = await JSZip.loadAsync(f);
          for (const e of Object.values(zip.files)) {
            if (e.dir || /(^|\/)(__MACOSX|\.)/.test(e.name)) continue;
            const u8 = await e.async('uint8array');
            const k = sniff(u8.subarray(0, 16));
            if (k && k !== 'zip') items.push({ name: baseName(e.name), blob: new Blob([u8], { type: k }) });
            else other.push(baseName(e.name));
          }
        } catch (err) { addLog(`✖ ${f.name}: this ZIP could not be opened (${err.message}). Try "Choose folder" instead.`, 'e'); }
      } else if (kind) items.push({ name: baseName(f.name), blob: kind === f.type ? f : new Blob([f], { type: kind }) });
      else other.push(baseName(f.name));
    }
    return { items, other };
  }

  const onFiles = async (files) => {
    if (run && run.running) return;
    if (!info?.expiry) { toast.error('Set the "valid upto" date for the cards first.'); return; }
    if (!files.length) { toast.error('Nothing was selected.'); return; }
    addLog(`Reading ${files.length} file${files.length === 1 ? '' : 's'}…`, '');
    const { items, other } = await collect(files);
    if (other.length) addLog(`${other.length} file${other.length === 1 ? ' is' : 's are'} not a photo and skipped${other.length ? `: ${other.slice(0, 5).join(', ')}${other.length > 5 ? '…' : ''}` : ''}`, 'w');
    if (!items.length) {
      toast.error(`No photos found in ${files.length} file${files.length === 1 ? '' : 's'}. ${other.length ? `Found: ${other.slice(0, 3).join(', ')}` : ''}`);
      return;
    }
    const heic = items.filter((x) => /heic|tiff/.test(x.blob.type)).length;
    if (heic) addLog(`${heic} HEIC/TIFF photo${heic === 1 ? '' : 's'} — the browser may not open these; convert them to JPG if they fail.`, 'w');
    cancel.current = false;
    const st = { done: 0, total: items.length, ok: 0, miss: 0, failed: 0, running: true };
    setRun({ ...st });
    addLog(`Started: ${items.length} photo${items.length === 1 ? '' : 's'}.`, '');
    let i = 0;
    const worker = async () => {
      while (i < items.length && !cancel.current) {
        const it = items[i++];
        try {
          const photo = await photoForUpload(it.blob);
          const r = (await api.post('/affairs/auto/photo', { name: it.name, photo })).data;
          if (r.matched) { st.ok++; addLog(`✔ ${it.name} → ${r.regNo} · ${r.student}${r.replaced ? ' (photo replaced)' : ''}`, 's'); }
          else { st.miss++; addLog(`✖ ${it.name} — ${r.reason}`, 'e'); }
        } catch (err) {
          st.failed++;
          const msg = err?.response ? errMsg(err) : `could not be opened as a photo (${err.message || 'unknown'})`;
          addLog(`✖ ${it.name} — ${msg}`, 'e');
          if (err?.response?.status === 400 && /valid upto/i.test(msg)) cancel.current = true;
        }
        st.done++; setRun({ ...st });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    st.running = false; setRun({ ...st });
    addLog(`${cancel.current ? 'Stopped' : 'Finished'}: ${st.ok} card${st.ok === 1 ? '' : 's'} made, ${st.miss} not matched${st.failed ? `, ${st.failed} failed` : ''}.`, st.miss || st.failed ? 'w' : 's');
    toast.success(`${st.ok} ID card${st.ok === 1 ? '' : 's'} made — those students can see them on their portal now.`);
    loadInfo(); loadList();
  };

  const exportList = async () => {
    setExporting(true);
    try {
      const r = await api.get('/affairs/auto/students', { params: { status, q: qLive, all: 1 } });
      const rows = r.data.items.map((x) => ({
        'Registration No': x.regNo, Name: x.name, Program: x.program, Batch: x.batch,
        'ID card': x.blocked ? 'Blocked' : x.ready ? 'Made — on portal' : 'Not made — photo needed',
        'Photo file': x.photoName || '', 'Made on': x.readyAt ? new Date(x.readyAt).toLocaleString() : '',
      }));
      const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 'Registration No': 'No students' }]);
      ws['!cols'] = [22, 28, 26, 14, 24, 22, 20].map((w) => ({ wch: w }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'ID Cards');
      const tag = status === 'ready' ? 'Made' : status === 'missing' ? 'Not_Made' : 'All';
      saveBlob(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], { type: 'application/octet-stream' }), `Student_ID_Cards_${tag}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) { toast.error(errMsg(e, 'Could not make the Excel file.')); }
    finally { setExporting(false); }
  };

  const pct = run ? Math.round((run.done / Math.max(1, run.total)) * 100) : 0;
  const TABS = [['missing', `Not made${info ? ` (${info.missing})` : ''}`], ['ready', `Made${info ? ` (${info.ready})` : ''}`], ['', `All${info ? ` (${info.students})` : ''}`]];

  return (
    <section>
      <h1>Student ID Cards — from the ERP data</h1>
      <p className="sa-lead">Every student in the uploaded ERP data is listed here. Drop the photos folder: each photo is matched to its student by the file name, the card with the secure QR is made, and it appears on that student&apos;s portal.</p>

      {info && (
        <header className="sa-stats" style={{ marginBottom: 14, gridTemplateColumns: 'repeat(3,1fr)' }}>
          <div className="sa-stat"><b>{info.students.toLocaleString()}</b><span>Students in the ERP data</span></div>
          <div className="sa-stat ok"><b>{info.ready.toLocaleString()}</b><span>ID card made — on their portal</span></div>
          <div className={`sa-stat ${info.missing ? 'warn' : 'ok'}`}><b>{info.missing.toLocaleString()}</b><span>Not made — photo needed</span></div>
        </header>
      )}
      {info && info.students === 0 && (
        <div className="sa-card" style={{ borderColor: 'var(--sa-warn)' }}><p className="sa-hint" style={{ margin: 0 }}>No ERP data is uploaded yet. The Exam Cell uploads it in <b>Student Courses</b> (the registration report).</p></div>
      )}

      <div className="sa-grid2">
        <div className="sa-card">
          <h3>1 · Valid upto</h3>
          <p className="sa-hint">Printed on every card and checked by the gate scanner.</p>
          <div className="sa-row">
            <input className="sa-inp" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            <button type="button" className="sa-btn primary" disabled={saving || !expiry} onClick={saveExpiry}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
          {info && (info.expiry
            ? <p className="sa-hint">Current: <b>{info.expiryText}</b></p>
            : <p className="sa-hint" style={{ color: 'var(--sa-warn)' }}>Not set yet — set it before uploading photos.</p>)}
        </div>

        <div className="sa-card">
          <h3>2 · Photos</h3>
          <div
            className={`sa-drop${over ? ' over' : ''}`} style={{ minHeight: 110 }}
            onDragEnter={(e) => { e.preventDefault(); setOver(true); }}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={(e) => { e.preventDefault(); setOver(false); }}
            onDrop={async (e) => { e.preventDefault(); setOver(false); onFiles(await filesFromDrop(e.dataTransfer)); }}
          >
            <div className="sa-drop-ic">🖼</div>
            <div className="sa-drop-t">Drag the photos folder or ZIP here</div>
            <div className="sa-drop-s">File name = Registration No (e.g. AUIC-SG23-7828.jpg or 7828.jpg). Files without an extension work too.</div>
          </div>
          <div className="sa-row">
            <button type="button" className="sa-btn primary" onClick={() => folderRef.current && folderRef.current.click()}>Choose folder</button>
            <button type="button" className="sa-btn ghost" onClick={() => filesRef.current && filesRef.current.click()}>Choose photos or ZIP</button>
            <input ref={folderRef} type="file" hidden multiple webkitdirectory="" directory="" onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
            <input ref={filesRef} type="file" hidden multiple onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
          </div>
          {run && (
            <div style={{ marginTop: 12 }}>
              <div className="sa-bar"><i style={{ width: `${pct}%` }} /></div>
              <p className="sa-hint">
                {run.done} / {run.total} · <b style={{ color: 'var(--sa-ok)' }}>{run.ok} card{run.ok === 1 ? '' : 's'} made</b> · {run.miss} not matched{run.failed ? ` · ${run.failed} failed` : ''}
                {run.running && <button type="button" className="sa-btn ghost danger sm" style={{ marginLeft: 10 }} onClick={() => { cancel.current = true; }}>Stop</button>}
              </p>
            </div>
          )}
        </div>
      </div>

      {log.length > 0 && <div className="sa-card"><h3>Photo log</h3><div className="sa-log">{log.map((l) => <div key={l.id} className={l.cls}>{l.msg}</div>)}</div></div>}

      <div className="sa-card">
        <div className="sa-row between" style={{ marginTop: 0 }}>
          <div className="sa-row" style={{ marginTop: 0 }}>
            {TABS.map(([k, label]) => (
              <button key={k || 'all'} type="button" className={`sa-btn sm ${status === k ? 'primary' : 'ghost'}`} onClick={() => { setStatus(k); setPage(1); }}>{label}</button>
            ))}
          </div>
          <div className="sa-row" style={{ marginTop: 0 }}>
            <input className="sa-inp" placeholder="Search reg no, name, program" value={q} onChange={(e) => setQ(e.target.value)} />
            <button type="button" className="sa-btn ghost sm" disabled={exporting} onClick={exportList}>{exporting ? 'Preparing…' : 'Download Excel'}</button>
          </div>
        </div>
        <div className="sa-tablewrap" style={{ maxHeight: 460 }}>
          <table className="sa-tbl">
            <thead><tr><th>Registration No</th><th>Name</th><th>Program</th><th>Batch</th><th>ID card</th><th>Photo file</th></tr></thead>
            <tbody>
              {!list ? <tr><td colSpan={6} className="sa-empty">Loading…</td></tr>
                : list.items.length === 0 ? <tr><td colSpan={6} className="sa-empty">{status === 'missing' ? 'Every student has a card.' : 'No students.'}</td></tr>
                  : list.items.map((x) => (
                    <tr key={x.regNo}>
                      <td className="sa-mono">{x.regNo}</td><td>{x.name}</td><td>{x.program}</td><td>{x.batch}</td>
                      <td>{x.blocked ? <span className="sa-badge expired">Blocked</span> : x.ready ? <span className="sa-badge valid">Made</span> : <span className="sa-badge nf">Photo needed</span>}</td>
                      <td>{x.photoName ? <code>{x.photoName}</code> : <span className="sa-muted">name it <code>{x.regNo}.jpg</code></span>}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
        {list && list.pages > 1 && (
          <div className="sa-row between">
            <span className="sa-muted">{list.total.toLocaleString()} students · page {list.page} of {list.pages}</span>
            <span className="sa-row" style={{ marginTop: 0 }}>
              <button type="button" className="sa-btn ghost sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button type="button" className="sa-btn ghost sm" disabled={page >= list.pages} onClick={() => setPage(page + 1)}>Next</button>
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
