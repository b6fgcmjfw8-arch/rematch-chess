// The computer opponent, 300 to 2200 Elo.
//
// Weak bots here do not play a perfect move and then randomly throw a piece away.
// They look at the board the way a learner does:
//   1. Stockfish gives the true value of every legal move at a shallow depth.
//   2. The bot fails to SEE some things: some of its own good moves, and some of the
//      opponent's replies. Long diagonals, backward moves, knights and squares far from
//      the last move (tunnel vision) are easiest to miss.
//   3. A reply it missed makes a bad move look fine, so it hangs pieces for a reason.
//      Whatever it missed stays missed for the whole turn.
//   4. It plays the move that looks best, with some fuzziness in its judgement.
// One number, skill (0..1), drives all of this. LADDER converts Elo to skill and was
// measured with tools/calibrate.mjs, anchored to Stockfish's UCI_Elo 1320. Handing over to
// UCI_Elo at the top was tried and dropped: at these depths UCI_Elo 2100 lost to our 1900.

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PIECE = { p: 100, n: 300, b: 310, r: 500, q: 900, k: 0 };

// [Elo, skill], linear in between. Re-measure with tools/calibrate.mjs after changing knobs().
export const LADDER = [[300, 0], [490, 0.23], [720, 0.42], [920, 0.57], [1070, 0.68], [1220, 0.757],
  [1350, 0.82], [1430, 0.865], [1610, 0.914], [1745, 0.971], [1850, 1], [2200, 2]];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const lerp = (a, b, t) => a + (b - a) * t;

/** What a skill level means in practice. */
function knobs(skill) {
  const lack = Math.max(0, 1 - skill); // above skill 1 it misses nothing and only looks further ahead
  return {
    missReply: 0.95 * lack ** 2,      // chance to overlook an average opponent reply
    missOwn: 0.95 * lack ** 2.1,      // chance to overlook one of its own moves
    fuzz: 12 + 480 * lack ** 2.8,     // error in judging a position, centipawns
    drift: 0.6 * lack ** 4,           // chance to just move something, without looking
    habit: 0.8 * lack,                // pull of simple habits (develop, go to the centre)
    depth: lerp(2, 5, skill),         // how far ahead it can calculate
  };
}

export function skillForElo(elo) {
  elo = clamp(elo, LADDER[0][0], LADDER.at(-1)[0]);
  const i = Math.max(1, LADDER.findIndex(([e]) => e >= elo));
  const [e0, s0] = LADDER[i - 1], [e1, s1] = LADDER[i];
  return lerp(s0, s1, (elo - e0) / (e1 - e0));
}

/** Choose the bot's move. history is the game so far; it lets the bot avoid repeating. */
export async function pickMove({ fen, history = [], elo, style = 'none', rng = Math.random }, engine) {
  return pickBySkill({ fen, history, skill: skillForElo(elo), style, rng, sharp: elo >= 500 }, engine);
}

