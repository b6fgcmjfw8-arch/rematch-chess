// Small synthesised sounds, so there are no audio files to load.
let ctx;
export function unlock() { try { ctx ??= new (self.AudioContext || self.webkitAudioContext)(); if (ctx.state !== 'running') ctx.resume(); } catch {} }
function knock(at, freq, vol) {           // a short wooden tap
  const n = ctx.sampleRate * .06, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / n * 9);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = buf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 2.2; g.gain.value = vol;
  s.connect(f).connect(g).connect(ctx.destination); s.start(ctx.currentTime + at);
}
function tone(at, freq, len, vol = .12) {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
  o.type = 'triangle'; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + len);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len);
}
const sounds = {
  castle: () => { knock(0, 800, 1); knock(.13, 950, 1.1); }, promote: () => [523, 659, 988].forEach((f, i) => tone(i * .07, f, .25)),
  bigcapture: () => { knock(0, 1300, 1.6); knock(.04, 500, 1.5); knock(.1, 300, 1.2); }, mate: () => { knock(.62, 300, 2); knock(.68, 180, 1.8); }, pop: () => tone(0, 880, .07, .05),
  tick: () => knock(0, 2200, .7),
  move: () => knock(0, 900, 1.1), capture: () => { knock(0, 1500, 1.3); knock(.05, 700, 1); },
  check: () => { knock(0, 900, 1); tone(.03, 740, .18); }, right: () => { tone(0, 660, .14); tone(.1, 880, .22); }, wrong: () => tone(0, 220, .22),
  win: () => [523, 659, 784].forEach((f, i) => tone(i * .11, f, .3)), loss: () => [392, 330].forEach((f, i) => tone(i * .16, f, .32)), draw: () => tone(0, 440, .3),
};
export function play(name) { if (ctx?.state === 'running') try { sounds[name]?.(); } catch {} }
