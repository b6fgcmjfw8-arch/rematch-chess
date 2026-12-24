// Rematch chess: screens and game flow.
// bot.js picks the opponent's moves, coach.js reviews games, rating.js does the maths.
import { Chess } from './vendor/chess.js';
import { Chessground } from './vendor/chessground.js';
import { browserEngine, remembering } from './engine.js';
import { pickMove } from './bot.js';
import { analyseGame, tryMove, chance, judge, THEMES, FIRST_PASS_NODES } from './coach.js';
import { newPlayer, afterGame, isSettled, suggestOpponents } from './rating.js';
import { BOTS, botFor, face, line as botLine } from './bots.js';
import * as fx from './fx.js';
import * as store from './store.js';
import * as sound from './sound.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
const long = c => (c === 'w' ? 'white' : 'black');
const other = c => (c === 'w' ? 'b' : 'w');
const split = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const LABEL = { best: 'Best move', good: 'Good move', ok: 'Fine', slip: 'Slip', mistake: 'Mistake', blunder: 'Blunder' };
const START = new Chess().fen();

let S = store.load();       // everything saved
let view = 'home';          // setup | home | game | result | review
let engine = null, engineError = '';
let chess = new Chess();    // the game being played
let R = null;               // the review being shown
let last = null;            // { game, before } for the result screen
let analysing = null;       // { id, done } while a game is being checked

/* ---------- Board ---------- */
const cg = Chessground($('board'), {
  fen: START, coordinates: true, blockTouchScroll: true, animation: { duration: 180 }, highlight: { lastMove: true, check: true },
  draggable: { showGhost: true, distance: 4 }, premovable: { enabled: true, castle: true }, movable: { free: false, showDests: true },
  drawable: { enabled: false, visible: true, brushes: {
    good: { key: 'good', color: '#0d9f78', opacity: .95, lineWidth: 11 }, bad: { key: 'bad', color: '#e23b30', opacity: .9, lineWidth: 11 },
    hint: { key: 'hint', color: '#ff7a3d', opacity: 1, lineWidth: 9 } } },
});

fx.setup($('boardWrap'));

function dests(c) {
  const m = new Map();
  for (const x of c.moves({ verbose: true })) m.set(x.from, [...(m.get(x.from) || []), x.to]);
  return m;
}
// Show a position. `mover` is the colour the player may move, or null for look only.
function show(c, { orient = 'w', mover = null, lastMove, onMove, shapes = [] } = {}) {
  const turn = c.turn(), live = (view === 'game' || view === 'practice') && mover;
  $('promo').hidden = true; fx.stand();
  if (!live) { cg.cancelPremove(); cg.selectSquare(null); }   // nothing carries over between screens or games
  cg.set({
    fen: c.fen(), orientation: long(orient), turnColor: long(turn), check: c.inCheck() ? long(turn) : false, premovable: { enabled: !(view === 'game' && S.current?.coach) },
    lastMove: lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : undefined,
    movable: { color: mover ? long(mover) : undefined, dests: mover === turn ? dests(c) : new Map(),
      events: { after: (a, b) => askPromotion(c, a, b, onMove) } },
  });
  // Keep a piece the player picked up while the bot was thinking.
  const s = cg.state.selected; if (live && s && c.get(s)?.color !== mover) cg.selectSquare(null);
  cg.setAutoShapes(shapes);
}
const dropPremove = () => { cg.cancelPremove(); cg.selectSquare(null); };
const arrow = (uci, brush) => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });

function askPromotion(c, from, to, done) {
  const p = c.get(from);
  if (p?.type !== 'p' || !/[18]$/.test(to)) return done(from + to);
  const box = $('promo');
  box.innerHTML = ['q', 'r', 'b', 'n'].map((k, i) => `<button class="pc-${p.color}${k}" data-p="${k}" aria-label="${['Queen', 'Rook', 'Bishop', 'Knight'][i]}"></button>`).join('');
  box.hidden = false;
  box.onclick = e => { const k = e.target.dataset.p; box.hidden = true; if (k) done(from + to + k); else if (view === 'game') boardForGame(); else if (view === 'practice') practiceBoard(); else reviewBoard(); };
}
let pcStyle;
// Reuse the board's piece pictures for captured pieces and the promotion picker.
function pieceStyles() {
  const names = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }, probe = document.createElement('div');
  probe.className = 'cg-wrap'; probe.style.cssText = 'position:absolute;visibility:hidden'; document.body.append(probe);
  let css = '';
  for (const c of 'wb') for (const [k, n] of Object.entries(names)) {
    probe.innerHTML = `<piece class="${n} ${long(c)}"></piece>`;
    css += `.pc-${c}${k}{background-image:${getComputedStyle(probe.firstChild).backgroundImage}!important}`;
  }
  probe.remove();
  pcStyle ??= document.head.appendChild(document.createElement('style')); pcStyle.textContent = css;
}
const WORTH = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const kingAt = (c, color) => c.findPiece({ type: 'k', color })[0];
// The sound and the board effect of one move. Call it just before showing the new position.
function playSound(c, m) {
  if (!m) return;
  const white = cg.state.orientation === 'white', worth = WORTH[m.captured] || 0, late = (m.color === 'w') === white ? 0 : 130;   // the bot's piece slides in first
  if (S.sound) sound.play(c.isCheckmate() ? 'mate' : c.inCheck() ? 'check' : worth >= 5 ? 'bigcapture' : worth ? 'capture' : /[kq]/.test(m.flags) ? 'castle' : m.promotion ? 'promote' : 'move');
  if (worth) fx.burst(m.to, white, other(m.color), worth, late);
  if (worth >= 5) setTimeout(() => fx.shake(worth === 9 ? 1.2 : .6), late);
  if (m.promotion) fx.glow(m.to, white);
  if (c.isCheckmate()) setTimeout(() => fx.topple(kingAt(c, c.turn()), white, c.turn()), 230);
  else if (c.inCheck()) fx.pulse(kingAt(c, c.turn()), white);
}

function replay(moves, upTo = moves.length) {
  const c = new Chess();
  for (const m of moves.slice(0, upTo)) c.move(split(m));
  return c;
}
function san(fen, uci) { try { return new Chess(fen).move(split(uci)).san; } catch { return uci; } }

/* ---------- Bars above and below the board ---------- */
function bars(c, g, thinking) {
  const val = { p: 1, n: 3, b: 3, r: 5, q: 9 }, start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const have = { w: {}, b: {} };
  c.board().flat().forEach(p => { if (p) have[p.color][p.type] = (have[p.color][p.type] || 0) + 1; });
  const worth = k => Object.entries(val).reduce((t, [x, v]) => t + v * (have[k][x] || 0), 0);
  const took = me => {
    const them = other(me), lead = worth(me) - worth(them);
    return ['p', 'n', 'b', 'r', 'q'].map(k => `<i class="pc-${them}${k}"></i>`.repeat(Math.max(0, start[k] - (have[them][k] || 0)))).join('') + (lead > 0 ? `<b>+${lead}</b>` : '');
  };
  const you = g ? g.color : 'w', elo = g ? g.elo : currentPick();
  const bot = botFor(elo);
  $('barTop').innerHTML = `<button class="poke" data-act="poke" aria-label="Say hi to ${bot.name}">${face(bot, mood(g, thinking))}</button><span class="who">${bot.name} <span class="elo">${elo}</span></span><span class="took">${g ? took(other(you)) : ''}</span>${thinking ? '<span class="dots" aria-label="Thinking"><i></i><i></i><i></i></span>' : ''}${clockFace(g, other(you))}`;
  const turnNow = g && !c.isGameOver() && c.turn() === you;
  $('barTop').classList.toggle('turn', !!g && !turnNow && !c.isGameOver()); $('barBottom').classList.toggle('turn', !!turnNow);
  $('barBottom').innerHTML = S.player ? `<span class="who">You <span class="elo">${g?.rating ?? g?.before ?? Math.round(S.player.r)}</span></span><span class="took">${g ? took(you) : ''}</span>${clockFace(g, you)}` : '';
}

/* ---------- The bot's face and comments ---------- */
let chat = { text: '', mood: 'calm', ply: -9 };
const mood = (g, thinking) => (view === 'game' && g && g.moves.length - chat.ply < 3 ? chat.mood : thinking ? 'think' : 'calm');
function say(event, feeling) {
  const g = S.current, elo = g ? g.elo : last?.game.elo;
  chat = { text: botLine(botFor(elo), event, chat.text), mood: feeling, ply: g ? g.moves.length : 0 };
}
// Comments on what just happened: big captures, checks, castling. Never on what might happen.
function react(m, mine) {
  const g = S.current, worth = WORTH[m.captured] || 0, ply = g.moves.length;
  const event = mine ? (worth > 1 ? 'loses' : chess.inCheck() ? 'checked' : /[kq]/.test(m.flags) ? 'castle' : '') : worth > 1 ? 'takes' : chess.inCheck() ? 'check' : '';
  if (event && (worth === 9 || ply - chat.ply > 2)) say(event, /loses|checked/.test(event) ? 'ouch' : event === 'castle' ? 'calm' : 'happy');
}

/* ---------- Choosing an opponent ---------- */
function currentPick() {
  if (!S.player || S.pick.mode === 'exact') return S.pick.elo;
  return suggestOpponents(S.player).find(o => o.id === S.pick.mode)?.elo ?? 600;
}
const CLOCKS = [0, 1, 3, 5, 10, 15];   // minutes each for the whole game, 0 = no clock
const nextColor = () => (S.pick.color === 'auto' ? other(S.lastColor) : S.pick.color);

const rated = () => S.games.filter(g => !g.coach);         // coach games never count towards the rating or records
const gameBefore = g => S.games.slice(0, S.games.indexOf(g)).filter(x => !x.coach).at(-1);
const beaten = games => games.filter(g => g.score === 1 && !g.coach).reduce((m, g) => Math.max(m, g.elo), 0);

