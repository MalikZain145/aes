/**
 * Messaging.
 *
 * Who can talk to whom
 *   • Direct messages: faculty ↔ Exam Cell, Exam Cell ↔ Exam Cell, faculty ↔ faculty.
 *   • Students talk to teachers only in class groups. A teacher (or lab instructor) creates
 *     a group for a class they teach; the class's students are added automatically.
 *     The creator is group admin; an admin can make others admin and remove members.
 *     Students never see each other's profile details (only names on messages).
 *   • Broadcasts: the Exam Cell posts to students, faculty or everyone (read-only for them).
 *
 * Moderation (students)
 *   • Abusive language is detected; the student gets a warning and the words are masked.
 *   • Any member can report a student's message.
 *   • 3 strikes (warnings + reports) → the student is restricted (can read, cannot send)
 *     and the Exam Cell is alerted, until the Exam Cell lifts the restriction.
 *
 * Files (any type, video and voice notes included) go to GridFS, 25 MB each.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const Conversation = require('../models/Conversation');
const ChatMessage = require('../models/ChatMessage');
const ChatRead = require('../models/ChatRead');
const ChatRestriction = require('../models/ChatRestriction');
const store = require('../utils/uploadStore');
const live = require('../chat/socket');
const { isAbusive, mask } = require('../chat/moderation');
const grades = require('./gradesController');
const { logActivity } = require('../utils/logger');

const STRIKE_LIMIT = Math.max(1, parseInt(process.env.CHAT_STRIKE_LIMIT, 10) || 3);
const PAGE = 40;
const STAFF_DM = { admin: ['admin', 'faculty'], faculty: ['admin', 'faculty'] };   // who may DM whom
const BROADCAST_ROLES = { students: ['student'], faculty: ['faculty'], all: ['student', 'faculty'] };
const AUDIENCE_TITLE = { students: 'Announcements — Students', faculty: 'Announcements — Faculty', all: 'Announcements — Everyone' };
const ROLE_LABEL = { admin: 'Exam Cell', faculty: 'Faculty', student: 'Student', finance: 'Finance', affairs: 'Student Affairs' };

const norm = (s) => String(s == null ? '' : s).replace(/[^a-z0-9]/gi, '').toLowerCase();
const digits = (s) => String(s == null ? '' : s).replace(/\D/g, '');
const oid = (v) => { try { return new mongoose.Types.ObjectId(String(v)); } catch { return null; } };
const fail = (res, code, error) => res.status(code).json({ error });

async function me(req) {
  const u = await User.findById(req.user.id).select('name username role regNo').lean();
  if (u && req.user.role) u.role = req.user.role;   // a faculty member signed in to the Exam Cell acts as the Exam Cell
  return u;
}
const displayName = (u) => (u && (u.name || u.username)) || 'User';

function isMember(conv, uid) {
  return conv.members.some((m) => String(m.user) === String(uid));
}

/** May this user open the conversation? */
function canSee(conv, user) {
  if (conv.type === 'broadcast') {
    if (user.role === 'admin') return true;
    return (BROADCAST_ROLES[conv.audience] || []).includes(user.role);
  }
  return isMember(conv, user._id);
}

function canPost(conv, user) {
  if (conv.type === 'broadcast') return user.role === 'admin';
  return isMember(conv, user._id);
}

const isGroupAdmin = (conv, uid) => conv.members.some((m) => String(m.user) === String(uid) && m.admin);

/** the people who get live events for this conversation */
function recipients(conv) {
  return conv.members.map((m) => String(m.user));
}

function emitConv(conv, event, payload) {
  if (conv.type === 'broadcast') {
    live.toRoles([...(BROADCAST_ROLES[conv.audience] || []), 'admin'], event, payload);
  } else {
    live.toUsers(recipients(conv), event, payload);
  }
}

