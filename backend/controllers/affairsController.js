/**
 * Office of Student Affairs — digital student ID cards (merged from the standalone
 * "Abasyn Student Affairs" Node backend; same rules, same QR format).
 *
 * Data lives in its OWN collections in the scheduler database — nothing in the
 * exam / timetable / admit-card data is read or changed:
 *   affairs_students  one record per student: details, photo thumbnail, expiry,
 *                     QR token + SHA-256 of the hidden card key, blocked flag
 *   affairs_scans     every gate scan (fake attempts too)
 *
 * Endpoints (mounted at /api/affairs):
 *   POST /scan                 public  — scanner app: { qr } → decision
 *   GET  /status               affairs — server + database check
 *   POST /cards/issue          affairs — issue / re-use the hidden key per student
 *   GET  /students/:regNo      affairs — look up one card
 *   POST /cards/block          affairs — block / unblock a lost card
 *   GET  /stats                affairs — totals for the dashboard
 *
 * Cards for the students in the uploaded ERP data (Student Courses / registration report):
 *   GET  /auto/status          affairs — counts: students in the ERP data, cards ready, need a photo
 *   GET  /auto/students        affairs — ?status=ready|missing&q=&page=  (all=1 → every row, for Excel)
 *   POST /auto/settings        affairs — { expiry } valid-upto date for the cards
 *   POST /auto/photo           affairs — { name, photo } one photo; the file name is matched to the
 *                                        Registration No, the card (secure QR) is made/updated with it
 *   GET  /my-card              student — the student's own card for the Student Portal
 * A card counts as MADE only when it has a photo; only then is it on the student's portal.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const Setting = require('../models/Setting');
const StudentRegistration = require('../models/StudentRegistration');
const { logActivity } = require('../utils/logger');
const { seal, open, newKey, hash, sameHash, PREFIX } = require('../utils/affairsSecure');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const regKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const human = (iso) => { const [y, m, d] = String(iso || '').split('-').map(Number); return y ? `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}` : ''; };
// valid through the END of the expiry day, Pakistan time (UTC+5) — whatever the server's time zone
const isExpired = (iso, now = Date.now()) => {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (!y) return false;
  return now > Date.UTC(y, m - 1, d, 23, 59, 59) - 5 * 3600e3;
};
// fields allowed on the FRONT of the card when a card has no list of its own
const CARD_FIELD_OK = /program|programme|degree|batch|session|intake|department|dept|semester|class|section/i;
const cardFieldsOf = (d) => (Array.isArray(d.cardFields) && d.cardFields.length
  ? d.cardFields
  : (d.fields || []).filter(([k, v]) => CARD_FIELD_OK.test(k) && String(v || '').trim())).slice(0, 5);
const pub = (d) => ({ regNo: d.regNo, name: d.name, batch: d.batch || '', expiry: d.expiry, expiryText: human(d.expiry), fields: d.fields || [], photo: d.photo || '' });

const MSG = {
  granted: 'Entry Granted',
  fake: 'This card seems fake. Do not allow entry',
  expired: 'Card Expired. Do not allow entry',
  blocked: 'Card Blocked. Do not allow entry',
};

let _indexed = false;
function cols() {
  const db = mongoose.connection.db;
  if (!db) throw Object.assign(new Error('Database is not connected yet. Try again in a moment.'), { status: 503 });
  const students = db.collection('affairs_students');
  const scans = db.collection('affairs_scans');
  if (!_indexed) {
    _indexed = true;
    students.createIndex({ regKey: 1 }, { unique: true }).catch(() => { _indexed = false; });
    scans.createIndex({ at: -1 }).catch(() => {});
  }
  return { students, scans };
}

// Express 4 does not catch async errors — every handler goes through this.
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!e || !e.status) console.error('student affairs:', e);
  res.status((e && e.status) || 500).json({ error: (e && e.status && e.message) || 'Student Affairs server error.' });
});

exports.status = wrap(async (_req, res) => {
  let db = false;
  try { await mongoose.connection.db.command({ ping: 1 }); db = true; } catch { /* offline */ }
  res.json({ ok: true, db, time: new Date().toISOString() });
});

