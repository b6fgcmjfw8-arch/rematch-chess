# Rematch chess

A chess trainer: rated games against bots from 300 to 2200, then a review where you replay your mistakes. It runs in the browser, works offline, and keeps its data on your device.

Plain HTML, CSS and JavaScript with no build step. `bot.js` picks the bots' moves, `bots.js` holds their characters, `coach.js` writes the reviews, `rating.js` does the rating maths.

## Licence
GPL-3.0 (see `vendor/LICENSE-GPL3.txt`), because it includes [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19 and [Chessground](https://github.com/lichess-org/chessground). [chess.js](https://github.com/jhlywa/chess.js) is BSD-2-Clause. The optional Modern pieces are Staunty by sadsnake1, CC BY-NC-SA 4.0.