function cleanMessage(m, viewer) {
  return {
    id: String(m._id), conv: String(m.conv), sender: m.sender ? String(m.sender) : null,
    senderName: m.senderName, senderRole: m.senderRole, senderLabel: ROLE_LABEL[m.senderRole] || '',
    kind: m.kind, text: m.deleted ? '' : m.text, files: m.deleted ? [] : (m.files || []),
    replyTo: m.replyTo ? String(m.replyTo) : null, flagged: !!m.flagged, deleted: !!m.deleted,
    reported: viewer ? (m.reports || []).some((r) => String(r.by) === String(viewer)) : false,
    mine: viewer ? String(m.sender) === String(viewer) : false,
    createdAt: m.createdAt,
  };
}

async function convSummary(conv, user) {
  const read = await ChatRead.findOne({ user: user._id, conv: conv._id }).lean();
  const since = read ? read.at : new Date(0);
  const unread = await ChatMessage.countDocuments({ conv: conv._id, createdAt: { $gt: since }, sender: { $ne: user._id }, kind: { $ne: 'system' }, deleted: { $ne: true } });
  let title = conv.title; let subtitle = '';
  let other = null;
  if (conv.type === 'dm') {
    other = conv.members.find((m) => String(m.user) !== String(user._id)) || conv.members[0];
    title = other ? other.name : 'Direct message';
    subtitle = other ? ROLE_LABEL[other.role] || '' : '';
  } else if (conv.type === 'group') {
    subtitle = `${conv.members.length} members`;
  } else {
    subtitle = user.role === 'admin' ? `To ${conv.audience === 'all' ? 'students and faculty' : conv.audience}` : 'Exam Cell';
  }
  return {
    id: String(conv._id), type: conv.type, title, subtitle, audience: conv.audience || '',
    code: conv.code, section: conv.section, program: conv.program, component: conv.component,
    // an announcement channel nobody has posted to yet has no date (it was showing "Jan 1")
    lastMessageAt: conv.lastMessageAt && new Date(conv.lastMessageAt).getFullYear() > 2000 ? conv.lastMessageAt : null,
    lastPreview: conv.lastPreview, unread,
    otherId: other ? String(other.user) : null, online: other ? live.isOnline(other.user) : false,
    isAdmin: conv.type === 'group' ? isGroupAdmin(conv, user._id) : user.role === 'admin',
    canPost: canPost(conv, user),
  };
}

async function restrictionOf(userId) {
  return ChatRestriction.findOne({ user: userId }).lean();
}

/** Make sure the three broadcast channels exist. */
async function broadcastChannels() {
  const out = {};
  for (const a of ['students', 'faculty', 'all']) {
    out[a] = await Conversation.findOneAndUpdate(
      { type: 'broadcast', audience: a },
      { $setOnInsert: { type: 'broadcast', audience: a, title: AUDIENCE_TITLE[a], members: [], lastMessageAt: new Date(0) } },
      { upsert: true, new: true }
    );
  }
  return out;
}

// ── GET /api/chat/me ─────────────────────────────────────────────────────────
exports.mine = async (req, res) => {
  const u = await me(req);
  const r = u.role === 'student' ? await restrictionOf(u._id) : null;
  res.json({
    id: String(u._id), role: u.role, name: displayName(u),
    canDm: !!STAFF_DM[u.role], canBroadcast: u.role === 'admin', canCreateGroup: u.role === 'faculty' || u.role === 'admin',
    restricted: !!(r && r.restricted), strikes: r ? r.strikes : 0, strikeLimit: STRIKE_LIMIT,
    maxFileMb: store.MAX_MB,
  });
};

// ── GET /api/chat/conversations ──────────────────────────────────────────────
exports.list = async (req, res) => {
  const u = await me(req);
  const or = [{ 'members.user': u._id }];
  if (u.role === 'admin') or.push({ type: 'broadcast' });
  else if (u.role === 'student') or.push({ type: 'broadcast', audience: { $in: ['students', 'all'] } });
  else if (u.role === 'faculty') or.push({ type: 'broadcast', audience: { $in: ['faculty', 'all'] } });
  if (u.role === 'admin') await broadcastChannels();
  const convs = await Conversation.find({ $or: or }).sort({ lastMessageAt: -1 }).limit(200).lean();
  const items = [];
  for (const c of convs) {
    if (c.type === 'broadcast' && u.role !== 'admin' && !c.lastPreview) continue;   // nothing posted yet
    items.push(await convSummary(c, u));
  }
  res.json({ items });
};

