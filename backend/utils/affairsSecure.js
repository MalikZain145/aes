/**
 * Student Affairs — digital ID-card QR security (ported from the standalone
 * "Abasyn Student Affairs" backend, same token format so nothing changes for a card).
 *
 *   QR = "AUSA1." + base64url( AES-256-GCM( regNo \n cardKey ) )
 *
 * A normal camera only sees random characters. Only this server can open it, and
 * the opened key must match the SHA-256 hash stored for that student — so an
 * edited, copied-from-another-system or hand-made QR is reported as FAKE.
 *
 * Secret (never sent to any client, never printed):
 *   1. env AFFAIRS_QR_SECRET (or QR_SECRET, the name the old backend used), else
 *   2. one random secret kept in the database (Setting "affairs-qr-secret"),
 *      created once — so the office PC and the hosted server, which share the
 *      database, always verify the same cards, and a restart / redeploy never
 *      turns issued cards into "fake".
 * Changing the secret makes every issued ID card fake, so it is never rotated here.
 *
 * Several servers (the office PC with an env secret, the hosted server with the database
 * secret) share ONE database. A card made on one must verify on the other, so every
 * server publishes its sealing key to the database (Setting "affairs-qr-keys") and a QR
 * is opened with ANY of the keys known there. New cards are still sealed with this
 * server's own key, as before — nothing already issued changes.
 */
const crypto = require('crypto');

const PREFIX = 'AUSA1.';
const SETTING_KEY = 'affairs-qr-secret';
let _key = null;
let _loading = null;

async function loadKey() {
  const env = process.env.AFFAIRS_QR_SECRET || process.env.QR_SECRET || '';
  if (env) {
    if (env.length < 16) throw new Error('AFFAIRS_QR_SECRET is too short (min 16 characters).');
    return crypto.createHash('sha256').update(env).digest();
  }
  const Setting = require('../models/Setting');
  let row = await Setting.findOne({ key: SETTING_KEY }).lean();
  if (!row || !row.value || String(row.value.secret || '').length < 32) {
    const secret = crypto.randomBytes(32).toString('hex');
    // insert only if still missing (two servers starting together keep ONE secret)
    await Setting.updateOne({ key: SETTING_KEY },
      { $setOnInsert: { value: { secret, createdAt: new Date() } } }, { upsert: true })
      .catch((e) => { if (e && e.code !== 11000) throw e; });
    row = await Setting.findOne({ key: SETTING_KEY }).lean();
    if (!row || !row.value || String(row.value.secret || '').length < 32) throw new Error('Student Affairs QR secret is not available.');
  }
  return crypto.createHash('sha256').update(String(row.value.secret)).digest();
}
async function key() {
  if (_key) return _key;
  if (!_loading) _loading = loadKey().then((k) => { _key = k; publishKey(k); return k; }).finally(() => { _loading = null; });
  return _loading;
}

// ── every sealing key known to the shared database (cached 5 minutes) ──
const KEYS_SETTING = 'affairs-qr-keys';
let _all = null; let _allAt = 0;
async function publishKey(k) {
  try {
    const Setting = require('../models/Setting');
    await Setting.updateOne({ key: KEYS_SETTING }, { $addToSet: { 'value.keys': k.toString('hex') } }, { upsert: true });
  } catch { /* optional — the own key still works */ }
}
async function allKeys() {
  const own = await key();
  if (_all && Date.now() - _allAt < 5 * 60e3) return _all;
  const list = [own];
  const seen = new Set([own.toString('hex')]);
  try {
    const Setting = require('../models/Setting');
    const [dbSecret, published] = await Promise.all([
      Setting.findOne({ key: SETTING_KEY }).lean(),
      Setting.findOne({ key: KEYS_SETTING }).lean(),
    ]);
    const add = (buf) => { const h = buf.toString('hex'); if (buf.length === 32 && !seen.has(h)) { seen.add(h); list.push(buf); } };
    if (dbSecret && dbSecret.value && String(dbSecret.value.secret || '').length >= 32) add(crypto.createHash('sha256').update(String(dbSecret.value.secret)).digest());
    for (const h of ((published && published.value && published.value.keys) || [])) if (/^[0-9a-f]{64}$/.test(h)) add(Buffer.from(h, 'hex'));
  } catch { /* database busy — own key only */ }
  _all = list; _allAt = Date.now();
  return list;
}

async function seal(regNo, cardKey) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await key(), iv);
  const ct = Buffer.concat([c.update(`${regNo}\n${cardKey}`, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
function openWith(k, raw) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    const [regNo, cardKey] = Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8').split('\n');
    return regNo && cardKey ? { regNo, cardKey } : null;
  } catch { return null; }   // tampered / forged / made with another secret
}
async function open(token) {
  if (typeof token !== 'string' || !token.startsWith(PREFIX) || token.length > 400) return null;
  let raw;
  try { raw = Buffer.from(token.slice(PREFIX.length), 'base64url'); } catch { return null; }
  if (raw.length < 30) return null;
  const own = await key();
  const first = openWith(own, raw);
  if (first) return first;
  for (const k of await allKeys()) {
    if (k === own) continue;
    const r = openWith(k, raw);
    if (r) return r;
  }
  return null;
}
const newKey = () => crypto.randomBytes(18).toString('base64url');
const hash = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');
function sameHash(a, b) {
  const x = Buffer.from(a || '', 'hex'); const y = Buffer.from(b || '', 'hex');
  return x.length === 32 && y.length === 32 && crypto.timingSafeEqual(x, y);
}

module.exports = { PREFIX, seal, open, newKey, hash, sameHash, _reset: () => { _key = null; _all = null; } };
