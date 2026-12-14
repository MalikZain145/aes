const mongoose = require('mongoose');

/** A student's submission to an assignment (files of any type, before the deadline). */
const submissionSchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'GradeItem', required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    studentName: { type: String, default: '' },
    files: {
      type: [new mongoose.Schema({
        fileId: { type: mongoose.Schema.Types.ObjectId, required: true },
        name: { type: String, default: '' },
        mime: { type: String, default: '' },
        size: { type: Number, default: 0 },
      }, { _id: false })],
      default: [],
    },
    note: { type: String, default: '' },
    submittedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

submissionSchema.index({ itemId: 1, studentId: 1 }, { unique: true });

module.exports = mongoose.model('Submission', submissionSchema);