// ── GET /api/chat/people?q= — whom this user may message directly ────────────
exports.people = async (req, res) => {
  const u = await me(req);
  const roles = STAFF_DM[u.role];
  if (!roles) return res.json({ items: [] });
  const q = String(req.query.q || '').trim().slice(0, 60);
  const f = { role: { $in: roles }, active: { $ne: false }, _id: { $ne: u._id } };
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    f.$or = [{ name: rx }, { username: rx }];
  }
  f.username = { $ne: require('../utils/mainAccount').MAIN_CONTROLLER_EMAIL };   // the main account does not message
  const list = await User.find(f).select('name username role designation').sort({ name: 1 }).limit(30).lean();
  res.json({ items: list.map((x) => ({ id: String(x._id), name: displayName(x), role: x.role, roleLabel: x.designation || ROLE_LABEL[x.role] || x.role, online: live.isOnline(x._id) })) });
};

// ── POST /api/chat/dm { userId } ─────────────────────────────────────────────
exports.openDm = async (req, res) => {
  const u = await me(req);
  if (!STAFF_DM[u.role]) return fail(res, 403, 'Students can message teachers in their class groups.');
  const other = await User.findById(oid(req.body && req.body.userId)).select('name username role active').lean();
  if (!other || other.active === false) return fail(res, 404, 'User not found.');
  if (String(other._id) === String(u._id)) return fail(res, 400, 'You cannot message yourself.');
  if (!STAFF_DM[u.role].includes(other.role)) return fail(res, 403, 'You cannot message this user directly.');
  const dmKey = [String(u._id), String(other._id)].sort().join('|');
  let conv = await Conversation.findOne({ dmKey });
  if (!conv) {
    try {
      conv = await Conversation.create({
        type: 'dm', dmKey, createdBy: u._id, lastMessageAt: new Date(),
        members: [{ user: u._id, role: u.role, name: displayName(u) }, { user: other._id, role: other.role, name: displayName(other) }],
      });
    } catch { conv = await Conversation.findOne({ dmKey }); }
  }
  res.json({ conversation: await convSummary(conv.toObject ? conv.toObject() : conv, u) });
};

/** student User docs for a class roster */
async function studentUsersFor(roster) {
  const users = await User.find({ role: 'student', active: { $ne: false } }).select('name username regNo').lean();
  const byKey = new Map();
  for (const x of users) {
    for (const k of [norm(x.regNo), norm(x.username), digits(x.regNo), digits(x.username)]) if (k && !byKey.has(k)) byKey.set(k, x);
  }
  const out = []; const seen = new Set();
  for (const s of roster) {
    const x = byKey.get(norm(s.studentId)) || byKey.get(digits(s.studentId));
    if (x && !seen.has(String(x._id))) { seen.add(String(x._id)); out.push({ user: x._id, role: 'student', name: s.name || displayName(x) }); }
  }
  return out;
}

// ── POST /api/chat/groups { code, section, program, component, title } ───────
exports.createGroup = async (req, res) => {
  const u = await me(req);
  const key = grades._classKey(req.body || {});
  const a = await grades._authoriseClass(req, key);
  if (a.error) return fail(res, a.error[0], a.error[1]);
  let conv = await Conversation.findOne({ type: 'group', code: key.code, section: key.section, program: key.program, component: key.component, createdBy: u._id });
  const roster = await grades._rosterFor(key);
  const studs = await studentUsersFor(roster);
  if (!conv) {
    const name = String((req.body || {}).title || '').trim().slice(0, 80)
      || `${key.code}${key.section ? ` (${key.section})` : ''} — ${a.course.name || 'Class'}${key.component === 'Lab' ? ' Lab' : ''}`;
    conv = await Conversation.create({
      type: 'group', title: name, ...key, createdBy: u._id, lastMessageAt: new Date(),
      members: [{ user: u._id, role: u.role, name: displayName(u), admin: true }, ...studs],
      lastPreview: 'Group created',
    });
    await ChatMessage.create({ conv: conv._id, kind: 'system', text: `${displayName(u)} created the group. ${studs.length} students added.` });
  } else {
    const have = new Set(conv.members.map((m) => String(m.user)));
    const add = studs.filter((s) => !have.has(String(s.user)));
    if (add.length) { conv.members.push(...add); await conv.save(); }
  }
  const missing = roster.length - studs.length;
  const sum = await convSummary(conv.toObject(), u);
  live.toUsers(recipients(conv), 'chat:conversation', { id: sum.id });
  res.json({ conversation: sum, added: studs.length, withoutAccount: Math.max(0, missing) });
};