const COACH_NOTE = '<p class="sub note">A comment on every move, and you can take moves back. No clock, no rating change.</p>';
function odds(elo) {
  const p = S.player, chance = Math.round(100 / (1 + 10 ** ((elo - p.r) / 400)));
  return `<div><b>${chance}%</b>chance you win</div><div><b>${signed(afterGame(p, elo, 1).delta)}</b>if you win</div><div><b>${signed(afterGame(p, elo, 0).delta)}</b>if you lose</div>`;
}

function renderSetup() {
  panel(`<h1>Where do you start?</h1>
    <p class="say">Set your chess.com rating if you have one. If not, guess. Your first five games will sort it out. It is a rating against these bots, so it can end up different from chess.com.</p>
    <div class="field"><div><label for="startElo"><b>Your rating</b></label><output id="startOut">600</output></div>
      <input type="range" id="startElo" min="200" max="1600" step="50" value="600"></div>
    <button class="btn" data-act="start">Start with this rating</button>
    <p class="foot"><button class="link" data-act="progress">I have a backup code</button></p>`);
  $('startElo').oninput = e => { $('startOut').textContent = e.target.value; };
}

function renderHome() {
  const p = S.player, n = rated().length, elo = currentPick(), coachOn = !!S.pick.coach;
  const name = { easier: 'Easier', even: 'Even', harder: 'Harder' };
  panel(`<div class="two"><div class="col"><div class="top"><div class="rating"><small>Your rating</small><span id="num">${Math.round(p.r)}</span></div>
      <p class="sub" style="text-align:right">${isSettled(p) ? `Best since placement ${S.peak || Math.round(p.r)}` : `Placement game ${p.games + 1} of 5`}${beaten(S.games) ? `<br>Strongest bot beaten ${beaten(S.games)}` : ''}</p></div>
    ${n > 1 ? miniChart() : ''}</div>
    <div class="col"><div class="field"><h3 id="who">${botFor(elo).name}. <span class="sub">${botFor(elo).about}</span></h3>
      <div class="seg">${suggestOpponents(p).map(o => `<button data-act="pick" data-id="${o.id}" aria-pressed="${S.pick.mode === o.id}"><span class="pick">${face(botFor(o.elo), S.pick.mode === o.id ? 'happy' : 'calm')}<span>${name[o.id]}<b>${o.elo}</b></span></span></button>`).join('')}</div></div>
    <div class="field"><div><label for="elo">Or set the exact Elo</label><span class="exact"><span id="eloFace">${face(botFor(elo))}</span><output id="eloOut">${elo}</output></span></div>
      <input type="range" id="elo" min="300" max="2200" step="25" value="${elo}"></div>
    <div class="odds" id="odds">${coachOn ? COACH_NOTE : odds(elo)}</div>
    <div class="seg">${[['w', 'White'], ['b', 'Black'], ['auto', 'Take turns']].map(([k, t]) => `<button data-act="color" data-id="${k}" aria-pressed="${S.pick.color === k}">${t}</button>`).join('')}</div>
    </div><div class="opts"><div class="timer"><span>Coach</span><div class="seg">${[['', 'Off'], ['1', 'On']].map(([v, t]) => `<button data-act="coach" data-id="${v}" aria-pressed="${!!v === coachOn}">${t}</button>`).join('')}</div></div>
    <div class="timer ${coachOn ? 'dim' : ''}"><span>Minutes each</span><div class="seg">${CLOCKS.map(m => `<button data-act="clock" data-id="${m}" aria-pressed="${(coachOn ? 0 : S.pick.clock || 0) === m}" ${coachOn ? 'disabled' : ''}>${m || 'Off'}</button>`).join('')}</div></div></div>
    <div class="go row"><button class="btn play" data-act="play">Play ${botFor(elo).name} as ${long(nextColor())}</button>${drillButton('btn plain drill')}</div></div>
    ${footer()}`);
  $('elo').oninput = e => {
    S.pick = { ...S.pick, mode: 'exact', elo: +e.target.value };
    $('eloOut').textContent = S.pick.elo; const b = botFor(S.pick.elo); $('eloFace').innerHTML = face(b); $('who').innerHTML = `${b.name}. <span class="sub">${b.about}</span>`; $('odds').innerHTML = coachOn ? COACH_NOTE : odds(S.pick.elo);
    document.querySelectorAll('[data-act=pick]').forEach(b => b.setAttribute('aria-pressed', false));
    document.querySelector('.play').textContent = `Play ${b.name} as ${long(nextColor())}`;
  };
  $('elo').onchange = () => store.save(S);
  show(new Chess(), { orient: nextColor() });
  bars(new Chess(), null);
}
// Full screen hides the browser's bars. Safari on iPad needs the older webkit names.
const root = document.documentElement, isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const installed = !!navigator.standalone || matchMedia('(display-mode: standalone)').matches;   // opened from the Home Screen icon
const canFull = !installed && !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) && (root.requestFullscreen || root.webkitRequestFullscreen));
const fullLink = () => (canFull ? `<button class="link" data-act="full">${isFull() ? 'Exit full screen' : 'Full screen'}</button>` : '');
// iPads leave full screen on a quick swipe down, and a page cannot switch that off. So if it happened
// in the middle of a swipe, his next tap goes back in. Leaving with the button or the X stays out.
const enterFull = () => (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
let wantFull = false, slipped = false, swipedAt = 0;
document.addEventListener('touchmove', () => { swipedAt = Date.now(); }, { passive: true, capture: true });
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => {
  if (isFull()) slipped = false;
  else if (wantFull) { slipped = Date.now() - swipedAt < 1500; wantFull = slipped; }
  document.querySelectorAll('[data-act=full]').forEach(b => { b.textContent = isFull() ? 'Exit full screen' : 'Full screen'; });
});
document.addEventListener('touchend', async () => { if (slipped && !isFull()) { slipped = false; try { await enterFull(); } catch { wantFull = false; } } }, true);
const footer = () => `<div class="foot">${view === 'game' ? '' : '<button class="link" data-act="progress">Progress</button>'}${fullLink()}${view === 'home' ? '<button class="link" data-act="look">Style</button>' : ''}<button class="link" data-act="sound">Sound ${S.sound ? 'on' : 'off'}</button></div>${warnings()}`;
const askInstall = self === top && !installed && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
const warnings = () => `${askInstall && view === 'home' ? '<p class="warn">For a bigger board with no Safari bars: tap Share in Safari, then Add to Home Screen, and play from that icon.' + (S.games.length ? ' It starts empty, so copy your backup code from Progress first.' : '') + '</p>' : ''}${store.saving ? '' : '<p class="warn">This browser is not saving your games. Copy your backup code from Your progress before you close this page.</p>'}
  ${engineError ? `<p class="warn">${esc(engineError)} Reload the page to try again.</p>` : ''}`;

function panel(html) { $('app').dataset.view = view; $('app').dataset.coach = view === 'game' && S.current?.coach ? 1 : ''; $('panel').innerHTML = html; $('panel').scrollTop = 0; }

/* ---------- Board style ---------- */
const BOARDS = { cobalt: ['Cobalt', '#f0f2fa', '#7f97ea'], walnut: ['Walnut', '#ecdcc0', '#ad7a50'], slate: ['Slate', '#d5d9e0', '#717a8c'], mint: ['Mint', '#e8f3ea', '#62a588'], grape: ['Grape', '#e9e0f7', '#8d6cc4'], ice: ['Ice', '#ebf5f8', '#74afc4'] };
function applyLook() {
  const k = { board: 'cobalt', pieces: 'classic', fx: true, ...S.look };
  const [, light, dark] = BOARDS[k.board] || BOARDS.cobalt;
  if (k.board === 'cobalt') { root.style.removeProperty('--sqL'); root.style.removeProperty('--sqD'); } else { root.style.setProperty('--sqL', light); root.style.setProperty('--sqD', dark); }
  root.dataset.pieces = k.pieces; fx.enable(k.fx); pieceStyles(); return k;
}
function renderLook() {
  const k = applyLook(); view = 'look';
  const sample = new Chess('r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'); show(sample);
  panel(`<h1>Board style</h1>
    <div class="field"><h3>Board</h3><div class="swatches">${Object.entries(BOARDS).map(([id, [n, a, b]]) => `<button data-act="style" data-id="board:${id}" aria-pressed="${k.board === id}"><i style="background:repeating-conic-gradient(${b} 0 25%,${a} 0 50%) 0 0/50% 50%"></i>${n}</button>`).join('')}</div></div>
    <div class="field"><h3>Pieces</h3><div class="seg">${[['classic', 'Classic'], ['modern', 'Modern']].map(([id, n]) => `<button data-act="style" data-id="pieces:${id}" aria-pressed="${k.pieces === id}">${n}</button>`).join('')}</div></div>
    <div class="field"><h3>Board effects</h3><div class="seg">${[['1', 'On'], ['', 'Off']].map(([v, n]) => `<button data-act="style" data-id="fx:${v}" aria-pressed="${!!v === k.fx}">${n}</button>`).join('')}</div></div>
    <button class="btn go" data-act="home">Done</button>`);
}

