/*
 * Runs inside your open Wordle tab. It reads the board, asks the local solver
 * what to play, clicks the on-screen keyboard, and waits for the tiles to flip.
 *
 * It knows nothing about the answer -- the only thing it ever sends is what is
 * already visible on your screen.
 */
(() => {
  const ENDPOINT = "http://localhost:__PORT__/guess";
  const STATE_TO_MARK = { correct: "g", present: "y", absent: "x" };
  const SETTLE_TIMEOUT_MS = 8000;

  if (window.__wordleBotRunning) {
    console.warn("[wordle] already running");
    return;
  }
  window.__wordleBotRunning = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- status panel, so there is something to watch ---------- */
  const panel = document.createElement("div");
  panel.style.cssText = [
    "position:fixed", "right:16px", "bottom:16px", "z-index:2147483647",
    "font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace",
    "background:#111", "color:#eee", "padding:12px 14px", "border-radius:10px",
    "box-shadow:0 6px 24px rgba(0,0,0,.35)", "max-width:280px",
    "white-space:pre-wrap", "pointer-events:none",
  ].join(";");
  document.body.appendChild(panel);
  const log = [];
  const say = (line) => {
    if (line !== null) log.push(line);
    panel.textContent = log.join("\n");
    console.log("[wordle]", line);
  };
  say("solver connected");

  /* ---------- reading the board ---------- */
  function readBoard() {
    const tiles = [...document.querySelectorAll('[data-testid="tile"]')];
    if (tiles.length < 5) return null;
    const rows = [];
    for (let i = 0; i + 5 <= tiles.length; i += 5) {
      rows.push(tiles.slice(i, i + 5));
    }
    return rows;
  }

  // A row counts as scored only once every tile has a final colour; mid-flip
  // rows still report their old state, which would corrupt the history.
  function scoredRow(row) {
    const marks = row.map((t) => STATE_TO_MARK[t.getAttribute("data-state")]);
    if (marks.some((m) => !m)) return null;
    const word = row.map((t) => t.textContent.trim().toLowerCase()).join("");
    if (word.length !== 5) return null;
    return { word, pattern: marks.join("") };
  }

  function history() {
    const rows = readBoard() || [];
    const out = [];
    for (const row of rows) {
      const scored = scoredRow(row);
      if (!scored) break;
      out.push(scored);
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

  const keyButton = (k) =>
    document.querySelector(`button[data-key="${CSS.escape(k)}"]`);

  async function type(word) {
    for (const ch of word) {
      const btn = keyButton(ch);
      if (!btn) throw new Error(`no key button for "${ch}"`);
      if (!press(btn)) throw new Error(`could not press "${ch}"`);
      await sleep(90);
    }
    await sleep(150);
    const enter = keyButton("↵");
    if (!enter) throw new Error("no enter key");
    press(enter);
  }

  async function clearRow() {
    const back = keyButton("←");
    for (let i = 0; i < 5 && back; i++) {
      press(back);
      await sleep(60);
    }
  }

  // Wait for the row we just submitted to finish flipping.
  async function waitForRow(index) {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const rows = readBoard();
      if (rows && rows[index] && scoredRow(rows[index])) return true;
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
  (async () => {
    try {
      await dismissModals();
      await sleep(300);

      for (let turn = 0; turn < 6; turn++) {
        const seen = history();

        if (seen.length && seen[seen.length - 1].pattern === "ggggg") {
          say(`solved in ${seen.length}`);
          return;
        }
        if (seen.length >= 6) {
          say("board is full");
          return;
        }

        const body = seen.map((r) => `${r.word} ${r.pattern}`).join("\n");
        const res = await fetch(ENDPOINT, { method: "POST", body });
        const reply = (await res.text()).trim();

        if (reply.startsWith("!")) {
          say(reply.slice(1).trim());
          return;
        }

        const [word, left] = reply.split(/\s+/);
        say(`${seen.length + 1}. ${word.toUpperCase()}   ${left} possible`);

        await type(word);
        const settled = await waitForRow(seen.length);

        if (!settled) {
          // Almost always means NYT rejected the word as not in its list.
          await clearRow();
          say(`"${word}" was rejected by the board -- stopping`);
          return;
        }
        await sleep(400);
      }

      const done = history();
      const last = done[done.length - 1];
      say(last && last.pattern === "ggggg" ? `solved in ${done.length}` : "out of turns");
    } catch (err) {
      say(`error: ${err.message}`);
      throw err;
    } finally {
      window.__wordleBotRunning = false;
    }
  })();
})();