// ── POST /api/chat/groups/:id/sync — add newly registered students ───────────
exports.syncGroup = async (req, res) => {
  const u = await me(req);
  const conv = await Conversation.findById(req.params.id);
  if (!conv || conv.type !== 'group') return fail(res, 404, 'Group not found.');
  if (!isGroupAdmin(conv, u._id)) return fail(res, 403, 'Only a group admin can do this.');
  const roster = await grades._rosterFor(conv);
  const studs = await studentUsersFor(roster);
  const have = new Set(conv.members.map((m) => String(m.user)));
  const add = studs.filter((s) => !have.has(String(s.user)));
  if (add.length) { conv.members.push(...add); await conv.save(); live.toUsers(add.map((s) => s.user), 'chat:conversation', { id: String(conv._id) }); }
  res.json({ ok: true, added: add.length });
};

// ── GET /api/chat/conversations/:id/members ──────────────────────────────────
exports.members = async (req, res) => {
  const u = await me(req);
  const conv = await Conversation.findById(req.params.id).lean();
  if (!conv || !canSee(conv, u)) return fail(res, 404, 'Conversation not found.');
  if (conv.type === 'broadcast') return res.json({ items: [], total: 0 });
  // students see the staff and a count — never other students' details
  const viewerIsStudent = u.role === 'student';
  const list = conv.members
    .filter((m) => !viewerIsStudent || m.role !== 'student' || String(m.user) === String(u._id))
    .map((m) => ({ id: String(m.user), name: m.name, role: m.role, roleLabel: ROLE_LABEL[m.role] || m.role, admin: !!m.admin, online: live.isOnline(m.user), me: String(m.user) === String(u._id) }));
  let restricted = [];
  if (!viewerIsStudent) {
    const rs = await ChatRestriction.find({ user: { $in: conv.members.map((m) => m.user) }, restricted: true }).select('user').lean();
    restricted = rs.map((r) => String(r.user));
  }
  res.json({ items: list.map((m) => ({ ...m, restricted: restricted.includes(m.id) })), total: conv.members.length, hiddenStudents: viewerIsStudent ? conv.members.filter((m) => m.role === 'student').length - 1 : 0 });
};

// ── POST /api/chat/groups/:id/admins { userId, admin } ───────────────────────
exports.setAdmin = async (req, res) => {
  const u = await me(req);
  const conv = await Conversation.findById(req.params.id);
  if (!conv || conv.type !== 'group') return fail(res, 404, 'Group not found.');
  if (!isGroupAdmin(conv, u._id)) return fail(res, 403, 'Only a group admin can do this.');
  const m = conv.members.find((x) => String(x.user) === String(req.body.userId));
  if (!m) return fail(res, 404, 'Member not found.');
  const makeAdmin = !!req.body.admin;
  if (!makeAdmin && conv.members.filter((x) => x.admin).length <= 1 && m.admin) return fail(res, 400, 'A group needs at least one admin.');
  m.admin = makeAdmin;
  await conv.save();
  await systemMessage(conv, `${displayName(u)} ${makeAdmin ? 'made' : 'removed'} ${m.name} ${makeAdmin ? 'an admin' : 'as admin'}.`);
  res.json({ ok: true });
};