/* ---------- Playing ---------- */
function startGame() {
  const color = nextColor();
  S.lastColor = color; getCoach().then(c => c.forget(), () => {});
  S.current = { id: Date.now(), color, elo: currentPick(), moves: [], before: Math.round(S.player.r), times: [] };
  tips = { ply: -1 }; told = new Map(); retry = null; coachRun++;
  if (S.pick.coach) S.current.coach = true; else if (S.pick.clock) S.current.time = { w: S.pick.clock * 6e4, b: S.pick.clock * 6e4 };
  store.save(S); say('hi', 'happy'); chess = new Chess(); cg.cancelPremove(); cg.selectSquare(null); view = 'game'; armed = 0; startedAt = Date.now();
  renderGame(); boardForGame(); if (chess.turn() !== color) botTurn();
}
function boardForGame() {
  if (demo) return;                       // the coach is showing something on the board
  const g = S.current;
  if (chess.turn() === g.color && turn.ply !== g.moves.length) turn = { ply: g.moves.length, at: Date.now() };
  show(chess, { orient: g.color, mover: g.color, lastMove: g.moves.at(-1), onMove: playerMove, shapes: g.coach ? coachShapes(g) : [] });
  bars(chess, g, chess.turn() !== g.color); drawClocks();
}
function renderGame() {
  armed = 0;
  const g = S.current, h = chess.history();
  const rows = []; for (let i = 0; i < h.length; i += 2) rows.push(`<span>${i / 2 + 1}</span><b class="${i === h.length - 1 ? 'on' : ''}">${h[i]}</b><b class="${i + 1 === h.length - 1 ? 'on' : ''}">${h[i + 1] ?? ''}</b>`);
  const early = g.moves.length < 4;
  panel(`<div class="status"><h1>${chess.turn() === g.color ? 'Your move' : 'Bot is thinking'}</h1></div>${g.coach ? coachCards(g) : `<p class="chat" id="chat"><b>${botFor(g.elo).name}:</b> ${esc(chat.text)}</p>`}
    <div class="moves" id="moves">${rows.join('') || '<span style="grid-column:1/-1">Moves show up here</span>'}</div>
    <div class="gamefoot"><button class="btn plain small" data-act="${early ? 'cancel' : 'resign'}">${early ? 'Cancel game' : 'Resign'}</button>${g.coach && !demo && chess.turn() === g.color && g.moves.length > (g.color === 'w' ? 1 : 2) ? '<button class="btn plain small" data-act="undomove">Take back</button>' : ''}${footer()}</div>`);
  requestAnimationFrame(() => { const m = $('moves'); if (m) { m.scrollTop = 1e6; m.scrollLeft = 1e6; } });
}
// Chess clock: g.time holds the milliseconds each side has left for the whole game. It starts once
// both sides have made a move, and waits while the board is out of sight (app closed, progress page open).
let turn = {};                 // when his current move began, so the review can say how fast he played
let lastTick = Date.now(), beep = 11;
const ticking = g => g?.time && view === 'game' && g.moves.length > 1;
const clockText = ms => { const s = Math.max(0, ms) / 1000; return s < 10 ? `0:0${s.toFixed(1)}` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const clockFace = (g, c) => (g?.time && view === 'game' ? `<span class="clock" data-side="${c}">${clockText(g.time[c])}</span>` : '');
function drawClocks() {
  const g = S.current; if (!g?.time) return;
  document.querySelectorAll('.clock').forEach(el => {
    const c = el.dataset.side, on = ticking(g) && chess.turn() === c;
    el.textContent = clockText(g.time[c]); el.classList.toggle('on', on); el.classList.toggle('low', g.time[c] < 20000);
  });
}
setInterval(() => {
  const now = Date.now(), gone = Math.min(1000, now - lastTick), g = S.current; lastTick = now;
  if (!ticking(g) || document.hidden || !$('progress').hidden) return;
  const c = chess.turn(); g.time[c] -= gone;
  if (g.time[c] <= 0) { g.time[c] = 0; return outOfTime(c); }
  const sec = Math.ceil(g.time[c] / 1000);
  if (c === g.color && sec < beep) { if (sec <= 10 && S.sound) sound.play('tick'); beep = sec; } else if (sec > beep) beep = Math.max(11, sec);
  drawClocks();
}, 100);
// Running out loses, unless the other side has only a king left and could never checkmate.
function outOfTime(c) {
  const alone = !chess.board().flat().some(p => p && p.color !== c && p.type !== 'k');
  if (alone) return finish(.5, 'Out of time, but a lone king cannot win');
  finish(c === S.current.color ? 0 : 1, c === S.current.color ? 'Out of time' : 'The bot ran out of time');
}
addEventListener('pagehide', () => { if (S.current?.time) store.save(S); });
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); if (S.current?.time) store.save(S); }
  else if (hiddenAt) turn.away = (turn.away || 0) + Date.now() - hiddenAt;      // time away is not thinking time
});
function playerMove(uci) {
  const g = S.current; if (!g || chess.turn() !== g.color) return;
  (g.times ??= [])[g.moves.length] = turn.ply === g.moves.length ? Math.round((Date.now() - turn.at - (turn.away || 0)) / 1000) : 0;
  const fen = chess.fen(), ply = g.moves.length;
  commit(uci); if (S.current) (g.coach ? coachMine(g, fen, ply) : botTurn());
}
function commit(uci) {
  const g = S.current, m = chess.move(split(uci));
  g.moves.push(m.lan ?? uci); store.save(S);
  playSound(chess, m);
  if (!chess.isGameOver()) react(m, m.color === g.color);
  if (chess.isGameOver()) return finish(...outcome());
  if (view === 'game') { renderGame(); boardForGame(); }
}
function outcome() {
  if (chess.isCheckmate()) return chess.turn() === S.current.color ? [0, 'Checkmate'] : [1, 'Checkmate'];
  return [.5, chess.isStalemate() ? 'Stalemate' : chess.isInsufficientMaterial() ? 'Not enough pieces left to win' : chess.isThreefoldRepetition() ? 'Same position three times' : 'Fifty moves with no capture or pawn move'];
}
async function botTurn(again = false) {
  const g = S.current, t0 = performance.now(), ply = g.moves.length;
  try {
    const eng = await getEngine();
    const { uci } = await pickMove({ fen: chess.fen(), history: [...g.moves], elo: g.elo, style: botFor(g.elo).style }, eng);
    const forced = chess.moves().length === 1;                      // think a natural amount of time
    const want = ply < 6 ? 450 + Math.random() * 400 : forced ? 400 : 650 + Math.random() * 1100;
    const spare = g.time ? g.time[chess.turn()] / 45 : 1e9;         // short of time, it moves faster
    await sleep(Math.max(0, Math.min(want, spare) - (performance.now() - t0)));
    while (demo && S.current === g) await sleep(150);
    if (S.current !== g || g.moves.length !== ply) return;          // resigned or changed meanwhile
    const fen = chess.fen();
    commit(uci);
    if (S.current) { headStart(g); if (g.coach) coachTheirs(g, fen, ply); else cg.playPremove(); }
  } catch (e) {
    console.error(e); if (S.current !== g || g.moves.length !== ply) return;
    if (!again) return botTurn(true);                              // a fresh engine usually fixes it
    engineError = 'The chess engine stopped.'; if (view === 'game') renderGame();
  }
}
function finish(score, reason) {
  demo = null; reel++;
  const g = S.current, before = S.player, after = g.coach ? { ...before, delta: 0 } : afterGame(before, g.elo, score);
  const { delta, ...player } = after;
  S.player = player;
  const game = { ...g, date: Date.now(), score, reason, delta, rating: Math.round(player.r) };
  S.games.push(game); S.current = null; if (isSettled(player)) S.peak = Math.max(S.peak, game.rating);   // placement games do not count as a best
  store.save(S);
  last = { game, from: Math.round(before.r) };
  say(score === 1 ? 'lose' : score ? 'draw' : 'win', score === 1 ? 'ouch' : score ? 'calm' : 'happy'); last.chat = chat;
  view = 'result';
  if (S.sound) setTimeout(() => sound.play(score === 1 ? 'win' : score ? 'draw' : 'loss'), 250);
  show(chess, { orient: g.color, lastMove: g.moves.at(-1) }); bars(chess, game);
  renderResult(true); analyse(game);
}

