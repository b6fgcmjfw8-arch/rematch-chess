// Rating maths: Glicko-1, one game at a time. Pure functions, no engine.
// The bots' strength is known exactly, so only the player's uncertainty (rd) matters.
const Q = Math.LN10 / 400;
const RD_START = 200;      // unsure about a new player: early ratings move fast
const RD_MIN = 70;         // never fully certain: a game always moves the rating ~14 points
const FLOOR = 150;         // rating never drops below this
const PLACEMENT_GAMES = 5; // rating counts as provisional until then
const BOT_MIN = 300, BOT_MAX = 2200;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function newPlayer(startRating = 600) {
  return { r: Math.max(FLOOR, startRating), rd: RD_START, games: 0 };
}

/** Chance (0..1) that a player rated r beats a bot rated botElo (a draw counts half). */
export function expectedScore(r, botElo) {
  return 1 / (1 + 10 ** ((botElo - r) / 400));
}

/** score: 1 win, .5 draw, 0 loss. `delta` is the change in the rounded rating, for display. */
export function afterGame(player, botElo, score) {
  const e = expectedScore(player.r, botElo);
  const precision = 1 / player.rd ** 2 + Q * Q * e * (1 - e);
  const r = Math.max(FLOOR, player.r + (Q / precision) * (score - e));
  return {
    r,
    rd: Math.max(RD_MIN, Math.sqrt(1 / precision)),
    games: player.games + 1,
    delta: Math.round(r) - Math.round(player.r),
  };
}

export function isSettled(player) { return player.games >= PLACEMENT_GAMES; }

export function suggestOpponents(player) {
  const near = offset => clamp(Math.round((player.r + offset) / 25) * 25, BOT_MIN, BOT_MAX);
  return [
    { id: 'easier', elo: near(-150) },
    { id: 'even', elo: near(0) },
    { id: 'harder', elo: near(150) },
  ];
}
