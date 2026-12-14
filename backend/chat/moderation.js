/**
 * Abusive-language check for chat messages (English + common Roman-Urdu words).
 * Text is normalised first (case, repeated letters, common digit/symbol swaps such
 * as 4→a, 1→i, 0→o, @→a, $→s) so simple disguises are still caught.
 * Extra words can be added without code changes: CHAT_BLOCKED_WORDS="word1,word2".
 */
const BASE = [
  // English
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bullshit', 'bitch', 'bastard', 'asshole', 'dick', 'dickhead',
  'cunt', 'whore', 'slut', 'prick', 'wanker', 'retard', 'idiot', 'stupid', 'moron', 'dumbass', 'jackass', 'pussy',
  'nigger', 'nigga', 'faggot', 'screw you', 'shut up', 'son of a bitch', 'go to hell', 'damn you',
  // Roman Urdu / Punjabi
  'kutta', 'kutte', 'kuttay', 'kutti', 'kamina', 'kamine', 'kaminay', 'kamini', 'harami', 'haramzada', 'haramzadi',
  'haramkhor', 'ullu ka patha', 'ullu ka pattha', 'gadha', 'gadhe', 'gadhay', 'bewakoof', 'bakwas', 'badtameez',
  'chutiya', 'chutia', 'chootiya', 'bhosdi', 'bhosdike', 'bhosri', 'madarchod', 'maderchod', 'mc', 'bc', 'behenchod',
  'bhenchod', 'benchod', 'lanat', 'lanti', 'lun', 'lund', 'gaandu', 'gandu', 'gaand', 'randi', 'rundi', 'kanjar',
  'kanjri', 'dalla', 'dallay', 'tatti', 'suar', 'khota', 'khotay', 'jahil', 'beghairat', 'besharam', 'zaleel',
];

function words() {
  const extra = String(process.env.CHAT_BLOCKED_WORDS || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...BASE, ...extra])];
}

const SWAP = { 4: 'a', '@': 'a', 1: 'i', '!': 'i', 3: 'e', 0: 'o', $: 's', 5: 's', 7: 't', 8: 'b' };

function normalise(text) {
  return String(text || '').toLowerCase()
    .replace(/[4@1!305$78]/g, (c) => SWAP[c] || c)
    .replace(/[^a-z\s]/g, ' ')
    .replace(/(.)\1{2,}/g, '$1$1')          // "fuuuuck" → "fuuck"
    .replace(/\s+/g, ' ')
    .trim();
}

let _re = null; let _key = '';
function pattern() {
  const list = words();
  const key = list.join('|');
  if (_re && key === _key) return _re;
  const parts = list.map((w) => w.split(' ').map((p) => p.split('').map((ch) => `${ch}+`).join('')).join('\\s+'));
  _re = new RegExp(`(^|\\s)(${parts.join('|')})(?=\\s|$)`, 'i');
  _key = key;
  return _re;
}

/** true when the message contains an abusive word */
function isAbusive(text) {
  const n = normalise(text);
  return !!n && pattern().test(n);
}

/** the text with every blocked word replaced by asterisks (shown to others) */
function mask(text) {
  return String(text || '').split(/(\s+)/).map((tok) => (tok.trim() && isAbusive(tok) ? '*'.repeat(Math.min(8, tok.length)) : tok)).join('');
}

module.exports = { isAbusive, mask, normalise };
