// UCI wrapper around Stockfish. Same Engine class in the browser and in Node:
// only the transport (send a line / receive a line) differs.
//
//   const e = await browserEngine();
//   const r = await e.search({ fen, nodes: 20000, multipv: 5 });
//   r.best -> 'e2e4'
//   r.lines -> [{ move, cp, mate, depth, pv: ['e2e4', ...] }]   best first
// cp and mate are from the point of view of the side to move in `fen`.
// Searches are queued, so callers never need to coordinate.
export class Engine {
  constructor(send, close = () => {}) {
    this.send = send; this.close = close;
    this.tail = Promise.resolve(); this.job = null; this.opts = {};
  }
  // The worker crashed or stopped answering: fail whatever is waiting, so nobody waits for ever.
  fail(why) {
    if (this.dead) return; this.dead = true; clearTimeout(this.timer);
    const j = this.job; this.job = null; j?.fail(new Error(why)); try { this.close(); } catch {} this.onDead?.();
  }
  receive(line) {
    if (this.waitFor && line.startsWith(this.waitFor.token)) { const w = this.waitFor; this.waitFor = null; w.done(); return; }
    const j = this.job; if (!j) return;
    if (line.startsWith('info ') && line.includes(' pv ') && !line.includes('bound')) {
      const num = k => { const m = line.match(new RegExp(` ${k} (-?\\d+)`)); return m ? +m[1] : null; };
      const pv = line.slice(line.indexOf(' pv ') + 4).trim().split(' ');
      j.lines[(num('multipv') || 1) - 1] = { move: pv[0], cp: num('cp'), mate: num('mate'), depth: num('depth'), pv };
    } else if (line.startsWith('bestmove')) {
      this.job = null; clearTimeout(this.timer);
      const best = line.split(' ')[1];
      j.done({ best: best === '(none)' ? null : best, lines: j.lines.filter(Boolean), stopped: j.stopped });
    }
  }
  wait(cmd, token) { return new Promise(done => { this.waitFor = { token, done }; this.send(cmd); }); }
  async init() { await this.wait('uci', 'uciok'); this.set('Hash', 16); await this.wait('isready', 'readyok'); return this; }
  set(name, value) { if (this.opts[name] !== value) { this.opts[name] = value; this.send(`setoption name ${name} value ${value}`); } }
  // options: extra UCI options for this search, e.g. {UCI_LimitStrength:true, UCI_Elo:1320}
  search({ fen, moves, nodes, depth, movetime, multipv = 1, searchmoves, options = {} }) {
    const run = () => new Promise((done, fail) => {
      if (this.dead) return fail(new Error('The chess engine stopped'));
      this.set('MultiPV', multipv);
      for (const [k, v] of Object.entries({ UCI_LimitStrength: false, ...options })) this.set(k, v);
      this.job = { lines: [], done, fail, stopped: false };
      this.timer = setTimeout(() => this.fail('The chess engine stopped answering'), 25000);
      this.send(`position fen ${fen}${moves?.length ? ' moves ' + moves.join(' ') : ''}`);
      this.send('go' + (nodes ? ` nodes ${nodes}` : '') + (depth ? ` depth ${depth}` : '') + (movetime ? ` movetime ${movetime}` : '')
        + (searchmoves?.length ? ` searchmoves ${searchmoves.join(' ')}` : ''));
    });
    const p = this.tail.then(run); this.tail = p.catch(() => {}); return p;
  }
  stop() { if (this.job) { this.job.stopped = true; this.send('stop'); } }
}

export function browserEngine({ timeout = 30000 } = {}) {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL('engine-worker.js', import.meta.url).href + '#sf.wasm');
    const e = new Engine(l => w.postMessage(l), () => w.terminate());
    const t = setTimeout(() => { w.terminate(); fail(new Error('The chess engine took too long to start')); }, timeout);
    w.onmessage = m => { if (typeof m.data === 'string') m.data.split('\n').forEach(l => e.receive(l)); };
    w.onerror = x => { clearTimeout(t); e.fail('The chess engine stopped'); fail(new Error('The chess engine could not start: ' + (x.message || 'worker error'))); };
    e.init().then(() => { clearTimeout(t); ok(e); });
  });
}

// Remembers results, so positions checked while the player was thinking
// do not have to be checked again when the review runs.
export function remembering(engine) {
  const seen = new Map();
  return {
    search(q) {
      const k = JSON.stringify([q.fen, q.nodes, q.multipv || 1, q.searchmoves || 0]);
      if (!seen.has(k)) { const p = engine.search(q); seen.set(k, p); p.catch(() => seen.delete(k)); }
      return seen.get(k);
    },
    forget() { seen.clear(); },
  };
}
