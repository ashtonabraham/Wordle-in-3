# Wordle in 3 — Chrome extension

Plays the daily Wordle by reading the board. It never looks up the answer:
the only input it gets is the tile colours already on your screen.

## Install

Chrome doesn't let you install an extension from a file by double-clicking it,
so this loads as an unpacked extension (about 20 seconds, one time):

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and pick this `extension/` folder

The icon appears in your toolbar. Pin it if you want it visible.

## Use

1. Open <https://www.nytimes.com/games/wordle/index.html>
2. Click the extension icon
3. Watch

A panel in the bottom-right shows each guess and how many words are still
possible. Because it plays in your own logged-in tab, the result counts
toward your normal stats and streak.

## Performance

Backtested over the last 800 real NYT puzzles, played in date order, each one
knowing only the answers from earlier dates, with the same weighting the
extension uses (`learn`):

| guesses | games |
|---------|-------|
| 2       | 65    |
| 3       | 493   |
| 4       | 218   |
| 5       | 21    |
| 6       | 3     |

Average 3.255, three or fewer 69.8% of the time, worst case 6, nothing unsolved.
Run `node test/backtest.js 800` to reproduce.

## How it picks

Each turn it scores candidate words by how many possibilities it expects to
leave behind -- `sum(bucket^2) / total` across the 243 feedback patterns --
and plays the lowest. Ties go to words that could themselves be the answer.

Nothing is ever excluded from consideration. Words are weighted instead,
calibrated by walking all 1907 past puzzles in order:

| group                | share of answers | pool  | weight |
|----------------------|------------------|-------|--------|
| curated, still unused| 95.9%            | ~486  | 1953   |
| common English       | 1.8%             | 2108  | 8.6    |
| already used         | 1.2%             | 1884  | 6.3    |
| everything else      | 1.1%             | 10377 | 1.0    |

Hard shortlists were tried first and rejected: they lose games like `gunky`,
a real answer that no shortlist contains. Weighting keeps every accepted word
reachable while still betting on the likely ones.

Past answers are down-weighted rather than removed, because NYT began
recycling answers in February 2026 -- about 1.2% of puzzles repeat.

While at least 16 unused curated words still fit the board, the solver judges
by that list alone. Below that threshold the prior stops being trustworthy and
the whole dictionary comes back into play. The threshold was swept: 0 scores
better on average but loses `gunky`.

## The word list

`WORDLE_WORDS` was verified byte-for-byte against the list in NYT's own game
bundle -- 14855 words, zero difference in either direction. No word the board
accepts is outside the solver's reach.

51 slurs sitting in that list are blocked from ever being guessed. Nothing on
the curated answer list is blocked, since refusing to play a real answer would
lose the game.

## Openers

It rotates daily through `slate`, `stare`, `crate`, `snare`, `trace`, seeded by
the date so it is stable within a day. These came from backtesting whole games,
not from the one-ply score, which prefers `raise` -- a word that actually
backtests mid-pack. Across twenty openers the entire spread was 0.135 guesses,
so rotating costs almost nothing.

## Does it improve over time?

Yes, two ways.

**Mechanically.** Every new answer joins the used list, so the pool of unused
curated answers shrinks by one a day -- 486 today. That happens on its own.

**By retuning.** The weights are not constants any more. Each run the solver
recalibrates them from the last 400 puzzles, because NYT's behaviour has
already shifted once and frozen numbers would quietly rot:

| period      | repeats | curated | common | other |
|-------------|---------|---------|--------|-------|
| 2021 - 2024 | 0%      | ~99%    | ~1%    | 0%    |
| 2026-02 on  | 10.5%   | 75%     | 8.4%   | 6.5%  |

Calibrating on all 1907 puzzles gives a repeat weight of 6.3; the last 400 say
10.3. All-time numbers describe a game NYT no longer runs.

One catch, found by measuring rather than assuming: feeding the calibrated
rates in raw plays *worse* -- +0.016 guesses, paired over 800 puzzles, a
difference whose confidence interval excludes zero. Correct probabilities make
the solver hedge toward previously-used words that are still only ~10% likely,
buying insurance it rarely needs. Raising the weights to the power 1.6 bets
harder on the likely group and recovers the loss:

| weighting             | mean  | vs frozen | 95% CI            | unsolved |
|-----------------------|-------|-----------|-------------------|----------|
| frozen all-time       | 3.270 | -         | -                 | 1        |
| calibrated, raw       | 3.286 | +0.016    | [0.001, 0.031]    | 1        |
| calibrated ^1.6 w=200 | 3.260 | -0.010    | [-0.023, 0.003]   | 0        |
| calibrated ^1.6 w=400 | 3.255 | **-0.015**| [-0.029, -0.001]  | **0**    |

The shipped setting is the last row. The gain is small and honestly stated --
0.015 guesses -- but it is real, and it removes the one game the frozen
constants lose. The stronger argument is that it tracks NYT instead of
describing a snapshot.

Run `node test/adaptive.js` and `node test/paired.js` to reproduce.

## Staying current

The bundled used-answer list is a snapshot. On each run the extension fetches
any puzzles that have happened since and caches them. It only ever requests
dates strictly before today -- today's puzzle is the one it is meant to work
out.

## Regenerating the lists

    python3 scripts/history.py data/used.txt     # past answers
    node test/dom.js                             # DOM integration test

## Note on the Rust crate

The Rust crate in the parent directory implements an earlier version of this
strategy -- fixed opener, curated list only, no weighting or used-answer
knowledge. It has not been brought forward, so its `bench` numbers no longer
describe what the extension does. `test/dom.js` and the backtest harness are
what validate the current solver.
