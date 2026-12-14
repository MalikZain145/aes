/**
 * Messaging dock — a launcher button (bottom-right) that opens the chat panel.
 *   • Chats: direct messages (faculty ↔ Exam Cell ↔ faculty), search a person by name.
 *   • Groups: class groups (teacher / lab instructor creates; students added automatically).
 *   • Announcements: Exam Cell broadcasts to students, faculty or everyone.
 *   • Any file type (video included), voice messages, replies, reports.
 * Live over Socket.IO; falls back to polling if the socket cannot connect.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  MessageCircle, X, ArrowLeft, Search, Plus, Send, Paperclip, Mic, Square, Users, Megaphone,
  ShieldAlert, Loader2, Reply, Flag, Trash2, Crown, UserMinus, RefreshCw, Info, Lock, FileText,
  Download, AlertTriangle, ChevronRight, Check, LogOut,
} from 'lucide-react';
import { io } from 'socket.io-client';
import api, { errMsg } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import './chat.css';

const ROLE_LABEL = { admin: 'Exam Cell', faculty: 'Faculty', student: 'Student' };
const AUD_LABEL = { students: 'Students', faculty: 'Faculty', all: 'Students & faculty' };
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const time = (d) => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayOf = (d) => new Date(d).toDateString();
const dayLabel = (d) => {
  const x = new Date(d); const t = new Date();
  if (x.toDateString() === t.toDateString()) return 'Today';
  const y = new Date(t); y.setDate(t.getDate() - 1);
  if (x.toDateString() === y.toDateString()) return 'Yesterday';
  return x.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: x.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
};
const ago = (d) => {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return time(d);
  return new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
const sizeOf = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);

/* ── authorised media (files need the auth header) ───────────────────────── */
const blobCache = new Map();
async function fileUrl(fileId) {
  if (blobCache.has(fileId)) return blobCache.get(fileId);
  const p = api.get(`/chat/files/${fileId}`, { responseType: 'blob' }).then((r) => URL.createObjectURL(r.data));
  blobCache.set(fileId, p);
  p.catch(() => blobCache.delete(fileId));
  return p;
}

function Attachment({ f, voice }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState(false);
  const media = /^(image|video|audio)\//.test(f.mime || '') || voice;
  useEffect(() => { if (media) fileUrl(f.fileId).then(setUrl).catch(() => setErr(true)); }, [f.fileId, media]);
  const download = async () => {
    try {
      const u = await fileUrl(f.fileId);
      const a = document.createElement('a'); a.href = u; a.download = f.name || 'file'; document.body.appendChild(a); a.click(); a.remove();
    } catch { setErr(true); }
  };
  if (voice || (f.mime || '').startsWith('audio/')) {
    return url ? <audio className="ch-audio" src={url} controls preload="metadata" /> : <div className="ch-file-load">{err ? 'Could not load audio' : <Loader2 size={14} className="spin" />}</div>;
  }
  if ((f.mime || '').startsWith('image/')) {
    return url ? <img className="ch-img" src={url} alt={f.name} onClick={() => window.open(url, '_blank')} /> : <div className="ch-file-load ch-media-ph">{err ? 'Could not load image' : <Loader2 size={16} className="spin" />}</div>;
  }
  if ((f.mime || '').startsWith('video/')) {
    return url ? <video className="ch-video" src={url} controls preload="metadata" /> : <div className="ch-file-load ch-media-ph">{err ? 'Could not load video' : <Loader2 size={16} className="spin" />}</div>;
  }
  return (
    <button type="button" className="ch-doc" onClick={download} title={`Download ${f.name}`}>
      <span className="ch-doc-ic"><FileText size={18} /></span>
      <span className="ch-doc-t"><b>{f.name}</b><small>{sizeOf(f.size)}</small></span>
      <Download size={15} />
    </button>
  );
}

