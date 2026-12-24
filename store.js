// Everything the app remembers lives in one object, saved on this device only.
import { Chess } from './vendor/chess.js';
const KEY = 'rematch.v1';
export let saving = true;           // false when the browser refuses to store data
const blank = () => ({ v: 1, player: null, peak: 0, games: [], deck: [], current: null, sound: true, pick: { mode: 'even', elo: 600, color: 'auto' }, lastColor: 'b' });
const valid = d => d && d.v === 1 && Array.isArray(d.games);
// Repair anything damaged instead of refusing to start.
function clean(d) {
  const s = { ...blank(), ...d }, num = Number.isFinite;
  if (!num(s.player?.r) || !num(s.player?.rd)) s.player = null;
  s.deck = Array.isArray(s.deck) ? s.deck.filter(c => c?.m?.fen && looksRight(c.moves) && c.m.accept) : [];
  if (!s.pick || !num(s.pick.elo)) s.pick = blank().pick;
  if (!'wb'.includes(s.lastColor || 'x')) s.lastColor = 'b';
  s.games = s.games.filter(g => g && looksRight(g.moves) && num(g.elo) && num(g.rating) && num(g.before));
  s.games.forEach(g => { if (g.review?.v !== 5) delete g.review; });   // older reviews are made again on demand
  const c = s.current;
  if (c && !(legal(c.moves) && num(c.elo) && 'wb'.includes(c.color || 'x') && s.player)) s.current = null;
  return s;
}
const looksRight = moves => Array.isArray(moves) && moves.every(m => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m));   // quick check: replaying hundreds of games would slow the start
function legal(moves) {
  if (!Array.isArray(moves)) return false;
  try { const c = new Chess(); for (const m of moves) c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); return true; } catch { return false; }
}

export function load() {
  try {
    localStorage.setItem(KEY + '.test', '1'); localStorage.removeItem(KEY + '.test');
    const d = JSON.parse(localStorage.getItem(KEY));
    if (valid(d)) return clean(d);
  } catch { saving = canStore(); }
  return blank();
}
function canStore() { try { localStorage.setItem(KEY + '.test', '1'); localStorage.removeItem(KEY + '.test'); return true; } catch { return false; } }
export function save(s) {
  // Full reviews are big and can be recomputed, so only the newest 25 are kept.
  // Only the stored copy is trimmed: a review he is looking at stays.
  const slim = { ...s, games: s.games.map((g, i) => { if (i >= s.games.length - 25 || !g.review) return g; const { review, ...rest } = g; return rest; }) };
  try { localStorage.setItem(KEY, JSON.stringify(slim)); saving = true; }
  catch { saving = false; }
}
// Backup code: the same data without reviews, as plain text that can be pasted anywhere.
export function toCode(s) {
  const slim = { ...s, current: null, games: s.games.map(({ review, ...g }) => g) };
  return 'RM1-' + btoa(unescape(encodeURIComponent(JSON.stringify(slim))));
}
export function fromCode(code) {
  const d = JSON.parse(decodeURIComponent(escape(atob(code.trim().replace(/\s+/g, '').replace(/^RM1-/, '')))));
  if (!valid(d) || !d.player || !Number.isFinite(d.player.r)) throw new Error('bad code');
  return clean(d);
}
