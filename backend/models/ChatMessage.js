const mongoose = require('mongoose');

const fileRef = new mongoose.Schema({
  fileId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, default: '' },
  mime: { type: String, default: '' },
  size: { type: Number, default: 0 },
}, { _id: false });

const chatMessageSchema = new mongoose.Schema(
  {
    conv: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },   // null = system
    senderName: { type: String, default: '' },
    senderRole: { type: String, default: '' },
    kind: { type: String, enum: ['text', 'file', 'voice', 'system'], default: 'text' },
    text: { type: String, default: '' },
    files: { type: [fileRef], default: [] },
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage', default: null },
    flagged: { type: Boolean, default: false },                // abusive language detected
    reports: { type: [{ by: mongoose.Schema.Types.ObjectId, at: Date, _id: false }], default: [] },
    deleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

chatMessageSchema.index({ conv: 1, createdAt: -1 });

module.exports = mongoose.model('ChatMessage', chatMessageSchema);
