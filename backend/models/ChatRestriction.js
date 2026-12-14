const mongoose = require('mongoose');

/**
 * A student's chat standing. Every abusive message the system catches and every
 * report by another member counts as a strike; at 3 strikes the student is
 * restricted (can read, cannot send) and the Exam Cell is told, until the
 * Exam Cell lifts it.
 */
const chatRestrictionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    regNo: { type: String, default: '' },
    name: { type: String, default: '' },
    strikes: { type: Number, default: 0 },
    warnings: { type: Number, default: 0 },
    restricted: { type: Boolean, default: false, index: true },
    restrictedAt: { type: Date, default: null },
    events: {
      type: [{
        at: { type: Date, default: Date.now },
        kind: { type: String, enum: ['auto', 'report', 'restricted', 'lifted'] },
        by: { type: String, default: '' },
        message: { type: mongoose.Schema.Types.ObjectId, default: null },
        excerpt: { type: String, default: '' },
        conv: { type: String, default: '' },
        _id: false,
      }],
      default: [],
    },
    liftedBy: { type: String, default: '' },
    liftedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ChatRestriction', chatRestrictionSchema);
