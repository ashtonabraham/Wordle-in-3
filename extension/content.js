/*
 * Runs on the Wordle page. Reads the board, asks the bundled solver what to
 * play, clicks the on-screen keyboard, waits for the tiles to flip.
 *
 * Everything is local: the solver is in this extension, nothing is sent
 * anywhere, and the only input it gets is what is already on your screen.
 */
(() => {
  const STATE_TO_MARK = { correct: "g", present: "y", absent: "x" };
  const SETTLE_TIMEOUT_MS = 8000;
  const KEY_DELAY_MS = 90;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let running = false;

  /* ---------- the panel you watch ---------- */
  function makePanel() {
    let el = document.getElementById("wordle-solver-panel");
    if (el) return el;
    el = document.createElement("div");
    el.id = "wordle-solver-panel";
    el.style.cssText = [
      "position:fixed", "right:16px", "bottom:16px", "z-index:2147483647",
      "font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace",
      "background:#111", "color:#eee", "padding:12px 14px", "border-radius:10px",
      "box-shadow:0 6px 24px rgba(0,0,0,.35)", "max-width:300px",
      "white-space:pre-wrap", "pointer-events:none",
    ].join(";");
    document.body.appendChild(el);
    return el;
  }

  /* ---------- reading the board ---------- */
  function rows() {
    const tiles = [...document.querySelectorAll('[data-testid="tile"]')];
    const out = [];
    for (let i = 0; i + 5 <= tiles.length; i += 5) out.push(tiles.slice(i, i + 5));
    return out;
  }

  // A row counts only once every tile has a final colour. Mid-flip, tiles
  // still report their previous state, which would corrupt the history.
  function scored(row) {
    const marks = row.map((t) => STATE_TO_MARK[t.getAttribute("data-state")]);
    if (marks.some((m) => !m)) return null;
    const word = row.map((t) => t.textContent.trim().toLowerCase()).join("");
    return word.length === 5 ? { word, pattern: marks.join("") } : null;
  }

  function history() {
    const out = [];
    for (const row of rows()) {
      const s = scored(row);
      if (!s) break;
      out.push(s);
    }
    return out;
  }

  /* ---------- driving the keyboard ---------- */
  /* NYT's close control is sometimes the <svg> inside the button rather than
   * the button itself, and SVGElement has no .click() -- so climb to the real
   * button, and fall back to dispatching the event by hand. */
  function press(el) {
    if (!el) return false;
    const target = (typeof el.closest === "function" && el.closest("button")) || el;
    if (typeof target.click === "function") { target.click(); return true; }
    if (typeof target.dispatchEvent === "function") {
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      return true;
    }
    return false;
  }

  const key = (k) => document.querySelector(`button[data-key="${CSS.escape(k)}"]`);

  async function type(word) {
    for (const ch of word) {
      const btn = key(ch);
      if (!btn) throw new Error(`no key button for "${ch}"`);
      if (!press(btn)) throw new Error(`could not press "${ch}"`);
      await sleep(KEY_DELAY_MS);
    }
    await sleep(150);
    const enter = key("↵");
    if (!enter) throw new Error("no enter key");
    press(enter);
  }

  async function waitForRow(index) {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const r = rows()[index];
      if (r && scored(r)) return true;
      await sleep(120);
    }
    return false;
  }

  async function dismissModals() {
    // Never let a modal quirk abort the run -- worst case we play anyway.
    try {
      for (let i = 0; i < 3; i++) {
        const close = document.querySelector(
          'button[aria-label="Close"], button[data-testid="icon-close"], [data-testid="icon-close"]'
        );
        if (!close || !press(close)) break;
        await sleep(300);
      }
    } catch (err) {
      console.warn("[wordle] could not dismiss a modal:", err.message);
    }
  }

  /* ---------- the loop ---------- */
  async function play() {
    if (running) return;
    running = true;

    const panel = makePanel();
    const lines = [];
    const say = (line) => {
      lines.push(line);
      panel.textContent = lines.join("\n");
    };

    try {
      /* Bring the used-answer list up to date before playing. Past puzzles
       * only -- never today's, which is the one being solved. */
      try {
        const history = await WordleHistory.load(
          (n, through) => say(`caught up on ${n} past puzzle${n === 1 ? "" : "s"} (through ${through})`)
        );
        const w = WordleSolver.learn(history);
        say(`${WordleSolver.FRESH_IDX.length} unused answers in play`);
        say(`tuned on last ${w.window}: ${Math.round(100 * w.counts.used / w.window)}% repeats`);
      } catch (err) {
        say(`history unavailable, using bundled list (${err.message})`);
      }

      await dismissModals();
      await sleep(300);

      for (let turn = 0; turn < 6; turn++) {
        const seen = history();
        if (seen.length && seen[seen.length - 1].pattern === "ggggg") {
          say(`solved in ${seen.length}`);
          return;
        }

        const next = WordleSolver.nextGuess(seen);
        if (next.error) {
          say(next.error);
          return;
        }

        say(`${seen.length + 1}. ${next.word.toUpperCase()}   ${next.remaining} possible`);
        await type(next.word);

        if (!(await waitForRow(seen.length))) {
          say(`"${next.word}" was not accepted — stopping`);
          return;
        }
        await sleep(400);
      }

      const done = history();
      const last = done[done.length - 1];
      say(last && last.pattern === "ggggg" ? `solved in ${done.length}` : "out of turns");
    } catch (err) {
      say(`error: ${err.message}`);
    } finally {
      running = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "start") play();
  });
})();
