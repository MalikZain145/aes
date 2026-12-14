/**
 * Schedule data API for the "Timetable Views" screen.
 *
 * Source: the published run of the CP-SAT timetable engine (scheduler/timetable_engine),
 * i.e. the same timetable the student and faculty portals show. The legacy engine's
 * output (scheduler/main.py -> <prefix>_schedule.json) is used only if no CP-SAT run
 * exists yet.
 *
 * Serves the structured schedule that every timetable generation stores
 * (scheduler writes <prefix>_schedule.json). The frontend Views page reads this
 * and re-arranges it department-wise / faculty-wise / room-wise / program-wise /
 * time-slot-wise, plus a room-utilization matrix, and exports each view to
 * Excel / PDF. Master data (course list, department list, faculty list, room
 * list) is derived from the same sessions so it always matches the live
 * timetable.
 */
const fs = require('fs');
const path = require('path');
const GeneratedFile = require('../models/GeneratedFile');
const { OUTPUT_DIR } = require('../utils/pythonRunner');

function loadSchedule(record) {
  const name = record && record.meta && record.meta.scheduleFile;
  if (!name) return null;
  const p = path.join(OUTPUT_DIR, path.basename(name));
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return null; }
}

// GET /api/schedule/latest?level=ug|pg
// Returns the newest timetable's full structured schedule for the requested
// level, or { hasTimetable:false }. BS (ug) and MS (pg) timetables coexist, so
// the Views screen can flip between them. Records made before meta.level existed
// count as ug. When no timetable exists for the asked level, fall back to the
// newest of any level so the screen still shows something.
const FULL_DAY = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

// The LIVE timetable comes from the CP-SAT engine (TimetableRun, published run).
// Its entries are mapped to the session shape this screen already understands, so
// every view (department / faculty / room / program / slot, room utilisation and the
// master lists) shows exactly the timetable that students and teachers see.
async function fromCpSatRun(want) {
  const TimetableRun = require('../models/TimetableRun');
  const TimetableEntry = require('../models/TimetableEntry');
  const run = (await TimetableRun.findOne({ published: true }).sort({ publishedAt: -1 }).lean())
    || (await TimetableRun.findOne({ status: 'done' }).sort({ finishedAt: -1 }).lean());
  if (!run) return null;
  const level = want === 'pg' ? 'MS' : 'BS';
  const entries = await TimetableEntry.find({ runId: run._id, level })
    .select('day time room roomCapacity courseCode courseTitle section teacher type students cohorts').lean();
  if (!entries.length) return null;
  const spec = (run.config && run.config.timetables && run.config.timetables[level]) || {};
  const cfgRooms = Array.isArray(run.config && run.config.rooms) ? run.config.rooms : [];
  const roomCaps = {};
  for (const r of cfgRooms) if (r && r.name) roomCaps[r.name] = Number(r.cap) || 0;
  for (const e of entries) if (e.room && !(e.room in roomCaps)) roomCaps[e.room] = Number(e.roomCapacity) || 0;
  const programOf = (e) => {
    const c = Array.isArray(e.cohorts) && e.cohorts.length ? String(e.cohorts[0]) : '';
    return c.split(' | ')[0].replace(/\s*\(\d+\)\s*$/, '').trim();
  };
  const sessions = entries.map((e) => ({
    code: e.courseCode, name: e.courseTitle, teacher: e.teacher || 'TBA',
    room: e.room, day: FULL_DAY[e.day] || e.day, slot: e.time,
    section: e.section || '', program: programOf(e),
    enrolled: e.students || 0, cap: Number(e.roomCapacity) || roomCaps[e.room] || 0,
    component: e.type === 'lab' ? 'Lab' : 'Lecture',
  }));
  return {
    hasTimetable: true,
    source: 'cpsat',
    recordId: run._id,
    title: `Timetable ${run.term || ''}`.trim(),
    level: want,
    levelMatched: true,
    generatedAt: run.finishedAt || run.updatedAt,
    published: !!run.published,
    clashes: (run.metrics && run.metrics[level]) || {},
    meta: {
      days: (spec.days || []).map((d) => FULL_DAY[d] || d),
      theorySlots: spec.slots || [],
      labSlots: [],
      rooms: [...new Set(sessions.map((s) => s.room))].sort(),
      allRooms: Object.keys(roomCaps).sort(),
      labs: [],
      roomCaps,
      programs: [...new Set(sessions.map((s) => s.program).filter(Boolean))].sort(),
    },
    sessions,
  };
}

exports.getLatest = async (req, res) => {
  try {
    const want = String((req.query || {}).level || 'ug').toLowerCase() === 'pg' ? 'pg' : 'ug';
    // 1) the live CP-SAT timetable (what the portals show)
    const live = await fromCpSatRun(want).catch((e) => { console.warn('views cp-sat:', e.message); return null; });
    if (live) return res.json(live);
    // 2) fallback: the legacy engine's last timetable (scheduler/main.py)
    const all = await GeneratedFile.find({ kind: 'timetable', status: 'ready' })
      .sort({ createdAt: -1 })
      .lean();

    let record = all.find((r) => (r.meta && r.meta.level ? r.meta.level : 'ug') === want) || null;
    const levelMatched = !!record;
    if (!record) record = all[0] || null;

    if (!record) return res.json({ hasTimetable: false });

    const schedule = loadSchedule(record);
    if (!schedule || !Array.isArray(schedule.sessions)) {
      // A record exists but its schedule JSON is missing (old generation) —
      // tell the client to regenerate rather than showing an empty screen.
      return res.json({
        hasTimetable: false,
        stale: true,
        message: 'The latest timetable was generated before structured views were '
          + 'available. Please regenerate the timetable.',
      });
    }

    return res.json({
      hasTimetable: true,
      recordId: record._id,
      title: record.title,
      level: (record.meta && record.meta.level) || 'ug',
      levelMatched, // false = no timetable for the asked level; this is a fallback
      generatedAt: record.createdAt,
      clashes: record.summary || {},
      accuracy: record.meta && record.meta.accuracy,
      meta: {
        days: schedule.days || [],
        theorySlots: schedule.theory_slots || [],
        labSlots: schedule.lab_slots || [],
        rooms: schedule.rooms || [],
        allRooms: schedule.all_rooms || [],
        labs: schedule.labs || [],
        roomCaps: schedule.room_caps || {},
        programs: schedule.programs || [],
      },
      sessions: schedule.sessions,
    });
  } catch (err) {
    console.error('schedule.getLatest error:', err);
    return res.status(500).json({ message: 'Could not load the schedule.' });
  }
};

module.exports.loadSchedule = loadSchedule;
