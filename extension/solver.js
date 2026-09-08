/*
 * The guesser. A port of the Rust solver, kept deliberately literal so the two
 * stay comparable -- same scoring, same tie-breaking, same opener.
 *
 * It never sees the answer. It only ever narrows a candidate list using the
 * colours the board has already shown.
 */
(() => {
  const ALL = globalThis.WORDLE_WORDS;        // everything the board accepts
  const CURATED = globalThis.WORDLE_CURATED;  // the classic answer list
  const COMMON = globalThis.WORDLE_COMMON;    // curated + common English words
  const USED = globalThis.WORDLE_USED || [];  // answers NYT has already used
  const BLOCKED = globalThis.WORDLE_BLOCKED || [];  // never type these
  const N = ALL.length;

  /*
   * Opening guesses, rotated by date so it does not play the same word daily.
   *
   * Chosen by backtesting whole games against the last 200 real puzzles, not
   * by the one-ply score -- greedy ranking picks `raise`, which actually
   * backtests mid-pack (3.34 vs 3.25). Across twenty candidates the entire
   * spread was 0.135 guesses with no failures, so rotating costs almost
   * nothing. Regenerate with the opener sweep if the lists change.
   */
  const OPENERS = ["slate", "stare", "crate", "snare", "trace"];
  const OPENER = OPENERS[0];
  const N_PATTERNS = 243;
  const CORRECT = 242;

  // Flat letter codes, 5 per word, so scoring touches no strings.
  const LETTERS = new Uint8Array(N * 5);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < 5; j++) LETTERS[i * 5 + j] = ALL[i].charCodeAt(j) - 97;

  function indexOf(w) {
    let lo = 0, hi = N - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ALL[mid] === w) return mid;
      if (ALL[mid] < w) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  }

  /* Which words are on the curated list, and their indices, precomputed. */
  function markList(list) {
    const mask = new Uint8Array(N), idx = [];
    for (const w of list) {
      const i = indexOf(w);
      if (i >= 0) { mask[i] = 1; idx.push(i); }
    }
    return { mask, idx };
  }
  const CUR = markList(CURATED);
  const COM = markList(COMMON);
  const USE = markList(USED);
  /* Slurs that sit in NYT's accepted-guess list. They are never answers, so
   * refusing to play them costs nothing -- and the extension types into a
   * real browser, where a scoring function is no excuse. */
  const BLK = markList(BLOCKED);
  const allowedGuess = (i) => !BLK.mask[i];
  const IS_CURATED = CUR.mask, CURATED_IDX = CUR.idx;

  /* Curated words NYT has not used yet -- where 96% of answers come from,
   * and only ~486 words rather than 2315. This is the pool that matters. */
  const FRESH_IDX = CUR.idx.filter((i) => !USE.mask[i] && !BLK.mask[i]);
  const IS_FRESH = new Uint8Array(N);
  for (const i of FRESH_IDX) IS_FRESH[i] = 1;

  /*
   * How likely each word is to be the answer, relative to an obscure one.
   *
   * Calibrated by walking all 1907 past puzzles in order and asking, for each,
   * which group its answer came from -- then dividing by how many words each
   * group holds:
   *
   *   fresh curated  95.9% of answers over   486 words -> 1953
   *   fresh common    1.8% over 2108 words   ->    8.6
   *   already used    1.2% over 1884 words   ->    6.3
   *   fresh other     1.1% over 10377 words  ->    1.0
   *
   * Used words are weighted down, never removed. NYT began recycling answers
   * in February 2026, so a repeat is uncommon but perfectly possible, and a
   * solver that has ruled the answer out cannot recover.
   *
   * Nothing is ever excluded, for the same reason: `gunky` is a real answer
   * that no shortlist contains.
   */
  const [W_FRESH, W_COMMON, W_USED, W_OTHER] =
    globalThis.WORDLE_WEIGHTS || [1953, 8.6, 6.3, 1];
  const WEIGHT = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    WEIGHT[i] = USE.mask[i] ? W_USED
      : CUR.mask[i] ? W_FRESH
      : COM.mask[i] ? W_COMMON
      : W_OTHER;
  }

  const ALL_IDX = Array.from({ length: N }, (_, i) => i);

  /*
   * What the solver may play in the fallback.
   *
   * Every candidate stays reachable -- nothing is ever ruled out -- but probes
   * are drawn from recognisable words. Scoring over the whole dictionary is
   * free to suggest `chawl` or `tombo`, which to anyone watching looks like
   * the thing has broken, and it measures no better.
   */
  function probePool(candidates) {
    const seen = new Uint8Array(N), pool = [];
    for (const i of COM.idx) if (allowedGuess(i)) { seen[i] = 1; pool.push(i); }
    for (const i of candidates)
      if (!seen[i] && allowedGuess(i)) { seen[i] = 1; pool.push(i); }
    return pool.sort((a, b) => a - b);
  }

  /*
   * Recalibrate the weights from what NYT has actually been doing lately.
   *
   * The constants above describe all 1907 puzzles, and that average is now
   * misleading: NYT ran four years with zero repeats, then began recycling in
   * February 2026. Over the last 200 puzzles 10.5% were repeats and only 75%
   * came from the curated list, against 1.2% and 96% all-time.
   *
   * So rather than trust frozen constants, derive the weights from a recent
   * window each time the history grows. Counts are smoothed so a group that
   * happens not to appear in the window keeps a small weight instead of
   * dropping to zero and becoming unreachable.
   */
  function calibrate(history, windowSize) {
    const n = history.length;
    const start = Math.max(0, n - windowSize);
    const seen = new Set(history.slice(0, start));

    const counts = { used: 0, curated: 0, common: 0, other: 0 };
    for (let i = start; i < n; i++) {
      const w = history[i], gi = indexOf(w);
      if (seen.has(w)) counts.used++;
      else if (gi >= 0 && CUR.mask[gi]) counts.curated++;
      else if (gi >= 0 && COM.mask[gi]) counts.common++;
      else counts.other++;
      seen.add(w);
    }

    // Pool sizes as they stand now, which is what the rates divide into.
    let usedSize = 0, curatedSize = 0, commonSize = 0, otherSize = 0;
    for (let i = 0; i < N; i++) {
      if (BLK.mask[i]) continue;
      if (seen.has(ALL[i])) usedSize++;
      else if (CUR.mask[i]) curatedSize++;
      else if (COM.mask[i]) commonSize++;
      else otherSize++;
    }

    const SMOOTH = 0.5;
    const rate = (c, size) => (size > 0 ? (c + SMOOTH) / size : 0);
    const r = {
      used: rate(counts.used, usedSize),
      curated: rate(counts.curated, curatedSize),
      common: rate(counts.common, commonSize),
      other: rate(counts.other, otherSize),
    };
    const base = Math.min(...Object.values(r).filter((x) => x > 0));
    return {
      used: r.used / base, curated: r.curated / base,
      common: r.common / base, other: r.other / base,
      counts, window: n - start,
    };
  }

  /*
   * Take in the full chronological history: rule out what has been used and
   * retune the weights from recent behaviour. This is what makes the solver
   * sharper each day rather than merely one word smaller.
   */
  const LEARN_WINDOW = 400;
  /*
   * Sharpening exponent on the calibrated weights.
   *
   * Calibrated rates are the honest description of what NYT does, but feeding
   * them in raw plays measurably worse (+0.026 guesses, paired over 500 real
   * puzzles) -- the solver hedges toward previously-used words that are still
   * only ~10% likely, and pays for insurance it rarely needs. Sharpening bets
   * harder on the likely group. At 1.6 it matches the hand-tuned constants on
   * average and finishes games those constants lose.
   */
  const LEARN_SHARPEN = 1.6;

  function learn(history, windowSize = LEARN_WINDOW, sharpen = LEARN_SHARPEN) {
    const w = calibrate(history, windowSize);
    const p = (x) => Math.pow(x, sharpen);
    setUsed(history, {
      used: p(w.used), curated: p(w.curated), common: p(w.common), other: p(w.other),
    });
    return w;
  }

  /* Replace the used-answer set at runtime, so the extension can top up the
   * bundled snapshot with puzzles that have happened since. */
  function setUsed(words, weights) {
    USE.mask.fill(0);
    FRESH_IDX.length = 0;
    IS_FRESH.fill(0);
    for (const w of words) { const i = indexOf(w); if (i >= 0) USE.mask[i] = 1; }
    for (const i of CUR.idx)
      if (!USE.mask[i] && !BLK.mask[i]) { FRESH_IDX.push(i); IS_FRESH[i] = 1; }
    const w = weights || { used: W_USED, curated: W_FRESH, common: W_COMMON, other: W_OTHER };
    for (let i = 0; i < N; i++) {
      WEIGHT[i] = USE.mask[i] ? w.used
        : CUR.mask[i] ? w.curated
        : COM.mask[i] ? w.common
        : w.other;
    }
  }

  const unclaimed = new Uint8Array(26);
  const buckets = new Float64Array(N_PATTERNS);

  /*
   * Wordle's scoring rule, as a base-3 integer (trit i = position i,
   * 0 gray / 1 yellow / 2 green).
   *
   * Two passes, because a duplicate letter only earns a yellow if the answer
   * still has an unmatched copy: greens claim their letter first, then each
   * remaining guess letter takes whatever is left over.
   */
  function pattern(gi, ai) {
    const g = gi * 5, a = ai * 5;
    unclaimed.fill(0);
    const marks = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5; i++) {
      if (LETTERS[g + i] === LETTERS[a + i]) marks[i] = 2;
      else unclaimed[LETTERS[a + i]]++;
    }
    for (let i = 0; i < 5; i++) {
      if (marks[i] === 0) {
        const c = LETTERS[g + i];
        if (unclaimed[c] > 0) { marks[i] = 1; unclaimed[c]--; }
      }
    }
    return marks[0] + 3 * marks[1] + 9 * marks[2] + 27 * marks[3] + 81 * marks[4];
  }

  function parsePattern(s) {
    if (s.length !== 5) return null;
    let p = 0;
    for (let i = 4; i >= 0; i--) {
      const m = { g: 2, y: 1, x: 0 }[s[i]];
      if (m === undefined) return null;
      p = p * 3 + m;
    }
    return p;
  }

  const allCandidates = () => Array.from({ length: N }, (_, i) => i);
  const filter = (candidates, gi, observed) =>
    candidates.filter((ai) => pattern(gi, ai) === observed);

  /*
   * Expected candidates remaining after playing `gi`.
   *
   * Each feedback pattern splits the field into a bucket; landing in a bucket
   * of size n happens with probability n/total and leaves n candidates, so the
   * expectation is sum(n^2)/total. Lower is better.
   */
  function expectedRemaining(gi, candidates, totalWeight) {
    buckets.fill(0);
    for (let k = 0; k < candidates.length; k++) {
      const a = candidates[k];
      buckets[pattern(gi, a)] += WEIGHT[a];
    }
    let sum = 0;
    for (let p = 0; p < N_PATTERNS; p++) {
      const n = buckets[p];
      if (n) sum += n * n;
    }
    return sum / totalWeight;
  }

  /*
   * The guess to play next. Ties break toward words that could themselves be
   * the answer: two guesses that narrow the field equally are not equal if one
   * of them might just win outright.
   */
  const likeliest = (candidates) => {
    const ok = candidates.filter(allowedGuess);
    return (ok.length ? ok : candidates).reduce((a, b) => (WEIGHT[b] > WEIGHT[a] ? b : a));
  };

  function bestGuess(candidates, guessPool) {
    if (candidates.length === 0) return indexOf("raise");
    // One candidate: play it. Two: no guess both separates them and can win,
    // so take the likelier of the pair rather than burning a turn.
    if (effectiveCount(candidates) <= 2) return likeliest(candidates);

    let totalWeight = 0;
    const chance = new Float64Array(N);
    for (const a of candidates) { totalWeight += WEIGHT[a]; chance[a] = WEIGHT[a]; }

    /* Ties break toward the guess most likely to be the answer outright: two
     * guesses that narrow the field equally are not equal if one of them can
     * just win. */
    let best = -1, bestScore = Infinity, bestChance = -1;
    for (const gi of guessPool) {
      const score = expectedRemaining(gi, candidates, totalWeight);
      if (score < bestScore || (score === bestScore && chance[gi] > bestChance)) {
        best = gi; bestScore = score; bestChance = chance[gi];
      }
    }
    return best;
  }

  /*
   * Opening guesses, best first.
   *
   * The opener is not fixed any more. As NYT uses words up the pool of fresh
   * answers shrinks -- it is down to ~486 -- so the best opening word drifts,
   * and recomputing it beats the hardcoded `crate`.
   *
   * Everything within `margin` of the best score is close enough to be worth
   * playing, which gives a handful of genuinely good openers to rotate
   * through rather than opening the same way every day.
   */
  function openerOptions(
    topK = globalThis.WORDLE_OPENER_TOPK !== undefined ? globalThis.WORDLE_OPENER_TOPK : 6,
    margin = globalThis.WORDLE_OPENER_MARGIN !== undefined ? globalThis.WORDLE_OPENER_MARGIN : 1.20
  ) {
    const pool = FRESH_IDX.length ? FRESH_IDX : CUR.idx;
    let total = 0;
    for (const a of pool) total += WEIGHT[a];
    const scored = CUR.idx
      .map((gi) => [gi, expectedRemaining(gi, pool, total)])
      .sort((a, b) => a[1] - b[1]);
    const best = scored[0][1];
    return scored.filter(([, sc]) => sc <= best * margin).slice(0, topK);
  }

  /* Rotate by date, so it varies day to day but stays stable within a day --
   * re-running mid-game must not change the opening word. */
  function openingGuess() {
    if (globalThis.WORDLE_FORCE_OPENER) {
      const gi = indexOf(globalThis.WORDLE_FORCE_OPENER);
      if (gi >= 0) return gi;
    }
    /* Seeded by the date, so it varies day to day but stays stable within a
     * day -- re-running mid-game must not change the opening word. */
    const d = globalThis.WORDLE_SEED !== undefined
      ? globalThis.WORDLE_SEED
      : (() => { const t = new Date();
          return t.getFullYear() * 10000 + (t.getMonth() + 1) * 100 + t.getDate(); })();
    return indexOf(OPENERS[d % OPENERS.length]);
  }

  /* An honest "how many words are still in play", accounting for the fact
   * that a thousand obscure ones carry less weight than a few likely ones. */
  function effectiveCount(candidates) {
    let total = 0, sq = 0;
    for (const a of candidates) { total += WEIGHT[a]; sq += WEIGHT[a] * WEIGHT[a]; }
    return sq ? Math.max(1, Math.round((total * total) / sq)) : 0;
  }

  /*
   * Two-tier candidates.
   *
   * The curated list is the better bet -- it is what the average of 3.47 is
   * built on -- so prefer it while anything on it still fits the board. But
   * NYT has added answers the classic list never had, and when that happens
   * every curated candidate dies. Falling back to the full accepted list
   * costs a little accuracy and beats giving up.
   */
  globalThis.WordleSolver = {
    OPENER, CORRECT, WORDS: ALL, IS_CURATED, CURATED_IDX, FRESH_IDX, IS_FRESH, WEIGHT,
    setUsed, learn, calibrate,
    pattern, parsePattern, indexOf, allCandidates, filter, bestGuess, effectiveCount,
    openerOptions, openingGuess,

    /* Replay a board and name the next word. Stateless, so a reload mid-game
     * costs nothing. */
    nextGuess(rows) {
      let candidates = allCandidates();
      for (const { word, pattern: pat } of rows) {
        const gi = indexOf(word.toLowerCase());
        if (gi < 0) return { error: `unknown word: ${word}` };
        const observed = parsePattern(pat);
        if (observed === null) return { error: `bad pattern: ${pat}` };
        if (observed === CORRECT) return { error: "solved" };
        candidates = filter(candidates, gi, observed);
      }
      if (rows.length >= 6) return { error: "out of turns" };
      if (rows.length === 0) {
        const gi = openingGuess();
        return { word: ALL[gi], remaining: effectiveCount(FRESH_IDX) };
      }
      if (candidates.length === 0) return { error: "no word fits this board" };

      /*
       * While anything on the curated list still fits, judge by that list
       * alone: it holds ~91% of real answers, every word in it carries the
       * same weight, and ignoring 12000 obscure words is both faster and
       * more accurate.
       *
       * Once it is exhausted -- one of NYT's newer answers -- keep every
       * remaining word in play and let the weights sort them. Narrowing to a
       * shortlist here is what used to lose games like `gunky`, which no
       * shortlist contains.
       */
      const curated = candidates.filter((i) => IS_FRESH[i]);
      /*
       * How much curated evidence is enough to ignore the rest of the
       * dictionary. Swept against 240 real answers: 0 scores best on average
       * but loses games like `gunky`, where the curated list keeps the solver
       * confident until it runs out of turns. 16 costs ~0.07 guesses and
       * finishes every game in the sample.
       */
      const TRUST = globalThis.WORDLE_TRUST !== undefined ? globalThis.WORDLE_TRUST : 16;
      const confident = curated.length > TRUST;
      const pool = confident ? curated : candidates;
      const guessPool = confident ? FRESH_IDX : probePool(candidates);

      return {
        word: ALL[bestGuess(pool, guessPool)],
        remaining: effectiveCount(pool),
      };
    },
  };
})();
