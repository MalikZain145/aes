/**
 * User uploads (assignment files, submissions, chat attachments, voice notes, videos)
 * are kept in MongoDB GridFS, bucket "uploads" — separate from generated outputs.
 * Each file is capped by MAX_UPLOAD_MB (default 25 MB).
 */
const mongoose = require('mongoose');
const multer = require('multer');

const BUCKET = 'uploads';
const MAX_MB = Math.max(1, parseInt(process.env.MAX_UPLOAD_MB, 10) || 25);
const MAX_BYTES = MAX_MB * 1024 * 1024;

let _bucket = null;
function bucket() {
  if (!_bucket) _bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });
  return _bucket;
}

/** multer in memory; any file type; each file ≤ MAX_MB */
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 10 } });

function cleanName(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'file';
}

/** Save one multer file → { fileId, name, mime, size } */
function save(file, metadata = {}) {
  return new Promise((resolve, reject) => {
    const name = cleanName(file.originalname);
    const mime = file.mimetype || 'application/octet-stream';
    const up = bucket().openUploadStream(name, { contentType: mime, metadata: { ...metadata, mime } });
    up.on('error', reject);
    up.on('finish', () => resolve({ fileId: up.id, name, mime, size: file.size || (file.buffer ? file.buffer.length : 0) }));
    up.end(file.buffer);
  });
}

async function saveAll(files, metadata) {
  const out = [];
  for (const f of files || []) out.push(await save(f, metadata));
  return out;
}

async function info(id) {
  try {
    const _id = new mongoose.Types.ObjectId(String(id));
    return (await bucket().find({ _id }).limit(1).toArray())[0] || null;
  } catch { return null; }
}

/** Stream a stored file to the response (inline for media / pdf, else attachment). */
async function send(res, id, { download = false } = {}) {
  const f = await info(id);
  if (!f) return res.status(404).json({ error: 'File not found.' });
  const mime = (f.metadata && f.metadata.mime) || f.contentType || 'application/octet-stream';
  const inline = !download && /^(image|audio|video)\/|application\/pdf/.test(mime);
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', f.length);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.filename)}"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  bucket().openDownloadStream(f._id).on('error', () => res.end()).pipe(res);
  return undefined;
}

async function remove(id) {
  try { await bucket().delete(new mongoose.Types.ObjectId(String(id))); } catch { /* already gone */ }
}

/** Express error handler for multer limits → readable message */
function uploadError(err, _req, res, next) {
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Each file can be at most ${MAX_MB} MB.` });
  if (err && err.code === 'LIMIT_FILE_COUNT') return res.status(413).json({ error: 'At most 10 files at a time.' });
  return next(err);
}

module.exports = { upload, save, saveAll, send, info, remove, uploadError, MAX_MB };
