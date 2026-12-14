/**
 * Mailer for Abasyn Scheduler. Picks the first transport that is configured:
 *
 *   1. Gmail API over HTTPS (works on hosts that block SMTP ports, e.g. Render free):
 *        GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN  [+ MAIL_FROM]
 *   2. Brevo HTTP API (HTTPS, port 443):
 *        BREVO_API_KEY  [+ MAIL_FROM]
 *   3. SMTP (local / paid hosts):
 *        SMTP_HOST, SMTP_PORT (465 SSL or 587 STARTTLS), SMTP_USER, SMTP_PASS, SMTP_FROM
 *   4. none → DEV MODE: nothing is sent; each message is saved as an .eml file under
 *        output/sent_mail/ so the flows can be tested before credentials exist.
 *
 * No credential lives in code — everything comes from the environment (.env).
 */
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const { OUTPUT_DIR } = require('./pythonRunner');

function provider() {
  if (process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN) return 'gmail_api';
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.SMTP_HOST && process.env.SMTP_USER) return 'smtp';
  return null;
}

let _transport = null;
let _configured = false;

function getConfig() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || (port === 465)).toLowerCase() === 'true';
  const from = process.env.SMTP_FROM || user;
  return { host, port, secure, auth: { user, pass }, from };
}

function transport() {
  if (_transport !== null) return _transport;
  const cfg = getConfig();
  if (!cfg) { _configured = false; _transport = false; return false; }
  _configured = true;
  _transport = nodemailer.createTransport({
    host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.auth,
  });
  return _transport;
}

const isConfigured = () => !!provider();
const fromAddress = () => process.env.MAIL_FROM || (getConfig() ? getConfig().from : '')
  || (process.env.GMAIL_SENDER ? `Abasyn Scheduler <${process.env.GMAIL_SENDER}>` : 'Abasyn Scheduler <noreply@abasynisb.edu.pk>');

// ── Gmail API (HTTPS) ────────────────────────────────────────────────────────
let _gTok = null;
async function gmailToken() {
  if (_gTok && _gTok.exp > Date.now() + 60000) return _gTok.token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID, client_secret: process.env.GMAIL_CLIENT_SECRET,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token',
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Gmail sign-in failed: ${j.error_description || j.error || r.status}`);
  _gTok = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3000) * 1000 };
  return _gTok.token;
}
async function sendGmailApi(msg) {
  const raw = await new MailComposer(msg).compile().build();
  const token = await gmailToken();
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gmail API: ${(j.error && j.error.message) || r.status}`);
  return j.id;
}

// ── Brevo API (HTTPS) ────────────────────────────────────────────────────────
function parseFrom(from) {
  const m = String(from || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].trim() || 'Abasyn Scheduler', email: m[2].trim() } : { name: 'Abasyn Scheduler', email: String(from || '').trim() };
}
async function sendBrevo(msg) {
  const attachment = [];
  for (const a of msg.attachments || []) {
    const buf = a.content ? Buffer.from(a.content) : (a.path ? fs.readFileSync(a.path) : null);
    if (buf) attachment.push({ name: a.filename || 'attachment', content: buf.toString('base64') });
  }
  const to = String(msg.to).split(',').map((e) => ({ email: e.trim() })).filter((x) => x.email);
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: parseFrom(msg.from), to, subject: msg.subject,
      htmlContent: msg.html || undefined, textContent: msg.text || undefined,
      ...(msg.replyTo ? { replyTo: { email: msg.replyTo } } : {}),
      ...(attachment.length ? { attachment } : {}),
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Brevo: ${j.message || r.status}`);
  return j.messageId;
}

/** Verify the SMTP connection (used by a health/test endpoint). */
async function verifyConnection() {
  const pv = provider();
  if (pv === 'gmail_api') {
    try { await gmailToken(); return { ok: true, devMode: false, message: 'Gmail API connection OK (sends over HTTPS).' }; }
    catch (e) { return { ok: false, devMode: false, message: e.message }; }
  }
  if (pv === 'brevo') {
    try {
      const r = await fetch('https://api.brevo.com/v3/account', { headers: { 'api-key': process.env.BREVO_API_KEY } });
      return r.ok ? { ok: true, devMode: false, message: 'Brevo connection OK (sends over HTTPS).' } : { ok: false, devMode: false, message: `Brevo: ${r.status}` };
    } catch (e) { return { ok: false, devMode: false, message: e.message }; }
  }
  const t = transport();
  if (!t) return { ok: false, devMode: true, message: 'SMTP not configured — running in dev mode (emails saved to disk, not sent).' };
  try { await t.verify(); return { ok: true, devMode: false, message: 'SMTP connection OK.' }; }
  catch (e) { return { ok: false, devMode: false, message: e.message }; }
}

/**
 * Send one email. Returns { ok, devMode, messageId?, error? }.
 * In dev mode it writes an .eml to output/sent_mail/ and returns ok:true.
 */
async function sendMail({ to, subject, html, text, attachments, replyTo }) {
  if (!to) return { ok: false, error: 'No recipient address.' };
  const msg = {
    from: fromAddress(), to, subject, html, text, attachments,
    replyTo: replyTo || process.env.MAIL_REPLY_TO || undefined,
    headers: { 'X-Mailer': 'Abasyn Scheduler' },
  };
  const pv = provider();
  if (pv === 'gmail_api' || pv === 'brevo') {
    try {
      const id = pv === 'gmail_api' ? await sendGmailApi(msg) : await sendBrevo(msg);
      return { ok: true, devMode: false, messageId: id };
    } catch (e) { return { ok: false, devMode: false, error: e.message }; }
  }
  const t = transport();

  if (!t) {
    // Dev mode — persist to disk instead of sending.
    try {
      const dir = path.join(OUTPUT_DIR, 'sent_mail');
      fs.mkdirSync(dir, { recursive: true });
      const safe = String(to).replace(/[^a-z0-9@._-]/gi, '_');
      const stamp = Date.now();
      const meta = `To: ${to}\nSubject: ${subject}\nAttachments: ${(attachments || []).map((a) => a.filename).join(', ')}\n\n`;
      fs.writeFileSync(path.join(dir, `${stamp}_${safe}.eml`), meta + (text || html || ''), 'utf-8');
    } catch { /* ignore disk errors in dev mode */ }
    return { ok: true, devMode: true };
  }

  try {
    const info = await t.sendMail(msg);
    return { ok: true, devMode: false, messageId: info.messageId };
  } catch (e) {
    return { ok: false, devMode: false, error: e.message };
  }
}

/** Which mail settings this server can see (names only — never the values). */
function mailSetup() {
  const has = (k) => !!(process.env[k] && String(process.env[k]).trim());
  const gmail = ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN'];
  return {
    provider: provider() || 'none (dev mode)',
    gmailMissing: gmail.filter((k) => !has(k)),
    seen: [...gmail, 'BREVO_API_KEY', 'SMTP_HOST', 'SMTP_USER', 'MAIL_FROM'].filter(has),
    host: process.env.RENDER ? 'Render' : 'this computer',
  };
}

module.exports = { sendMail, verifyConnection, isConfigured, fromAddress, mailSetup };
