// After-game coach: finds the moments worth learning from and explains them.
//
// Three layers:
//   1. Board facts    small helpers that ask chess.js what is really true (who attacks what, who wins a trade)
//   2. Detectors      turn "move + engine line" into a named idea, or return null when it cannot be verified
//   3. analyseGame / tryMove   run the engine and pick what to show
//
// Rule for every sentence in this file: it must have been checked on the board first.
// When no detector can prove its idea, the text falls back to the engine line itself.
import { Chess } from './vendor/chess.js';

// ---- Settings ---------------------------------------------------------------
// The app runs this same search ahead of time and caches it, so keep the call exactly search({ fen, nodes }).
export const FIRST_PASS_NODES = 40000;   // every position of the game
const DEEP_NODES = 110000;         // position before a candidate mistake, several moves compared
const REPLY_NODES = 80000;         // position after a move, to find how it is punished
const COUNT_NODES = 30000;         // quick look at all legal moves
const MAX_DEEP = 8;                // candidate mistakes checked deeply
const MAX_MOMENTS = 3;               // smaller mistakes only fill up to this many
const MAX_BLUNDERS = 5;              // blunders may go up to this many, so none is left unexplained
const MIN_GAP = 8, RELAXED_GAP = 4;   // plies between two moments; the second value fills empty slots
const MISTAKE = 10, BLUNDER = 20, SLIP = 5;   // win % points lost

// tip = shown on the progress screen, so it must hold for every case of the theme.
// Detectors can replace it with a lesson that fits the exact position.
export const THEMES = {
  hung:          { name: 'Hung pieces', tip: 'For each of your pieces, compare who attacks it with who protects it.' },
  missedCapture: { name: 'Missed captures', tip: 'After each of their moves, check what you can take and what it would cost you.' },
  missedMate:    { name: 'Missed checkmates', tip: 'When their king is short of squares, a checkmate may be close.' },
  allowedMate:   { name: 'Allowed checkmates', tip: 'Two things to check each move: which checks they can give next, and where your king could go.' },
  missedFork:    { name: 'Missed forks', tip: 'One move that attacks two things at once usually wins one of them.' },
  allowedFork:   { name: 'Allowed forks', tip: 'A fork needs two targets that one enemy piece can reach in a single move.' },
  missedPin:     { name: 'Missed pins/skewers', tip: 'Two of their pieces on one line can be attacked together.' },
  allowedPin:    { name: 'Allowed pins/skewers', tip: 'Two of your pieces on one open line can be attacked together.' },
  badTrade:      { name: 'Bad trades', tip: 'Add up both sides of a trade first: pawn 1, knight 3, bishop 3, rook 5, queen 9.' },
  promotion:     { name: 'Pawn promotion', tip: 'A pawn one step from the end is worth a queen, so it changes what every move is worth.' },
  draw:          { name: 'Accidental draws', tip: 'When you are ahead, a move that leaves them no legal move, or repeats a position a third time, gives the win away.' },
  line:          { name: 'Better move', tip: 'Compare two moves before you pick one: what would they reply to each?' },
};