/* ---------- Coach mode ---------- */
// Every move, his and the bot's, gets a rating, a reason and an arrow. After a bad move the bot waits
// while he decides whether to take it back. `tips` holds what is on screen now; nothing here is saved.
let coachRun = 0, retry = null;      // coachRun: comments still being worked out are dropped after a take back. retry: the move he took back
let told = new Map();      // general explanations already given this game
let tips = { ply: -1 }, demo = null;     // demo: 'mine' or 'theirs' while a better line is shown on the board
const GLYPH = { best: '★', good: '✓', ok: '✓', slip: '?!', mistake: '?', blunder: '??' };
const TINT = { best: '#0d9f78', good: '#0d9f78', ok: '#0d9f78', slip: '#d9a400', mistake: '#ff7a3d', blunder: '#e23b30' };
const judgeAt = async (g, fen, ply, mine) => {
  const before = ply ? replay(g.moves, ply).history({ verbose: true }).at(-1) : null;
  return judge({ fen, uci: g.moves[ply], prev: before?.captured ? { to: before.to, type: before.captured } : null, seen: told, mine, name: botFor(g.elo).name }, await getCoach());
};
async function coachMine(g, fen, ply) {
  const run = ++coachRun; tips = { ply, mine: { wait: true } }; renderGame();
  let v = null; try { v = await judgeAt(g, fen, ply, true); } catch (e) { console.error(e); }
  if (S.current !== g || g.moves.length !== ply + 1 || run !== coachRun) return;
  if (v && retry?.ply === ply && v.win - retry.win >= 10) v.text = `You found it: ${retry.win}% is now ${v.win}%. ${v.text}`;
  if (retry?.ply !== ply || v?.win > retry.win) retry = null;
  tips = { ply, mine: v, fen, ask: !!v && /mistake|blunder/.test(v.label) };
  if (S.sound && v) sound.play(tips.ask ? 'wrong' : v.label === 'best' ? 'right' : '');
  renderGame(); boardForGame();
  if (tips.ask) return;                                            // his choice first
  await sleep(1100); if (S.current === g && g.moves.length === ply + 1 && run === coachRun) botTurn();
}
async function coachTheirs(g, fen, ply) {
  const keep = tips.mine?.label ? tips.mine : null, run = coachRun; let v = null;
  try { v = await judgeAt(g, fen, ply, false); } catch (e) { console.error(e); }
  if (S.current !== g || g.moves.length !== ply + 1 || run !== coachRun) return;
  tips = { ply, mine: keep, theirs: v }; renderGame(); boardForGame();
}
function coachShapes(g) {
  const now = tips.ply === g.moves.length - 1 ? (tips.theirs || tips.mine) : null; if (!now?.label) return [];
  return [...now.arrows.map(([a, b, k]) => arrow(a + b, k)), { orig: now.to, label: { text: GLYPH[now.label], fill: TINT[now.label] } }];
}
function coachCards(g) {
  const bot = botFor(g.elo);
  if (demo) return `<div class="tip"><p><b>${demo === 'mine' ? `Your better move: ${esc(tips.mine.better.san)}` : `Better for ${bot.name}: ${esc(tips.theirs.better.san)}`}</b></p><p>${esc(tips[demo].better.text)}</p><div class="row"><button class="btn small" data-act="enddemo">Back to the game</button><button class="btn plain small" data-act="replay">Play it again</button></div></div>`;
  if (!tips.mine && !tips.theirs) return `<div class="tip"><p><b>Coach</b></p><p>Play a move. I will tell you if it was good, why, and what was better. I will explain what ${bot.name} is up to as well.</p></div>`;
  const head = (who, v) => `<p class="hd"><b>${who}: ${esc(v.san)}</b> <span class="tag ${v.label}">${LABEL[v.label]}</span></p>`;
  const m = tips.mine, t = tips.theirs, again = (side, v) => `<button class="btn plain small show" data-act="demo" data-id="${side}">Show me ${esc(v.better.san)}</button>`;
  const mine = !m ? '' : m.wait ? '<div class="tip"><p><b>You</b></p><p>Looking at your move</p></div>' : `<div class="tip mine ${t && !tips.open ? 'folded' : ''}">${head('You', m)}<button class="link why" data-act="why">Why?</button><p>${esc(m.text)}</p>
    ${m.better ? `<div class="alt"><p><b>Better: ${esc(m.better.san)}</b> <span>${m.better.win}% to win</span></p><p>${esc(m.better.text)}</p>${tips.ask ? '' : again('mine', m)}</div>` : ''}
    ${tips.ask ? '<div class="row"><button class="btn small" data-act="takeback">Take it back</button><button class="btn plain small" data-act="keep">Keep it</button>' + (m.better ? '<button class="btn plain small" data-act="demo" data-id="mine">Show me</button>' : '') + '</div>' : ''}</div>`;
  const theirs = !t ? '' : `<div class="tip theirs">${head(bot.name, t)}<p>${esc(t.text)}</p>${t.better && /mistake|blunder/.test(t.label) ? `<div class="alt"><p><b>Better for ${bot.name}: ${esc(t.better.san)}</b>${esc(t.better.short)}.</p>${again('theirs', t)}</div>` : ''}</div>`;
  return `<div class="tips">${mine}${theirs}</div>`;
}
// Plays the better line on the board and stays there until he taps Back to the game. The bot waits.
function showDemo(side) {
  const v = tips[side]; if (!v?.better || !S.current) return;
  demo = side; renderGame();
  runFilm(v.fen, v.better.line, 'good', null);
}
function endDemo() { demo = null; reel++; if (S.current) { renderGame(); boardForGame(); } }

/* ---------- Result ---------- */
// The one-tap next opponent: an even one, or a step up after a win and a step down after a loss.
function nextFor(g) { const near = suggestOpponents(S.player); return near[1].elo !== g.elo ? near[1] : near[g.score === 1 ? 2 : 0]; }
function renderResult(animate) {
  const { game: g, from } = last, rv = g.review, k = S.games.indexOf(g), prev = gameBefore(g);
  const title = g.score === 1 ? 'You won' : g.score ? 'Draw' : g.reason === 'Resigned' ? 'You resigned' : 'You lost';
  const n = Math.min(3, rv?.moments.length), record = !g.coach && g.score === 1 && beaten(S.games.slice(0, k)) && g.elo > beaten(S.games.slice(0, k));
  const place = !g.coach && k === S.games.length - 1 ? S.player.games : 9;      // how far through the five placement games
  const next = nextFor(g);
  const count = (v, label, sub = '') => `<div><b>${v}</b>${label}${sub}</div>`;
  panel(`<div class="two"><div class="col"><div><h1>${title}</h1><p class="sub">${record ? `Strongest bot you have beaten: ${g.elo}` : `${g.reason === 'Resigned' ? `${g.coach ? 'Coach' : 'Rated'} game against ${botFor(g.elo).name} ${g.elo}` : /^(Out|The bot)/.test(g.reason) ? esc(g.reason) + '.' : `${esc(g.reason)} against ${botFor(g.elo).name} ${g.elo}`}`}</p></div>
    ${last.chat ? `<div class="says">${face(botFor(g.elo), last.chat.mood)}<p>${esc(last.chat.text)}</p></div>` : ''}
    <div class="top"><div class="rating ${g.coach ? 'same' : ''}"><small>Your rating</small><span id="num">${animate ? from : g.rating}</span></div>${g.coach ? '' : `<span class="delta ${g.delta > 0 ? 'up' : ''}">${signed(g.delta)}</span>`}</div>
    ${g.coach ? '<p class="sub">Coach games do not change it.</p>' : ''}
    ${place < 5 ? `<p class="sub">Placement game ${place} of 5. Changes are big at first, then get smaller.</p>` : place === 5 ? '<p class="sub">Placement done. Changes get smaller from here.</p>' : ''}</div>
    <div class="col">${rv ? `${graph(g)}<div class="counts">${count(rv.counts.blunder, 'blunder' + (rv.counts.blunder === 1 ? '' : 's'))}${count(rv.counts.mistake, 'mistake' + (rv.counts.mistake === 1 ? '' : 's'))}${count(rv.hung, `piece${rv.hung === 1 ? '' : 's'} hung`, prev?.hung != null ? `, last game ${prev.hung}` : '')}</div>
      <button class="btn go" data-act="review">${g.score === 1 ? 'Review your win' : n ? `Fix ${n === 1 ? 'your biggest mistake' : `${n} mistakes`}` : 'See the game review'}</button>`
    : analysing?.failed ? '<p>The review could not run for this game.</p><button class="btn" data-act="recheck">Try the review again</button>'
      : `<div class="field"><p id="chk">Checking every move</p><div class="meter"><i id="meter" style="width:${(analysing?.done || 0) * 100}%"></i></div></div>`}
    <div class="row"><button class="btn plain small" data-act="quick" data-id="${g.elo}">Rematch ${g.elo}</button><button class="btn plain small" data-act="quick" data-id="${next.elo}">Play ${next.elo} (${next.id})</button></div></div></div>
    <div class="foot"><button class="link" data-act="home">Choose opponent</button>${drillButton('link')}<button class="link" data-act="progress">Progress</button></div>${warnings()}`);
  if (rv) bindGraph(g);
  if (animate) countUp(from, g.rating);
}
function countUp(a, b) {
  const t0 = performance.now(), still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const tick = () => {
    const el = $('num'); if (!el || view !== 'result') return;
    const t = still ? 1 : Math.min(1, (performance.now() - t0 - 350) / 900), k = t < 0 ? 0 : 1 - (1 - t) ** 3;
    el.textContent = Math.round(a + (b - a) * k); if (t < 1) requestAnimationFrame(tick);
  };
  tick();
}

/* ---------- Checking a game ---------- */
async function analyse(g) {
  if (g.review) return g.review;
  if (analysing?.id === g.id && !analysing.failed) return analysing.promise;
  const job = analysing = { id: g.id, done: 0 };
  job.promise = (async () => {
    try {
      const rv = await analyseGame({ moves: g.moves, playerColor: g.color, result: g.score, elo: g.before, lastTip: gameBefore(g)?.tip }, await getCoach(), p => {
        job.done = p; const m = $('meter'); if (m) m.style.width = p * 100 + '%';
      });
      g.review = rv; addCards(g); g.counts = rv.counts; g.themes = rv.moments.map(m => m.theme); g.hung = rv.hung; g.tip = rv.strategy?.id; store.save(S);
    } catch (e) { console.error(e); job.failed = true; }
    if (view === 'result' && last?.game === g) renderResult(false);
    return g.review;
  })();
  return job.promise;
}

