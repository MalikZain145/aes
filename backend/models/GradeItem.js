const mongoose = require('mongoose');

/**
 * One assessed piece of a class: an assignment, quiz, mid, final, lab or a custom
 * item (project, presentation …). A class is the same (code, section, program,
 * component) the attendance module uses.
 *
 * Marks are stored separately (Mark) and scaled: obtained / totalMarks × weight.
 * Default weights: assignment 2.5, quiz 2.5, mid 30, final 50, lab 25 (Settings → grading).
 */
const fileRef = new mongoose.Schema({
  fileId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, default: '' },
  mime: { type: String, default: '' },
  size: { type: Number, default: 0 },
}, { _id: false });

const gradeItemSchema = new mongoose.Schema(
  {
    term: { type: String, default: '', index: true },
    code: { type: String, required: true, uppercase: true, trim: true, index: true },
    courseName: { type: String, default: '' },
    section: { type: String, default: '', uppercase: true, trim: true },
    program: { type: String, default: '', trim: true },
    component: { type: String, default: 'Lecture', enum: ['Lecture', 'Lab'] },
    teacherName: { type: String, default: '', trim: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    type: { type: String, required: true, enum: ['assignment', 'quiz', 'mid', 'final', 'lab', 'custom'] },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    totalMarks: { type: Number, required: true, min: 0.5 },
    weight: { type: Number, required: true, min: 0 },          // contribution to the course's 100
    order: { type: Number, default: 0 },

    // assignments only
    files: { type: [fileRef], default: [] },
    deadline: { type: Date, default: null },
    acceptSubmissions: { type: Boolean, default: false },
  },
  { timestamps: true }
);

gradeItemSchema.index({ code: 1, section: 1, program: 1, component: 1, term: 1 });

module.exports = mongoose.model('GradeItem', gradeItemSchema);
