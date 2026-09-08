/*
 * Drives the real extension/content.js against a simulated Wordle DOM:
 * tiles with data-state, an on-screen keyboard, and the flip animation.
 *
 * Includes the modal regression: NYT's close control is an <svg>, which has
 * no .click() method, and dismissModals used to throw and abort the run.
 *
 *   node test/dom.js
 */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");

function makeBoard(answer) {
  const tiles = [];
  for (let i = 0; i < 30; i++)
    tiles.push({
      _state: "empty",
      textContent: "",
      getAttribute(k) { return k === "data-state" ? this._state : null; },
    });

  let row = 0, col = 0, flipping = false;
  const log = [];

  function score(guess, ans) {
    const marks = [0, 0, 0, 0, 0], un = {};
    for (let i = 0; i < 5; i++)
      if (guess[i] === ans[i]) marks[i] = 2;
      else un[ans[i]] = (un[ans[i]] || 0) + 1;
    for (let i = 0; i < 5; i++)
      if (!marks[i] && un[guess[i]] > 0) { marks[i] = 1; un[guess[i]]--; }
    return marks.map((m) => ["absent", "present", "correct"][m]);
  }

  const buttons = {};
  for (const ch of "abcdefghijklmnopqrstuvwxyz") {
    buttons[ch] = { click() {
      if (flipping || col >= 5 || row >= 6) return;
      const t = tiles[row * 5 + col];
      t.textContent = ch.toUpperCase(); t._state = "tbd"; col++;
    } };
  }
  buttons["←"] = { click() {
    if (col > 0) { col--; const t = tiles[row * 5 + col]; t.textContent = ""; t._state = "empty"; }
  } };
  buttons["↵"] = { click() {
    if (flipping || col !== 5) return;
    const guess = tiles.slice(row * 5, row * 5 + 5).map((t) => t.textContent.toLowerCase()).join("");
    const states = score(guess, answer);
    flipping = true;
    setTimeout(() => {                                  // the flip animation
      states.forEach((s, i) => { tiles[row * 5 + i]._state = s; });
      log.push(guess); row++; col = 0; flipping = false;
    }, 1700);
  } };

  // The regression: close control is an <svg>, so it has no .click().
  // Only reachable by climbing to the <button> that wraps it.
  let modalOpen = true;
  const closeButton = { click() { modalOpen = false; } };
  const closeSvg = { closest: (sel) => (sel === "button" ? closeButton : null) };

  // Once a game is judged, the board stops responding. The content script's
  // loop is async and may still be mid-sleep; without this it would go on
  // clicking into the *next* game's board, which share this global document.
  let closed = false;

  return {
    log,
    get modalOpen() { return modalOpen; },
    close() { closed = true; },
    querySelectorAll: (sel) =>
      (!closed && sel.includes('data-testid="tile"') ? tiles : []),
    querySelector(sel) {
      if (closed) return null;
      const m = sel.match(/data-key="(.+?)"/);
      if (m) return buttons[m[1]] || null;
      if (sel.includes("close") && modalOpen) return closeSvg;
      return null;
    },
  };
}

function run(answer) {
  const board = makeBoard(answer);
  const listeners = [];
  const panel = { textContent: "", style: {}, id: "" };

  const storage = {};
  global.chrome = {
    runtime: { onMessage: { addListener: (f) => listeners.push(f) } },
    storage: { local: {
      get: async (k) => (storage[k] !== undefined ? { [k]: storage[k] } : {}),
      set: async (o) => Object.assign(storage, o),
    } },
  };
  // No network in the test: the top-up must degrade to the bundled snapshot.
  global.fetch = async () => { throw new Error("offline"); };
  global.CSS = { escape: (s) => s };
  global.MouseEvent = class { constructor(t, i) { this.type = t; Object.assign(this, i); } };
  global.document = {
    querySelectorAll: (s) => board.querySelectorAll(s),
    querySelector: (s) => board.querySelector(s),
    getElementById: () => null,
    createElement: () => panel,
    body: { appendChild: () => {}, click: () => {} },
  };
  global.window = global;

  for (const f of ["extension/words.js", "extension/solver.js",
                   "extension/history.js", "extension/content.js"]) {
    eval(fs.readFileSync(path.join(root, f), "utf8"));
  }
  listeners.forEach((f) => f({ type: "start" }));

  return new Promise((resolve) => {
    const done = () => {
      const result = {
        guesses: board.log.slice(), panel: panel.textContent, modalOpen: board.modalOpen,
      };
      board.close();
      setTimeout(() => resolve(result), 50);   // let any in-flight loop unwind
    };
    const check = () => {
      if (/solved in \d|out of turns|not accepted|error:/.test(panel.textContent)) done();
      else setTimeout(check, 100);
    };
    setTimeout(check, 100);
  });
}

(async () => {
  // node test/dom.js [word ...]   with DEBUG_PANEL=1 to dump the status panel
  const argv = process.argv.slice(2);
  const cases = argv.length ? argv : ["wager", "bezel", "proxy", "dryly", "abbey"];
  let failures = [];

  for (const answer of cases) {
    const r = await run(answer);
    if (process.env.DEBUG_PANEL) console.log("--- panel ---\n" + r.panel + "\n-------------");
    const solved = r.guesses[r.guesses.length - 1] === answer;
    const problems = [];
    if (!solved) problems.push("did not solve");
    if (r.modalOpen) problems.push("modal not dismissed");
    console.log(
      `${answer}: ${r.guesses.join(" -> ")}` +
      `  [${solved ? "solved in " + r.guesses.length : "FAILED"}]` +
      `${r.modalOpen ? "  MODAL STUCK" : ""}`
    );
    if (problems.length) failures.push(`${answer}: ${problems.join(", ")}`);
  }

  console.log(`\n${cases.length - failures.length}/${cases.length} passed`);
  if (failures.length) { failures.forEach((f) => console.log("  " + f)); process.exit(1); }
})();
