/**
 * Grading rules — kept in Settings (key "grading") and edited by the Exam Cell.
 *   scaleMax : 4 or 5 (the CGPA scale shown to students)
 *   bands    : [{ min, grade, points }] — a percentage ≥ min gets that grade
 *   defaults : default weights (out of 100) and lab total
 */
const Setting = require('../models/Setting');

const DEFAULT_BANDS = [
  { min: 85, grade: 'A', points: 4.0 },
  { min: 80, grade: 'A-', points: 3.67 },
  { min: 75, grade: 'B+', points: 3.33 },
  { min: 71, grade: 'B', points: 3.0 },
  { min: 68, grade: 'B-', points: 2.67 },
  { min: 64, grade: 'C+', points: 2.33 },
  { min: 61, grade: 'C', points: 2.0 },
  { min: 58, grade: 'C-', points: 1.67 },
  { min: 54, grade: 'D+', points: 1.33 },
  { min: 50, grade: 'D', points: 1.0 },
  { min: 0, grade: 'F', points: 0 },
];

const DEFAULTS = {
  scaleMax: 4,
  bands: DEFAULT_BANDS,
  defaults: { assignment: 2.5, quiz: 2.5, mid: 30, final: 50, lab: 25, midTotal: 30, finalTotal: 50, labTotal: 25 },
};

function rescale(bands, from, to) {
  if (from === to) return bands;
  return bands.map((b) => ({ ...b, points: Math.round(b.points * (to / from) * 100) / 100 }));
}

async function getGrading() {
  const s = await Setting.findOne({ key: 'grading' }).lean();
  const v = (s && s.value) || {};
  const scaleMax = Number(v.scaleMax) === 5 ? 5 : 4;
  return {
    scaleMax,
    bands: Array.isArray(v.bands) && v.bands.length ? v.bands : rescale(DEFAULTS.bands, 4, scaleMax),
    defaults: { ...DEFAULTS.defaults, ...(v.defaults || {}) },
  };
}

function cleanBands(bands, scaleMax) {
  const out = (bands || [])
    .map((b) => ({ min: Number(b.min), grade: String(b.grade || '').trim().slice(0, 4), points: Number(b.points) }))
    .filter((b) => Number.isFinite(b.min) && b.grade && Number.isFinite(b.points))
    .map((b) => ({ ...b, min: Math.max(0, Math.min(100, b.min)), points: Math.max(0, Math.min(scaleMax, b.points)) }))
    .sort((a, b) => b.min - a.min);
  if (!out.length || out[out.length - 1].min > 0) out.push({ min: 0, grade: 'F', points: 0 });
  return out;
}

async function setGrading(value) {
  const scaleMax = Number(value.scaleMax) === 5 ? 5 : 4;
  const cur = await getGrading();
  const next = {
    scaleMax,
    // a changed scale with no new bands sent: the old points are re-scaled (4.00 ↔ 5.00)
    bands: cleanBands(value.bands || rescale(cur.bands, cur.scaleMax, scaleMax), scaleMax),
    defaults: { ...cur.defaults, ...(value.defaults || {}) },
  };
  for (const k of Object.keys(next.defaults)) next.defaults[k] = Math.max(0, Number(next.defaults[k]) || 0);
  await Setting.updateOne({ key: 'grading' }, { $set: { value: next } }, { upsert: true });
  return next;
}

function bandFor(pct, bands) {
  if (pct == null || !Number.isFinite(pct)) return null;
  return bands.find((b) => pct >= b.min) || bands[bands.length - 1];
}

const r2 = (x) => Math.round(x * 100) / 100;

/**
 * A student's standing in one class.
 *   items : GradeItems of the class
 *   marks : Map itemId → obtained (null/undefined = not marked yet)
 * Returns per-item scaled marks, the total so far and the percentage.
 *   percent   = earned / planned weight × 100  (planned = all items' weights; ≈100)
 *   current   = earned / weight assessed so far × 100  (standing while marks come in)
 */
function standing(items, marks) {
  let earned = 0; let assessed = 0; let planned = 0; let finalMarked = false;
  const rows = items.map((it) => {
    planned += it.weight;
    const ob = marks.get(String(it._id));
    const has = ob !== undefined && ob !== null;
    const scaled = has ? (Number(ob) / it.totalMarks) * it.weight : null;
    if (has) { earned += scaled; assessed += it.weight; if (it.type === 'final') finalMarked = true; }
    return {
      id: String(it._id), type: it.type, title: it.title, totalMarks: it.totalMarks, weight: it.weight,
      obtained: has ? Number(ob) : null, scaled: has ? r2(scaled) : null,
      deadline: it.deadline, files: it.files || [], acceptSubmissions: !!it.acceptSubmissions,
      description: it.description || '',
    };
  });
  return {
    rows,
    earned: r2(earned), assessed: r2(assessed), planned: r2(planned),
    percent: planned > 0 ? r2((earned / planned) * 100) : null,
    current: assessed > 0 ? r2((earned / assessed) * 100) : null,
    complete: finalMarked && assessed >= planned - 1e-6,
  };
}

module.exports = { getGrading, setGrading, bandFor, standing, DEFAULTS, r2 };
