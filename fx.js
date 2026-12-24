// Board effects: small, short, and never in the way of the next move.
// They are drawn on a layer above the board that ignores touches.
let wrap, layer, on = true;
const still = matchMedia('(prefers-reduced-motion:reduce)');
export function setup(el) { wrap = el; layer = Object.assign(document.createElement('div'), { id: 'fx' }); el.append(layer); }
export function enable(v) { on = v; }
const ready = () => on && layer && !still.matches && layer.animate;
function spot(square, white) {                       // centre of a square, in % of the board
  let x = square.charCodeAt(0) - 97, y = 8 - square[1]; if (!white) { x = 7 - x; y = 7 - y; }
  return [x * 12.5 + 6.25, y * 12.5 + 6.25];
}
function add(cls, x, y, frames, opts) {
  const d = document.createElement('i'); d.className = cls; d.style.left = x + '%'; d.style.top = y + '%'; layer.append(d);
  const a = d.animate(frames, { fill: 'both', ...opts }); a.onfinish = a.oncancel = () => d.remove(); return d;
}
// Pieces of the captured piece fly off. Bigger pieces make a bigger burst.
export function burst(square, white, pieceColor, worth, delay = 0) {
  if (!ready()) return;
  const [x, y] = spot(square, white), n = 6 + Math.min(9, worth) * 2, size = wrap.clientWidth / 8;
  add('ring', x, y, [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: .9 }, { transform: 'translate(-50%,-50%) scale(1.5)', opacity: 0 }], { duration: 380, delay, easing: 'ease-out' });
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.283 + Math.random() * .5, r = size * (.6 + Math.random() * .8 + worth * .05), s = .5 + Math.random();
    const d = add('shard', x, y, [{ transform: `translate(-50%,-50%) scale(${s})`, opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(a) * r}px),calc(-50% + ${Math.sin(a) * r + size * .35}px)) rotate(${Math.random() * 500 - 250}deg) scale(${s * .3})`, opacity: 0 }], { duration: 420 + Math.random() * 260, delay, easing: 'cubic-bezier(.15,.7,.4,1)' });
    d.style.background = i % 3 ? (pieceColor === 'w' ? '#ffffff' : '#1b1f3b') : 'var(--hot)';
  }
}
export function shake(power = 1) {
  if (!ready()) return;
  const p = power * 5; wrap.animate([0, -p, p, -p * .6, p * .5, 0].map(d => ({ transform: `translate(${d}px,${d * .3}px)` })), { duration: 260 });
}
export function pulse(square, white, color = '#ff3b30') {
  if (!ready()) return;
  const [x, y] = spot(square, white);
  for (const delay of [0, 160]) add('ring', x, y, [{ transform: 'translate(-50%,-50%) scale(.6)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(2)', opacity: 0 }], { duration: 520, delay, easing: 'ease-out' }).style.borderColor = color;
}
export function glow(square, white, color = '#7fe3c0') { pulse(square, white, color); }
// Checkmate: the losing king falls over and a wave crosses the board.
export function topple(square, white, kingColor) {
  if (!ready()) return;
  const [x, y] = spot(square, white), k = document.createElement('div');
  k.className = `fall pc-${kingColor}k`; k.style.left = x + '%'; k.style.top = y + '%'; layer.append(k);
  const real = [...wrap.querySelectorAll('cg-board piece.king')].find(p => p.classList.contains(kingColor === 'w' ? 'white' : 'black')); if (real) real.style.opacity = 0;
  k.animate([{ transform: 'translate(-50%,-50%) rotate(0)' }, { transform: 'translate(-50%,-50%) rotate(-14deg)', offset: .25 }, { transform: 'translate(-44%,-38%) rotate(96deg)', offset: .75 }, { transform: 'translate(-44%,-38%) rotate(88deg)' }], { duration: 850, fill: 'both', easing: 'ease-in' });
  add('wave', x, y, [{ transform: 'translate(-50%,-50%) scale(0)', opacity: .9 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 }], { duration: 1000, delay: 550, easing: 'ease-out' });
  setTimeout(() => shake(1.6), 640);
}
// Stand the king back up when a new position is shown.
export function stand() { if (!layer) return; layer.querySelectorAll('.fall').forEach(k => k.remove()); wrap.querySelectorAll('cg-board piece.king').forEach(p => { p.style.opacity = ''; }); }