/* Issue (or re-use) the hidden key for each student and return the QR token to print. */
exports.issue = wrap(async (req, res) => {
  const list = Array.isArray(req.body && req.body.students) ? req.body.students : [];
  const reissue = !!(req.body && req.body.reissue);
  if (!list.length || list.length > 50) return res.status(400).json({ error: 'Send 1-50 students per request.' });
  const { students } = cols();
  const keys = list.map((s) => regKey(s && s.regNo));
  const existing = new Map((await students.find({ regKey: { $in: keys } }, { projection: { regKey: 1, token: 1, keyHash: 1 } }).toArray()).map((d) => [d.regKey, d]));
  const ops = []; const cards = []; const rejected = [];
  for (const s of list) {
    const rk = regKey(s && s.regNo);
    if (!rk || !s.name || !ISO.test(s.expiry || '')) { rejected.push((s && s.regNo) || '?'); continue; }
    const fields = Array.isArray(s.fields)
      ? s.fields.filter((f) => Array.isArray(f) && f.length === 2).slice(0, 40).map(([k, v]) => [String(k).slice(0, 60), String(v == null ? '' : v).slice(0, 300)])
      : [];
    const set = { regNo: String(s.regNo).trim(), regKey: rk, name: String(s.name).trim().slice(0, 120), batch: String(s.batch || '').trim().slice(0, 120), expiry: s.expiry, fields, updatedAt: new Date() };
    if (Array.isArray(s.cardFields)) {
      set.cardFields = s.cardFields.filter((f) => Array.isArray(f) && f.length === 2).slice(0, 5).map(([k, v]) => [String(k).slice(0, 60), String(v == null ? '' : v).slice(0, 120)]);
    }
    if (typeof s.photo === 'string' && s.photo.startsWith('data:image/') && s.photo.length < 250000) set.photo = s.photo;
    const ex = existing.get(rk);
    let token = ex && ex.token;
    if (!token || !ex.keyHash || reissue) {
      const k = newKey();
      token = await seal(set.regNo, k);
      Object.assign(set, { token, keyHash: hash(k), issuedAt: new Date(), blocked: false });
    }
    ops.push({ updateOne: { filter: { regKey: rk }, update: { $set: set, $setOnInsert: { createdAt: new Date(), scans: 0 } }, upsert: true } });
    cards.push({ regNo: set.regNo, token });
  }
  if (ops.length) {
    await students.bulkWrite(ops, { ordered: false });
    // a card with a photo is now on the student's portal
    await students.updateMany({ regKey: { $in: keys }, photo: { $type: 'string', $ne: '' }, readyAt: { $exists: false } }, { $set: { readyAt: new Date() } });
  }
  res.json({ ok: true, cards, rejected });
});

/* Scanner app (public): send the raw QR text, get a decision. */
exports.scan = wrap(async (req, res) => {
  const qr = String((req.body && req.body.qr) || '').trim();
  const p = await open(qr);
  const { students, scans } = cols();
  let result = 'fake'; let doc = null;
  // why a card was called fake — for Student Affairs only, never sent to the scanner
  let reason = !qr ? 'empty' : !qr.startsWith(PREFIX) ? 'not an Abasyn ID card QR' : !p ? 'QR could not be opened (made with an unknown key, or edited)' : '';
  if (p) {
    doc = await students.findOne({ regKey: regKey(p.regNo) });
    if (!doc) reason = 'no card record for this registration number';
    else if (!sameHash(hash(p.cardKey), doc.keyHash)) reason = 'old QR — the card was re-issued, its key no longer matches';
    if (doc && sameHash(hash(p.cardKey), doc.keyHash)) result = doc.blocked ? 'blocked' : (isExpired(doc.expiry) ? 'expired' : 'granted');
    else doc = null;   // key mismatch → never reveal any data
  }
  const log = scans.insertOne({ regNo: (doc && doc.regNo) || (p && p.regNo) || null, result, reason: result === 'fake' ? reason : '', at: new Date(), device: String((req.body && req.body.device) || '').slice(0, 60) });
  const inc = doc ? students.updateOne({ _id: doc._id }, { $inc: { scans: 1 }, $set: { lastScanAt: new Date() } }) : null;
  await Promise.all([log, inc]).catch(() => {});
  res.json({ kind: 'id_card', result, allow: result === 'granted', message: MSG[result], student: doc ? pub(doc) : null, checkedAt: new Date().toISOString() });
});

