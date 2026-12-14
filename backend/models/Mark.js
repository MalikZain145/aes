const mongoose = require('mongoose');

/** A student's obtained marks on one GradeItem (one row per item + student). */
const markSchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'GradeItem', required: true, index: true },
    studentId: { type: String, required: true, trim: true, index: true },
    obtained: { type: Number, default: null, min: 0 },
    remarks: { type: String, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

markSchema.index({ itemId: 1, studentId: 1 }, { unique: true });

module.exports = mongoose.model('Mark', markSchema);