export default function ChatDock() {
  const { user } = useAuth();
  const toast = useToast();
  const role = user?.role;
  const enabled = ['admin', 'faculty', 'student'].includes(role);

  const [open, setOpen] = useState(false);
  const [me, setMe] = useState(null);
  const [convs, setConvs] = useState([]);
  const [view, setView] = useState('list');        // list | chat | people | group | info | broadcast | moderation
  const [active, setActive] = useState(null);      // conversation summary
  const [msgs, setMsgs] = useState([]);
  const [more, setMore] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [unread, setUnread] = useState(0);
  const [typing, setTyping] = useState(null);
  const [live, setLive] = useState(false);
  const [modCount, setModCount] = useState(0);
  const activeRef = useRef(null); activeRef.current = active;
  const openRef = useRef(false); openRef.current = open;
  const sockRef = useRef(null);
  const meRef = useRef(null); meRef.current = me;

  const loadMe = useCallback(async () => {
    try { const r = await api.get('/chat/me'); setMe(r.data); } catch { /* ignore */ }
  }, []);
  const loadConvs = useCallback(async () => {
    try {
      const r = await api.get('/chat/conversations');
      setConvs(r.data.items || []);
      setUnread((r.data.items || []).reduce((s, c) => s + (c.unread || 0), 0));
    } catch { /* ignore */ }
  }, []);
  const loadUnread = useCallback(async () => {
    try { const r = await api.get('/chat/unread'); setUnread(r.data.total || 0); } catch { /* ignore */ }
  }, []);

  // is messaging on for this account? (the main Controller account has it off)
  const [allowed, setAllowed] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    api.get('/chat/me').then((r) => { setAllowed(!r.data.disabled); if (!r.data.disabled) setMe(r.data); }).catch(() => setAllowed(false));
  }, [enabled]);

  // socket + first load
  useEffect(() => {
    if (!enabled || !allowed) return undefined;
    loadUnread();
    const token = localStorage.getItem('abasyn_token');
    const s = io({ path: '/socket.io', auth: { token }, transports: ['websocket', 'polling'], reconnectionDelayMax: 10000 });
    sockRef.current = s;
    s.on('connect', () => setLive(true));
    s.on('disconnect', () => setLive(false));
    s.on('chat:message', (m) => {
      const a = activeRef.current;
      if (a && a.id === m.conv && openRef.current) {
        setMsgs((list) => (list.some((x) => x.id === m.id) ? list : [...list, { ...m, mine: !!meRef.current && m.sender === meRef.current.id }]));
        api.post(`/chat/conversations/${m.conv}/read`).catch(() => {});
      } else if (m.kind !== 'system') {
        setUnread((n) => n + 1);
      }
      setConvs((list) => {
        const i = list.findIndex((c) => c.id === m.conv);
        if (i < 0) { loadConvs(); return list; }
        const c = { ...list[i], lastMessageAt: m.createdAt, lastPreview: m.kind === 'voice' ? 'Voice message' : (m.text || (m.files[0] && m.files[0].name) || ''), unread: a && a.id === m.conv && openRef.current ? 0 : (list[i].unread || 0) + (m.kind === 'system' ? 0 : 1) };
        return [c, ...list.slice(0, i), ...list.slice(i + 1)];
      });
    });
    s.on('chat:deleted', ({ id }) => setMsgs((list) => list.map((m) => (m.id === id ? { ...m, deleted: true, text: '', files: [] } : m))));
    s.on('chat:conversation', () => loadConvs());
    s.on('chat:removed', ({ conv }) => { setConvs((l) => l.filter((c) => c.id !== conv)); if (activeRef.current?.id === conv) { setActive(null); setView('list'); } });
    s.on('chat:warning', ({ text }) => toast.error(text));
    s.on('chat:restricted', ({ restricted }) => { loadMe(); if (restricted) toast.error('You have been restricted from sending messages. Please contact the Exam Cell.'); else toast.success('Your chat restriction was lifted.'); });
    s.on('chat:moderation', (d) => { setModCount((n) => n + 1); toast.error(`Student ${d.regNo} was restricted for repeated abusive language.`); });
    s.on('typing', (d) => { if (activeRef.current?.id === d.conv) { setTyping(d.name); clearTimeout(s._tt); s._tt = setTimeout(() => setTyping(null), 2500); } });
    const poll = setInterval(() => { if (!s.connected && document.visibilityState === 'visible') { loadUnread(); if (openRef.current) loadConvs(); } }, 20000);
    return () => { clearInterval(poll); s.disconnect(); sockRef.current = null; };
  }, [enabled, allowed]); // eslint-disable-line

  useEffect(() => { if (open) loadConvs(); }, [open, loadConvs]);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('abasyn:chat-open', onOpen);
    return () => window.removeEventListener('abasyn:chat-open', onOpen);
  }, []);

  const openConv = async (c) => {
    setActive(c); setView('chat'); setMsgs([]); setLoadingMsgs(true); setTyping(null);
    try {
      const r = await api.get(`/chat/conversations/${c.id}/messages`);
      setMsgs(r.data.items); setMore(r.data.more); setActive(r.data.conversation);
      setConvs((l) => l.map((x) => (x.id === c.id ? { ...x, unread: 0 } : x)));
      setUnread((n) => Math.max(0, n - (c.unread || 0)));
    } catch (err) { toast.error(errMsg(err, 'Could not open the conversation.')); setView('list'); }
    finally { setLoadingMsgs(false); }
  };

  const loadOlder = async () => {
    if (!active || !msgs.length) return;
    const r = await api.get(`/chat/conversations/${active.id}/messages`, { params: { before: msgs[0].createdAt } });
    setMsgs((l) => [...r.data.items, ...l]); setMore(r.data.more);
  };

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return convs.filter((c) => (tab === 'all' || (tab === 'dm' && c.type === 'dm') || (tab === 'group' && c.type === 'group') || (tab === 'broadcast' && c.type === 'broadcast'))
      && (!t || `${c.title} ${c.lastPreview}`.toLowerCase().includes(t)));
  }, [convs, tab, q]);

  if (!enabled || !allowed) return null;

  return (
    <>
      <motion.button className="ch-launch" onClick={() => setOpen((o) => !o)} aria-label="Messages"
        whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
        <AnimatePresence mode="wait" initial={false}>
          {open
            ? <motion.span key="x" initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }}><X size={22} /></motion.span>
            : <motion.span key="m" initial={{ rotate: 90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: -90, opacity: 0 }}><MessageCircle size={22} /></motion.span>}
        </AnimatePresence>
        {!open && unread > 0 && <span className="ch-badge">{unread > 99 ? '99+' : unread}</span>}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div className="ch-panel" initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: 0.97 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
            {view === 'list' && (
              <ListView me={me} convs={filtered} tab={tab} setTab={setTab} q={q} setQ={setQ} live={live} modCount={modCount}
                onOpen={openConv} onClose={() => setOpen(false)} onView={(v) => { if (v === 'moderation') setModCount(0); setView(v); }} />
            )}
            {view === 'chat' && active && (
              <ChatView me={me} conv={active} msgs={msgs} more={more} loading={loadingMsgs} typing={typing} sock={sockRef.current}
                onOlder={loadOlder} onBack={() => { setView('list'); setActive(null); loadConvs(); }} onInfo={() => setView('info')}
                onSent={(m) => setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]))}
                onDeleted={(id) => setMsgs((l) => l.map((m) => (m.id === id ? { ...m, deleted: true, text: '', files: [] } : m)))}
                onReported={(id) => setMsgs((l) => l.map((m) => (m.id === id ? { ...m, reported: true } : m)))} toast={toast} />
            )}
            {view === 'people' && <PeopleView onBack={() => setView('list')} toast={toast} onOpened={(c) => { loadConvs(); openConv(c); }} />}
            {view === 'group' && <NewGroupView onBack={() => setView('list')} toast={toast} onOpened={(c) => { loadConvs(); openConv(c); }} />}
            {view === 'broadcast' && <BroadcastView me={me} onBack={() => setView('list')} toast={toast} onSent={() => { loadConvs(); setView('list'); }} />}
            {view === 'moderation' && <ModerationView onBack={() => setView('list')} toast={toast} />}
            {view === 'info' && active && <InfoView me={me} conv={active} toast={toast} onBack={() => setView('chat')} onLeft={() => { setActive(null); setView('list'); loadConvs(); }} />}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/* ── conversation list ───────────────────────────────────────────────────── */