/** The perception model. sharp: never misses mate in one. */
export async function pickBySkill({ fen, history = [], skill, style = 'none', rng = Math.random, sharp = true }, engine) {
  const { board, turn, position, seen } = replay(fen, history);
  const k = knobs(skill);

  const depth = Math.floor(k.depth + rng());
  const search = await engine.search({ ...position, depth, multipv: 218 }); // 218 = most legal moves possible
  const moves = search.lines.map(l => ({ uci: l.move, value: centipawns(l), mate: l.mate, reply: l.pv[1] }));
  if (moves.length < 2) return { uci: moves[0]?.uci ?? search.best };

  const best = Math.max(...moves.map(m => m.value));
  const mateNow = moves.find(m => m.mate === 1);
  if (mateNow && (sharp || rng() < 0.6)) return { uci: mateNow.uci };

  // Far ahead, people concentrate and finish the job. With few enemy pieces left, look deeper
  // so the bot really mates instead of wandering about. Weaker bots look less far and
  // still make loose moves on the way, unless the game is dragging on.
  const fewLeft = enemyMaterial(board, turn) <= 500;
  if (best > (fewLeft ? 300 : 600)) {
    const loose = 0.5 * (1 - skill) * clamp((160 - history.length) / 60, 0, 1);
    if (fewLeft && rng() >= loose) {
      const { best: uci } = await engine.search({ ...position, nodes: Math.round(lerp(4000, 80000, skill)) });
      return { uci };
    }
    k.missReply *= 0.6; k.fuzz *= 0.6; k.drift *= 0.5;
  }

  // Tunnel vision: attention sits on the last move and on the bot's own previous move.
  const focus = history.slice(-2).map(u => square(u.slice(2, 4)));
  const missed = new Map();
  const overlooks = (uci, chance) => { // decided once per move and turn
    if (!missed.has(uci)) missed.set(uci, rng() < clamp(chance * difficulty(uci, board, focus), 0, 0.95));
    return missed.get(uci);
  };

  let options = moves.filter(m => !overlooks(m.uci, k.missOwn));
  if (!options.length) options = moves;
  const drifting = rng() < k.drift;
  // "calm": how the position looks if nothing is captured. Unseen dangers look like this.
  const quiet = options.filter(m => !gain(m.uci, board));
  const calm = Math.max(...(quiet.length ? quiet : options).map(m => m.value));

  // Personality: a small pull towards moves this bot likes. Never enough to throw a piece away.
  const taste = clamp(1.2 - skill, 0.25, 1), theirKing = board.indexOf(turn === 1 ? 'k' : 'K');
  let pick = null, pickScore = -Infinity;
  for (const m of options) {
    let looks = m.value;
    const won = gain(m.uci, board);
    if (m.reply && m.value < calm + won - 80) {   // the reply punishes this move: does the bot notice?
      const recapture = m.reply.slice(2, 4) === m.uci.slice(2, 4);
      if (overlooks(m.reply, k.missReply * (recapture ? (won ? 0.5 : 0.8) : 1.1))) looks = calm + 0.8 * won;
    }
    if (drifting) looks = Math.min(calm, 0) + 0.3 * won;
    if (history.length < 6 && best - m.value > 90) continue;       // sane first moves
    if (best > 150 && seen.has(key(play(board, m.uci), -turn))) looks = Math.min(looks, 0); // no repeating when ahead
    const score = looks + k.habit * habit(m.uci, board, turn) + taste * leaning(style, m.uci, board, turn, theirKing) + k.fuzz * gaussian(rng);
    if (score > pickScore) { pick = m; pickScore = score; }
  }
  return { uci: (pick ?? moves[0]).uci };
}

// ---- how hard is a move to see? 1 = average ----

function difficulty(uci, board, focus) {
  const from = square(uci), to = square(uci.slice(2)), piece = board[from] ?? 'p';
  const dx = Math.abs(to % 8 - from % 8), dy = (to >> 3) - (from >> 3);
  const far = Math.max(dx, Math.abs(dy)), kind = piece.toLowerCase();
  let d = 0.8;
  if (kind === 'n') d *= 1.2;
  if (kind === 'p') d *= 0.8;
  if ('bq'.includes(kind) && dx === Math.abs(dy)) d *= far >= 4 ? 2 : far === 3 ? 1.4 : 1; // long diagonal
  else if (far >= 5 && kind !== 'n') d *= 1.3;
  const forward = piece === kind ? 1 : -1;          // black moves down the array, white up
  if (kind !== 'p' && dy * forward < 0) d *= 1.4;   // backward move
  if (!board[to]) d *= 1.3;                         // quiet moves are harder than captures
  else if (board[to].toLowerCase() === 'q') d *= 0.5; // everyone watches the queens
  if (focus.length) {                               // tunnel vision
    const near = Math.min(...focus.flatMap(f => [distance(f, from), distance(f, to)]));
    d *= near === 0 ? 0.6 : near >= 4 ? 1.4 : 1;
  }
  return d;
}

