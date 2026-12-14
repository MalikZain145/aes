/**
 * Real-time layer for chat (Socket.IO). The browser connects with the same JWT the
 * API uses; every user joins a private room "u:<userId>". Messages are sent over the
 * REST API (so files go through the same upload path) and pushed from here.
 */
const jwt = require('jsonwebtoken');
const User = require('../models/User');

let io = null;
const online = new Map();       // userId -> socket count

function init(server) {
  let Server;
  try { ({ Server } = require('socket.io')); } catch {
    console.log('   Chat: socket.io is not installed — run "npm install" in backend/ for live messages.');
    return null;
  }
  io = new Server(server, { path: '/socket.io', cors: { origin: true, credentials: true }, maxHttpBufferSize: 1e6 });
  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth && socket.handshake.auth.token) || '';
      const p = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      const u = await User.findById(p.id).select('role active tokenVersion name username examCell').lean();
      if (!u || u.active === false || (p.tv || 0) !== (u.tokenVersion || 0)) return next(new Error('unauthorised'));
      if (require('../utils/mainAccount').isMainAccount(u)) return next(new Error('messaging is off for this account'));
      if (p.as === 'admin' && !(u.role === 'faculty' && u.examCell)) return next(new Error('unauthorised'));
      // a faculty member signed in to the Exam Cell (/admin) is the Exam Cell on chat too
      const role = p.as === 'admin' ? 'admin' : u.role;
      socket.data.user = { id: String(u._id), role, name: u.name || u.username };
      return next();
    } catch { return next(new Error('unauthorised')); }
  });
  io.on('connection', (socket) => {
    const { id, role } = socket.data.user;
    socket.join(`u:${id}`);
    socket.join(`role:${role}`);
    online.set(id, (online.get(id) || 0) + 1);
    socket.on('typing', async (d) => {
      try {
        if (!d || !d.conv) return;
        const Conversation = require('../models/Conversation');
        const conv = await Conversation.findById(String(d.conv)).select('type members.user').lean();
        if (!conv || conv.type === 'broadcast') return;
        const members = conv.members.map((m) => String(m.user));
        if (!members.includes(id)) return;
        for (const uid of members) if (uid !== id) io.to(`u:${uid}`).emit('typing', { conv: String(d.conv), user: id, name: socket.data.user.name });
      } catch { /* ignore */ }
    });
    socket.on('disconnect', () => {
      const n = (online.get(id) || 1) - 1;
      if (n <= 0) online.delete(id); else online.set(id, n);
    });
  });
  console.log('   Chat: live messaging ready (Socket.IO).');
  return io;
}

function toUsers(userIds, event, payload) {
  if (!io) return;
  for (const uid of new Set(userIds.map(String))) io.to(`u:${uid}`).emit(event, payload);
}
function toRoles(roles, event, payload) {
  if (!io) return;
  for (const r of roles) io.to(`role:${r}`).emit(event, payload);
}
const isOnline = (uid) => online.has(String(uid));

module.exports = { init, toUsers, toRoles, isOnline };