// ── DELETE /api/chat/groups/:id/members/:userId ──────────────────────────────
exports.removeMember = async (req, res) => {
  const u = await me(req);
  const conv = await Conversation.findById(req.params.id);
  if (!conv || conv.type !== 'group') return fail(res, 404, 'Group not found.');
  const target = String(req.params.userId);
  const self = target === String(u._id);
  if (!self && !isGroupAdmin(conv, u._id)) return fail(res, 403, 'Only a group admin can remove members.');
  const m = conv.members.find((x) => String(x.user) === target);
  if (!m) return fail(res, 404, 'Member not found.');
  if (m.admin && conv.members.filter((x) => x.admin).length <= 1) return fail(res, 400, 'The last admin cannot leave. Make someone else admin first.');
  conv.members = conv.members.filter((x) => String(x.user) !== target);
  await conv.save();
  live.toUsers([target], 'chat:removed', { conv: String(conv._id) });
  await systemMessage(conv, self ? `${m.name} left the group.` : `${displayName(u)} removed ${m.name}.`);
  res.json({ ok: true });
};

async function systemMessage(conv, text) {
  const msg = await ChatMessage.create({ conv: conv._id, kind: 'system', text });
  conv.lastMessageAt = msg.createdAt; conv.lastPreview = text.slice(0, 120);
  await Conversation.updateOne({ _id: conv._id }, { $set: { lastMessageAt: msg.createdAt, lastPreview: conv.lastPreview } });
  emitConv(conv, 'chat:message', cleanMessage(msg));
}

// ── GET /api/chat/conversations/:id/messages?before=<iso> ────────────────────
exports.messages = async (req, res) => {
  const u = await me(req);
  const conv = await Conversation.findById(req.params.id).lean();
  if (!conv || !canSee(conv, u)) return fail(res, 404, 'Conversation not found.');
  const f = { conv: conv._id };
  if (req.query.before) f.createdAt = { $lt: new Date(req.query.before) };
  const list = await ChatMessage.find(f).sort({ createdAt: -1 }).limit(PAGE).lean();
  if (!req.query.before) await ChatRead.updateOne({ user: u._id, conv: conv._id }, { $set: { at: new Date() } }, { upsert: true });
  res.json({ items: list.reverse().map((m) => cleanMessage(m, u._id)), more: list.length === PAGE, conversation: await convSummary(conv, u) });
};

// ── POST /api/chat/conversations/:id/read ────────────────────────────────────
exports.markRead = async (req, res) => {
  const u = await me(req);
  await ChatRead.updateOne({ user: u._id, conv: oid(req.params.id) }, { $set: { at: new Date() } }, { upsert: true });
  res.json({ ok: true });
};

/** record a strike against a student; restrict at the limit */
async function strike(studentId, kind, { by = '', message = null, excerpt = '', conv = '' } = {}) {
  const su = await User.findById(studentId).select('name username regNo role').lean();
  if (!su || su.role !== 'student') return null;
  const r = await ChatRestriction.findOneAndUpdate(
    { user: su._id },
    {
      $set: { regNo: su.regNo || su.username, name: displayName(su) },
      $inc: { strikes: 1, warnings: kind === 'auto' ? 1 : 0 },
      $push: { events: { $each: [{ at: new Date(), kind, by, message, excerpt: excerpt.slice(0, 200), conv }], $slice: -100 } },
    },
    { upsert: true, new: true }
  );
  if (!r.restricted && r.strikes >= STRIKE_LIMIT) {
    r.restricted = true; r.restrictedAt = new Date();
    r.events.push({ kind: 'restricted', by: 'system', at: new Date() });
    await r.save();
    const reg = r.regNo || r.name;
    await logActivity('chat.restricted', `Student ${reg} (${r.name}) is repeatedly using abusive language in chat (${r.strikes} strikes) and has been restricted from sending messages.`, 'warning');
    live.toRoles(['admin'], 'chat:moderation', { user: String(su._id), regNo: reg, name: r.name, strikes: r.strikes });
    live.toUsers([su._id], 'chat:restricted', { restricted: true });
  }
  return r;
}

