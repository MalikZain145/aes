const mongoose = require('mongoose');

/** When a user last read a conversation (drives unread counts). */
const chatReadSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  conv: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  at: { type: Date, default: Date.now },
});
chatReadSchema.index({ user: 1, conv: 1 }, { unique: true });

module.exports = mongoose.model('ChatRead', chatReadSchema);
