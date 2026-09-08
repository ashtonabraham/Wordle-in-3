# Wordle in 3

A Chrome extension that plays the daily Wordle by reading the board. It never
looks up the answer — the only input it gets is the tile colours on screen.

Backtested over the last 800 real NYT puzzles, played in date order with only
prior knowledge: **3.26 guesses on average, nothing unsolved.** It finishes in
three or fewer about 64% of the time.

## Install

    chrome://extensions → Developer mode → Load unpacked → select extension/

Open Wordle, click the toolbar icon, watch. See `extension/README.md` for how
it chooses, and what was measured to decide that.

## Layout

    extension/     the Chrome extension (this is the product)
    data/          word lists and the full history of past answers
    scripts/       history.py — refresh past answers from NYT
    test/          dom.js, backtest.js, adaptive.js, paired.js
    src/           Rust — the original solver, kept for reference only

## Tests

    node test/dom.js        # drives content.js against a simulated Wordle DOM
    node test/backtest.js   # replays real puzzles in date order
    node test/paired.js     # compares weighting schemes, paired with CIs

## Note

`src/` is the first version of this solver, in Rust. It predates the fallback
word lists, the weighting and the past-answer knowledge, so its benchmarks no
longer describe the extension. The Node harnesses in `test/` are what validate
the current code.
