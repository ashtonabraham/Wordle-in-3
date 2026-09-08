mod bridge;
mod feedback;
mod solver;

use feedback::{parse, render, Pattern, CORRECT};
use solver::Solver;
use std::collections::HashMap;
use std::io::{self, BufRead, Write};

const GUESSES: &str = include_str!("../data/guesses.txt");
const ANSWERS: &str = include_str!("../data/answers.txt");

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Guessing from the full 14855-word list extracts marginally more
    // information per turn, but fills the board with words like `gowfs`.
    // Default to guesses that look human; `--raw` opts back out.
    let natural = !args.iter().any(|a| a == "--raw");
    let args: Vec<String> = args.into_iter().filter(|a| !a.starts_with("--")).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("solve");

    eprint!("building tables... ");
    let t = std::time::Instant::now();
    let mut s = Solver::new(GUESSES, ANSWERS);
    s.set_natural(natural);
    eprintln!("{:?}{}", t.elapsed(), if natural { "" } else { "  [raw mode]" });
    let s = s;

    match cmd {
        "opener" => opener(&s),
        "bench" => bench(&s, args.get(1).map(String::as_str)),
        "play" => play(&s, args.get(1).expect("usage: play <answer>")),
        "solve" => solve(&s),
        "serve" => {
            let port = args.get(1).and_then(|p| p.parse().ok()).unwrap_or(8787);
            bridge::serve(&s, port);
        }
        other => eprintln!("unknown command: {other}\ncommands: serve [port], solve, play <word>, bench, opener"),
    }
}

fn best_opener(s: &Solver) -> u32 {
    s.opening_guess()
}

/// Rank the opening guesses from scratch.
fn opener(s: &Solver) {
    let all = s.all_candidates();
    println!("scoring {} openers against {} candidates\n", s.words.len(), all.len());
    println!("{:<8} {:>12}  {}", "word", "exp. left", "");
    for r in s.rank(&all, 15) {
        println!(
            "{:<8} {:>12.1}  {}",
            r.word,
            r.expected_remaining,
            if r.is_candidate { "(can be the answer)" } else { "" }
        );
    }
}

/// Play one game against a known answer, with the guesser kept blind.
fn play(s: &Solver, answer: &str) {
    let history = s.play(answer, best_opener(s));
    println!();
    for (i, (w, p)) in history.iter().enumerate() {
        println!("  {}. {}  {}", i + 1, w, render(*p));
    }
    let solved = history.last().map(|(_, p)| *p == CORRECT).unwrap_or(false);
    println!("\n{} in {}", if solved { "solved" } else { "FAILED" }, history.len());
}

/// Play every answer in the list and report the real distribution.
fn bench(s: &Solver, opener_word: Option<&str>) {
    let opener = opener_word
        .and_then(|w| s.index_of(w))
        .unwrap_or_else(|| best_opener(s));
    println!("opener: {}\n", s.word(opener));

    let all = s.all_candidates();
    // After a fixed opener the game state is fully described by the patterns
    // seen so far, so decisions can be memoised across games.
    let mut memo: HashMap<Vec<Pattern>, u32> = HashMap::new();
    let mut hist = [0usize; 12];
    let mut total = 0usize;
    let mut worst: (usize, String) = (0, String::new());
    let t = std::time::Instant::now();

    for &a in &all {
        let answer = s.candidate_word(a);
        let answer_bytes: [u8; 5] = answer.as_bytes().try_into().unwrap();
        let mut candidates = all.clone();
        let mut guess = opener;
        let mut key: Vec<Pattern> = Vec::new();
        let mut turns = 0;

        loop {
            let observed = feedback::pattern(&s.words[guess as usize], &answer_bytes);
            turns += 1;
            key.push(observed);
            if observed == CORRECT {
                break;
            }
            candidates = s.filter(&candidates, guess, observed);
            guess = match memo.get(&key) {
                Some(&g) => g,
                None => {
                    let g = s.best_guess(&candidates);
                    memo.insert(key.clone(), g);
                    g
                }
            };
        }

        hist[turns.min(11)] += 1;
        total += turns;
        if turns > worst.0 {
            worst = (turns, answer);
        }
    }

    let n = all.len();
    println!("{:<8} {:>6}  {:>7}", "guesses", "games", "share");
    for (i, &c) in hist.iter().enumerate() {
        if c > 0 {
            let bar = "#".repeat((c * 40 / n).max(if c > 0 { 1 } else { 0 }));
            println!("{:<8} {:>6}  {:>6.2}%  {}", i, c, 100.0 * c as f64 / n as f64, bar);
        }
    }
    let failed: usize = hist.iter().skip(7).sum();
    println!("\ngames          {n}");
    println!("average        {:.4}", total as f64 / n as f64);
    println!("worst          {} ({})", worst.0, worst.1);
    println!("over 6 guesses {failed}");
    println!("elapsed        {:?}", t.elapsed());
}

/// Interactive: the solver proposes, you report what the board showed.
fn solve(s: &Solver) {
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let mut candidates = s.all_candidates();
    let mut guess = best_opener(s);

    println!("\nType the board's response after each guess.");
    println!("  g = green, y = yellow, x = gray   (e.g. xgyxx)");
    println!("  or type a word to override the guess\n");

    for turn in 1..=6 {
        println!("{turn}. guess: {}", s.word(guess).to_uppercase());
        if candidates.len() <= 12 && !candidates.is_empty() {
            let names: Vec<String> = candidates.iter().map(|&a| s.candidate_word(a)).collect();
            println!("   still possible ({}): {}", names.len(), names.join(" "));
        } else {
            println!("   {} candidates left", candidates.len());
        }

        let observed = loop {
            print!("   board > ");
            io::stdout().flush().unwrap();
            let Some(Ok(line)) = lines.next() else { return };
            let line = line.trim().to_lowercase();

            if let Some(idx) = s.index_of(&line) {
                guess = idx;
                println!("   overriding guess -> {}", line.to_uppercase());
                continue;
            }
            match parse(&line) {
                Some(p) => break p,
                None => println!("   didn't understand that -- 5 chars of g/y/x, or a 5-letter word"),
            }
        };

        if observed == CORRECT {
            println!("\nsolved in {turn}.");
            return;
        }

        candidates = s.filter(&candidates, guess, observed);
        if candidates.is_empty() {
            println!("\n   no candidates left -- the answer isn't in my list.");
            println!("   (NYT adds words the classic list never had.)");
            return;
        }
        guess = s.best_guess(&candidates);
    }
    println!("\nout of turns.");
}
