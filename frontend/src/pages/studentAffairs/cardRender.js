/**
 * Renders a digital student ID card from the data the server keeps for it — used by the
 * Student Portal ("ID Card") and by Student Affairs' automatic cards. Same design and
 * secure QR as the cards printed from the Generate step.
 */
import { jsPDF } from 'jspdf';
import Card from './card';
import { loadAffairsLibs } from './libs';
import logoUrl from '../../assets/affairs-logo.png';

export const CARD = {
  uniName: 'Abasyn University',
  campus: 'Islamabad Campus',
  address: 'Park Road Chak Shahzad, Islamabad-Pakistan',
  tel: '+92-51-8438320-1',
  web: 'abasynisb.edu.pk',
  primary: '#0B4A2E',   // dark green
  accent: '#C9A227',    // gold
};

let _logo = null;
function logo() {
  if (!_logo) {
    _logo = new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = logoUrl; });
  }
  return _logo;
}
// data: URL → Blob WITHOUT fetch() (the live site's Content-Security-Policy blocks fetch of data:/blob: URLs)
function dataUrlToBlob(dataUrl) {
  const m = String(dataUrl).match(/^data:([^;,]+)?(;base64)?,(.*)$/);
  if (!m) throw new Error('Photo could not be read.');
  const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: m[1] || 'image/jpeg' });
}
async function photoBitmap(dataUrl) {
  if (!dataUrl) return null;
  return Card.loadBitmap(dataUrlToBlob(dataUrl));
}
// server card → the shape card.js draws
const toSt = (c) => ({ name: c.name || '', regNo: c.regNo || '', cardFields: c.cardFields || [], expiryText: c.expiryText || '', token: c.token || '' });

async function canvases(c) {
  await loadAffairsLibs();
  const assets = { logo: await logo(), photo: await photoBitmap(c.photo) };
  const st = toSt(c);
  const front = await Card.front(st, CARD, assets);
  const back = await Card.back(st, CARD, assets);
  if (assets.photo && assets.photo.close) assets.photo.close();
  return { front, back };
}
const toBlob = (cv, type = 'image/jpeg') => new Promise((r) => cv.toBlob(r, type, 0.92));

/** { front, back } object URLs (JPEG) for showing the card on screen, plus the blobs for download. */
export async function cardImages(c) {
  const { front, back } = await canvases(c);
  const frontBlob = await toBlob(front); const backBlob = await toBlob(back);
  front.width = 1; back.width = 1;
  return { front: URL.createObjectURL(frontBlob), back: URL.createObjectURL(backBlob), frontBlob, backBlob };
}

/** Two-page PDF (front, back) at CR80 size. */
export async function cardPdfBlob(c) {
  const { front, back } = await canvases(c);
  const fj = await Card.toBytes(front, 'jpg'); const bj = await Card.toBytes(back, 'jpg');
  front.width = 1; back.width = 1;
  const W = 54; const H = 85.6;
  const doc = new jsPDF({ unit: 'mm', format: [W, H], orientation: 'portrait', compress: true });
  doc.setProperties({ title: `${c.name} — ${c.regNo} · Digital Student ID Card`, subject: 'Digital Student ID Card', author: `${CARD.uniName}, ${CARD.campus}`, creator: 'Abasyn Student Affairs' });
  doc.addImage(fj, 'JPEG', 0, 0, W, H, undefined, 'NONE');
  doc.addPage([W, H], 'portrait');
  doc.addImage(bj, 'JPEG', 0, 0, W, H, undefined, 'NONE');
  return new Blob([doc.output('arraybuffer')], { type: 'application/pdf' });
}

/** Photo file → small JPEG data URL for the card (face-cropped + enhanced, ~40 KB). */
export async function photoForUpload(file) {
  const e = await Card.enhancePhoto(file);             // 520×640, cropped to the card's photo box
  const bmp = await createImageBitmap(e.blob);
  const cv = document.createElement('canvas'); cv.width = 390; cv.height = 480;
  const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, 390, 480);
  if (bmp.close) bmp.close();
  let q = 0.86; let url = cv.toDataURL('image/jpeg', q);
  while (url.length > 200000 && q > 0.5) { q -= 0.08; url = cv.toDataURL('image/jpeg', q); }
  cv.width = 1;
  return url;
}

export function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 8000);
}