// ── POST /api/chat/conversations/:id/messages (multipart: text, files[], kind, replyTo)
exports.send = async (req, res) => {
  const u = await me(req);
  const conv = await Conversation.findById(req.params.id);
  if (!conv || !canSee(conv, u)) return fail(res, 404, 'Conversation not found.');
  if (!canPost(conv, u)) return fail(res, 403, conv.type === 'broadcast' ? 'Only the Exam Cell can post announcements.' : 'You are not a member of this conversation.');
  if (u.role === 'student') {
    const r = await restrictionOf(u._id);
    if (r && r.restricted) return fail(res, 403, 'You are restricted from sending messages because of repeated abusive language. Please contact the Exam Cell.');
  }
  let text = String((req.body || {}).text || '').slice(0, 5000).trim();
  const files = req.files || [];
  if (!text && !files.length) return fail(res, 400, 'Type a message or attach a file.');
  let flagged = false; let warning = null; let excerpt = '';
  if (u.role === 'student' && text && isAbusive(text)) {
    flagged = true; excerpt = text; text = mask(text);
  }
  const kind = (req.body || {}).kind === 'voice' && files.length ? 'voice' : files.length ? 'file' : 'text';
  const saved = await store.saveAll(files, { kind: 'chat', conv: String(conv._id), by: String(u._id) });
  let replyTo = null;
  if (req.body && req.body.replyTo) {
    const rt = await ChatMessage.findOne({ _id: oid(req.body.replyTo), conv: conv._id }).select('_id').lean();
    replyTo = rt ? rt._id : null;
  }
  const msg = await ChatMessage.create({
    conv: conv._id, sender: u._id, senderName: displayName(u), senderRole: u.role,
    kind, text, files: saved, replyTo, flagged,
  });
  const preview = kind === 'voice' ? '🎤 Voice message' : text ? text.slice(0, 120) : `📎 ${saved[0].name}`;
  await Conversation.updateOne({ _id: conv._id }, { $set: { lastMessageAt: msg.createdAt, lastPreview: `${conv.type === 'dm' ? '' : `${displayName(u)}: `}${preview}`.slice(0, 140) } });
  await ChatRead.updateOne({ user: u._id, conv: conv._id }, { $set: { at: new Date() } }, { upsert: true });
  emitConv(conv, 'chat:message', cleanMessage(msg));
  if (flagged) {
    const r = await strike(u._id, 'auto', { by: 'system', message: msg._id, excerpt, conv: conv.title || '' });
    warning = r && r.restricted
      ? 'Your message contained abusive language. You have now been restricted from sending messages; the Exam Cell has been informed.'
      : `Warning: your message contained abusive language and was masked. ${Math.max(0, STRIKE_LIMIT - (r ? r.strikes : 0))} more and you will be restricted from chat.`;
    live.toUsers([u._id], 'chat:warning', { text: warning });
  }
  res.json({ message: cleanMessage(msg, u._id), warning });
};

// ── DELETE /api/chat/messages/:id — delete your own message ─────────────────
exports.deleteMessage = async (req, res) => {
  const u = await me(req);
  const msg = await ChatMessage.findById(req.params.id);
  if (!msg) return fail(res, 404, 'Message not found.');
  const conv = await Conversation.findById(msg.conv).lean();
  const mayDelete = String(msg.sender) === String(u._id) || (conv && conv.type === 'group' && isGroupAdmin(conv, u._id)) || u.role === 'admin';
  if (!mayDelete) return fail(res, 403, 'You can only delete your own messages.');
  if (msg.flagged && u.role === 'student') return fail(res, 403, 'A flagged message cannot be deleted.');
  msg.deleted = true; await msg.save();
  for (const f of msg.files || []) await store.remove(f.fileId);
  if (conv) emitConv(conv, 'chat:deleted', { id: String(msg._id), conv: String(conv._id) });
  res.json({ ok: true });
};

// ── POST /api/chat/messages/:id/report ───────────────────────────────────────
exports.report = async (req, res) => {
  const u = await me(req);
  const msg = await ChatMessage.findById(req.params.id);
  if (!msg || msg.kind === 'system') return fail(res, 404, 'Message not found.');
  const conv = await Conversation.findById(msg.conv).lean();
  if (!conv || !canSee(conv, u)) return fail(res, 404, 'Message not found.');
  if (String(msg.sender) === String(u._id)) return fail(res, 400, 'You cannot report your own message.');
  if (msg.senderRole !== 'student') return fail(res, 400, 'Only students\' messages can be reported here. Contact the Exam Cell for anything else.');
  if ((msg.reports || []).some((r) => String(r.by) === String(u._id))) return res.json({ ok: true, already: true });
  msg.reports.push({ by: u._id, at: new Date() });
  await msg.save();
  const r = await strike(msg.sender, 'report', { by: `${displayName(u)} (${ROLE_LABEL[u.role] || u.role})`, message: msg._id, excerpt: msg.text, conv: conv.title || '' });
  if (r && !r.restricted) {
    live.toUsers([msg.sender], 'chat:warning', { text: `One of your messages was reported. ${Math.max(0, STRIKE_LIMIT - r.strikes)} more and you will be restricted from chat.` });
  }
  res.json({ ok: true, restricted: !!(r && r.restricted) });
};