/* ---------- Practice from past mistakes ---------- */
// Every mistake a review finds becomes a card. A card is finished once he solves it first try, without a
// clue, on two different days. Practice never touches the rating.
const DECK_MAX = 60, SET = 3;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
function addCards(g) {
  for (const m of g.review?.moments || []) {
    if (S.deck.some(c => c.m.fen === m.fen)) continue;
    S.deck.push({ m, moves: g.moves.slice(0, m.ply), color: g.color, elo: g.elo, date: g.date, label: g.review.labels.find(l => l.ply === m.ply)?.label || 'mistake', wins: 0, last: '' });
  }
  // Finished cards go first when the pile is full, then the oldest.
  while (S.deck.length > DECK_MAX) S.deck.splice(Math.max(0, S.deck.findIndex(c => c.wins >= 2)), 1);
}
const pending = () => S.deck.filter(c => c.wins < 2), due = () => pending().filter(c => c.last !== today());
function scoreCard(fen, clean) {
  const c = S.deck.find(x => x.m.fen === fen); if (!c) return;
  if (!clean) c.wins = 0; else if (c.last !== today() || !c.wins) c.wins++;
  c.last = today(); store.save(S);
}
function startDrill() {
  const pool = due().length ? due() : pending(); if (!pool.length) return;
  // Kinds of mistake he makes most come first, with a little shuffle so sets differ.
  const often = {}; pending().forEach(c => { often[c.m.theme] = (often[c.m.theme] || 0) + 1; });
  const cards = pool.map(c => ({ c, k: often[c.m.theme] + Math.random() * 3 })).sort((a, b) => b.k - a.k).slice(0, SET).map(x => x.c);
  reel++; P = null; $('progress').hidden = true;
  R = { drill: true, cards, steps: [...cards.map(c => ({ kind: 'moment', m: c.m })), { kind: 'end' }], i: 0, ply: null, extra: [] };
  R.state = R.steps.map(() => ({ stage: 'try', misses: 0, wrong: 0, clue: 0, text: '', side: 'best' }));
  view = 'review'; toStep(0);
}
// The rest of the review code asks about "the game", so give it the game this card came from.
function drillGame(i) {
  const c = R.cards[Math.min(i, R.cards.length - 1)];
  R.g = { color: c.color, elo: c.elo, moves: c.moves, times: [] }; R.rv = { labels: [{ ply: c.m.ply, label: c.label }], moments: [], evals: [] };
}
function drillEnd() {
  const st = R.state.slice(0, -1), first = st.filter(x => x.stage === 'solved' && !x.told && !x.misses && !x.clue).length, left = due().length, elo = currentPick();
  return `<h1>${first} of ${st.length} first try</h1><p class="say">${left ? `${left} more ${left === 1 ? 'position is' : 'positions are'} ready today.` : 'That is everything for today. Unfinished ones come back tomorrow.'}</p>
    <p class="lesson">Solve a position first try on two different days and it is finished. ${S.deck.filter(c => c.wins > 1).length} finished so far.</p>
    <button class="btn go" data-act="home">Play a game</button>${left ? `<button class="btn plain" data-act="drill">${Math.min(SET, left)} more</button>` : ''}`;
}
const drillButton = (cls = 'btn plain') => (pending().length ? `<button class="${cls}" data-act="drill">Practice${due().length ? ` <span class="count">${due().length}</span>` : ''}</button>` : '');

/* ---------- Win-chance graph ---------- */
function graph(g, at) {
  const e = g.review.evals, n = e.length - 1 || 1, x = i => i / n * 100;
  const pts = e.map((v, i) => `${x(i).toFixed(2)},${(100 - v).toFixed(1)}`).join(' ');
  return `<div class="graph" id="graph" role="img" aria-label="Your chance of winning through the game"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="0,100 ${pts} 100,100" fill="rgba(255,255,255,.9)"/></svg><span class="half"></span>
    ${g.review.moments.map(m => `<i class="pt ${g.review.labels.find(l => l.ply === m.ply)?.label}" style="left:${Math.min(97, Math.max(3, x(m.ply + 1)))}%;top:${Math.min(90, Math.max(10, 100 - e[m.ply + 1]))}%"></i>`).join('')}
    ${at == null ? '' : `<i class="cur" style="left:min(${x(at)}%,calc(100% - 2px))"></i>`}</div>`;
}
function bindGraph(g) {
  const el = $('graph');
  const go = e => { const r = el.getBoundingClientRect(), n = g.review.evals.length - 1; browse(g, Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * n)); };
  el.onpointerdown = e => { e.preventDefault(); go(e); };
}

/* ---------- Review ---------- */
// Each mistake goes: watch (what his move allowed) -> try (find a better one) -> solved
// (flip between both versions, then play on from there against the bot).
function openReview(g) {
  $('progress').hidden = true;
  const rv = g.review;
  // The three costliest mistakes first. Any others are offered at the end, so a rough game is not a lecture.
  const cost = m => m.win.best - m.win.played, keep = [...rv.moments].sort((a, b) => cost(b) - cost(a)).slice(0, 3);
  const steps = [...rv.moments.filter(m => keep.includes(m)).map(m => ({ kind: 'moment', m })), ...(rv.good ? [{ kind: 'good' }] : []), { kind: 'plan' }];
  R = { g, rv, steps, i: 0, state: steps.map(freshState), ply: null, extra: rv.moments.filter(m => !keep.includes(m)) };
  P = null; view = 'review'; toStep(0);
}
const freshState = s => ({ stage: s.m?.spot ? 'spot' : 'watch', misses: 0, wrong: 0, clue: 0, text: '', side: 'best' });
function toStep(i) {
  if (i >= R.steps.length) return endReview();
  R.i = i; R.ply = null; R.better = false; if (R.drill) drillGame(i); refresh();
}
function refresh() { renderReview(); reviewBoard(); }

/* A "film" plays a short line on the board. Its moves are also buttons, so he can step through it. */
let reel = 0, film = null;
function sans(fen, moves) { const c = new Chess(fen); return moves.map(u => c.move(split(u)).san); }
const filmRow = (fen, moves) => `<div class="film" id="film"><button data-act="replay" aria-label="Play again">Replay</button>${sans(fen, moves).map((t, k) => `<button data-act="frame" data-id="${k + 1}">${esc(t)}</button>`).join('')}</div>`;
function frame(k) {
  const { fen, moves, brush } = film, c = new Chess(fen), g = R?.g || S.current; let mv, x;
  for (const u of moves.slice(0, k)) { x = c.move(split(u)); mv = u; }
  show(c, { orient: g.color, lastMove: mv ?? film.prev, shapes: mv && k % 2 ? [arrow(mv, brush)] : [] });
  bars(c, g);
  document.querySelectorAll('#film [data-act=frame]').forEach((b, n) => b.classList.toggle('on', n === k - 1));
  return { c, x };
}
async function runFilm(fen, moves, brush, prev, from = 0) {
  const mine = ++reel; film = { fen, moves, brush, prev };
  for (let k = from; k <= moves.length; k++) {
    const { c, x } = frame(k); if (k > from) playSound(c, x);
    await sleep(k ? 1050 : 700);
    if (mine !== reel) return;
  }
}
// The moment's own film. A missed chance has no punishment to show, so only his move plays.
const missedIt = m => /^missed/.test(m.theme);
const badLine = m => (missedIt(m) ? [m.played] : m.bad);

function reviewBoard() {
  const { g, rv } = R, step = R.steps[R.i], st = R.state[R.i];
  reel++;
  if (step?.kind === 'end') { const c = new Chess(); show(c, { orient: g.color }); return bars(c, null); }
  if (!step || step.kind === 'plan') { const c = replay(g.moves); show(c, { orient: g.color, lastMove: g.moves.at(-1) }); return bars(c, g); }
  const at = step.kind === 'good' ? rv.good : step.m, c = new Chess(at.fen), prev = g.moves[at.ply - 1];
  if (step.kind === 'good') return runFilm(at.fen, [at.move], 'good', prev);
  if (st.stage === 'spot') { bars(c, g); return show(c, { orient: g.color, lastMove: prev, shapes: st.wrong > 1 ? [{ orig: at.spot, brush: 'hint' }] : [] }); }
  if (st.stage === 'watch') return runFilm(at.fen, badLine(at), 'bad', prev);
  if (st.stage === 'missed') return runFilm(at.fen, st.tried, 'bad', prev, 1);
  if (st.stage === 'solved') return st.side === 'best' ? runFilm(at.fen, st.line, 'good', prev) : runFilm(at.fen, badLine(at), 'bad', prev);
  bars(c, g);
  show(c, { orient: g.color, mover: g.color, lastMove: prev, onMove: attempt, shapes: st.clue > 1 ? [{ orig: at.best.slice(0, 2), brush: 'hint' }] : [] });
}
// "Which of your pieces is in danger?" He answers by tapping the board.
$('boardWrap').addEventListener('pointerdown', e => {
  const st = view === 'review' && R?.ply == null && R?.state[R.i]; if (!st || st.stage !== 'spot' || st.wrong > 1) return;
  const box = $('boardWrap').getBoundingClientRect(), flip = R.g.color === 'b';
  let x = Math.floor((e.clientX - box.left) / box.width * 8), y = Math.floor((e.clientY - box.top) / box.height * 8);
  if (flip) { x = 7 - x; y = 7 - y; }
  const sq = 'abcdefgh'[x] + (8 - y), m = R.steps[R.i].m, p = new Chess(m.fen).get(sq);
  if (p?.color !== R.g.color) return;                              // only his own pieces count as an answer
  if (sq === m.spot || m.danger.includes(sq)) { st.spotted = true; st.stage = 'watch'; if (S.sound) sound.play('right'); }
  else { st.wrong++; if (S.sound) sound.play('wrong'); }
  refresh();
});
async function attempt(uci) {
  const r = R, i = r.i, st = r.state[i], m = r.steps[i].m, c = new Chess(m.fen), mv = c.move(split(uci));
  playSound(c, mv); show(c, { orient: r.g.color, lastMove: uci });
  $('say').textContent = 'Checking that move';
  let a;
  try { a = await tryMove({ moment: m, uci }, await getCoach()); }
  catch (e) { console.error(e); a = { ok: m.accept.includes(uci), text: '', line: [uci], win: m.win.best }; }
  if (R !== r || r.i !== i || r.ply != null || st.stage !== 'try') return;
  st.text = a.text;
  if (a.ok) { solve(st, uci, a); if (S.sound) sound.play('right'); }
  else { st.misses++; st.stage = 'missed'; st.tried = a.line?.length ? a.line : [uci]; if (S.sound) sound.play('wrong'); }
  refresh();
}
function solve(st, uci, a) {
  scoreCard(R.steps[R.i].m.fen, !st.told && !st.misses && !st.clue);
  Object.assign(st, { stage: 'solved', side: 'best', move: uci, line: a.line?.length ? a.line : [uci], win: a.win, mate: a.mate, points: a.points || 0 });
}
const pct = x => Math.round(x) + '%';
const num = p => Math.floor(p / 2) + 1;
function pointsText(n, mate, good, hangs) {
  if (hangs) return `Hangs your ${hangs}`;
  if (good && mate > 0) return 'Forces checkmate';
  if (!good && mate < 0) return 'Allows checkmate';
  return n > 0 ? `Wins ${n} point${n === 1 ? '' : 's'}` : n < 0 && good ? 'Keeps you in the game' : n < 0 ? `Loses ${-n} point${n === -1 ? '' : 's'}` : 'No points lost';
}
const card = (side, on, label, move, win, note) => `<button class="card ${side}" data-act="side" data-id="${side}" aria-pressed="${on}"><span>${label}</span><b>${esc(move)}</b><i class="meter"><i style="width:${Math.max(2, win)}%"></i></i><span><strong>${pct(win)}</strong> to win</span><span>${note}</span></button>`;

