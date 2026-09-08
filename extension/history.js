/*
 * Keeps the used-answer list current.
 *
 * NYT has never reused an answer often -- about 1.2% of puzzles since Feb 2026
 * -- so a word that has already been the answer is a poor bet, and knowing
 * which ones those are shrinks the search from 2315 words to a few hundred.
 *
 * The bundled list is a snapshot. This tops it up with the puzzles that have
 * happened since, and caches the result.
 *
 * It only ever requests dates STRICTLY BEFORE today. Today's puzzle is the one
 * the solver is supposed to work out, and fetching it would make the whole
 * exercise pointless.
 */
globalThis.WordleHistory = (() => {
  const KEY = "wordle_history_v2";
  const iso = (d) => d.toISOString().slice(0, 10);

  const store = {
    async get() {
      try { return (await chrome.storage.local.get(KEY))[KEY] || null; }
      catch { return null; }
    },
    async set(v) {
      try { await chrome.storage.local.set({ [KEY]: v }); } catch { /* fine */ }
    },
  };

  async function fetchAnswer(date) {
    try {
      const r = await fetch(`https://www.nytimes.com/svc/wordle/v2/${date}.json`);
      if (!r.ok) return null;
      const j = await r.json();
      return typeof j.solution === "string" && j.solution.length === 5
        ? j.solution.toLowerCase() : null;
    } catch { return null; }
  }

  /* Every date from `after` (exclusive) up to yesterday (inclusive). */
  function missingDates(after) {
    const out = [];
    const today = new Date();
    const cursor = new Date(after + "T00:00:00");
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    cursor.setDate(cursor.getDate() + 1);
    while (cursor <= yesterday && out.length < 60) {
      out.push(iso(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }

  return {
    /* Returns every past answer in date order, topping up the bundled
     * snapshot with puzzles that have happened since.
     *
     * Order matters: the solver recalibrates its weights from a recent window,
     * so it needs to know which answers are recent, not just which are used. */
    async load(onProgress) {
      const bundled = globalThis.WORDLE_HISTORY || [];
      const snapshot = globalThis.WORDLE_SNAPSHOT;
      const cached = await store.get();

      let history = bundled.slice();
      let through = snapshot;
      if (cached && cached.through >= snapshot && Array.isArray(cached.added)) {
        history = history.concat(cached.added);
        through = cached.through;
      }

      const dates = missingDates(through);
      if (!dates.length) return history;

      const results = await Promise.all(dates.map(fetchAnswer));
      const added = (cached && cached.added) || [];
      let n = 0;
      results.forEach((w, i) => {
        if (w) { history.push(w); added.push(w); through = dates[i]; n++; }
      });

      if (n && onProgress) onProgress(n, through);
      await store.set({ through, added });
      return history;
    },
  };
})();
