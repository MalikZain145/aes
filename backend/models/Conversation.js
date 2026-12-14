const mongoose = require('mongoose');

/**
 * A chat thread.
 *   dm        — two people (faculty ↔ exam cell, exam cell ↔ exam cell, faculty ↔ faculty)
 *   group     — a teacher's (or lab instructor's) class group; the class students are added
 *   broadcast — Exam Cell announcements to students, faculty or both (read-only for receivers)
 */
const memberSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, default: '' },
  name: { type: String, default: '' },
  admin: { type: Boolean, default: false },
  lastRead: { type: Date, default: null },
  addedAt: { type: Date, default: Date.now },
}, { _id: false });

const conversationSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['dm', 'group', 'broadcast'], required: true, index: true },
    title: { type: String, default: '' },
    dmKey: { type: String, default: undefined },          // "<idA>|<idB>" sorted — one DM per pair
    members: { type: [memberSchema], default: [] },
    // group: the class it belongs to
    code: { type: String, default: '' },
    section: { type: String, default: '' },
    program: { type: String, default: '' },
    component: { type: String, default: '' },
    // broadcast: who receives it
    audience: { type: String, enum: ['students', 'faculty', 'all', ''], default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastPreview: { type: String, default: '' },
  },
  { timestamps: true }
);

conversationSchema.index({ 'members.user': 1, lastMessageAt: -1 });
conversationSchema.index({ dmKey: 1 }, { unique: true, partialFilterExpression: { dmKey: { $type: 'string' } } });

module.exports = mongoose.model('Conversation', conversationSchema);