/** What a playing style likes about a move, centipawns. */
function leaning(style, uci, board, turn, theirKing) {
  const from = square(uci), to = square(uci.slice(2)), kind = board[from].toLowerCase(), took = board[to]?.toLowerCase();
  switch (style) {
    case 'pawns': return kind === 'p' ? 32 : 0;
    case 'knights': return kind === 'n' ? 34 : 0;
    case 'attack': return kind === 'p' || kind === 'k' ? 0 : 9 * (4 - distance(to, theirKing));
    case 'trades': return took && took !== 'p' && Math.abs(PIECE[took] - PIECE[kind]) <= 20 ? 22 : 0;
    case 'solid': return kind === 'k' && Math.abs(to - from) === 2 ? 60 : (turn === 1 ? to >> 3 >= 4 : to >> 3 <= 3) ? 16 : 0;
    case 'centre': return [27, 28, 35, 36].includes(to) ? 32 : 0;
    default: return 0;
  }
}

/** What simple habits like about a move, centipawns: centre, developing, castling, pushing passed-looking pawns. */
function habit(uci, board, turn) {
  const from = square(uci), to = square(uci.slice(2)), kind = board[from].toLowerCase();
  const home = turn === 1 ? 7 : 0, centre = s => 3.5 - Math.max(Math.abs(s % 8 - 3.5), Math.abs((s >> 3) - 3.5));
  if (kind === 'k') return Math.abs(to - from) === 2 ? 60 : -20;
  let v = 8 * (centre(to) - centre(from));
  if ('nb'.includes(kind) && (from >> 3) === home) v += 30;
  if (kind === 'p') v += 4;
  return v;
}

// ---- small board helpers. Square 0 = a8, 63 = h1; turn is 1 for white, -1 for black ----

const square = s => 'abcdefgh'.indexOf(s[0]) + 8 * (8 - s[1]);
const distance = (a, b) => Math.max(Math.abs(a % 8 - b % 8), Math.abs((a >> 3) - (b >> 3)));
const key = (board, turn) => board.map(p => p ?? '.').join('') + turn;

function parse(fen) {
  const [rows, side] = fen.split(' ');
  const board = [];
  for (const c of rows.replaceAll('/', '')) {
    if (c >= '1' && c <= '8') for (let i = 0; i < +c; i++) board.push(null); else board.push(c);
  }
  return { board, turn: side === 'w' ? 1 : -1 };
}

/** The board after a legal move, including castling, en passant and promotion. */
function play(board, uci) {
  const next = board.slice(), from = square(uci), to = square(uci.slice(2)), piece = board[from];
  next[from] = null; next[to] = piece;
  if (piece?.toLowerCase() === 'p') {
    if (from % 8 !== to % 8 && !board[to]) next[(from & 56) + to % 8] = null;            // en passant
    if (uci[4]) next[to] = piece === 'P' ? uci[4].toUpperCase() : uci[4];                 // promotion
  } else if (piece?.toLowerCase() === 'k' && Math.abs(from - to) === 2) {                 // castling
    const [rook, dest] = to > from ? [to + 1, to - 1] : [to - 2, to + 1];
    next[dest] = next[rook]; next[rook] = null;
  }
  return next;
}

/** Replay history to know which positions occurred. Ignores history that does not lead to fen. */
function replay(fen, history) {
  const now = parse(fen), seen = new Set();
  let { board, turn } = parse(START);
  for (const uci of history) { seen.add(key(board, turn)); board = play(board, uci); turn = -turn; }
  const ok = history.length > 0 && key(board, turn) === key(now.board, now.turn);
  return { ...now, seen: ok ? seen : new Set(), position: ok ? { fen: START, moves: history } : { fen } };
}

/** Material a move wins at once, before any reply. */
function gain(uci, board) {
  const from = square(uci), to = square(uci.slice(2)), isPawn = board[from]?.toLowerCase() === 'p';
  const taken = board[to] ? PIECE[board[to].toLowerCase()] : isPawn && from % 8 !== to % 8 ? 100 : 0;
  return taken + (uci[4] ? PIECE[uci[4]] - 100 : 0);
}

function enemyMaterial(board, turn) {
  return board.reduce((sum, p) => sum + (p && (p === p.toUpperCase()) !== (turn === 1) ? PIECE[p.toLowerCase()] : 0), 0);
}

const centipawns = l => l.mate !== null ? Math.sign(l.mate || -1) * (3000 - 50 * Math.min(20, Math.abs(l.mate))) : clamp(l.cp, -1900, 1900);
const gaussian = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