function ListView({ me, convs, tab, setTab, q, setQ, live, modCount, onOpen, onClose, onView }) {
  const [menu, setMenu] = useState(false);
  const tabs = [['all', 'All'], ['dm', 'Chats'], ['group', 'Groups'], ['broadcast', 'Announcements']].filter(([k]) => k !== 'dm' || me?.canDm);
  const actions = [
    me?.canDm && ['people', MessageCircle, 'New message', 'Search a teacher or Exam Cell member'],
    me?.canCreateGroup && ['group', Users, 'New class group', 'Students of the class are added automatically'],
    me?.canBroadcast && ['broadcast', Megaphone, 'Broadcast', 'Announce to students, faculty or both'],
    me?.canBroadcast && ['moderation', ShieldAlert, 'Moderation', 'Reported and restricted students'],
  ].filter(Boolean);
  return (
    <div className="ch-col">
      <div className="ch-head">
        <div className="ch-head-t">
          <b>Messages</b>
          <small className={live ? 'on' : ''}><i />{live ? 'Live' : 'Connecting…'}</small>
        </div>
        {actions.length > 0 && (
          <div className="ch-menu-wrap">
            <button className="ch-ib" onClick={() => setMenu((m) => !m)} aria-label="New"><Plus size={18} />{modCount > 0 && <span className="ch-dot" />}</button>
            <AnimatePresence>
              {menu && (
                <motion.div className="ch-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                  {actions.map(([k, Ic, l, d]) => (
                    <button key={k} onClick={() => { setMenu(false); onView(k); }}>
                      <span className="ch-menu-ic"><Ic size={16} /></span><span><b>{l}{k === 'moderation' && modCount > 0 ? ` (${modCount})` : ''}</b><small>{d}</small></span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
        <button className="ch-ib" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
      <div className="ch-search">
        <Search size={15} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={me?.canDm ? 'Search conversations…' : 'Search groups…'} />
      </div>
      {me?.canDm && !q && (
        <button className="ch-find" onClick={() => onView('people')}><Search size={14} /> Find a teacher or Exam Cell member to message <ChevronRight size={14} /></button>
      )}
      <div className="ch-tabs">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {me?.restricted && <div className="ch-banner err"><Lock size={14} /> You are restricted from sending messages. Contact the Exam Cell.</div>}
      <div className="ch-list">
        {convs.length === 0 ? (
          <div className="ch-empty">
            <MessageCircle size={28} />
            <b>No conversations yet</b>
            <span>{me?.role === 'student' ? 'Your teachers\' class groups and Exam Cell announcements will appear here.' : 'Start a message or create a class group.'}</span>
          </div>
        ) : convs.map((c) => (
          <button key={c.id} className="ch-item" onClick={() => onOpen(c)}>
            <span className={`ch-av ch-av-${c.type}`}>
              {c.type === 'group' ? <Users size={17} /> : c.type === 'broadcast' ? <Megaphone size={17} /> : initials(c.title)}
              {c.type === 'dm' && c.online && <i className="ch-online" />}
            </span>
            <span className="ch-item-t">
              <span className="ch-item-top"><b>{c.title}</b><small>{ago(c.lastMessageAt)}</small></span>
              <span className="ch-item-bot"><span>{c.lastPreview || c.subtitle}</span>{c.unread > 0 && <em>{c.unread > 99 ? '99+' : c.unread}</em>}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ── one conversation ────────────────────────────────────────────────────── */
function ChatView({ me, conv, msgs, more, loading, typing, sock, onOlder, onBack, onInfo, onSent, onDeleted, onReported, toast }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [replyTo, setReplyTo] = useState(null);
  const [sending, setSending] = useState(false);
  const [rec, setRec] = useState(null);           // { recorder, start, chunks }
  const [recSec, setRecSec] = useState(0);
  const [menuFor, setMenuFor] = useState(null);
  const bodyRef = useRef(null);
  const fileRef = useRef(null);
  const lastTyping = useRef(0);
  const maxMb = me?.maxFileMb || 25;
  const readOnly = !conv.canPost || (me?.restricted && me?.role === 'student');

  useEffect(() => { const b = bodyRef.current; if (b) b.scrollTop = b.scrollHeight; }, [msgs.length, conv.id]);
  useEffect(() => { if (!rec) return undefined; const t = setInterval(() => setRecSec(Math.floor((Date.now() - rec.start) / 1000)), 250); return () => clearInterval(t); }, [rec]);

  const byId = useMemo(() => Object.fromEntries(msgs.map((m) => [m.id, m])), [msgs]);

  const addFiles = (list) => {
    const arr = [...list];
    const big = arr.find((f) => f.size > maxMb * 1048576);
    if (big) { toast.error(`${big.name} is larger than ${maxMb} MB.`); return; }
    setFiles((f) => [...f, ...arr].slice(0, 10));
  };

  const send = async (extra) => {
    const fl = extra ? extra.files : files;
    if (!text.trim() && !fl.length) return;
    const fd = new FormData();
    fd.append('text', extra ? '' : text);
    if (extra?.voice) fd.append('kind', 'voice');
    if (replyTo && !extra) fd.append('replyTo', replyTo.id);
    for (const f of fl) fd.append('files', f);
    setSending(true);
    try {
      const r = await api.post(`/chat/conversations/${conv.id}/messages`, fd);
      onSent(r.data.message);
      if (!extra) { setText(''); setFiles([]); setReplyTo(null); }
      if (r.data.warning) toast.error(r.data.warning);
    } catch (err) { toast.error(errMsg(err, 'Message not sent.')); }
    finally { setSending(false); }
  };

  const onType = (v) => {
    setText(v);
    if (sock && conv.type !== 'broadcast' && Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      sock.emit('typing', { conv: conv.id });
    }
  };

  const startRec = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { toast.error('Voice recording is not supported in this browser.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.start();
      setRecSec(0);
      setRec({ recorder, stream, chunks, start: Date.now(), type: recorder.mimeType || type || 'audio/webm' });
    } catch { toast.error('Microphone permission was denied.'); }
  };
  const stopRec = (cancel) => {
    if (!rec) return;
    const { recorder, stream, chunks, type } = rec;
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (cancel || !chunks.length) return;
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      const file = new File(chunks, `voice-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, { type: type.split(';')[0] });
      send({ files: [file], voice: true });
    };
    recorder.stop();
    setRec(null);
  };

  const del = async (m) => {
    setMenuFor(null);
    try { await api.delete(`/chat/messages/${m.id}`); onDeleted(m.id); } catch (err) { toast.error(errMsg(err, 'Could not delete.')); }
  };
  const report = async (m) => {
    setMenuFor(null);
    try { const r = await api.post(`/chat/messages/${m.id}/report`); onReported(m.id); toast.success(r.data.restricted ? 'Reported. The student has been restricted and the Exam Cell informed.' : 'Message reported.'); }
    catch (err) { toast.error(errMsg(err, 'Could not report.')); }
  };

  const showNames = conv.type !== 'dm';
  let lastDay = '';

  return (
    <div className="ch-col">
      <div className="ch-head">
        <button className="ch-ib" onClick={onBack} aria-label="Back"><ArrowLeft size={18} /></button>
        <span className={`ch-av sm ch-av-${conv.type}`}>{conv.type === 'group' ? <Users size={15} /> : conv.type === 'broadcast' ? <Megaphone size={15} /> : initials(conv.title)}</span>
        <div className="ch-head-t" onClick={conv.type !== 'broadcast' ? onInfo : undefined} style={{ cursor: conv.type !== 'broadcast' ? 'pointer' : 'default' }}>
          <b>{conv.title}</b>
          <small>{typing ? `${typing} is typing…` : conv.type === 'dm' ? (conv.online ? 'Online' : conv.subtitle) : conv.subtitle}</small>
        </div>
        {conv.type !== 'broadcast' && <button className="ch-ib" onClick={onInfo} aria-label="Details"><Info size={18} /></button>}
      </div>

      <div className="ch-body" ref={bodyRef} onClick={() => setMenuFor(null)}>
        {loading && <div className="ch-empty"><Loader2 size={20} className="spin" /></div>}
        {more && !loading && <button className="ch-older" onClick={onOlder}>Load earlier messages</button>}
        {msgs.map((m) => {
          const d = dayOf(m.createdAt);
          const sep = d !== lastDay ? (lastDay = d, <div key={`d${m.id}`} className="ch-day"><span>{dayLabel(m.createdAt)}</span></div>) : null;
          if (m.kind === 'system') return [sep, <div key={m.id} className="ch-sys">{m.text}</div>];
          const rt = m.replyTo && byId[m.replyTo];
          const canReport = !m.mine && m.senderRole === 'student' && !m.reported && !m.deleted;
          const canDelete = (m.mine || conv.isAdmin) && !m.deleted && !(m.flagged && me?.role === 'student');
          return [sep, (
            <div key={m.id} className={`ch-msg ${m.mine ? 'mine' : ''}`}>
              <div className={`ch-bubble ${m.flagged ? 'flagged' : ''} ${m.deleted ? 'deleted' : ''}`}>
                {showNames && !m.mine && <div className="ch-from">{m.senderName}{m.senderRole !== 'student' && <span className="ch-role">{m.senderLabel}</span>}</div>}
                {rt && <div className="ch-quote"><b>{rt.senderName}</b><span>{rt.deleted ? 'Deleted message' : rt.text || (rt.kind === 'voice' ? 'Voice message' : rt.files?.[0]?.name || '')}</span></div>}
                {m.deleted ? <i className="ch-del">This message was deleted</i> : (
                  <>
                    {(m.files || []).map((f) => <Attachment key={f.fileId} f={f} voice={m.kind === 'voice'} />)}
                    {m.text && <div className="ch-text">{m.text}</div>}
                  </>
                )}
                <div className="ch-meta">
                  {m.flagged && <span className="ch-flag"><AlertTriangle size={11} /> flagged</span>}
                  {m.reported && <span className="ch-flag"><Flag size={11} /> reported</span>}
                  <span>{time(m.createdAt)}</span>
                </div>
                {!m.deleted && (
                  <button className="ch-more" onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === m.id ? null : m.id); }} aria-label="Message options">⋯</button>
                )}
                {menuFor === m.id && (
                  <div className="ch-mmenu" onClick={(e) => e.stopPropagation()}>
                    {!readOnly && <button onClick={() => { setReplyTo(m); setMenuFor(null); }}><Reply size={14} /> Reply</button>}
                    {canReport && <button onClick={() => report(m)}><Flag size={14} /> Report</button>}
                    {canDelete && <button className="danger" onClick={() => del(m)}><Trash2 size={14} /> Delete</button>}
                    {readOnly && !canReport && !canDelete && <span className="ch-mmenu-none">No actions</span>}
                  </div>
                )}
              </div>
            </div>
          )];
        })}
        {!loading && msgs.length === 0 && <div className="ch-empty"><MessageCircle size={26} /><b>No messages yet</b><span>{readOnly ? 'Nothing here yet.' : 'Say hello 👋'}</span></div>}
      </div>

      {readOnly ? (
        <div className="ch-readonly">
          {me?.restricted && me?.role === 'student' ? <><Lock size={14} /> You can read messages but cannot reply until the Exam Cell lifts your restriction.</> : <><Megaphone size={14} /> Only the Exam Cell can post here.</>}
        </div>
      ) : (
        <div className="ch-compose">
          {replyTo && (
            <div className="ch-replying"><Reply size={13} /><span><b>{replyTo.senderName}</b> {replyTo.text || replyTo.files?.[0]?.name || 'Voice message'}</span><button onClick={() => setReplyTo(null)}><X size={13} /></button></div>
          )}
          {files.length > 0 && (
            <div className="ch-pending">
              {files.map((f, i) => <span key={i}><Paperclip size={11} />{f.name}<small>{sizeOf(f.size)}</small><button onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}><X size={11} /></button></span>)}
            </div>
          )}
          {rec ? (
            <div className="ch-rec">
              <span className="ch-rec-dot" /> Recording {Math.floor(recSec / 60)}:{String(recSec % 60).padStart(2, '0')}
              <button className="ch-ib" onClick={() => stopRec(true)} aria-label="Cancel"><Trash2 size={17} /></button>
              <button className="ch-send" onClick={() => stopRec(false)} aria-label="Send voice"><Send size={17} /></button>
            </div>
          ) : (
            <div className="ch-row">
              <button className="ch-ib" onClick={() => fileRef.current?.click()} aria-label="Attach"><Paperclip size={18} /></button>
              <input ref={fileRef} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              <textarea rows={1} value={text} placeholder="Type a message" maxLength={5000}
                onChange={(e) => onType(e.target.value)}
                onPaste={(e) => { if (e.clipboardData.files.length) { addFiles(e.clipboardData.files); } }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
              {text.trim() || files.length ? (
                <button className="ch-send" disabled={sending} onClick={() => send()} aria-label="Send">{sending ? <Loader2 size={17} className="spin" /> : <Send size={17} />}</button>
              ) : (
                <button className="ch-send" onClick={startRec} aria-label="Record voice message"><Mic size={17} /></button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── search people to DM ─────────────────────────────────────────────────── */
function PeopleView({ onBack, onOpened, toast }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setTimeout(async () => {
      setBusy(true);
      try { const r = await api.get('/chat/people', { params: { q } }); setItems(r.data.items); } catch { /* ignore */ }
      finally { setBusy(false); }
    }, 220);
    return () => clearTimeout(t);
  }, [q]);
  const start = async (p) => {
    try { const r = await api.post('/chat/dm', { userId: p.id }); onOpened(r.data.conversation); }
    catch (err) { toast.error(errMsg(err, 'Could not start the conversation.')); }
  };
  return (
    <div className="ch-col">
      <div className="ch-head"><button className="ch-ib" onClick={onBack}><ArrowLeft size={18} /></button><div className="ch-head-t"><b>New message</b><small>Faculty and Exam Cell</small></div></div>
      <div className="ch-search"><Search size={15} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name…" />{busy && <Loader2 size={14} className="spin" />}</div>
      <div className="ch-list">
        {items.length === 0 && !busy && <div className="ch-empty"><Search size={24} /><b>No one found</b><span>Try another name.</span></div>}
        {items.map((p) => (
          <button key={p.id} className="ch-item" onClick={() => start(p)}>
            <span className="ch-av">{initials(p.name)}{p.online && <i className="ch-online" />}</span>
            <span className="ch-item-t"><span className="ch-item-top"><b>{p.name}</b></span><span className="ch-item-bot"><span>{p.roleLabel}</span></span></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ── teacher: create a class group ───────────────────────────────────────── */
function NewGroupView({ onBack, onOpened, toast }) {
  const [classes, setClasses] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    api.get('/faculty/my-courses').then((r) => setClasses(r.data.items || [])).catch((err) => { toast.error(errMsg(err, 'Could not load your classes.')); setClasses([]); });
  }, []); // eslint-disable-line
  const create = async (c) => {
    const k = `${c.code}|${c.section}|${c.program}|${c.component}`;
    setBusy(k);
    try {
      const r = await api.post('/chat/groups', { code: c.code, section: c.section, program: c.program, component: c.component });
      toast.success(`Group ready — ${r.data.added} students${r.data.withoutAccount ? ` (${r.data.withoutAccount} have no portal account yet)` : ''}.`);
      onOpened(r.data.conversation);
    } catch (err) { toast.error(errMsg(err, 'Could not create the group.')); }
    finally { setBusy(''); }
  };
  return (
    <div className="ch-col">
      <div className="ch-head"><button className="ch-ib" onClick={onBack}><ArrowLeft size={18} /></button><div className="ch-head-t"><b>New class group</b><small>Pick a class you teach</small></div></div>
      <div className="ch-list">
        {classes === null && <div className="ch-empty"><Loader2 size={20} className="spin" /></div>}
        {classes && classes.length === 0 && <div className="ch-empty"><Users size={24} /><b>No classes</b><span>Only the classes you teach can have a group.</span></div>}
        {(classes || []).map((c) => {
          const k = `${c.code}|${c.section}|${c.program}|${c.component}`;
          return (
            <button key={k} className="ch-item" disabled={!!busy} onClick={() => create(c)}>
              <span className="ch-av ch-av-group">{busy === k ? <Loader2 size={16} className="spin" /> : <Users size={17} />}</span>
              <span className="ch-item-t">
                <span className="ch-item-top"><b>{c.code}{c.section ? ` (${c.section})` : ''} — {c.name}{c.component === 'Lab' ? ' · Lab' : ''}</b></span>
                <span className="ch-item-bot"><span>{c.program || 'All programs'} · {c.registered} students</span></span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ── Exam Cell: broadcast ────────────────────────────────────────────────── */
function BroadcastView({ me, onBack, onSent, toast }) {
  const [aud, setAud] = useState('all');
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const maxMb = me?.maxFileMb || 25;
  const send = async () => {
    if (!text.trim() && !files.length) { toast.error('Write the announcement.'); return; }
    const fd = new FormData(); fd.append('audience', aud); fd.append('text', text); for (const f of files) fd.append('files', f);
    setBusy(true);
    try { await api.post('/chat/broadcast', fd); toast.success(`Broadcast sent to ${AUD_LABEL[aud].toLowerCase()}.`); onSent(); }
    catch (err) { toast.error(errMsg(err, 'Could not send.')); }
    finally { setBusy(false); }
  };
  return (
    <div className="ch-col">
      <div className="ch-head"><button className="ch-ib" onClick={onBack}><ArrowLeft size={18} /></button><div className="ch-head-t"><b>Broadcast</b><small>Read-only for receivers</small></div></div>
      <div className="ch-form">
        <span className="ch-label">Send to</span>
        <div className="ch-seg">
          {['students', 'faculty', 'all'].map((a) => <button key={a} className={aud === a ? 'on' : ''} onClick={() => setAud(a)}>{aud === a && <Check size={13} />}{AUD_LABEL[a]}</button>)}
        </div>
        <span className="ch-label">Announcement</span>
        <textarea className="ch-area" rows={7} value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} placeholder="Write your announcement…" />
        <button className="ch-attach" onClick={() => ref.current?.click()}><Paperclip size={14} /> Attach files (up to {maxMb} MB each)</button>
        <input ref={ref} type="file" multiple hidden onChange={(e) => { const arr = [...e.target.files]; const big = arr.find((f) => f.size > maxMb * 1048576); if (big) toast.error(`${big.name} is larger than ${maxMb} MB.`); else setFiles((l) => [...l, ...arr].slice(0, 10)); e.target.value = ''; }} />
        {files.length > 0 && <div className="ch-pending">{files.map((f, i) => <span key={i}><Paperclip size={11} />{f.name}<button onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}><X size={11} /></button></span>)}</div>}
        <button className="ch-primary" disabled={busy} onClick={send}>{busy ? <Loader2 size={16} className="spin" /> : <Megaphone size={16} />} Send to {AUD_LABEL[aud].toLowerCase()}</button>
      </div>
    </div>
  );
}

/* ── Exam Cell: moderation ───────────────────────────────────────────────── */
function ModerationView({ onBack, toast }) {
  const [data, setData] = useState(null);
  const load = async () => { try { const r = await api.get('/chat/moderation'); setData(r.data); } catch (err) { toast.error(errMsg(err, 'Could not load.')); setData({ items: [] }); } };
  useEffect(() => { load(); }, []); // eslint-disable-line
  const lift = async (s) => {
    try { await api.post(`/chat/moderation/${s.userId}/lift`); toast.success(`Restriction lifted for ${s.regNo || s.name}.`); load(); }
    catch (err) { toast.error(errMsg(err, 'Could not lift the restriction.')); }
  };
  return (
    <div className="ch-col">
      <div className="ch-head"><button className="ch-ib" onClick={onBack}><ArrowLeft size={18} /></button><div className="ch-head-t"><b>Moderation</b><small>{data ? `Restriction at ${data.strikeLimit} strikes` : ''}</small></div><button className="ch-ib" onClick={load}><RefreshCw size={16} /></button></div>
      <div className="ch-list">
        {!data && <div className="ch-empty"><Loader2 size={20} className="spin" /></div>}
        {data && data.items.length === 0 && <div className="ch-empty"><ShieldAlert size={24} /><b>All clear</b><span>No reported or restricted students.</span></div>}
        {(data?.items || []).map((s) => (
          <div key={s.userId} className={`ch-mod ${s.restricted ? 'on' : ''}`}>
            <div className="ch-mod-top">
              <span><b>{s.regNo}</b> · {s.name}</span>
              {s.restricted ? <span className="ch-tag err">Restricted</span> : <span className="ch-tag">{s.strikes} strike{s.strikes === 1 ? '' : 's'}</span>}
            </div>
            {s.restricted && <div className="ch-mod-note">This student is repeatedly using abusive language ({s.warnings} auto-detected). They can read chats but cannot reply.</div>}
            <div className="ch-mod-ev">
              {s.events.slice(0, 5).map((e, i) => (
                <div key={i}><small>{new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small> {e.kind === 'auto' ? 'Abusive language detected' : e.kind === 'report' ? `Reported by ${e.by}` : e.kind === 'restricted' ? 'Restricted' : `Lifted by ${e.by}`}{e.conv ? ` · ${e.conv}` : ''}{e.excerpt ? <q>{e.excerpt}</q> : null}</div>
              ))}
            </div>
            {s.restricted && <button className="ch-primary sm" onClick={() => lift(s)}><Check size={14} /> Lift restriction</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── group / dm details ──────────────────────────────────────────────────── */
function InfoView({ me, conv, toast, onBack, onLeft }) {
  const [data, setData] = useState(null);
  const load = async () => { try { const r = await api.get(`/chat/conversations/${conv.id}/members`); setData(r.data); } catch (err) { toast.error(errMsg(err, 'Could not load members.')); } };
  useEffect(() => { load(); }, [conv.id]); // eslint-disable-line
  const isAdmin = conv.isAdmin && conv.type === 'group';
  const setAdmin = async (m, v) => { try { await api.post(`/chat/groups/${conv.id}/admins`, { userId: m.id, admin: v }); load(); } catch (err) { toast.error(errMsg(err, 'Could not update.')); } };
  const remove = async (m) => { try { await api.delete(`/chat/groups/${conv.id}/members/${m.id}`); if (m.me) onLeft(); else load(); } catch (err) { toast.error(errMsg(err, 'Could not remove.')); } };
  const sync = async () => { try { const r = await api.post(`/chat/groups/${conv.id}/sync`); toast.success(r.data.added ? `${r.data.added} new students added.` : 'Everyone is already in the group.'); load(); } catch (err) { toast.error(errMsg(err, 'Could not sync.')); } };
  return (
    <div className="ch-col">
      <div className="ch-head"><button className="ch-ib" onClick={onBack}><ArrowLeft size={18} /></button><div className="ch-head-t"><b>{conv.title}</b><small>{conv.type === 'group' ? `${data ? data.total : '…'} members` : conv.subtitle}</small></div></div>
      <div className="ch-list">
        {isAdmin && <button className="ch-find" onClick={sync}><RefreshCw size={14} /> Add newly registered students <ChevronRight size={14} /></button>}
        {!data && <div className="ch-empty"><Loader2 size={20} className="spin" /></div>}
        {(data?.items || []).map((m) => (
          <div key={m.id} className="ch-member">
            <span className="ch-av sm">{initials(m.name)}{m.online && <i className="ch-online" />}</span>
            <span className="ch-member-t"><b>{m.name}{m.me ? ' (you)' : ''}</b><small>{ROLE_LABEL[m.role] || m.roleLabel}{m.admin ? ' · Group admin' : ''}{m.restricted ? ' · Restricted' : ''}</small></span>
            {isAdmin && !m.me && (
              <span className="ch-member-a">
                <button className="ch-ib" title={m.admin ? 'Remove as admin' : 'Make admin'} onClick={() => setAdmin(m, !m.admin)}><Crown size={15} className={m.admin ? 'gold' : ''} /></button>
                <button className="ch-ib" title="Remove from group" onClick={() => remove(m)}><UserMinus size={15} /></button>
              </span>
            )}
          </div>
        ))}
        {data && data.hiddenStudents > 0 && <div className="ch-sys">+ {data.hiddenStudents} classmates</div>}
        {conv.type === 'group' && me?.role !== 'student' && data && (
          <button className="ch-find danger" onClick={() => remove({ id: me.id, me: true })}><LogOut size={14} /> Leave group</button>
        )}
      </div>
    </div>
  );
}