/* Look up / block / unblock a student. */
exports.lookup = wrap(async (req, res) => {
  const { students } = cols();
  const d = await students.findOne({ regKey: regKey(req.params.regNo) }, { projection: { token: 0, keyHash: 0 } });
  if (!d) return res.json({ found: false });
  res.json({ found: true, status: d.blocked ? 'Blocked' : (isExpired(d.expiry) ? 'Expired' : 'Valid'), scans: d.scans || 0, lastScanAt: d.lastScanAt || null, issuedAt: d.issuedAt, student: pub(d) });
});

exports.block = wrap(async (req, res) => {
  const rk = regKey(req.body && req.body.regNo);
  if (!rk) return res.status(400).json({ error: 'Enter a registration number.' });
  const { students } = cols();
  const r = await students.updateOne({ regKey: rk }, { $set: { blocked: !(req.body && req.body.blocked === false), updatedAt: new Date() } });
  res.json({ ok: true, matched: r.matchedCount });
});

/* Recent gate scans (with the reason a card was called fake). */
exports.recentScans = wrap(async (req, res) => {
  const { scans } = cols();
  const q = {};
  if (req.query.regNo) q.regNo = new RegExp(`^${String(req.query.regNo).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const list = await scans.find(q).sort({ at: -1 }).limit(Math.min(100, parseInt(req.query.limit, 10) || 30)).toArray();
  res.json({ items: list.map((x) => ({ regNo: x.regNo || '', result: x.result, reason: x.reason || '', device: x.device || '', at: x.at })) });
});

exports.stats = wrap(async (_req, res) => {
  const { students, scans } = cols();
  const since = new Date(Date.now() - 864e5);
  const [total, scans24h, fake24h] = await Promise.all([
    students.countDocuments({ $nor: [{ auto: true, photo: { $exists: false } }, { auto: true, photo: '' }] }),
    scans.countDocuments({ at: { $gte: since } }),
    scans.countDocuments({ at: { $gte: since }, result: 'fake' }),
  ]);
  res.json({ total, scans24h, fake24h });
});

/* ═════════════ Cards for the students in the ERP data ═════════════ */
const EXPIRY_KEY = 'affairs_card_expiry';
const TERM = { FL: 'Fall', FA: 'Fall', SG: 'Spring', SP: 'Spring', SU: 'Summer', SM: 'Summer' };
function batchFromReg(reg) {
  const r = String(reg || '').toUpperCase();
  let m = r.match(/^AUIC-(\d{2})(FL|FA|SG|SP|SU|SM)-(.+)-\d+$/);        // AUIC-23FL-BSCS-8300
  if (m) return { program: m[3], batch: `${TERM[m[2]]} ${2000 + Number(m[1])}` };
  m = r.match(/^AUIC-(FL|FA|SG|SP|SU|SM)(\d{2})-\d+$/);                 // AUIC-SG23-7828
  return m ? { program: '', batch: `${TERM[m[1]]} ${2000 + Number(m[2])}` } : { program: '', batch: '' };
}
// "BS Computer Science Fall 2023" with program "BS Computer Science" → "Fall 2023"
function intakeOf(batch, program) {
  const b = String(batch || '').trim(); const p = String(program || '').trim();
  if (p && b.toLowerCase().startsWith(p.toLowerCase())) return b.slice(p.length).trim() || b;
  const m = b.match(/(fall|spring|summer)\s*\d{4}$/i);
  return m ? m[0] : b;
}
function cardFieldsFor(p) {
  const g = batchFromReg(p.regNo);
  const program = String(p.program || g.program || '').trim();
  const batch = intakeOf(p.batch, p.program) || g.batch;
  const f = [];
  if (program) f.push(['Program', program]);
  if (batch) f.push(['Batch', batch]);
  return f;
}
async function getExpiry() {
  const s = await Setting.findOne({ key: EXPIRY_KEY }).lean();
  return s && ISO.test(String(s.value || '')) ? String(s.value) : '';
}
// the students in the uploaded ERP data — one per registration number
async function erpStudents() {
  const rows = await StudentRegistration.find({ studentId: { $nin: ['', null] } }).select('studentId name program batch').lean();
  const out = new Map();
  for (const r of rows) {
    const rk = regKey(r.studentId);
    if (rk && !out.has(rk)) out.set(rk, { rk, regNo: String(r.studentId).trim(), name: String(r.name || '').trim(), program: r.program || '', batch: r.batch || '' });
  }
  return [...out.values()];
}

/** Make (or reuse) the card record with its secure QR for one student. */
async function ensureCard(p, expiry) {
  const { students } = cols();
  const fields = cardFieldsFor(p);
  const k = newKey();
  await students.updateOne({ regKey: p.rk }, { $setOnInsert: {
    regNo: p.regNo, regKey: p.rk, name: (p.name || p.regNo).slice(0, 120), batch: (fields.find((f) => f[0] === 'Batch') || [])[1] || '',
    expiry, fields, cardFields: fields, token: await seal(p.regNo, k), keyHash: hash(k), blocked: false, auto: true,
    issuedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), scans: 0,
  } }, { upsert: true });
  return students.findOne({ regKey: p.rk }, { projection: { photo: 1, readyAt: 1 } });
}

async function erpWithStatus() {
  const { students } = cols();
  const [erp, cards] = await Promise.all([
    erpStudents(),
    students.find({}, { projection: { regKey: 1, photo: 1, blocked: 1, readyAt: 1, photoName: 1 } }).toArray(),
  ]);
  const byKey = new Map(cards.map((d) => [d.regKey, d]));
  return erp.map((p) => {
    const d = byKey.get(p.rk);
    const ready = !!(d && d.photo);
    return { ...p, ready, blocked: !!(d && d.blocked), readyAt: (d && d.readyAt) || null, photoName: (d && d.photoName) || '' };
  });
}

exports.autoStatus = wrap(async (_req, res) => {
  const [expiry, list] = await Promise.all([getExpiry(), erpWithStatus()]);
  const ready = list.filter((x) => x.ready).length;
  res.json({ expiry, expiryText: human(expiry), students: list.length, ready, missing: list.length - ready });
});

exports.autoStudents = wrap(async (req, res) => {
  let list = await erpWithStatus();
  const st = String(req.query.status || '');
  if (st === 'ready') list = list.filter((x) => x.ready);
  if (st === 'missing') list = list.filter((x) => !x.ready);
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) list = list.filter((x) => `${x.regNo} ${x.name} ${x.program} ${x.batch}`.toLowerCase().includes(q));
  list.sort((a, b) => String(a.regNo).localeCompare(String(b.regNo)));
  const row = (x) => ({ regNo: x.regNo, name: x.name, program: x.program, batch: intakeOf(x.batch, x.program), ready: x.ready, blocked: x.blocked, readyAt: x.readyAt, photoName: x.photoName });
  if (req.query.all === '1') return res.json({ total: list.length, items: list.map(row) });
  const page = Math.max(1, parseInt(req.query.page, 10) || 1); const size = 100;
  res.json({ total: list.length, page, pages: Math.max(1, Math.ceil(list.length / size)), items: list.slice((page - 1) * size, page * size).map(row) });
});

exports.autoSettings = wrap(async (req, res) => {
  const expiry = String((req.body && req.body.expiry) || '').trim();
  if (!ISO.test(expiry)) return res.status(400).json({ error: 'Choose a valid "valid upto" date.' });
  if (isExpired(expiry)) return res.status(400).json({ error: 'The "valid upto" date is already in the past.' });
  await Setting.findOneAndUpdate({ key: EXPIRY_KEY }, { value: expiry }, { upsert: true });
  await logActivity('affairs.auto-expiry', `Student ID cards: valid upto set to ${human(expiry)}.`, 'info');
  res.json({ ok: true, expiry, expiryText: human(expiry) });
});

/* Photo matching — the file name is the Registration No (or its last digits, or the
 * student's name). A loose match is used only when it points to exactly ONE student. */
let _idx = null;
async function photoIndex(fresh) {
  if (!fresh && _idx && _idx.at > Date.now() - 60e3) return _idx;
  const { students } = cols();
  const [erp, cards] = await Promise.all([
    erpStudents(),
    students.find({ $nor: [{ auto: true, photo: { $exists: false } }] }, { projection: { regKey: 1, regNo: 1, name: 1 } }).toArray(),
  ]);
  const people = new Map();     // regKey → { regNo, name, erp? }
  for (const d of cards) people.set(d.regKey, { regNo: d.regNo, name: d.name });
  for (const p of erp) people.set(p.rk, { ...(people.get(p.rk) || {}), regNo: p.regNo, name: p.name || (people.get(p.rk) || {}).name, erp: p });
  const tail = new Map(); const byName = new Map();
  const add = (m, k, rk) => { if (!k) return; m.set(k, m.has(k) && m.get(k) !== rk ? null : rk); };
  for (const [rk, p] of people) {
    add(tail, (String(p.regNo).match(/(\d{4,})\D*$/) || [])[1]?.replace(/^0+(?=\d{4})/, ''), rk);
    add(tail, (String(p.regNo).match(/(\d{4,})\D*$/) || [])[1], rk);
    add(byName, regKey(p.name), rk);
  }
  _idx = { at: Date.now(), people, tail, byName };
  return _idx;
}
// → { rk } on one match, { many: true } when the name fits more than one student, else null
function matchName(idx, fileName) {
  const base = String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  const k = regKey(base);
  if (!k) return null;
  if (idx.people.has(k)) return { rk: k };
  let many = false;
  if (k.length >= 4) {
    const hits = [...idx.people.keys()].filter((rk) => rk.length >= 4 && (k.startsWith(rk) || k.endsWith(rk) || rk.endsWith(k)));
    if (hits.length === 1) return { rk: hits[0] };
    if (hits.length > 1) many = true;
  }
  const digits = (base.match(/(\d{4,})\D*$/) || [])[1];
  if (digits && idx.tail.has(digits)) { const rk = idx.tail.get(digits); if (rk) return { rk }; many = true; }
  if (idx.byName.has(k)) { const rk = idx.byName.get(k); if (rk) return { rk }; many = true; }
  return many ? { many: true } : null;
}

exports.autoPhoto = wrap(async (req, res) => {
  const name = String((req.body && req.body.name) || '').slice(0, 200);
  const photo = String((req.body && req.body.photo) || '');
  if (!photo.startsWith('data:image/jpeg;base64,') || photo.length > 250000) return res.status(400).json({ error: 'Photo could not be read.' });
  if (!(await getExpiry())) return res.status(400).json({ error: 'Set the "valid upto" date for the cards first.' });
  let idx = await photoIndex();
  let hit = matchName(idx, name);
  if (!hit) { idx = await photoIndex(true); hit = matchName(idx, name); }   // a student added in the last minute
  if (!hit) return res.json({ matched: false, name, reason: 'No student matches this file name.' });
  if (hit.many) return res.json({ matched: false, name, reason: 'More than one student matches this file name — use the full Registration No.' });
  const rk = hit.rk;
  const p = idx.people.get(rk);
  const { students } = cols();
  let doc = await students.findOne({ regKey: rk }, { projection: { photo: 1, readyAt: 1 } });
  if (!doc) {
    // first photo of this student → make the card (secure QR) now
    const expiry = await getExpiry();
    if (!expiry) return res.status(400).json({ error: 'Set the "valid upto" date for the cards first.' });
    doc = await ensureCard(p.erp || { rk, regNo: p.regNo, name: p.name }, expiry);
    if (!doc) return res.json({ matched: false, name, reason: 'Could not make the card.' });
  }
  const set = { photo, photoName: name.replace(/^.*[\\/]/, ''), photoAt: new Date(), updatedAt: new Date() };
  if (!doc.readyAt) set.readyAt = new Date();
  await students.updateOne({ _id: doc._id }, { $set: set });
  res.json({ matched: true, name, regNo: p.regNo, student: p.name, replaced: !!doc.photo });
});

/* Student Portal: my own card (only when it has a photo). */
exports.myCard = wrap(async (req, res) => {
  const u = await User.findById(req.user.id).select('regNo name').lean();
  if (!u || !u.regNo) return res.json({ ready: false, reason: 'No registration number on your account.' });
  const { students } = cols();
  const d = await students.findOne({ regKey: regKey(u.regNo) });
  if (!d) return res.json({ ready: false, reason: 'Your digital ID card has not been created yet. The Office of Student Affairs will issue it.' });
  if (!d.photo) return res.json({ ready: false, reason: 'Your digital ID card is waiting for your photo. The Office of Student Affairs will add it.' });
  if (d.blocked) return res.json({ ready: false, blocked: true, reason: 'Your ID card is blocked. Please contact the Office of Student Affairs.' });
  res.json({
    ready: true,
    card: { regNo: d.regNo, name: d.name, expiry: d.expiry, expiryText: human(d.expiry), expired: isExpired(d.expiry), cardFields: cardFieldsOf(d), photo: d.photo, token: d.token, readyAt: d.readyAt || null },
  });
});

exports.PREFIX = PREFIX;
exports._internals = { regKey, isExpired, human };
