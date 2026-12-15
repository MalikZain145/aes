/**
 * Student Portal → ID Card. Shows the student's own digital ID card (front + back with the
 * secure QR) once the Office of Student Affairs has put a photo on it; download as PDF / images.
 */
import { useEffect, useState } from 'react';
import { Loader2, Download, Contact as IdIcon, AlertCircle } from 'lucide-react';
import api, { errMsg } from '../../api/client';
import { cardImages, cardPdfBlob, saveBlob } from './cardRender';

export default function MyIdCard({ toast }) {
  const [data, setData] = useState(null);
  const [imgs, setImgs] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off = false; let urls = null;
    api.get('/affairs/my-card')
      .then(async (r) => {
        if (off) return;
        setData(r.data);
        if (r.data.ready) {
          try { urls = await cardImages(r.data.card); if (!off) setImgs(urls); }
          catch (e) { if (!off) setData({ ready: false, error: true, reason: `Your card is ready, but this browser could not draw it (${e.message || 'unknown error'}). Try again, or use another browser.` }); }
        }
      })
      .catch((e) => { if (!off) setData({ ready: false, error: true, reason: errMsg(e, 'Could not load your ID card. Check your internet connection and try again.') }); });
    return () => { off = true; if (urls) { URL.revokeObjectURL(urls.front); URL.revokeObjectURL(urls.back); } };
  }, []);

  const file = (part) => `${data.card.regNo}_ID_Card${part ? `_${part}` : ''}`.replace(/[^A-Za-z0-9_-]+/g, '_');
  const pdf = async () => {
    setBusy(true);
    try { saveBlob(await cardPdfBlob(data.card), `${file()}.pdf`); }
    catch (e) { toast.error(e.message || 'Could not make the PDF.'); }
    finally { setBusy(false); }
  };
  const img = (which) => saveBlob(which === 'front' ? imgs.frontBlob : imgs.backBlob, `${file(which === 'front' ? 'Front' : 'Back')}.jpg`);

  if (!data) return <div className="card" style={{ padding: 30, textAlign: 'center' }}><Loader2 size={20} className="spin" /></div>;
  if (!data.ready) {
    return (
      <div className="card" style={{ padding: 22, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        {data.blocked ? <AlertCircle size={22} style={{ color: 'var(--err)', flex: 'none' }} /> : <IdIcon size={22} style={{ color: 'var(--ink-600)', flex: 'none' }} />}
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{data.blocked ? 'ID card blocked' : data.error ? 'Could not show your ID card' : 'Your ID card is not ready yet'}</div>
          <div style={{ fontSize: 13.5, color: 'var(--text-soft)' }}>{data.reason}</div>
        </div>
      </div>
    );
  }
  const c = data.card;
  return (
    <div className="card" style={{ padding: 20, display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 16 }}>Digital Student ID Card</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>{c.regNo} · valid upto {c.expiryText}</div>
        </div>
        {c.expired
          ? <span className="badge" style={{ background: 'var(--err-bg)', color: 'var(--err)' }}>Expired — contact Student Affairs</span>
          : <span className="badge" style={{ background: 'var(--ok-bg)', color: 'var(--ok)' }}>Valid</span>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary btn-sm" disabled={busy || !imgs} onClick={pdf}>{busy ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Download PDF</button>
          <button className="btn btn-ghost btn-sm" disabled={!imgs} onClick={() => img('front')}><Download size={14} /> Front</button>
          <button className="btn btn-ghost btn-sm" disabled={!imgs} onClick={() => img('back')}><Download size={14} /> Back</button>
        </div>
      </div>
      {!imgs ? <div style={{ padding: 30, textAlign: 'center' }}><Loader2 size={20} className="spin" /></div> : (
        <div style={{ display: 'flex', gap: 18, justifyContent: 'center', flexWrap: 'wrap' }}>
          {['front', 'back'].map((k) => (
            <img key={k} src={imgs[k]} alt={`ID card ${k}`} style={{ width: 'min(260px, 44vw)', borderRadius: 14, boxShadow: '0 8px 24px rgba(6,40,24,.22)' }} />
          ))}
        </div>
      )}
      <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>The QR on the back is checked by the university gate scanner. Do not share it — if your card is lost, tell the Office of Student Affairs so they can block it.</div>
    </div>
  );
}