// ── POST /api/chat/broadcast  (Exam Cell; multipart: audience, text, files[]) ─
exports.broadcast = async (req, res) => {
  const audience = ['students', 'faculty', 'all'].includes((req.body || {}).audience) ? req.body.audience : null;
  if (!audience) return fail(res, 400, 'Choose who receives the broadcast.');
  const ch = (await broadcastChannels())[audience];
  req.params.id = String(ch._id);
  return exports.send(req, res);
};

// ── GET /api/chat/moderation  (Exam Cell) ────────────────────────────────────
exports.moderation = async (_req, res) => {
  const list = await ChatRestriction.find({ $or: [{ restricted: true }, { strikes: { $gt: 0 } }] }).sort({ restricted: -1, updatedAt: -1 }).limit(300).lean();
  res.json({
    strikeLimit: STRIKE_LIMIT,
    items: list.map((r) => ({
      userId: String(r.user), regNo: r.regNo, name: r.name, strikes: r.strikes, warnings: r.warnings,
      restricted: r.restricted, restrictedAt: r.restrictedAt,
      events: (r.events || []).slice(-12).reverse(),
    })),
  });
};

// ── POST /api/chat/moderation/:userId/lift  (Exam Cell) ──────────────────────
exports.lift = async (req, res) => {
  const u = await me(req);
  const r = await ChatRestriction.findOne({ user: oid(req.params.userId) });
  if (!r) return fail(res, 404, 'No record for this student.');
  r.restricted = false; r.strikes = 0; r.liftedBy = displayName(u); r.liftedAt = new Date();
  r.events.push({ kind: 'lifted', by: displayName(u), at: new Date() });
  await r.save();
  await logActivity('chat.lifted', `Chat restriction lifted for ${r.regNo || r.name} by ${displayName(u)}.`, 'info');
  live.toUsers([r.user], 'chat:restricted', { restricted: false });
  res.json({ ok: true });
};

// ── GET /api/chat/files/:fileId — members only ───────────────────────────────
exports.file = async (req, res) => {
  const u = await me(req);
  const msg = await ChatMessage.findOne({ 'files.fileId': oid(req.params.fileId), deleted: { $ne: true } }).select('conv').lean();
  if (!msg) return fail(res, 404, 'File not found.');
  const conv = await Conversation.findById(msg.conv).lean();
  if (!conv || !canSee(conv, u)) return fail(res, 403, 'Not allowed.');
  return store.send(res, req.params.fileId, { download: req.query.download === '1' });
};

// ── GET /api/chat/unread — total unread (for the badge) ─────────────────────
exports.unread = async (req, res) => {
  const u = await me(req);
  const or = [{ 'members.user': u._id }];
  if (u.role === 'student') or.push({ type: 'broadcast', audience: { $in: ['students', 'all'] } });
  else if (u.role === 'faculty') or.push({ type: 'broadcast', audience: { $in: ['faculty', 'all'] } });
  else if (u.role === 'admin') or.push({ type: 'broadcast' });
  const convs = await Conversation.find({ $or: or }).select('_id').limit(300).lean();
  const reads = await ChatRead.find({ user: u._id, conv: { $in: convs.map((c) => c._id) } }).lean();
  const at = new Map(reads.map((r) => [String(r.conv), r.at]));
  let total = 0;
  for (const c of convs) {
    total += await ChatMessage.countDocuments({ conv: c._id, createdAt: { $gt: at.get(String(c._id)) || new Date(0) }, sender: { $ne: u._id }, kind: { $ne: 'system' }, deleted: { $ne: true } });
  }
  res.json({ total });
};
