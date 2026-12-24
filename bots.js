// The bots he plays: names, faces, playing styles and what they say.
// A bot covers a band of ratings, so the exact Elo still sets how strong it plays.
// `style` is read by bot.js. Lines only ever talk about what already happened, so they never give a hint.
export const BOTS = [
  { from: 0, name: 'Pip', style: 'pawns', about: 'Pushes pawns at everything', head: 'round', color: '#ffd34d', eyes: 'big', top: 'sprout',
    hi: ['Pawns first. Always pawns first.', 'I counted my pawns. All eight are ready.'], takes: ['Mine now. Pawns, celebrate.', 'I took a big one.'],
    loses: ['Hey. I was using that.', 'Fine. I still have pawns.'], check: ['Check. I think. Yes, check.'], checked: ['My king does not like that.'], castle: ['Nice little house you built.'],
    win: ['Wait, I won? I won.', 'The pawns did it.'], lose: ['Too many of my pieces went missing.', 'My pawns want a rematch.'], draw: ['Nobody won, so I am calling it a tie. Because it is.'], poke: ['Do you like pawns? I like pawns.', 'One day this pawn will be a queen.'] },
  { from: 450, name: 'Moss', style: 'solid', about: 'Slow, careful, hides the king', head: 'square', color: '#7fcf8f', eyes: 'sleepy', top: 'none',
    hi: ['No rush. I brought snacks.', 'I plan to castle and see what happens.'], takes: ['I will just put this over here.', 'Slow and steady takes the piece.'],
    loses: ['Hm. That was load-bearing.', 'I did not enjoy that.'], check: ['Check. Take your time, I do.'], checked: ['Rude. I was comfortable.'], castle: ['Castling. Finally, someone sensible.'],
    win: ['Patience wins again.', 'That took a while. I liked it.'], lose: ['You broke through my wall.', 'I should have built a bigger wall.'], draw: ['A quiet draw. My favourite.'], poke: ['Shh. I am thinking slowly.', 'Walls are underrated.'] },
  { from: 600, name: 'Dash', style: 'attack', about: 'Goes straight for your king', head: 'hex', color: '#ff7a3d', eyes: 'sharp', top: 'bolt',
    hi: ['Three, two, one, attack.', 'I hope your king can run.'], takes: ['Too slow. Got it.', 'Snap. Next.'],
    loses: ['Whatever, I have more.', 'That was a decoy. Probably.'], check: ['Check. Run.', 'Knock knock. Check.'], checked: ['Bold. I respect it.'], castle: ['Hiding already?'],
    win: ['Fastest wins. That is me.', 'Your king needed better shoes.'], lose: ['You actually kept up with me.', 'I ran straight into that one.'], draw: ['A draw? I do not do draws.'], poke: ['Less poking, more moving.', 'I can wait. No I cannot.'] },
  { from: 750, name: 'Vex', style: 'knights', about: 'Loves knights and sneaky jumps', head: 'round', color: '#c792ff', eyes: 'sly', top: 'horns',
    hi: ['Watch the knights. Or do not.', 'Every square is a trap if you believe.'], takes: ['Thank you for the gift.', 'And that one jumps into my pocket.'],
    loses: ['Interesting. I will remember that.', 'You saw that one. Annoying.'], check: ['Check. Did it sneak up on you?'], checked: ['Oh, you are being tricky too.'], castle: ['A corner. How cosy.'],
    win: ['All according to plan. Mostly.', 'You fell for at least one of them.'], lose: ['Out-tricked. Well played.', 'I am going to need new tricks.'], draw: ['Neither of us fell for it.'], poke: ['Is my knight looking at you? Yes.', 'I would tell you my plan, but no.'] },
  { from: 900, name: 'Brick', style: 'trades', about: 'Trades everything, wins endings', head: 'square', color: '#ff8f86', eyes: 'flat', top: 'cap',
    hi: ['You take one, I take one. Fair.', 'Let us clear this board.'], takes: ['Trade accepted.', 'One less thing to dust.'],
    loses: ['Put it on my tab.', 'I will get one back.'], check: ['Check. Nothing personal.'], checked: ['I felt that one.'], castle: ['Solid. Brick approves.'],
    win: ['Simple chess. Simple win.', 'Last one standing. Me.'], lose: ['You traded better than me.', 'Knocked down brick by brick.'], draw: ['Even trade, even game.'], poke: ['I am not moving. Your turn is.', 'Want to swap queens? Just asking.'] },
  { from: 1050, name: 'Nova', style: 'centre', about: 'Grabs the centre, fights fast', head: 'hex', color: '#5fd3ff', eyes: 'big', top: 'antenna',
    hi: ['Whoever owns the middle owns the game.', 'Systems ready. Centre first.'], takes: ['Direct hit.', 'Target removed.'],
    loses: ['Damage taken. Still flying.', 'Okay, that one hurt.'], check: ['Check. Incoming.'], checked: ['Shields up.'], castle: ['Good launch position.'],
    win: ['Mission complete.', 'The centre was mine the whole way.'], lose: ['You shot me down. Nice flying.', 'Recalculating everything.'], draw: ['Same orbit. Draw.'], poke: ['Beep. That was a joke. I do not beep.', 'Look at the middle of the board.'] },
  { from: 1250, name: 'Grit', style: 'solid', about: 'Defends for ever, never panics', head: 'square', color: '#b8c4d9', eyes: 'sharp', top: 'band',
    hi: ['You will have to earn this.', 'I have never resigned. Not starting today.'], takes: ['Earned that.', 'You left it, I lifted it.'],
    loses: ['I have been down before.', 'Keep going. I will.'], check: ['Check. Deal with it.'], checked: ['Is that all?'], castle: ['Smart. You will need it.'],
    win: ['Ground you down.', 'Tough game. Good one.'], lose: ['You earned every bit of that.', 'Respect. Run it back.'], draw: ['Neither of us blinked.'], poke: ['Focus.', 'I like you. Do not tell anyone.'] },
  { from: 1450, name: 'Cipher', style: 'centre', about: 'Quiet plans, few mistakes', head: 'round', color: '#66e0c2', eyes: 'visor', top: 'antenna',
    hi: ['I have read your moves. All of them.', 'Pattern found: you like to win. So do I.'], takes: ['Predicted.', 'As calculated.'],
    loses: ['That was not in my notes.', 'Updating my opinion of you.'], check: ['Check. You saw it coming, right?'], checked: ['Noted.'], castle: ['Expected on that move, more or less.'],
    win: ['Pattern complete.', 'You were close. I counted.'], lose: ['I did not predict this ending.', 'You are harder to read now.'], draw: ['Perfectly balanced.'], poke: ['Are you testing me?', 'Encrypted. Try again.'] },
  { from: 1700, name: 'Onyx', style: 'attack', about: 'Strong, sharp, no mercy', head: 'hex', color: '#8f8cff', eyes: 'sly', top: 'horns',
    hi: ['Not many people pick me.', 'Bring your best ten moves.'], takes: ['You will miss that one.', 'Expected more resistance.'],
    loses: ['Finally, a real opponent.', 'Good. Again.'], check: ['Check.'], checked: ['Careful. I bite back.'], castle: ['That wall will not hold.'],
    win: ['As it should be.', 'Come back stronger.'], lose: ['Remember this game. I will.', 'You beat me. Say it out loud.'], draw: ['A draw with me counts for something.'], poke: ['Yes?', 'Brave.'] },
  { from: 1950, name: 'Zero', style: 'none', about: 'Almost never slips', head: 'round', color: '#ffffff', eyes: 'visor', top: 'none',
    hi: ['Hello. This will be difficult.', 'Zero mistakes is the goal.'], takes: ['Taken.', 'One fewer.'],
    loses: ['Unlikely. Yet here we are.', 'Recorded.'], check: ['Check.'], checked: ['Acknowledged.'], castle: ['Correct.'],
    win: ['The result was likely.', 'Good attempt. Truly.'], lose: ['I have no line for this.', 'Remarkable.'], draw: ['Closer than expected.'], poke: ['I felt nothing.', 'Zero comment.'] },
];
export const botFor = elo => BOTS.findLast ? BOTS.findLast(b => elo >= b.from) : [...BOTS].reverse().find(b => elo >= b.from);
export function line(bot, event, avoid) {
  const list = bot[event] || []; const fresh = list.filter(t => t !== avoid);
  return (fresh.length ? fresh : list)[Math.floor(Math.random() * (fresh.length || list.length))] || '';
}