function momentBody(m, st, i, more) {
  const played = san(m.fen, m.played), lab = R.rv.labels.find(l => l.ply === m.ply)?.label || 'mistake';
  const took = R.g.times?.[m.ply];
  const skip = `<button class="btn plain small" data-act="goto" data-id="${i + 1}">Skip</button>`;
  if (st.stage === 'spot') {
    const prev = R.g.moves[m.ply - 1], bot = prev && san(replay(R.g.moves, m.ply - 1).fen(), prev);
    return `<p><span class="tag ${lab}">${LABEL[lab]}</span> <span class="sub">Before your move ${num(m.ply)}</span></p><h1>${st.wrong > 1 ? `It was the one on ${m.spot}` : 'Which piece is in danger?'}</h1>
      <p class="say">${st.wrong > 1 ? 'See what happened to it.' : st.wrong ? 'Not that one. Check what each of the bot\'s pieces can reach.' : `${bot ? `The bot just played ${esc(bot)}. ` : ''}One of your pieces can be taken. Tap it on the board.`}</p>
      ${st.wrong > 1 ? '<button class="btn" data-act="watch">Watch it</button>' : `<div class="row"><button class="btn plain small" data-act="watch">Just show me</button>${skip}</div>`}`;
  }
  if (st.stage === 'watch') {
    // Say what went wrong, but never name the better move yet.
    const tells = missedIt(m) || m.theme === 'promotion' || m.why.includes(san(m.fen, m.best).replace(/[+#]/g, ''));
    return `<div class="two half watching"><div class="col"><p><span class="tag ${lab}">${LABEL[lab]}</span> <span class="sub">Move ${num(m.ply)}${took == null ? '' : `, played in ${took < 1 ? 'under a second' : took + 's'}`}</span>${st.spotted ? ' <span class="tag good">Spotted</span>' : ''}</p><h1>You played ${esc(played)}</h1>
      <div class="swing"><div><span>Your chance to win</span><b><s>${pct(m.win.best)}</s> ${pct(m.win.played)}</b></div><div class="meter"><i id="swing" style="width:${m.win.best}%"></i></div></div>
      ${filmRow(m.fen, badLine(m))}</div><div class="col"><p class="say">${tells ? 'There was a big chance here, and this move let it go.' : esc(m.why)}</p>
      <button class="btn go" data-act="fix">Find a better move</button>${skip}</div></div>`;
  }
  if (st.stage === 'try') return `<p><span class="tag good">${R.drill ? `Position ${i + 1} of ${R.cards.length}` : 'Your turn'}</span> <span class="sub">${R.drill ? `Your game against ${botFor(R.g.elo).name}, ${new Date(R.cards[i].date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : `Move ${num(m.ply)} again`}</span></p><h1>${R.drill ? 'What would you play here?' : 'What would you play instead?'}</h1>
      <p class="say" id="say">${st.clue ? esc(m.hint) : R.drill ? `You are ${long(R.g.color)}. This one got away last time, so find something better.` : `Make a better move than ${esc(played)} on the board.`}</p>
      <div class="row"><button class="btn plain small" data-act="clue">${['Give me a clue', 'Which piece?', 'Show me'][st.clue]}</button>${skip}</div>`;
  if (st.stage === 'missed') return `<p><span class="tag slip">Not that one</span></p><p class="say" id="say">${esc(st.text)}</p>${filmRow(m.fen, st.tried)}
      <button class="btn" data-act="fix">Try again</button><button class="btn plain small" data-act="clue">${['Give me a clue', 'Which piece?', 'Show me'][st.clue]}</button>`;
  const best = st.side === 'best', mv = san(m.fen, st.move);
  return `<div class="two half"><div class="col"><p><span class="tag good">${st.told ? 'Here it is' : st.misses || st.clue ? 'Got it' : 'Got it first try'}</span> <span class="sub">Tap a card to watch it</span></p>
      <div class="cards">${card('bad', !best, 'You played', played, m.win.played, m.theme === 'badTrade' ? 'Bad trade' : pointsText(m.points.played, m.win.playedMate, false, m.hangs))}${card('best', best, st.told ? 'Better move' : 'You found', mv, st.win ?? m.win.best, pointsText(st.points, st.mate, true))}</div>
      ${filmRow(m.fen, best ? st.line : badLine(m))}</div>
      <div class="col"><p class="say">${best && st.move !== m.best && st.text ? esc(st.text) + ' ' : ''}${esc(m.why)}</p><p class="lesson">${esc(m.lesson)}</p>
      <div class="row"><button class="btn" data-act="playon">Play on from ${esc(mv)}</button><button class="btn plain" data-act="goto" data-id="${i + 1}">${more ? 'Next' : 'Done'}</button></div></div></div>`;
}
// Plain facts from this game: what he fixed, what he spotted, how fast the mistakes were, and last game's tip.
function takeaways(g, rv) {
  const out = [], done = R.state.filter((s, k) => R.steps[k].kind === 'moment');
  const fixed = done.filter(s => s.stage === 'solved' && !s.told).length, asked = done.filter((s, k) => R.steps[k].m.spot && (s.spotted || s.wrong)).length;
  if (fixed) out.push(`You fixed ${fixed} of ${done.length} yourself.`);
  if (asked === 1) { if (done.some(s => s.spotted)) out.push('You spotted the piece in danger.'); }
  else if (asked) out.push(`You spotted the piece in danger ${done.filter(s => s.spotted).length} of ${asked} times.`);
  const big = rv.labels.filter(l => /mistake|blunder/.test(l.label) && g.times?.[l.ply] != null), fast = big.filter(l => g.times[l.ply] < 4).length;
  if (fast > 1) out.push(`${fast === big.length ? (fast === 2 ? 'Both' : `All ${fast}`) + ' of your' : `${fast} of your ${big.length}`} big mistakes were played in under 4 seconds.`);
  const prev = gameBefore(g), h = rv.habits;
  const said = h.moves >= 10 && prev && {
    castle: ['castle earlier', h.castled ? `you castled on move ${h.castled}` : 'you did not castle'],
    develop: ['bring pieces out sooner', `${h.out} of your 4 knights and bishops were out by move 10`],
    queenEarly: ['keep the queen home early', h.queen ? `your queen first moved on move ${h.queen}` : 'your queen stayed home'],
    hanging: ['check for loose pieces', `${rv.hung} hung, ${prev.hung} the game before`],
  }[prev.tip];
  if (said) out.push(`Last tip: ${said[0]}. This game: ${said[1]}.`);
  return out;
}
function renderReview() {
  const { g, rv, steps, i } = R, step = steps[i], st = R.state[i], more = i + 1 < steps.length;
  let body = '', whole = true;
  if (R.ply != null) {
    const p = R.ply, lab = rv.labels.find(l => l.ply === p - 1), c = p ? replay(g.moves, p) : null;
    const better = lab?.line?.length && lab.line[0] !== g.moves[p - 1];
    body = `<h1>${p ? `${num(p - 1)}${p % 2 ? '.' : '...'} ${esc(c.history().at(-1))}` : 'Start'}</h1>
      <p>${lab ? `<span class="tag ${lab.label}">${LABEL[lab.label]}</span> ` : p ? 'Bot move. ' : ''}<span class="sub">Your chance to win: ${pct(rv.evals[p])}</span></p>
      ${better ? (R.better ? `<p class="say"><b>${esc(san(replay(g.moves, p - 1).fen(), lab.line[0]))}</b> kept your chance at ${pct(lab.win)}.</p>${filmRow(replay(g.moves, p - 1).fen(), lab.line)}` : '<button class="btn small" data-act="better">Show a better move</button>') : ''}
      <div class="row"><button class="btn plain small" data-act="step" data-id="-1" ${p ? '' : 'disabled'}>Back</button><button class="btn plain small" data-act="step" data-id="1" ${p < g.moves.length ? '' : 'disabled'}>Forward</button></div>
      <button class="btn plain" data-act="goto" data-id="${i}">Back to the review</button>`;
  } else if (step?.kind === 'moment') { whole = false; body = momentBody(step.m, st, i, more); }
  else if (step?.kind === 'good') {
    body = `<p><span class="tag good">Move ${num(rv.good.ply)}</span></p><h1>${esc(san(rv.good.fen, rv.good.move))} was a strong move</h1><p class="say">${esc(rv.good.text)}</p><button class="btn" data-act="goto" data-id="${i + 1}">${more ? 'Next' : 'Done'}</button>`;
  } else if (step?.kind === 'end') { whole = false; body = drillEnd();
  } else if (step?.kind === 'plan') {
    const lines = takeaways(g, rv);
    body = `${rv.strategy ? `${/clean|phase/.test(rv.strategy.id) ? '' : '<p class="sub">Try this next game</p>'}<h1>${esc(rv.strategy.title)}</h1><p class="say">${esc(rv.strategy.text)}</p>` : `<h1>Short game</h1><p class="say">${R.steps.length > 1 ? 'That is the whole review.' : 'No big mistakes to go through.'}</p>`}
      ${lines.length ? `<ul class="facts">${lines.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      ${R.extra.length ? `<button class="btn plain" data-act="more">Fix ${R.extra.length} more mistake${R.extra.length === 1 ? '' : 's'}</button>` : ''}
      <div class="row"><button class="btn" data-act="quick" data-id="${nextFor(g).elo}">Play ${nextFor(g).elo} (${nextFor(g).id})</button><button class="btn plain" data-act="quick" data-id="${g.elo}">Rematch ${g.elo}</button></div>${drillButton()}`;
  }
  const names = steps.map((s, k) => (s.kind === 'moment' ? k + 1 : s.kind === 'good' ? 'Strong' : s.kind === 'end' ? 'Done' : 'Tip'));
  panel(`<div class="steps">${names.map((t, k) => `<button data-act="goto" data-id="${k}" ${k === i && R.ply == null ? 'aria-current="step"' : ''} class="${R.state[k].stage === 'solved' && !R.state[k].told ? 'done' : ''}">${t}</button>`).join('')}</div>
    ${body}${whole ? `<div class="field" style="margin-top:auto">${graph(g, R.ply ?? (step?.kind === 'good' ? rv.good.ply + 1 : g.moves.length))}<p class="sub" style="font-size:15px">Higher means you were winning. Tap the graph to see any move.</p></div>` : ''}
    <div class="foot" ${whole ? 'style="margin-top:0"' : ''}>${whole ? '' : R.drill ? '' : `<button class="link" data-act="whole">See the whole game</button>`}<button class="link" data-act="home">${R.drill ? 'Stop' : 'Leave review'}</button></div>`);
  if (whole) bindGraph(g);
  if ($('swing')) setTimeout(() => { const b = $('swing'); if (b) b.style.width = Math.max(1, step.m.win.played) + '%'; }, 1500);
}

/* ---------- Play on from a fixed mistake (never rated) ---------- */
let P = null;
function startPractice() {
  const m = R.steps[R.i].m, st = R.state[R.i];
  reel++; view = 'practice'; dropPremove();
  P = { start: [...R.g.moves.slice(0, m.ply), st.move], win: null };
  P.moves = [...P.start]; P.c = replay(P.moves); practiceTurn();
}
function practiceTurn() {
  renderPractice(); practiceBoard();
  if (!P.c.isGameOver() && P.c.turn() !== R.g.color) practiceBot();
}
function practiceBoard() {
  show(P.c, { orient: R.g.color, mover: P.c.isGameOver() ? null : R.g.color, lastMove: P.moves.at(-1), onMove: practiceMove });
  bars(P.c, R.g, !P.c.isGameOver() && P.c.turn() !== R.g.color);
}
function practiceMove(uci) {
  if (!P || P.c.turn() !== R.g.color) return;
  const m = P.c.move(split(uci)); P.moves.push(m.lan ?? uci); playSound(P.c, m); practiceTurn();
}
async function practiceBot() {
  const p = P, n = p.moves.length, t0 = performance.now();
  try {
    const { uci } = await pickMove({ fen: p.c.fen(), history: [...p.moves], elo: R.g.elo, style: botFor(R.g.elo).style }, await getEngine());
    await sleep(Math.max(0, 700 + Math.random() * 600 - (performance.now() - t0)));
    if (P !== p || p.moves.length !== n || view !== 'practice') return;
    const m = p.c.move(split(uci)); p.moves.push(m.lan ?? uci); playSound(p.c, m); practiceTurn();
    cg.playPremove();
    if (p.c.isGameOver()) return;
    const at = p.moves.length, w = await chance(p.c.fen(), await getCoach());
    if (P === p && p.moves.length === at && view === 'practice') { p.win = w; const b = $('pwin'); if (b) { b.style.width = w + '%'; $('pnum').textContent = pct(w); } }
  } catch (e) { console.error(e); }
}
function renderPractice() {
  const c = P.c, over = c.isGameOver(), mine = c.turn() === R.g.color, m = R.steps[R.i].m;
  const title = !over ? (mine ? 'Your move' : 'Bot is thinking') : c.isCheckmate() ? (mine ? 'Bot won this one' : 'You won from here') : 'Draw';
  const w = over ? (c.isCheckmate() ? (mine ? 0 : 100) : 50) : P.win ?? R.state[R.i].win ?? m.win.best;
  panel(`<p><span class="tag good">Playing on from move ${num(m.ply)}</span></p><div><h1>${title}</h1><p class="sub">Practice against ${R.g.elo}. Your rating does not change.</p></div>
    <div class="swing"><div><span>Your chance to win</span><b id="pnum">${pct(w)}</b></div><div class="meter"><i id="pwin" style="width:${w}%"></i></div></div>
    <p class="sub">In the real game you had ${pct(m.win.played)} after ${esc(san(m.fen, m.played))}.</p>
    <div class="row"><button class="btn plain small" data-act="undo" ${P.moves.length > P.start.length + 1 ? '' : 'disabled'}>Take back</button><button class="btn plain small" data-act="playon">Start again</button></div>
    <button class="btn" data-act="endpractice">Back to the review</button>`);
}
function browse(g, ply) {
  if (view !== 'review') openReview(g);
  reel++; R.better = false; R.ply = Math.min(g.moves.length, Math.max(0, ply)); renderReview();
  const c = replay(g.moves, R.ply); show(c, { orient: g.color, lastMove: g.moves[R.ply - 1] }); bars(c, g);
}
function endReview() { R = null; goHome(); }
function goHome() {
  reel++; demo = null; R = P = null;
  if (S.current) return resume();
  if (updated) return location.reload();
  view = 'home'; chess = new Chess(); renderHome();
}
function resume() {                                // pick up an unfinished game
  chess = replay(S.current.moves); view = 'game'; armed = 0; if (!chat.text) say('hi', 'calm');
  if (chess.isGameOver()) return finish(...outcome()); renderGame(); boardForGame();
  const g = S.current, n = g.moves.length - 1;
  if (chess.turn() === g.color) return;
  if (g.coach && n >= 0) coachMine(g, replay(g.moves, n).fen(), n); else botTurn();     // the coach looks at his last move again, so the choice is not lost
}

/* ---------- Progress ---------- */
function line(vals, lo, hi) { const n = vals.length - 1 || 1; return vals.map((v, i) => `${(i / n * 100).toFixed(2)},${((hi - v) / (hi - lo) * 100).toFixed(2)}`).join(' '); }
const history = () => { const G = rated(); return G.length ? [G[0].before, ...G.map(g => g.rating)] : []; };
function miniChart() {
  const v = history(), lo = Math.min(...v) - 20, hi = Math.max(...v) + 20;
  return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" style="height:64px;width:100%;overflow:visible" role="img" aria-label="Rating over your games"><polyline points="${line(v, lo, hi)}" fill="none" stroke="#ff7a3d" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
function renderProgress() {
  const el = $('progress'), G = rated(), v = history(), wins = G.filter(g => g.score === 1);
  const lo = Math.floor((Math.min(...v) - 30) / 50) * 50, hi = Math.ceil((Math.max(...v) + 30) / 50) * 50;
  const step = Math.max(50, Math.ceil((hi - lo) / 5 / 50) * 50), ticks = []; for (let t = lo; t <= hi; t += step) ticks.push(t);
  const y = t => (hi - t) / (hi - lo) * 100;
  const counted = G.filter(g => g.counts).slice(-20), errs = counted.map(g => g.counts.blunder + g.counts.mistake), top = Math.max(1, ...errs);
  const themes = {}; G.slice(-15).forEach(g => (g.themes || []).forEach(t => { themes[t] = (themes[t] || 0) + 1; }));
  const list = Object.entries(themes).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const avg = a => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '–');
  el.innerHTML = `<header><div class="wrap"><div class="top"><div class="rating"><small>Your rating</small>${S.player ? Math.round(S.player.r) : '–'}</div><button class="btn small" data-act="close">Back to the board</button></div>
      ${G.length ? `<div class="chart">${ticks.map(t => `<i class="gl" style="top:${y(t)}%"></i><span class="y" style="top:${y(t)}%">${t}</span>`).join('')}<svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Rating after each game"><polyline points="${line(v, lo, hi)}" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg><i class="end" style="left:100%;top:${y(v.at(-1))}%"></i></div><p class="sub" style="margin-left:46px">Rating after each game, ${G.length} so far</p>` : '<p class="say" style="margin-top:20px">Play your first game and your rating line starts here.</p>'}</div></header>
    <div class="body"><div class="wrap">
    ${S.games.length ? `<div class="stats"><div><b>${S.peak || '–'}</b><span>best since placement</span></div><div><b>${wins.length ? Math.max(...wins.map(g => g.elo)) : '–'}</b><span>strongest bot beaten</span></div><div><b>${wins.length}–${G.filter(g => g.score === 0).length}–${G.filter(g => g.score === .5).length}</b><span>won, lost, drawn</span></div><div><b>${avg(errs.slice(-5))}</b><span>mistakes a game, last 5</span></div></div>
      <div class="cols"><div><h2>Mistakes per game</h2>${errs.length ? `<div class="cells" role="img" aria-label="Mistakes in each of the last ${errs.length} games">${errs.map(e => `<i style="height:${e / top * 100}%"></i>`).join('')}</div><p style="color:var(--soft);margin-top:8px">Most recent on the right. Tallest bar is ${top}.</p>` : '<p>Shows up after your first review.</p>'}</div>
      <div><h2>Your most common mistakes</h2>${list.length ? list.map(([t, n]) => `<div class="barrow"><span>${esc(THEMES[t]?.name || t)}</span><i style="width:${n / list[0][1] * 100}%"></i><span>${n}</span></div>`).join('') + `<p style="margin-top:14px">${esc(THEMES[list[0][0]]?.tip || '')}</p>` : '<p>Nothing yet. Big mistakes get counted here by type.</p>'}${S.deck.length ? `<p style="margin:14px 0 10px">Practice: ${pending().length} to work on, ${S.deck.length - pending().length} finished.</p>${drillButton('btn plain small')}` : ''}</div></div>
      <div class="games"><h2>Past games</h2>${S.games.slice(-40).reverse().map(g => `<div class="game"><b>${g.score === 1 ? 'Won' : g.score ? 'Draw' : 'Lost'}</b><span>${g.coach ? 'coach game, ' : ''}against ${g.elo}, as ${long(g.color)}<br><span style="color:var(--soft)">${new Date(g.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${Math.ceil(g.moves.length / 2)} moves</span></span><b class="${g.delta < 0 ? 'dn' : 'up'}">${g.coach ? '' : signed(g.delta)}</b><button class="btn plain small" data-act="old" data-id="${g.id}">Review</button></div>`).join('')}</div>` : ''}
    <div class="backup"><h2 style="margin:0">Backup code</h2><p>Your games are saved only on this device. Copy this code somewhere safe, or paste one here to bring your games back.</p>
      <textarea id="code" aria-label="Backup code" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste a backup code">${S.player ? store.toCode(S) : ''}</textarea>
      <div class="row"><button class="btn plain small" data-act="copy">Copy code</button><button class="btn plain small" data-act="restore">Load this code</button></div><p id="codeMsg" role="status"></p></div>
    <p style="margin-top:36px;color:var(--soft);font-size:14px">Runs on <a href="https://github.com/nmrugg/stockfish.js" style="color:inherit">Stockfish.js</a> and <a href="https://github.com/lichess-org/chessground" style="color:inherit">Chessground</a> (GPL 3), with <a href="https://github.com/jhlywa/chess.js" style="color:inherit">chess.js</a>. Bot ratings are matched to each other, not to chess.com.</p></div></div>`;
  el.hidden = false; el.scrollTop = 0;
}

/* ---------- Buttons ---------- */
let updated = false, armed = 0, startedAt = 0;
const acts = {
  start() { S.player = newPlayer(+$('startElo').value); S.peak = 0; store.save(S); goHome(); },
  pick(id) { S.pick = { ...S.pick, mode: id }; store.save(S); renderHome(); },
  clock(id) { S.pick = { ...S.pick, clock: +id }; store.save(S); renderHome(); },
  color(id) { S.pick = { ...S.pick, color: id }; store.save(S); renderHome(); },
  play: startGame,
  quick(e) { reel++; R = P = null; const keep = S.pick; S.pick = { ...keep, mode: 'exact', elo: +e }; startGame(); S.pick = keep; store.save(S); },
  coach(v) { S.pick = { ...S.pick, coach: !!v }; store.save(S); renderHome(); },
  undomove() { const g = S.current; if (!g?.coach || chess.turn() !== g.color) return; tips = { ...tips, ply: g.moves.length - 2 }; acts.takeback(); },
  takeback() {
    demo = null; reel++; coachRun++; const g = S.current; dropPremove();
    if (tips.mine?.label) retry = { ply: tips.ply, win: tips.mine.win };
    g.moves.length = tips.ply; (g.times ??= []).length = Math.min(g.times.length, tips.ply);
    chess = replay(g.moves); tips = { ply: -1 }; store.save(S); renderGame(); boardForGame();
  },
  keep() { demo = null; reel++; tips.ask = false; renderGame(); boardForGame(); botTurn(); },
  why() { tips.open = true; renderGame(); },
  demo: showDemo, enddemo: endDemo,
  cancel() { if (Date.now() - startedAt < 700) return; S.current = null; store.save(S); goHome(); },
  resign(_, b) {
    const gap = Date.now() - armed; if (gap < 350) return;            // one clumsy double tap must not resign
    if (gap < 3000) { armed = 0; return finish(0, 'Resigned'); }
    armed = Date.now(); b.textContent = 'Tap again to resign'; setTimeout(() => { if (b.isConnected) b.textContent = 'Resign'; }, 3000);
  },
  home: goHome,
  review() { openReview(last.game); },
  recheck() { analysing = null; analyse(last.game); renderResult(false); },
  async old(id, b) {
    const g = S.games.find(x => x.id === +id); b.disabled = true; b.textContent = 'Checking';
    if (S.current) { b.textContent = 'Finish your game first'; return; }
    await analyse(g);
    if (S.current || view === 'review') return;                      // started something else meanwhile
    if (!g.review) { b.textContent = 'Try again'; b.disabled = false; return; }
    if (!$('progress').hidden) { last = { game: g, from: g.before }; openReview(g); }
  },
  goto(id) { toStep(+id); }, step(d) { browse(R.g, R.ply + +d); },
  watch() { R.state[R.i].stage = 'watch'; refresh(); },
  more() {
    const at = R.steps.findIndex(s => s.kind !== 'moment'), add = R.extra.map(m => ({ kind: 'moment', m }));
    R.steps.splice(at, 0, ...add); R.state.splice(at, 0, ...add.map(freshState)); R.extra = []; toStep(at);
  },
  fix() { R.state[R.i].stage = 'try'; refresh(); },
  clue() {
    const st = R.state[R.i], m = R.steps[R.i].m;
    if (++st.clue > 2) { st.told = true; solve(st, m.best, { line: m.line, win: m.win.best, mate: m.win.mate, points: m.points.best }); } else st.stage = 'try';
    refresh();
  },
  side(id) { R.state[R.i].side = id; refresh(); },
  replay() { if (film) runFilm(film.fen, film.moves, film.brush, film.prev); },
  frame(k) { reel++; const { c, x } = frame(+k); playSound(c, x); },
  whole() { browse(R.g, R.steps[R.i].m.ply + 1); },
  better() {
    const p = R.ply, lab = R.rv.labels.find(l => l.ply === p - 1); R.better = true; renderReview();
    runFilm(replay(R.g.moves, p - 1).fen(), lab.line, 'good', R.g.moves[p - 2]);
  },
  playon: startPractice,
  undo() { dropPremove(); do P.moves.pop(); while (P.moves.length > P.start.length + 1 && (P.moves.length % 2 === 0) !== (R.g.color === 'w')); P.c = replay(P.moves); P.win = null; practiceTurn(); },
  endpractice() { P = null; view = 'review'; refresh(); },
  async full(_, b) {
    try {
      slipped = false; wantFull = !isFull();
      if (isFull()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document); else await enterFull();
    } catch { wantFull = false; b.textContent = 'Full screen is not available here'; }
  },
  progress: renderProgress, close() { $('progress').hidden = true; cg.redrawAll(); },
  drill: startDrill, look: renderLook,
  style(id) { const [k, v] = id.split(':'); S.look = { ...S.look, [k]: k === 'fx' ? !!v : v }; store.save(S); renderLook(); if (k === 'fx' && v) fx.burst('e5', true, 'b', 5); },
  poke() {
    if (view !== 'game' || !S.current) return;
    say('poke', 'happy'); if (S.sound) sound.play('pop');
    if ($('chat')) renderGame(); bars(chess, S.current, chess.turn() !== S.current.color); drawClocks();
  },
  sound(_, b) { S.sound = !S.sound; store.save(S); b.textContent = `Sound ${S.sound ? 'on' : 'off'}`; },
  async copy() { const t = $('code'); try { await navigator.clipboard.writeText(t.value); $('codeMsg').textContent = 'Copied.'; } catch { t.focus(); t.select(); $('codeMsg').textContent = 'Selected. Tap Copy in the menu.'; } },
  restore(_, b) {
    if (S.current) { $('codeMsg').textContent = 'Finish your game first, then load the code.'; return; }
    try {
      const d = store.fromCode($('code').value);
      if (S.games.length && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to replace'; $('codeMsg').textContent = `This replaces the ${S.games.length} games here with the ${d.games.length} in the code.`; return; }
      S = d; store.save(S); $('progress').hidden = true; goHome(); }
    catch { $('codeMsg').textContent = 'That code did not work. Check that the whole code was pasted.'; }
  },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) acts[b.dataset.act]?.(b.dataset.id, b); });
document.addEventListener('pointerdown', () => S.sound && sound.unlock(), true);

/* ---------- Start up ---------- */
let enginePromise;
function getEngine() {
  return enginePromise ??= browserEngine().then(e => { engine = e; engineError = ''; e.onDead = () => { enginePromise = null; }; return e; }, e => { engineError = e.message + '.'; enginePromise = null; throw e; });
}
// The review has an engine of its own. The bot's must never see its deeper searches,
// or the bot would play better than its rating. It also gets a head start:
// each position is checked while the player is thinking about the next move.
let coachPromise;
function getCoach() {
  return coachPromise ??= browserEngine().then(e => { e.onDead = () => { coachPromise = null; }; return remembering(e); }, e => { coachPromise = null; throw e; });
}
function headStart(g) {
  getCoach().then(c => {
    const at = new Chess();
    g.moves.forEach((m, i) => { at.move(split(m)); if (i >= g.moves.length - 2 && !at.isGameOver()) c.search({ fen: at.fen(), nodes: FIRST_PASS_NODES }); });
  }).catch(() => {});
}
function boot(kept) {
  if (kept?.S && !store.saving) S = kept.S;       // page was updated while open
  if (document.readyState === 'complete') applyLook(); else { applyLook(); addEventListener('load', applyLook); }
  getEngine().catch(() => { if (view === 'home') renderHome(); });
  if (!S.player) { view = 'setup'; renderSetup(); show(new Chess()); bars(new Chess(), null); return; }
  goHome();
  if (!S.deck.length) { S.games.forEach(addCards); if (S.deck.length) { store.save(S); if (view === 'home') renderHome(); } }   // games reviewed before practice existed
  const g = S.games.at(-1);
  if (g && !g.review && !S.current) {                // closed before the review was ready: show it now
    if (Date.now() - g.date < 6e5) { last = { game: g, from: g.before }; view = 'result'; const c = replay(g.moves); show(c, { orient: g.color, lastMove: g.moves.at(-1) }); bars(c, g); renderResult(false); }
    analyse(g);
  }
}
// On its own site the app is stored on the device, so it opens offline and asks the browser to keep its data.
if (self === top && location.protocol === 'https:' && 'serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  // A new version is ready: switch to it right away on the start screen, otherwise next time he gets there.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { updated = true; if (view === 'home') location.reload(); } });
  navigator.storage?.persist?.().catch(() => {});
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ S }));
hot?.ready ? hot.ready(boot) : boot(hot?.data);