// ---- Board facts ------------------------------------------------------------
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const other = c => (c === 'w' ? 'b' : 'w');
const points = n => `${n} point${n === 1 ? '' : 's'}`;
const moveNumber = ply => Math.floor(ply / 2) + 1;
const split = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const uciOf = m => m.from + m.to + (m.promotion || '');
const plain = san => san.replace(/[+#]/g, '');
const at = fen => new Chess(fen, { skipValidation: true });

function play(ch, uci) {                       // the move object, or null if illegal
  try { return ch.move(split(uci)); } catch { return null; }
}
function after(fen, ...ucis) { const ch = at(fen); for (const u of ucis) if (!play(ch, u)) return null; return ch; }

// The same position with the other side to move.
function flipped(fen) {
  const f = fen.split(' '); f[1] = other(f[1]); f[3] = '-';
  return at(f.join(' '));
}
function materialFor(ch, color) {
  let sum = 0;
  for (const row of ch.board()) for (const p of row) if (p && p.type !== 'k') sum += p.color === color ? VAL[p.type] : -VAL[p.type];
  return sum;
}
const pieces = (ch, color) => ch.board().flat().filter(p => p && p.color === color);

// Legal captures on `sq` by the side to move, cheapest piece first (so pins and checks are respected).
function captures(ch, sq) {
  if (!ch.get(sq)) return [];
  const out = [];
  for (const from of ch.attackers(sq, ch.turn())) {
    const type = ch.get(from).type;
    const m = play(ch, from + sq + (type === 'p' && /[18]/.test(sq) ? 'q' : ''));
    if (m) { ch.undo(); out.push({ from, type, uci: uciOf(m) }); }
  }
  return out.sort((a, b) => VAL[a.type] - VAL[b.type]);
}
// Points the side to move wins by starting a trade on `sq` (0 if it is not worth it).
function exchange(ch, sq) {
  const [cheapest] = captures(ch, sq);
  return cheapest ? Math.max(0, captureGain(ch, cheapest.uci)) : 0;
}
// Points won by this exact capture after both sides trade sensibly on that square. Can be negative.
function captureGain(ch, uci) {
  const m = play(ch, uci); if (!m) return -Infinity;
  const back = exchange(ch, m.to);
  ch.undo();
  return (m.captured ? VAL[m.captured] : 0) + (m.promotion ? VAL[m.promotion] - 1 : 0) - back;
}

// Plays an engine line until the captures stop. balance = material for `color` at that point.
function settle(fen, line, color, minPlies = 3, maxPlies = 9) {
  const ch = at(fen), sans = [], moves = [];
  for (let i = 0; i < line.length && i < maxPlies; i++) {
    const noisy = m => m && (m.captured || m.promotion);
    if (i >= minPlies && !noisy(moves[i - 1])) {
      const next = play(ch, line[i]); if (next) ch.undo();
      if (!noisy(next) && !ch.inCheck()) break;
    }
    const m = play(ch, line[i]); if (!m) break;
    moves.push(m); sans.push(plain(m.san));
  }
  let balance = materialFor(ch, color);
  const last = moves[moves.length - 1];
  if (last?.captured) balance += (ch.turn() === color ? 1 : -1) * exchange(ch, last.to);   // line stopped mid-trade
  return { balance, sans, moves };
}

// The moves of a settled line, cut so that it ends where the point has been made:
// never on a capture that is about to be answered, and not on idle moves after the last capture.
function film(fen, { moves }, least) {
  const list = [...moves], open = () => {
    const last = list[list.length - 1]; if (!last.captured || last.san.includes('#')) return false;
    return exchange(after(fen, ...list.map(uciOf)), last.to) > 0;
  };
  while (list.length > 1 && open()) list.pop();
  if (list.some(m => m.captured)) while (list.length > least && !list[list.length - 1].captured && !/[+#]/.test(list[list.length - 1].san)) list.pop();
  if (!list.some(m => m.captured || /[+#]/.test(m.san))) list.length = Math.min(2, list.length);   // nothing happens: his move and one reply
  return list.map(uciOf);
}

const DIRS = { r: [[1, 0], [-1, 0], [0, 1], [0, -1]], b: [[1, 1], [1, -1], [-1, 1], [-1, -1]] };
DIRS.q = [...DIRS.r, ...DIRS.b];
function ray(ch, from, [dx, dy]) {             // occupied squares seen from `from`, nearest first
  const out = []; let x = from.charCodeAt(0) + dx, y = +from[1] + dy;
  while (x >= 97 && x <= 104 && y >= 1 && y <= 8) {
    const sq = String.fromCharCode(x) + y, p = ch.get(sq);
    if (p) out.push({ ...p, square: sq });
    x += dx; y += dy;
  }
  return out;
}

// ---- Detectors ----------------------------------------------------------------
// c = { fen, me, played, best, bestLine, replies, mateBefore, mateAfter, happened, prevTo }
//   bestLine starts with the best move; replies is the opponent's best line after `played`.
//   mateBefore / mateAfter: forced mate for the player (+n) or against (-n), else null.
//   happened: the opponent really played replies[0] in the game.
// Each returns { theme, title, why, hint, short, lesson } or null. short = one sentence, used by tryMove.
const idea = (theme, title, why, hint, { short, lesson, spot, hangs, victim } = {}) =>
  ({ spot, hangs, victim, theme, title, why, hint, short: short || why.split(/(?<=\.) /)[0], lesson: lesson || THEMES[theme].tip });

function accidentalDraw(c) {
  if (c.endedAs === 'stalemate') return idea('draw', 'Stalemate',
    `${c.playedSan} left them with no legal move while their king was not in check. That is stalemate, so the game was a draw.`,
    'They need to have a legal move left, unless it is checkmate.',
    { lesson: 'When they have few moves left, check that yours leaves them one, or gives check.' });
  if (c.endedAs === 'repetition') return idea('draw', 'Draw by repetition',
    `${c.playedSan} repeated the same position for the third time, which made the game a draw. ${c.bestSan} kept it going.`,
    'The same position had already been on the board twice.',
    { lesson: 'When you are doing better, a different move keeps the game going.' });
  return null;
}

function missedMate(c) {
  if (!(c.mateBefore >= 1 && c.mateBefore <= 2)) return null;
  if (c.mateBefore === 1) {
    const m = after(c.fen, c.best); if (!m?.isCheckmate()) return null;
    const many = c.matesInOne > 1 ? 'was one way to do it' : 'was checkmate';
    return idea('missedMate', 'Checkmate in one', many === 'was checkmate'
      ? `${c.bestSan} was checkmate on the spot. ${c.playedSan} let their king on ${kingSquare(c.fen, other(c.me))} stay in the game.`
      : `There was checkmate in one, and ${c.bestSan} ${many}. ${c.playedSan} let their king on ${kingSquare(c.fen, other(c.me))} stay in the game.`,
      'There is a checkmate in one move here.');
  }
  const line = after(c.fen, ...c.bestLine.slice(0, 3)); if (!line?.isCheckmate()) return null;
  const [a, b, d] = settle(c.fen, c.bestLine.slice(0, 3), c.me).sans;
  return idea('missedMate', 'Checkmate in two', `${c.bestSan} forced checkmate in two. One line is ${a}, ${b}, ${d}.`,
    'There is a forced checkmate in two moves here.',
    { lesson: line.history({ verbose: true })[0].san.includes('+') ? 'Checks are worth trying first in your head, because they leave few replies.' : 'A move without check can also force checkmate, if it takes away the last squares.' });
}

function allowedMate(c) {
  if (!(c.mateAfter <= -1 && c.mateAfter >= -2) || (c.mateBefore < 0 && c.mateBefore >= -2)) return null;
  const n = c.mateAfter === -1 ? 1 : 3;
  const line = after(c.fen, c.played, ...c.replies.slice(0, n)); if (!line?.isCheckmate()) return null;
  const [r, s, t] = settle(c.afterFen, c.replies.slice(0, n), c.me).sans, king = kingSquare(line.fen(), c.me);
  if (n === 1) return idea('allowedMate', 'Checkmate next move',
    `After ${c.playedSan}, ${r} ${c.happened ? 'was' : 'would be'} checkmate. Your king on ${king} had no way out.`,
    `Your king on ${kingSquare(c.fen, c.me)} is the target here.`);
  return idea('allowedMate', 'Checkmate in two', `After ${c.playedSan}, ${r} forces checkmate in two. One line is ${r}, ${s}, ${t}.`,
    `Your king on ${kingSquare(c.fen, c.me)} is the target here.`);
}
const kingSquare = (fen, color) => pieces(at(fen), color).find(p => p.type === 'k').square;

// Something of yours can be captured at a profit right after the move.
function hungPiece(c) {
  const ch = at(c.afterFen), r = c.replies[0] && split(c.replies[0]);
  const victim = r && ch.get(r.to); if (!victim || victim.type === 'k') return null;
  const gain = captureGain(ch, c.replies[0]), paid = c.playedMove.captured ? VAL[c.playedMove.captured] : 0;
  const moved = r.to === c.playedMove.to, name = NAME[victim.type], where = r.to;
  // After a capture of ours on that very square, only the difference counts.
  const net = moved ? gain - paid - (c.playedMove.promotion ? VAL[c.playedMove.promotion] - 1 : 0) : gain;
  if (net < 2 || c.lost < 2 || c.swing < 2) return null;

  const free = c.lost >= VAL[victim.type];      // nothing is won back somewhere else
  const taker = ch.get(r.from), reply = play(ch, c.replies[0]), san = plain(reply.san);
  const takesBack = captures(ch, where), guards = ch.attackers(where, c.me);
  const took = c.happened ? 'took' : 'could take';
  const takerText = `${NAME[taker.type]} on ${r.from}`;

  if (moved && paid) {                          // we captured, they take back, we come out behind
    const got = `${article(NAME[c.playedMove.captured])} (${VAL[c.playedMove.captured]})`;
    const why = takesBack.length
      ? `The trade on ${where} costs you ${points(net)} once both sides have finished taking. It starts ${c.playedSan}, ${san}.`
      : `${c.playedSan} won ${got}, but they take your ${name} (${VAL[victim.type]}) with ${san}. That trade costs you ${points(net)}.`;
    return idea('badTrade', `Bad trade on ${where}`, why, `Add up the points if they take back on ${where}.`);
  }

  const before = at(c.fen), beforeFlip = before.inCheck() ? null : flipped(c.fen);
  const wasHanging = !moved && beforeFlip && beforeFlip.get(where) && exchange(beforeFlip, where) >= 2;
  // What did the move change? Only say it when the board shows it.
  let cause, lesson;
  if (moved) cause = `You moved your ${name} to ${where}, where their ${takerText} attacks it.`;
  else if (wasHanging) {
    cause = `Your ${name} on ${where} was already under attack, and ${c.playedSan} left it there.`;
    lesson = 'After each of their moves, check which of your pieces is under attack now.';
  }
  else if (before.attackers(where, c.me).includes(c.playedMove.from) && !guards.includes(c.playedMove.to)) {
    cause = `Your ${NAME[c.playedMove.piece]} was protecting the ${name} on ${where} until it left ${c.playedMove.from}.`;
    lesson = 'A piece that protects another one has a job. Moving it leaves the other one open.';
  }
  else if (!before.attackers(where, other(c.me)).includes(r.from)) {
    cause = `${c.playedSan} opened a line from their ${takerText} to your ${name} on ${where}.`;
    lesson = 'Moving a piece off a line can open that line for an attack.';
  }
  else cause = `After ${c.playedSan}, their ${takerText} attacks your ${name} on ${where}.`;

  // Words first, notation in brackets: not every player reads 'hxg5' at a glance.
  const who = cause.includes(takerText) ? `that ${NAME[taker.type]}` : `their ${takerText}`, Their = `Their ${takerText}`;
  let result;
  if (!takesBack.length && !guards.length) result = `It had no protector, so ${who} ${took} it${free ? ' for free' : ''} (${san}).`;
  else if (!takesBack.length) result = cannotTakeBack(ch, guards, where, who, took + (free ? ' it for free' : ' it') + ` (${san})`);
  else result = `Taking it (${san}) wins ${points(gain)}, even after you take back.`;
  const short = !takesBack.length ? `${Their} takes your ${name} on ${where}${free ? ' for free' : ''} (${san}).` : `${Their} takes your ${name} on ${where} and wins ${points(gain)} (${san}).`;
  const hint = wasHanging ? `Your ${name} on ${where} is under attack.` : moved ? 'Check which squares their pieces already cover.' : `Think about what keeps your ${name} on ${where} safe.`;
  return idea('hung', moved || !wasHanging ? `Hung ${name} on ${where}` : `${name[0].toUpperCase() + name.slice(1)} left on ${where}`, `${cause} ${result}`, hint, { short, hangs: name, victim: name + where, spot: wasHanging ? where : undefined, lesson: lesson || (moved ? 'Before a piece lands on a square, count who attacks that square and who protects it.' : undefined) });
}
const article = s => (/^[aeiou]/.test(s) ? 'an ' : 'a ') + s;
// A piece looks like a protector, but taking back is illegal. Say why.
function cannotTakeBack(ch, guards, where, who, took) {
  const g = ch.get(guards[0]);
  if (!ch.inCheck() && guards.length === 1 && g.type !== 'k')
    return `Your ${NAME[g.type]} on ${guards[0]} is pinned to your king, so ${who} ${took}.`;
  if (guards.length === 1 && g.type === 'k')
    return `Your king cannot take back because ${where} is covered, so ${who} ${took}.`;
  return `${who[0].toUpperCase() + who.slice(1)} ${took}, and you have no legal way to take back.`;
}

function missedCapture(c) {
  const ch = at(c.fen), m = c.bestMove; if (!m.captured || m.promotion) return null;
  const target = ch.get(m.to); if (!target || c.won < 2 || c.swing < 2) return null;   // en passant has no target
  const gain = captureGain(ch, c.best); if (gain < 2) return null;
  const done = play(ch, c.best), name = NAME[m.captured], mine = `${NAME[m.piece]} on ${m.from}`;
  const loose = !ch.attackers(m.to, other(c.me)).length, safe = !captures(ch, m.to).length;
  const free = safe && c.won >= VAL[m.captured];
  const end = free ? `could take it for free with ${plain(done.san)}` : safe ? `could take it with ${plain(done.san)}` : `could win ${points(gain)} there with ${plain(done.san)}, even if they take back`;
  if (c.prevTo === m.to) return idea('missedCapture', `Take back on ${m.to}`,
    `Their ${name} had just captured on ${m.to}. Your ${mine} ${safe ? `could take it back with ${plain(done.san)}` : end}.`,
    `They just captured on ${m.to}.`,
    { lesson: 'When they take something, first check whether you can take back.' });
  return idea('missedCapture', free ? `Free ${name} on ${m.to}` : `${name[0].toUpperCase() + name.slice(1)} to win on ${m.to}`,
    `Their ${name} on ${m.to} ${loose ? 'had no protector' : safe ? 'could not be protected' : 'was open to attack'}. Your ${mine} ${end}.`,
    `One of their pieces can be captured at a profit.`);
}

// Does line[0] fork two things, and does line[2] cash in on one of them?
function findFork(fen, line) {
  if (line.length < 3) return null;
  const ch = at(fen), side = ch.turn(), m = play(ch, line[0]); if (!m) return null;
  if (exchange(ch, m.to) > 0) return null;                    // the forking piece can just be taken
  const now = flipped(ch.fen()), targets = [];
  for (const p of pieces(ch, other(side))) {
    if (!ch.attackers(p.square, side).includes(m.to)) continue;
    if (p.type === 'k' || captureGain(now, m.to + p.square) >= 2) targets.push(p);
  }
  if (!play(ch, line[1])) return null;
  const win = play(ch, line[2]);
  const hit = win && win.from === m.to && win.captured && targets.find(p => p.square === win.to && p.type === win.captured);
  if (!hit || targets.length < 2) return null;
  const rest = targets.filter(p => p !== hit).sort((a, b) => VAL[b.type] - VAL[a.type]);
  return { move: m, piece: ch.get(m.to) || { type: m.piece }, hit, also: rest[0], win };
}
// Pin or skewer by line[0], cashed in on the same line within three moves.
function findPin(fen, line) {
  if (line.length < 3) return null;
  const ch = at(fen), side = ch.turn(), m = play(ch, line[0]); if (!m || !DIRS[m.piece]) return null;
  if (exchange(ch, m.to) > 0) return null;
  const reply = play(ch, line[1]), win = reply && play(ch, line[2]);
  if (!win || !win.captured || win.from !== m.to) return null;
  const start = after(fen, line[0]);
  for (const d of DIRS[m.piece]) {
    const [front, back] = ray(start, m.to, d);
    if (!front || !back || front.color === side || back.color === side) continue;
    if (front.type === 'p') continue;                          // technically a pin, but not a useful one to point at
    const frontWorthMore = VAL[front.type] > VAL[back.type];
    if (frontWorthMore && reply.from === front.square && win.to === back.square && win.captured === back.type) return { kind: 'skewer', move: m, front, back, win };
    if (VAL[back.type] > VAL[front.type] && reply.from !== front.square && reply.from !== back.square && win.to === front.square) return { kind: 'pin', move: m, front, back, win };
  }
  return null;
}
const forkText = (f, whose, own) => `${plain(f.move.san)} attacks ${whose} ${NAME[f.also.type]} on ${f.also.square} and ${NAME[f.hit.type]} on ${f.hit.square} at the same time`;
function pinText(p, whose) {
  const lead = `${plain(p.move.san)} `;
  return p.kind === 'pin'
    ? `${lead}pins ${whose} ${NAME[p.front.type]} on ${p.front.square} to the ${NAME[p.back.type]} on ${p.back.square}`
    : `${lead}attacks ${whose} ${NAME[p.front.type]} on ${p.front.square}, with the ${NAME[p.back.type]} on ${p.back.square} behind it`;
}

function missedFork(c) {
  const f = c.won >= 2 && c.swing >= 2 && findFork(c.fen, c.bestLine); if (!f) return null;
  return idea('missedFork', `Fork on ${f.move.to}`, `${forkText(f, 'their')}. The line goes ${lineText(c.fen, c.bestLine, 3)}.`,
    `One move here attacks two of their pieces at once.`,
    { lesson: `Here the ${NAME[f.move.piece]} could hit two things at once. A move like that usually wins one of them.` });
}
function allowedFork(c) {
  const f = c.lost >= 2 && c.swing >= 2 && findFork(c.afterFen, c.replies); if (!f) return null;
  return idea('allowedFork', `Fork on ${f.move.to}`, `After ${c.playedSan}, ${forkText(f, 'your')}. The line goes ${lineText(c.afterFen, c.replies, 3)}.`,
    `Watch what their ${NAME[f.move.piece]} on ${f.move.from} can reach.`,
    { lesson: `The fork worked because both targets were one ${NAME[f.move.piece]} move away.` });
}
function missedPin(c) {
  const p = c.won >= 2 && c.swing >= 2 && findPin(c.fen, c.bestLine); if (!p) return null;
  return idea('missedPin', p.kind === 'pin' ? `Pin on ${p.front.square}` : `Skewer from ${p.move.to}`,
    `${pinText(p, 'their')}. The line goes ${lineText(c.fen, c.bestLine, 3)}.`, `Two of their pieces are on one line.`,
    { lesson: `Two of their pieces on one line is a target for a ${NAME[p.move.piece]}.` });
}
function allowedPin(c) {
  const p = c.lost >= 2 && c.swing >= 2 && findPin(c.afterFen, c.replies); if (!p) return null;
  return idea('allowedPin', p.kind === 'pin' ? `Pin on ${p.front.square}` : `Skewer from ${p.move.to}`,
    `After ${c.playedSan}, ${pinText(p, 'your')}. The line goes ${lineText(c.afterFen, c.replies, 3)}.`,
    `Watch what their ${NAME[p.move.piece]} on ${p.move.from} can line up.`,
    { lesson: `Two of your pieces on one open line is a target for a ${NAME[p.move.piece]}.` });
}

function promotion(c) {
  const b = c.bestMove, r = after(c.afterFen, ...c.replies.slice(0, 1))?.history({ verbose: true })[0];
  if (b.promotion && !c.playedMove.promotion && c.won >= 2 && c.swing >= 2) return idea('promotion', `Promote on ${b.to}`,
    `Your pawn on ${b.from} could become a ${NAME[b.promotion]} with ${c.bestSan}. ${c.playedSan} left it as a pawn.`, 'One of your pawns is one step from the end.');
  if (r?.promotion && c.lost >= 2 && c.swing >= 2) return idea('promotion', `Their pawn on ${r.from}`,
    `After ${c.playedSan}, their pawn on ${r.from} ${c.happened ? 'became' : 'can become'} a ${NAME[r.promotion]} with ${plain(r.san)}.`, `Their pawn on ${r.from} is one step from the end.`);
  return null;
}

// No named idea could be proved: report the engine line and what it is worth.
function plainLine(c) {
  const better = `Better move: ${c.bestSan}`, hint = 'Compare what they can reply to each of your options.';
  if (c.mateAfter < 0 && !(c.mateBefore < 0)) return idea('line', better,
    `After ${c.playedSan}, they can force checkmate in ${-c.mateAfter} moves, starting with ${lineText(c.afterFen, c.replies, 1)}.`, `Your king on ${kingSquare(c.fen, c.me)} is the target here.`);
  if (c.mateBefore > 0 && !(c.mateAfter > 0)) return idea('line', better,
    `You had a forced checkmate in ${c.mateBefore} moves, starting with ${c.bestSan}.`, 'There is a forced checkmate here.');
  if (c.lost >= 2 && c.swing >= 2 && c.lost >= c.won && c.refSans.length <= 6) return idea('line', better,
    `After ${c.playedSan}, one line goes ${join(c.refSans)}. That costs you ${points(c.lost)} of material.`, hint);
  if (c.won >= 2 && c.swing >= 2 && c.bestSans.length <= 6) return idea('line', better,
    `${c.bestSan} was stronger. One line goes ${join(c.bestSans)}, which wins ${points(c.won)} of material.`, hint);
  const reply = c.refSans[0] ? ` Their best reply is ${c.refSans[0]}.` : '';
  return { ...idea('line', better, `${c.playedSan} took your winning chances from ${pc(c.winBefore)}% to ${pc(c.winAfter)}%.${reply}`, hint), vague: true };
}
const join = sans => sans.join(', ');
const lineText = (fen, line, n) => join(settle(fen, line.slice(0, n), 'w', n).sans);

// Fills in the shared facts, then asks each detector in order.
function explain(raw) {
  const c = { ...raw };
  c.me = c.fen.split(' ')[1];
  const start = at(c.fen), base = materialFor(start, c.me);
  c.bestMove = play(start, c.best); start.undo(); c.playedMove = play(start, c.played);
  c.afterFen = start.fen(); c.bestSan = plain(c.bestMove.san); c.playedSan = plain(c.playedMove.san);
  const ref = settle(c.afterFen, c.replies, c.me), good = settle(c.fen, c.bestLine, c.me, 4);
  c.refSans = ref.moves.length ? ref.sans.slice(0, film(c.afterFen, ref, 1).length) : [];   // the text tells the same moves the board shows
  c.bestSans = good.sans.slice(0, film(c.fen, good, 3).length);
  c.lost = base - ref.balance;             // points lost after the played move
  c.won = good.balance - base;             // points won after the best move
  c.swing = good.balance - ref.balance;    // the difference between the two
  const punished = [hungPiece, allowedFork, allowedPin], missed = [missedCapture, missedFork, missedPin];
  const order = c.won > c.lost ? [...missed, promotion, ...punished] : [...punished, promotion, ...missed];
  for (const detect of [accidentalDraw, missedMate, allowedMate, ...order]) { const r = detect(c); if (r) return r; }
  return plainLine(c);
}

// ---- Engine results -----------------------------------------------------------
const winOf = l => (l.mate != null ? (l.mate > 0 ? 100 : 0) : 100 / (1 + Math.exp(-l.cp / 270)));

// Result of a finished position, or null. win is for the side to move.
function finished(ch) {
  if (ch.isCheckmate()) return { win: 0, mate: 0, pv: [], ended: 'checkmate' };
  if (ch.isStalemate()) return { win: 50, mate: null, pv: [], ended: 'stalemate' };
  if (ch.isInsufficientMaterial()) return { win: 50, mate: null, pv: [], ended: 'material' };
  return null;
}
async function look(engine, fen, nodes) {      // win and mate from the side to move
  const over = finished(at(fen)); if (over) return over;
  const { lines: [l] } = await engine.search({ fen, nodes });
  if (!l) throw new Error('The chess engine stopped before it had an answer');
  return { win: winOf(l), mate: l.mate, pv: l.pv };
}
// Mate count seen by the player who just moved, from the opponent's search result.
const flipMate = m => (m == null ? null : m === 0 ? 1 : -m);

function labelOf(loss, isBest) {
  if (isBest || loss < 0.5) return 'best';
  return loss < 2 ? 'good' : loss < SLIP ? 'ok' : loss < MISTAKE ? 'slip' : loss < BLUNDER ? 'mistake' : 'blunder';
}
const matesInOne = fen => {
  const ch = at(fen);
  return ch.moves().filter(s => s.endsWith('#')).map(s => { const m = ch.move(s); ch.undo(); return uciOf(m); });
};

// Squares of his pieces that they could take at a profit, if it were their turn.
function inDanger(fen, me) {
  const ch = flipped(fen);
  return pieces(ch, me).filter(p => p.type !== 'k' && exchange(ch, p.square) >= 1).map(p => p.square);
}

// ---- Whole game ---------------------------------------------------------------
export async function analyseGame({ moves, playerColor, result, lastTip }, engine, onProgress = () => {}) {
  const game = new Chess(), fens = [game.fen()], played = [];
  for (const u of moves) { const m = play(game, u); if (!m) break; played.push(m); fens.push(game.fen()); }
  moves = moves.slice(0, played.length);
  const n = moves.length, isMine = ply => (ply % 2 === 0) === (playerColor === 'w');

  // First pass, last position first: the engine's memory then already knows what comes next.
  const info = [];
  for (let i = n; i >= 0; i--) { info[i] = await look(engine, fens[i], FIRST_PASS_NODES); onProgress(0.75 * (n + 1 - i) / (n + 1)); }
  if (n && !info[n].ended && (game.isThreefoldRepetition() || game.isDrawByFiftyMoves())) info[n] = { win: 50, mate: null, pv: [], ended: game.isThreefoldRepetition() ? 'repetition' : 'fifty' };
  const evals = info.map((p, i) => (isMine(i) ? p.win : 100 - p.win));

  const contextOf = (ply, before, reply) => ({
    fen: fens[ply], played: moves[ply], best: before.pv[0], bestLine: before.pv, replies: reply.pv,
    mateBefore: before.mate, mateAfter: flipMate(reply.mate), endedAs: reply.ended,
    happened: moves[ply + 1] !== undefined && moves[ply + 1] === reply.pv[0],
    prevTo: played[ply - 1]?.captured ? played[ply - 1].to : null, winBefore: before.win, winAfter: 100 - reply.win,
  });
  // How much a moment is worth showing: size of the drop x did it matter x can it be taught.
  const score = (loss, before, afterWin, note) => loss * (note.theme === 'draw' ? 1.5 : 1) * (before < 10 || afterWin > 90 ? 0.4 : 1) * (note.vague ? 0 : note.theme === 'line' ? 0.3 : 1);

  // Candidates from the first pass.
  const candidates = [];
  for (let ply = 0; ply < n; ply++) {
    if (!isMine(ply) || moves[ply] === info[ply].pv[0] || info[ply + 1].ended === 'checkmate') continue;
    const loss = evals[ply] - evals[ply + 1], mate1 = info[ply].mate === 1;
    if (loss < MISTAKE && !mate1) continue;
    const note = explain({ ...contextOf(ply, info[ply], info[ply + 1]), matesInOne: 1 });
    candidates.push({ ply, loss, victim: note.victim, theme: note.theme, score: mate1 ? Math.max(loss, 12) : score(loss, evals[ply], evals[ply + 1], note)
      + (note.vague && loss >= BLUNDER ? 0.01 : 0) });   // a blunder without a name yet: the deep look may find one
  }
  // One piece left hanging for three turns is one hung piece, not three.
  const hungCount = new Set(candidates.filter(c => c.theme === 'hung').map(c => c.victim)).size;

  // Second pass: check the most useful ones deeply, keep up to three.
  // Round 1 wants variety (one per theme, far apart). Round 2 fills empty slots with a second
  // example of a theme or a closer moment, so two blunders normally both get a turn.
  const moments = [], queue = candidates.filter(c => c.score > 0).sort((a, b) => b.score - a.score);
  const deep = new Map();                        // ply -> moment or null, so nothing is searched twice
  for (const [gap, perTheme] of [[MIN_GAP, 1], [RELAXED_GAP, 2], [2, 9]]) {   // round 3: blunders still missing
    const fits = (ply, theme) => moments.every(m => Math.abs(m.ply - ply) >= gap) && moments.filter(m => m.theme === theme).length < perTheme;
    for (const { ply, theme, loss } of queue) {
      if (moments.length >= (loss >= BLUNDER ? MAX_BLUNDERS : MAX_MOMENTS) || (gap === 2 && loss < BLUNDER)) continue;
      if (moments.some(m => m.ply === ply)) continue;
      if (!fits(ply, deep.get(ply)?.theme ?? theme)) continue;
      if (!deep.has(ply)) {
        if (deep.size >= MAX_DEEP) continue;
        deep.set(ply, await deepMoment(ply));
        onProgress(0.75 + 0.2 * deep.size / MAX_DEEP);
      }
      const m = deep.get(ply); if (m && fits(ply, m.theme)) moments.push(m);
    }
  }
  moments.sort((a, b) => a.ply - b.ply);

  async function deepMoment(ply) {
    const fen = fens[ply], legal = at(fen).moves().length, mates = info[ply].mate === 1 ? matesInOne(fen) : [];
    const { lines } = await engine.search({ fen, nodes: DEEP_NODES, multipv: Math.min(6, legal) });
    const reply = info[ply + 1].ended ? info[ply + 1] : await look(engine, fens[ply + 1], REPLY_NODES);
    const before = { win: winOf(lines[0]), mate: lines[0].mate, pv: lines[0].pv };
    const winAfter = 100 - reply.win, loss = before.win - winAfter;
    evals[ply] = before.win; evals[ply + 1] = winAfter;
    if (moves[ply] === before.pv[0] || (loss < MISTAKE && !mates.length)) return null;

    // Any move that keeps most of the win chance is accepted, not only the engine's first.
    const limit = before.win - Math.max(5, 0.3 * loss);
    const accept = mates.length ? mates : [...new Set(lines.filter(l => winOf(l) >= limit && l.move !== moves[ply]).map(l => l.move))];
    const note = explain({ ...contextOf(ply, before, reply), matesInOne: mates.length });
    if (note.vague && loss < BLUNDER) return null;   // a blunder is always worth showing: the board tells the story
    // If nearly every move was fine, finding a better one teaches nothing, unless the mistake itself has a name.
    if (note.theme === 'line' && loss < BLUNDER && !mates.length && accept.length >= Math.min(6, legal) - 1 && legal > 6) {
      const all = await engine.search({ fen, nodes: COUNT_NODES, multipv: legal });
      if (all.lines.filter(l => winOf(l) >= limit).length > 0.6 * legal) return null;
    }
    // Two short films for the review: what his move allowed, and what the better move does.
    const base = materialFor(at(fen), playerColor);
    const good = settle(fen, before.pv, playerColor, 3, 7), bad = settle(fen, [moves[ply], ...reply.pv], playerColor, 2, 6);
    const line = film(fen, good, 3);
    return {
      ply, fen, spot: note.spot, hangs: note.hangs, danger: note.spot ? inDanger(fen, playerColor) : undefined, played: moves[ply], best: before.pv[0], accept, theme: note.theme, title: note.title, why: note.why, hint: note.hint,
      refutation: reply.pv.slice(0, 6), line, lesson: note.lesson,
      bad: film(fen, bad, 2), points: { best: good.balance - base, played: bad.balance - base },
      win: { best: round(before.win), played: round(winAfter), limit: round(limit), mate: before.mate, playedMate: flipMate(reply.mate) },
    };
  }

  const labels = [], counts = { slip: 0, mistake: 0, blunder: 0 };
  for (let ply = 0; ply < n; ply++) {
    if (!isMine(ply)) continue;
    const isBest = moves[ply] === info[ply].pv[0] || info[ply + 1].ended === 'checkmate';
    const loss = isBest ? 0 : Math.max(0, evals[ply] - evals[ply + 1]);
    const label = info[ply].mate === 1 && !isBest && loss < SLIP ? 'slip' : labelOf(loss, isBest);   // a missed mate in one always counts
    const entry = { ply, label, loss: round(loss) };
    if (label in counts) Object.assign(entry, { win: round(evals[ply]), line: film(fens[ply], settle(fens[ply], info[ply].pv, playerColor, 3, 6), 3) });
    const shown = moments.find(m => m.ply === ply); if (shown) Object.assign(entry, { win: shown.win.best, line: shown.line });   // one better move per mistake, everywhere
    labels.push(entry);
    if (label in counts) counts[label]++;
  }
  // Per-move accuracy curve in the style lichess publishes: 100 for no loss, about 63 for 10 points lost.
  const each = labels.map(l => Math.min(100, Math.max(0, 103.17 * Math.exp(-0.04354 * l.loss) - 3.17)));
  const accuracy = each.length ? Math.round(each.reduce((a, b) => a + b, 0) / each.length) : 100;

  const facts = { n, moves, played, fens, info, evals, labels, counts, moments, isMine, playerColor, result, hungCount };
  const good = await goodThing(facts, engine);
  const tips = [...strategies(facts)], strategy = tips.find(t => t.id !== lastTip) || tips[0] || null;   // not the same tip twice in a row
  onProgress(1);
  return { v: 5, hung: hungCount, habits: habitsOf(facts), evals: evals.map(round), labels, counts, accuracy, moments, good, strategy };
}
const round = x => Math.round(x * 10) / 10;
const pc = x => Math.round(round(x));   // rounded the same way everywhere, so two places never differ by 1

// ---- One true good thing --------------------------------------------------------
async function goodThing({ n, moves, played, fens, info, evals, isMine, playerColor: me }, engine) {
  const mine = [...Array(n).keys()].filter(isMine);
  const make = (ply, text) => ({ ply, fen: fens[ply], move: moves[ply], text });
  const san = ply => plain(played[ply].san);
  const solid = ply => evals[ply] - evals[ply + 1] < 3;
  const swing = ply => settle(fens[ply], [moves[ply], ...info[ply + 1].pv], me, 4).balance - materialFor(at(fens[ply]), me);

  // A fork or pin that worked on the board and in the engine line.
  for (const ply of mine) {
    if (!solid(ply)) continue;
    const line = [moves[ply], ...info[ply + 1].pv];
    const fork = findFork(fens[ply], line); if (fork && swing(ply) >= 2) return make(ply, `Move ${moveNumber(ply)}: ${forkText(fork, 'their')}.`);
    const pin = findPin(fens[ply], line); if (pin && swing(ply) >= 2) return make(ply, `Move ${moveNumber(ply)}: ${pinText(pin, 'their')}.`);
  }
  // Their mistake, punished straight away. Biggest win first.
  let punished = null;
  for (const ply of mine) {
    const m = played[ply], target = at(fens[ply]).get(m.to);
    if (!ply || !m.captured || !target || !solid(ply) || evals[ply] - evals[ply - 1] < 15) continue;
    const gain = captureGain(at(fens[ply]), moves[ply]);
    if (gain >= 2 && swing(ply) >= 2 && gain > (punished?.gain || 0)) punished = { ply, gain, target };
  }
  if (punished) {
    const { ply, target, gain } = punished;
    const back = captures(at(fens[ply + 1]), played[ply].to).length;
    return make(ply, `On move ${moveNumber(ply)}, their ${NAME[target.type]} on ${played[ply].to} could be taken. You spotted it, and ${san(ply)} won ${back || swing(ply) < VAL[target.type] ? points(Math.min(gain, swing(ply))) : 'it for free'}.`);
  }
  // An only-move: they attacked something and the best answer was far better than the second best.
  let checks = 0;
  for (const ply of mine) {
    if (checks >= 2) break;
    const m = played[ply];
    if (moves[ply] !== info[ply].pv[0] || m.captured || evals[ply] < 15 || evals[ply] > 97 || at(fens[ply]).moves().length < 6) continue;
    const ch = at(fens[ply]); if (ch.inCheck()) continue;
    const threat = pieces(ch, me).find(p => p.type !== 'k' && exchange(flipped(fens[ply]), p.square) >= 3); if (!threat) continue;
    checks++;
    const { lines: [a, b] } = await engine.search({ fen: fens[ply], nodes: 50000, multipv: 2 });
    if (b && a.move === moves[ply] && winOf(a) - winOf(b) >= 15)
      return make(ply, `Your ${NAME[threat.type]} on ${threat.square} was under attack on move ${moveNumber(ply)}. ${san(ply)} was the best answer by a clear distance.`);
  }
  const last = mine[mine.length - 1];
  if (info[n].ended === 'checkmate' && last === n - 1) return make(last, `You finished the game on move ${moveNumber(last)}: ${san(last)} was checkmate.`);
  const castle = mine.find(ply => /^O-O/.test(played[ply].san) && ply < 20 && solid(ply));
  if (castle !== undefined) return make(castle, `You castled on move ${moveNumber(castle)}, which moved your king off the centre files.`);
  return null;
}

// ---- One strategy takeaway --------------------------------------------------------
// What he did about the usual advice, so the next review can say whether last game's tip was used.
function habitsOf({ n, played, isMine }) {
  const mine = [...Array(n).keys()].filter(isMine), at = f => { const p = mine.find(f); return p === undefined ? null : moveNumber(p); };
  const homes = new Set(['b1', 'g1', 'c1', 'f1', 'b8', 'g8', 'c8', 'f8']);
  return { moves: mine.length, castled: at(p => /^O-O/.test(played[p].san)), queen: at(p => played[p].piece === 'q'),
    out: new Set(mine.slice(0, 10).filter(p => 'nb'.includes(played[p].piece) && homes.has(played[p].from)).map(p => played[p].from)).size };
}
// Every option is measured from the game, most useful first.
function* strategies({ n, played, fens, labels, counts, isMine, playerColor: me, result, hungCount }) {
  const out = (id, title, text) => ({ id, title, text });
  const mine = [...Array(n).keys()].filter(isMine);
  const upTo = move => mine.slice(0, move);                     // the player's first `move` moves
  if (mine.length < 6) return;

  if (hungCount >= 2) yield out('hanging', 'Check for loose pieces', `${hungCount === 2 ? 'Twice' : `${hungCount} times`} in this game a piece of yours could be taken at a profit. Checking what they can take, before and after you move, would catch most of those.`);

  // Far ahead for a long time without trading, and it was not won.
  if (result !== undefined && result < 1) {
    let start = null, best = null;
    for (const ply of mine) {
      const lead = materialFor(at(fens[ply]), me);
      if (lead < 3) { start = null; continue; }
      start ??= { ply, lead, count: pieces(at(fens[ply]), other(me)).filter(p => p.type !== 'p').length };
      const left = pieces(at(fens[ply]), other(me)).filter(p => p.type !== 'p').length;
      if (ply - start.ply >= 16 && left === start.count && left > 2) best = { ...start, until: ply };
    }
    if (best) yield out('tradeAhead', 'Trade when you are ahead', `You were ${points(best.lead)} up on move ${moveNumber(best.ply)}, and none of their pieces came off by move ${moveNumber(best.until)}. Fewer pieces makes a lead easier to win with.`);
  }

  const castled = ply => /^O-O/.test(played[ply].san);
  const queensOn = fen => (fen.split(' ')[0].match(/q/gi) || []).length === 2;
  if (mine.length >= 12 && !upTo(12).some(castled) && queensOn(fens[mine[11]])) {
    const king = kingSquare(fens[mine[11] + 1], me);
    yield out('castle', 'Castle earlier', `By move 12 you had not castled, and your king was on ${king} with both queens still on the board. Castling gets the king behind pawns and brings a rook into play.`);
  }
  if (mine.length >= 10) {
    const home = me === 'w' ? { b1: 'n', g1: 'n', c1: 'b', f1: 'b' } : { b8: 'n', g8: 'n', c8: 'b', f8: 'b' };
    const ch = at(fens[mine[9] + 1]);
    const waiting = Object.entries(home).filter(([sq, t]) => { const p = ch.get(sq); return p && p.color === me && p.type === t && !upTo(10).some(ply => played[ply].from === sq); });
    if (waiting.length >= 2) yield out('develop', 'Bring pieces out sooner', `On move 10, your ${waiting.map(([sq, t]) => `${NAME[t]} on ${sq}`).slice(0, 2).join(' and your ')} had not moved yet. Pieces at home do not attack or defend much.`);
  }
  const queen = upTo(10).filter(ply => played[ply].piece === 'q');
  if (queen.length >= 3 && moveNumber(queen[0]) < 6) yield out('queenEarly', 'Keep the queen home early', `Your queen moved ${queen.length} times in the first 10 moves, starting on move ${moveNumber(queen[0])}. Knights and bishops first means fewer moves spent running.`);

  if (!counts.mistake && !counts.blunder) return void (yield out('clean', 'Clean game', 'No move in this game cost you 10% or more of your winning chances.'));
  // Otherwise: which part of the game cost the most?
  const parts = [['opening', 1, 10], ['middle game', 11, 25], ['late game', 26, 999]].map(([name, a, b]) =>
    ({ name, a, b, loss: labels.filter(l => moveNumber(l.ply) >= a && moveNumber(l.ply) <= b).reduce((s, l) => s + l.loss, 0) })).sort((x, y) => y.loss - x.loss);
  const p = parts[0], range = p.b === 999 ? `after move ${p.a - 1}` : `between moves ${p.a} and ${Math.min(p.b, moveNumber(n - 1))}`;
  yield out('phase', `Toughest part: the ${p.name}`, `Most of your lost winning chances came ${range}. Tap the graph there to see where it turned.`);
}

// ---- "Find a better move" ------------------------------------------------------------
export async function tryMove({ moment, uci }, engine) {
  const { fen, accept, best, line } = moment;
  const ch = at(fen), m = play(ch, uci);
  if (!m) return { ok: false, text: 'That move is not legal here.', reply: [] };
  const san = plain(m.san), bestSan = plain(play(at(fen), best).san);
  const me = fen.split(' ')[1], base = materialFor(at(fen), me);
  const filmed = (reply, min) => { const s = settle(fen, [uci, ...reply.pv], me, min, 6); return { line: film(fen, s, min), points: s.balance - base }; };
  const yes = () => ({ ok: true, reply: [], text: ch.isCheckmate() ? `${san} is checkmate.` : uci === best ? `${san} is the engine's first choice here.` : `${san} works. The engine's first pick was ${bestSan}.` });
  if (uci === best || ch.isCheckmate()) return { ...yes(), line: uci === best ? line : [uci], points: uci === best ? moment.points?.best : 0, win: ch.isCheckmate() ? 100 : moment.win?.best, mate: ch.isCheckmate() ? 1 : moment.win?.mate };

  const win = moment.win || { best: (await look(engine, fen, REPLY_NODES)).win };
  const limit = win.limit ?? win.best - 5;
  const reply = await look(engine, ch.fen(), REPLY_NODES), now = 100 - reply.win;
  const answer = reply.pv.slice(0, 5), miss = text => ({ ok: false, text, reply: answer, line: filmed(reply, 2).line });
  const works = () => ({ ...yes(), ...filmed(reply, 3), win: round(now), mate: flipMate(reply.mate) });
  if (accept.includes(uci)) return works();
  if (win.mate === 1) {
    if (now >= 90) return miss(`${san} still wins, but there is a checkmate in one move here.`);
  } else if (now >= limit && uci !== moment.played) return works();

  const c = { fen, played: uci, best, bestLine: line, replies: reply.pv, mateBefore: win.mate ?? null, mateAfter: flipMate(reply.mate), endedAs: reply.ended, winBefore: win.best, winAfter: now };
  if (reply.ended === 'stalemate') return miss(`${san} is stalemate: they have no legal move, so it is a draw.`);
  return miss(whyMiss(c, san));
}
// One sentence about what goes wrong. Ideas the player missed are not given away here.
function whyMiss(c, san) {
  const note = explain({ ...c, mateBefore: c.mateBefore > 0 ? null : c.mateBefore });
  if (['hung', 'badTrade', 'allowedMate', 'allowedFork', 'allowedPin'].includes(note.theme)) return note.short;
  const reply = c.replies[0] ? lineText(after(c.fen, c.played).fen(), c.replies, 1) : null;
  if (c.mateAfter < 0) return `After ${san}, they can force checkmate starting with ${reply}.`;
  return `After ${san} they can answer ${reply}, and your winning chances are ${pc(c.winAfter)}% instead of ${pc(c.winBefore)}%.`;
}

// ---- Coach mode: one comment per move, as the game is played ------------------------
// facts() lists what a move really does. Each fact is checked on the board, and comes with the reason it
// matters. `does` completes "Nf3 ..."; `because` is a full sentence. Most important first.
// `v` is the voice: who made the move (`own`, `subj`) and who is on the other side (`opp`, `foe`).
const YOU = { own: 'your', subj: 'you', opp: 'their', foe: 'they' }, THEM = { own: 'its', subj: 'it', opp: 'your', foe: 'you' };
const cap = t => t[0].toUpperCase() + t.slice(1);
const reach = (fen, square, me) => { const ch = at(fen); return (ch.turn() === me ? ch : flipped(fen)).moves({ square }).length; };   // squares a piece can go to
const squares = n => `${n} square${n === 1 ? '' : 's'}`;

function facts(fen, uci, line, prev, v) {
  const before = at(fen), me = before.turn(), foe = other(me), checked = before.inCheck(), ch = at(fen), m = play(ch, uci), out = [];
  if (!m) return out;
  // kind: used to avoid repeating the same explanation all game. big: something forcing or worth points.
  const add = (kind, does, because = '', big = false) => out.push({ kind, does, because, big });
  if (ch.isCheckmate()) { add('mate', 'is checkmate', 'The king is attacked, has nowhere to go, and nothing can block or take.', true); return out; }
  const name = NAME[m.piece], afterFen = ch.fen(), home = me === 'w' ? '1' : '8', lead = materialFor(before, me), check = ch.inCheck();
  const was = checked ? [] : inDanger(fen, me), still = pieces(ch, me).filter(p => p.type !== 'k' && exchange(ch, p.square) >= 1).map(p => p.square), safe = !still.includes(m.to);
  const next = flipped(afterFen), hits = !safe ? [] : pieces(ch, foe).filter(p => p.type !== 'k' && ch.attackers(p.square, me).includes(m.to)).map(p => ({ ...p, gain: captureGain(next, m.to + p.square) })).filter(p => p.gain >= 1).sort((a, b) => b.gain - a.gain);

  if (m.promotion) add('promote', `makes a new ${NAME[m.promotion]}`, `That turns 1 point into ${VAL[m.promotion]}.`, true);
  if (m.captured) {
    const gain = captureGain(at(fen), uci), took = NAME[m.captured], worth = VAL[m.captured], open = !captures(ch, m.to).length;
    const held = line ? settle(fen, line, me, 3, 9).balance - lead : gain;     // what is left once the engine's line calms down
    if (prev?.to === m.to && gain >= 0) {                                      // taking back: count both halves of the trade
      const gave = VAL[prev.type], net = gain - gave;
      if (net >= 1) add('takeback', `takes back and wins ${article(took)} for ${article(NAME[prev.type])}`, `${cap(v.subj)} lost ${points(gave)} and won ${points(gain)}.`, true);
      else add('takeback', `takes back on ${m.to}`, net === 0 ? `Each side has taken ${points(gave)}, so it is even.` : `${cap(v.subj)} lost ${points(gave)} and got ${points(gain)} back.`, true);
    } else if (gain >= worth) add('free', `takes the ${took} on ${m.to} for free`, held < worth ? `${cap(v.foe)} may be able to win it back later.` : open ? `Nothing can take back, so that is worth ${points(worth)}.` : '', true);
    else if (gain > 0) add('win', `wins ${points(gain)} on ${m.to}`, `That is the count even after the ${name} is taken back.`, true);
    else if (gain === 0) add('trade', `trades ${article(name)} for ${article(took)}`, m.captured !== 'p' && v === YOU && lead >= 3 ? `You are ${points(lead)} up, and fewer pieces makes a lead easier to win with.` : m.captured !== 'p' && v === YOU && lead <= -3 ? 'It is even, but trades usually help the side that is ahead, and that is not you right now.' : VAL[m.piece] === worth ? `Both are worth ${points(worth)}, so it is even.` : '');
    else add('sacrifice', `takes the ${took} on ${m.to}`, held >= 0 ? `The ${name} can be taken, but the points come back in the next few moves.` : `It gives up ${article(name)} (${VAL[m.piece]}) for ${article(took)} (${worth}).`, true);
  }
  if (checked) add('escape', 'gets out of check');
  const fork = line && findFork(fen, line);
  const royal = fork && (fork.also.type === 'k' ? fork.hit : fork.hit.type === 'k' ? fork.also : null);
  if (royal) add('checkfork', `gives check and attacks the ${NAME[royal.type]} on ${royal.square}`, `The check has to be answered first, and then the ${NAME[royal.type]} can be taken.`, true);
  else if (fork) add('fork', `attacks the ${NAME[fork.also.type]} on ${fork.also.square} and the ${NAME[fork.hit.type]} on ${fork.hit.square} at once`, `${cap(v.foe)} can only save one of them.`, true);
  else if (safe && check && ch.attackers(kingSquare(afterFen, foe), me).includes(m.to)) hits[0] && hits[0].gain >= 2
    ? add('checkfork', `gives check and attacks the ${NAME[hits[0].type]} on ${hits[0].square}`, `The check has to be answered first, and then the ${NAME[hits[0].type]} can be taken.`, true)
    : add('check', 'gives check', `${cap(v.foe)} have to deal with that before anything else.`, true);
  // A line opened by moving out of the way.
  for (const p of pieces(ch, me).filter(p => 'bqr'.includes(p.type) && p.square !== m.to)) {
    const t = pieces(ch, foe).filter(t => t.type !== 'p' && ch.attackers(t.square, me).includes(p.square) && !before.attackers(t.square, me).includes(p.square)).find(t => t.type === 'k' || captureGain(next, p.square + t.square) >= 2);
    if (t) { add('discovered', t.type === 'k' ? `uncovers a check from the ${NAME[p.type]} on ${p.square}` : `uncovers an attack from the ${NAME[p.type]} on ${p.square} on the ${NAME[t.type]} on ${t.square}`, 'Moving one piece opened the line for another.', true); break; }
  }
  // Pin: an enemy piece with something more valuable right behind it.
  if (safe && DIRS[m.piece]) for (const d of DIRS[m.piece]) {
    const [a, b] = ray(ch, m.to, d); if (!a || !b || a.color !== foe || b.color !== foe || a.type === 'p' || a.type === 'k' || VAL[b.type] <= VAL[a.type]) continue;
    if (b.type !== 'k' && exchange(next, b.square) < 0) continue;
    add('pin', `pins the ${NAME[a.type]} on ${a.square} to the ${NAME[b.type]}`, b.type === 'k' ? `That ${NAME[a.type]} cannot leave the line, because the king would be in check.` : `If that ${NAME[a.type]} moves, the ${NAME[b.type]} behind it can be taken.`, true); break;
  }
  if (was.includes(m.from) && safe && !m.captured) {
    const [taker] = captures(flipped(fen), m.from);
    add('escapee', `gets the ${name} out of danger`, taker ? `On ${m.from}, ${v.opp} ${NAME[taker.type]} on ${taker.from} could have taken it.` : '', true);
  }
  const saved = !check && was.find(q => q !== m.from && !still.includes(q));
  if (saved) add('save', `takes care of the ${NAME[before.get(saved).type]} on ${saved}`, ch.attackers(saved, me).includes(m.to) ? `It was in danger. Now if ${v.foe} take it, ${v.subj} can take back.` : 'It was in danger, and now it is not.', true);
  if (safe && !check && hits[0] && !fork) add('attack', `attacks the ${NAME[hits[0].type]} on ${hits[0].square}`, `If ${v.foe} ignore it, ${v.subj} can win ${points(hits[0].gain)} next move.`, true);
  if (/^O-O/.test(m.san)) {
    const k = m.to.charCodeAt(0), up = me === 'w' ? 1 : -1, shield = [k - 1, k, k + 1].filter(x => [1, 2].some(n => { const p = ch.get(String.fromCharCode(x) + (+m.to[1] + n * up)); return p?.type === 'p' && p.color === me; })).length;
    add('castle', 'moves the king to safety', shield >= 2 ? 'A king in the middle is the easiest to attack. Now it sits behind pawns, and the rook can join the game.' : 'It also brings the rook towards the middle.');
  }
  // Pawns on their way to becoming queens.
  if (m.piece === 'p' && !m.promotion) {
    const up = me === 'w' ? 1 : -1, rank = +m.to[1], left = me === 'w' ? 8 - rank : rank - 1, f = m.to.charCodeAt(0);
    const passed = !pieces(ch, foe).some(p => p.type === 'p' && Math.abs(p.square.charCodeAt(0) - f) <= 1 && (+p.square[1] - rank) * up > 0);
    if (passed && left <= 3) add('passed', left === 1 ? 'puts the pawn one step from becoming a queen' : 'pushes a passed pawn', left === 1 ? `${v === YOU ? 'They have' : 'You have'} to stop it right away.` : `No enemy pawn can block it or take it now, and it is ${left} steps from becoming a queen.`, left === 1);
  }
  if ('nb'.includes(m.piece) && m.from[1] === home && !m.captured) {
    const a = checked ? 0 : reach(fen, m.from, me), b = reach(afterFen, m.to, me);
    add('develop', `brings the ${name} into the game`, b - a >= 3 && !checked && !check ? `From ${m.to} it can go to ${squares(b)}. On ${m.from} it had ${a || 'none'}.` : '');
  }
  if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5'].includes(m.to) && !m.captured) {
    const f = m.to.charCodeAt(0), rank = +m.to[1] + (me === 'w' ? 1 : -1), hit = [f - 1, f + 1].map(x => String.fromCharCode(x) + rank);
    add('centre', 'takes space in the centre', `The pawn guards ${hit[0]} and ${hit[1]}, so ${v.opp} pieces cannot sit there safely.`);
  }
  if (m.piece === 'p' && !m.promotion && !checked && !check) {
    const freed = pieces(ch, me).filter(p => 'bq'.includes(p.type)).map(p => ({ ...p, a: reach(fen, p.square, me), b: reach(afterFen, p.square, me) })).filter(p => p.b - p.a >= 2).sort((x, y) => (y.type === 'b') - (x.type === 'b') || (y.b - y.a) - (x.b - x.a))[0];
    if (freed) add('path', `opens a path for the ${NAME[freed.type]} on ${freed.square}`, freed.b - freed.a >= 3 ? `That ${NAME[freed.type]} can now go to ${squares(freed.b)}. Before, it had ${freed.a || 'none'}.` : '');
  }
  if (m.piece === 'r' && m.from[0] !== m.to[0] && !pieces(ch, me).some(p => p.type === 'p' && p.square[0] === m.to[0])) add('file', `puts the rook on the ${m.to[0]}-file`, 'None of its own pawns are in the way there.');
  const heavy = ch.board().flat().filter(p => p && !'kp'.includes(p.type)), mid = q => Math.max(Math.abs(q.charCodeAt(0) - 100.5), Math.abs(q[1] - 4.5));
  if (m.piece === 'k' && !checked && heavy.length <= 4 && !heavy.some(p => p.type === 'q') && mid(m.to) < mid(m.from)) add('king', 'brings the king towards the middle', 'With few pieces left, the king is a strong helper.');
  return out;
}
const uniq = list => list.filter((x, i) => x && list.indexOf(x) === i);
// One or two facts, joined, then why the main one matters. `seen` counts how often each general
// explanation was given this game: after twice, only the fact itself is said.
const GENERAL = ['centre', 'develop', 'path', 'castle', 'check', 'king', 'file', 'trade'];
function tell(san, list, count = 2, seen = null) {
  const use = list.slice(0, ['takeback', 'free', 'win', 'mate', 'checkfork'].includes(list[0]?.kind) ? 1 : count); if (!use.length) return '';
  const why = use.find(f => f.because), quiet = why && GENERAL.includes(why.kind) && seen && (seen.get(why.kind) || 0) >= 2;
  if (why && seen && !quiet) seen.set(why.kind, (seen.get(why.kind) || 0) + 1);
  return uniq([`${/^O-O/.test(san) ? 'Castling' : san} ${use.map(f => f.does).join(' and ')}.`, quiet ? '' : why?.because]).join(' ');
}
// "It gets you ready for X": only if X would also work, for the same reason, whatever they reply.
function planFor(afterFen, uci, v) {
  const free = flipped(afterFen); if (!uci || at(afterFen).inCheck()) return null;
  const m = play(free, uci); if (!m) return null;
  const f = facts(flipped(afterFen).fen(), uci, null, null, v).find(x => x.kind !== 'escape' && x.kind !== 'sacrifice');
  return f ? { san: plain(m.san), does: f.does } : null;
}

/** Judge one move right after it is played. `mine`: the player's move, otherwise the bot's.
 *  prev: { to, type } if the move before this one was a capture (type = what it took). seen: a Map kept for the whole game.
 *  -> { label, san, to, winBefore, win (player's %), text, better: { san, uci, text, win, line } | null, arrows: [[from, to, 'bad'|'good']] } */
export async function judge({ fen, uci, prev = null, mine, name = 'The bot', seen = null }, engine) {
  let b = await look(engine, fen, FIRST_PASS_NODES);
  const ch = at(fen), me = ch.turn(), m = play(ch, uci), afterFen = ch.fen(), v = mine ? YOU : THEM;
  let a = await look(engine, afterFen, FIRST_PASS_NODES);
  const top = () => uci === b.pv[0] || a.ended === 'checkmate';
  let loss = top() ? 0 : Math.max(0, b.win - (100 - a.win));
  if (loss >= SLIP) {                                    // look harder before calling a move bad
    b = await look(engine, fen, DEEP_NODES); if (!a.ended) a = await look(engine, afterFen, REPLY_NODES);
    loss = top() ? 0 : Math.max(0, b.win - (100 - a.win));
  }
  const missedMate = b.mate === 1 && a.ended !== 'checkmate';
  const label = missedMate && loss < MISTAKE ? 'slip' : labelOf(loss, top());
  const san = plain(m.san), did = facts(fen, uci, [uci, ...a.pv], prev, v), bad = ['slip', 'mistake', 'blunder'].includes(label);
  const out = { label, san, to: m.to, fen, winBefore: pc(mine ? b.win : 100 - b.win), win: pc(mine ? 100 - a.win : a.win), arrows: [], text: '', better: null };
  const best = b.pv[0], bestSan = plain(play(at(fen), best).san), bestDoes = facts(fen, best, b.pv, prev, v);

  // The better move, and why. Left out when the move played was just as good.
  if (loss >= 2 || missedMate) {
    const mateIn = b.mate > 1 ? ` It forces checkmate in ${b.mate} moves.` : '';
    const plan = !bestDoes.length && !mateIn && planFor(after(fen, best).fen(), b.pv[2], v);
    out.better = { uci: best, san: bestSan, win: out.winBefore, short: bestDoes[0] ? `, which ${bestDoes[0].does}` : '', line: film(fen, settle(fen, b.pv, me, 3, 6), 3),
      text: (tell(bestSan, bestDoes) || (plan ? `It gets ready for ${plan.san}, which ${plan.does}.` : mateIn ? '' : `It is a quiet move, but it keeps ${mine ? 'your' : `${name}'s`} position in better shape.`)) + mateIn };
  }
  const reply = a.pv[0], replyMove = reply && play(at(afterFen), reply), replySan = replyMove && plain(replyMove.san), justTook = m.captured ? { to: m.to, type: m.captured } : null;
  const chances = out.win === out.winBefore ? '' : mine ? ` Your chance to win drops from ${out.winBefore}% to ${out.win}%.` : ` That moves your chance to win from ${out.winBefore}% to ${out.win}%.`;

  if (mine) {
    if (!bad) {
      const plan = did.length ? null : planFor(afterFen, a.pv[1], v);
      out.text = tell(san, did, 2, seen) || (plan ? `A quiet move. It gets you ready for ${plan.san}, which ${plan.does}.` : 'A quiet move that gives nothing away.');
      return out;
    }
    const note = explain({ fen, played: uci, best, bestLine: b.pv, replies: a.pv, mateBefore: b.mate, mateAfter: flipMate(a.mate), endedAs: a.ended, prevTo: prev?.to ?? null, winBefore: b.win, winAfter: 100 - a.win, matesInOne: b.mate === 1 ? 1 : 0 });
    const f = replyMove && facts(afterFen, reply, a.pv, justTook, { own: 'their', subj: 'they', opp: 'your', foe: 'you' })[0], w = bestDoes.find(x => x.big);
    const gave = m.captured ? captureGain(at(fen), uci) : 0;
    const rGain = replyMove?.captured ? captureGain(at(afterFen), reply) - (m.captured ? VAL[m.captured] : 0) : 0, lost = replyMove?.captured && at(afterFen).get(reply.slice(2, 4));
    if (missedMate) out.text = `There was a checkmate in one move, and ${san} lets it go.`;
    else if (rGain >= 3 && /^missed|line/.test(note.theme) && lost) out.text = `Their ${NAME[replyMove.piece]} on ${reply.slice(0, 2)} can now take your ${NAME[lost.type]} on ${reply.slice(2, 4)} (${replySan}).`;
    else if (!note.vague) out.text = note.why;
    else if (gave < 0) out.text = `You gave ${article(NAME[m.piece])} (${VAL[m.piece]}) for ${article(NAME[m.captured])} (${VAL[m.captured]}).`;
    else if (w && !(f?.big && !['takeback', 'trade', 'check'].includes(f.kind))) out.text = `${san} misses a chance. ${bestSan} ${w.does}.`;
    else if (f?.big) out.text = `After ${san}, they can play ${replySan}, which ${f.does}. ${f.because}`.trim();
    else out.text = `Nothing is lost right away, but ${bestSan} does more for you.`;
    out.text += chances;
    if (reply && !/^missed/.test(note.theme) && (f?.big || !note.vague)) out.arrows.push([reply.slice(0, 2), reply.slice(2, 4), 'bad']);
    return out;
  }

  // The bot's move, most urgent news first: a mate for him, points he can win, check, a mate threat,
  // a piece of his in danger, and only then what the move does.
  const you = ch.turn(), badBot = label === 'mistake' || label === 'blunder', checkNow = ch.inCheck();
  const took = m.captured && m.captured !== 'p' ? `${san} takes your ${NAME[m.captured]}. ` : '';
  const danger = checkNow ? null : inDanger(afterFen, you).map(q => { const [t] = captures(flipped(afterFen), q); return { q, type: ch.get(q).type, from: t.from, by: t.type, cost: captureGain(flipped(afterFen), t.uci) }; }).sort((x, y) => y.cost - x.cost)[0];
  const gain = replyMove?.captured ? captureGain(at(afterFen), reply) : 0, target = replyMove && ch.get(reply.slice(2, 4));
  if (a.mate === 1) out.text = `${name} left you a checkmate in one move. Can you see it?`;
  else if (a.mate > 1 && badBot) out.text = `You can force checkmate in ${a.mate} moves. Start by looking at your checks.`;
  else if (target && gain >= 1 && gain >= (danger?.cost || 0)) {
    const how = `your ${NAME[replyMove.piece]} on ${reply.slice(0, 2)}`, sq = reply.slice(2, 4), again = ch.attackers(sq, me).length;
    out.text = justTook && sq === m.to ? `${san} takes your ${NAME[m.captured]}, and ${how} can take back.${gain - VAL[m.captured] >= 1 ? ` You would come out ${points(gain - VAL[m.captured])} ahead.` : ''}` : `${took}Its ${NAME[target.type]} on ${sq} can be taken by ${how}. ${again && gain < VAL[target.type] ? `Even if it takes back, you win ${points(gain)}.` : again ? '' : 'Nothing protects it.'}`.trim();
    out.arrows.push([reply.slice(0, 2), sq, 'good']);
  } else if (checkNow) {
    const kinds = new Set(at(afterFen).moves({ verbose: true }).map(x => (x.piece === 'k' ? 'move the king' : ch.attackers(kingSquare(afterFen, you), me).includes(x.to) ? 'take the attacker' : 'block it')));
    const also = did.find(x => x.kind === 'checkfork' || x.kind === 'fork');
    out.text = `${san} ${also ? also.does.replace('gives check', 'puts you in check') : 'puts you in check'}. You can ${['move the king', 'take the attacker', 'block it'].filter(k => kinds.has(k)).join(' or ')}.`;
  } else {
    const mate = matesInOne(flipped(afterFen).fen())[0];
    if (mate) { out.text = `Careful. ${name} threatens checkmate with ${plain(play(flipped(afterFen), mate).san)}.`; out.arrows.push([mate.slice(0, 2), mate.slice(2, 4), 'bad']); }
    else if (danger && badBot && best === danger.from + danger.q) { out.text = `${name} could have taken your ${NAME[danger.type]} on ${danger.q} with the ${NAME[danger.by]} on ${danger.from}. It still can, so look after it.`; out.arrows.push([danger.from, danger.q, 'bad']); }
    else if (danger) { out.text = `${took}Watch your ${NAME[danger.type]} on ${danger.q}. ${name}'s ${NAME[danger.by]} on ${danger.from} can take it, which would cost you ${points(danger.cost)}.`; out.arrows.push([danger.from, danger.q, 'bad']); }
    else {
      const f = badBot && replyMove && facts(afterFen, reply, a.pv, justTook, YOU).find(x => x.big);
      out.text = badBot ? (f ? `You have a strong answer: a move that ${f.does}. Can you find it?` : `That helps you. ${bestSan} was much better for ${name}.`) : took ? took.trim() : tell(san, did, 1, seen) || `${san} makes no direct threat.`;
    }
  }
  if (badBot) out.text += chances;
  else if (label === 'slip') out.text += ` It was not ${name}'s best, though.`;
  return out;
}

/** Win chance (0-100) for the side to move. Used while he plays on from a position. */
export async function chance(fen, engine) { return (await look(engine, fen, FIRST_PASS_NODES)).win; }

// Exported for tools/test-coach.mjs only.
export const _test = { at, after, play, exchange, captureGain, captures, flipped, findFork, findPin, explain, look, flipMate, settle, materialFor };