// Faces are drawn from a few shapes. mood: 'calm' | 'happy' | 'ouch' | 'think'
export function face(bot, mood = 'calm') {
  const ink = '#1b1f3b', c = bot.color;
  const head = { round: `<circle cx="32" cy="35" r="24" fill="${c}"/>`, square: `<rect x="9" y="13" width="46" height="45" rx="11" fill="${c}"/>`, hex: `<path d="M32 9 55 22v26L32 61 9 48V22z" fill="${c}" stroke="${c}" stroke-width="4" stroke-linejoin="round"/>` }[bot.head];
  const top = { sprout: `<path d="M32 13V5M32 7c5-6 10-4 11-3-1 5-6 6-11 3z" stroke="#3fa35b" stroke-width="3" fill="#3fa35b"/>`, bolt: `<path d="M37 5 25 18h7l-4 9 13-14h-8z" fill="#fff"/>`, horns: `<path d="M13 21 8 6l13 8M51 21l5-15-13 8" fill="${c}"/>`,
    cap: `<path d="M9 24c0-12 9-16 23-16s23 4 23 16z" fill="${ink}"/><path d="M44 24h17" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`, antenna: `<path d="M32 12V4" stroke="${c}" stroke-width="4"/><circle cx="32" cy="4" r="4" fill="${c}"/>`, band: `<path d="M9 21h46v8H9z" fill="#d8442f"/>`, none: '' }[bot.top];
  const y = /cap|band|bolt/.test(bot.top) ? 38 : 33;
  const dots = (rx, ry) => `<ellipse cx="23" cy="${y}" rx="${rx}" ry="${ry}" fill="${ink}"/><ellipse cx="41" cy="${y}" rx="${rx}" ry="${ry}" fill="${ink}"/>`;
  const lids = d => `<path d="${d}" stroke="${ink}" stroke-width="4" stroke-linecap="round" fill="none"/>`;
  const eyes = mood === 'ouch' ? lids(`M18 ${y - 4}l8 4-8 4M46 ${y - 4}l-8 4 8 4`) : mood === 'happy' && bot.eyes !== 'visor' ? lids(`M18 ${y + 2}c2-6 8-6 10 0M36 ${y + 2}c2-6 8-6 10 0`)
    : { big: `<circle cx="23" cy="${y}" r="7" fill="#fff"/><circle cx="41" cy="${y}" r="7" fill="#fff"/><circle cx="${mood === 'think' ? 25 : 24}" cy="${mood === 'think' ? y - 3 : y}" r="3.6" fill="${ink}"/><circle cx="${mood === 'think' ? 43 : 42}" cy="${mood === 'think' ? y - 3 : y}" r="3.6" fill="${ink}"/>`,
      sleepy: `${dots(4.5, 3)}${lids(`M17 ${y - 4}h12M35 ${y - 4}h12`)}`, sharp: `${dots(4, 4.5)}${lids(`M16 ${y - 9}l11 4M48 ${y - 9}l-11 4`)}`, sly: `${dots(5.5, 3)}${lids(`M17 ${y - 6}l11 2M47 ${y - 6}l-11 2`)}`, flat: dots(4, 4),
      visor: `<rect x="14" y="${y - 6}" width="36" height="12" rx="6" fill="${ink}"/><circle cx="${mood === 'think' ? 40 : 26}" cy="${y}" r="3.4" fill="${mood === 'ouch' ? '#ff5a4f' : '#66e0c2'}"/>` }[bot.eyes];
  const m = y + 14, mouth = { calm: `M25 ${m}h14`, happy: `M23 ${m - 2}c4 8 14 8 18 0z`, ouch: `M25 ${m + 3}c3-6 11-6 14 0`, think: `M27 ${m}h7` }[mood];
  return `<svg class="face" viewBox="0 0 64 64" role="img" aria-label="${bot.name}">${/cap|band|bolt/.test(bot.top) ? head + top : top + head}${eyes}<path d="${mouth}" stroke="${ink}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="${mood === 'happy' ? ink : 'none'}"/></svg>`;
}
