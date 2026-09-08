//! The guesser. It never sees the answer -- it only ever learns what the
//! board tells it, and narrows the field from there.

use crate::feedback::{pattern, Pattern, CORRECT, N_PATTERNS};
use rayon::prelude::*;

/// Opening guess, chosen by benchmarking full games rather than by the one-ply
/// score. Greedy ranking prefers `raise`, but over all 2315 answers `crate`
/// finishes in fewer guesses on average and never needs a 6th.
pub const DEFAULT_OPENER: &str = "crate";

pub struct Solver {
    /// Every legal guess, including the answer words.
    pub words: Vec<[u8; 5]>,
    /// Indices into `words` for the words that can actually be answers.
    answers: Vec<u32>,
    /// `table[g * answers.len() + a]` = pattern for guessing `words[g]`
    /// against `words[answers[a]]`.
    table: Vec<Pattern>,
    /// Which words the solver is willing to play. Defaults to everything
    /// legal; `natural` mode narrows it to words a person would recognise.
    guess_pool: Vec<u32>,
}

/// One scored option, for showing the solver's reasoning.
pub struct Rated {
    pub word: String,
    /// Expected number of candidates still standing after this guess.
    pub expected_remaining: f64,
    /// Whether the guess could itself be the answer.
    pub is_candidate: bool,
}

impl Solver {
    pub fn new(guess_list: &str, answer_list: &str) -> Self {
        let parse = |s: &str| -> Vec<[u8; 5]> {
            s.lines()
                .map(str::trim)
                .filter(|l| l.len() == 5 && l.bytes().all(|b| b.is_ascii_lowercase()))
                .map(|l| l.as_bytes().try_into().unwrap())
                .collect()
        };

        let mut words = parse(guess_list);
        words.sort_unstable();
        words.dedup();

        let answer_words = parse(answer_list);
        let answers: Vec<u32> = answer_words
            .iter()
            .filter_map(|w| words.binary_search(w).ok().map(|i| i as u32))
            .collect();

        let n_ans = answers.len();
        let mut table = vec![0u8; words.len() * n_ans];
        table
            .par_chunks_mut(n_ans)
            .enumerate()
            .for_each(|(g, row)| {
                for (a, slot) in row.iter_mut().enumerate() {
                    *slot = pattern(&words[g], &words[answers[a] as usize]);
                }
            });

        let guess_pool = (0..words.len() as u32).collect();
        Solver { words, answers, table, guess_pool }
    }

    /// Restrict guesses to words that can actually be answers.
    ///
    /// Probing with `gowfs` extracts more information per turn, but to anyone
    /// watching the board it reads as noise. This trades a little efficiency
    /// for guesses that look like a person made them.
    pub fn set_natural(&mut self, natural: bool) {
        self.guess_pool = if natural {
            let mut p = self.answers.clone();
            p.sort_unstable();
            p
        } else {
            (0..self.words.len() as u32).collect()
        };
    }

    pub fn word(&self, idx: u32) -> String {
        String::from_utf8(self.words[idx as usize].to_vec()).unwrap()
    }

    pub fn index_of(&self, w: &str) -> Option<u32> {
        let b: [u8; 5] = w.as_bytes().try_into().ok()?;
        self.words.binary_search(&b).ok().map(|i| i as u32)
    }

    /// The first guess of a game.
    pub fn opening_guess(&self) -> u32 {
        self.index_of(DEFAULT_OPENER)
            .unwrap_or_else(|| self.best_guess(&self.all_candidates()))
    }

    /// The full candidate set at the start of a game.
    pub fn all_candidates(&self) -> Vec<u32> {
        (0..self.answers.len() as u32).collect()
    }

    /// Candidates surviving `guess` producing `observed`.
    pub fn filter(&self, candidates: &[u32], guess: u32, observed: Pattern) -> Vec<u32> {
        let row = &self.table[guess as usize * self.answers.len()..][..self.answers.len()];
        candidates
            .iter()
            .copied()
            .filter(|&a| row[a as usize] == observed)
            .collect()
    }

    pub fn candidate_word(&self, a: u32) -> String {
        self.word(self.answers[a as usize])
    }

    /// Expected candidates remaining after playing `guess`.
    ///
    /// Each feedback pattern splits the field into a bucket; landing in a
    /// bucket of size `n` happens with probability `n/total` and leaves `n`
    /// candidates, so the expectation is `sum(n^2) / total`. Lower is better.
    fn expected_remaining(&self, guess: u32, candidates: &[u32]) -> f64 {
        let row = &self.table[guess as usize * self.answers.len()..][..self.answers.len()];
        let mut buckets = [0u32; N_PATTERNS];
        for &a in candidates {
            buckets[row[a as usize] as usize] += 1;
        }
        let total: f64 = candidates.len() as f64;
        buckets.iter().map(|&n| (n as f64) * (n as f64)).sum::<f64>() / total
    }

    /// Rank every legal guess against the current candidate set.
    ///
    /// Ties break toward words that could themselves be the answer: two guesses
    /// that narrow the field equally are not equal if one of them might just win.
    pub fn rank(&self, candidates: &[u32], top: usize) -> Vec<Rated> {
        let is_cand = {
            let mut set = vec![false; self.words.len()];
            for &a in candidates {
                set[self.answers[a as usize] as usize] = true;
            }
            set
        };

        let mut scored: Vec<(u32, f64, bool)> = self
            .guess_pool
            .par_iter()
            .map(|&g| {
                (
                    g,
                    self.expected_remaining(g, candidates),
                    is_cand[g as usize],
                )
            })
            .collect();

        scored.sort_unstable_by(|x, y| {
            x.1.partial_cmp(&y.1)
                .unwrap()
                .then(y.2.cmp(&x.2))
                .then(x.0.cmp(&y.0))
        });

        scored
            .into_iter()
            .take(top)
            .map(|(g, e, c)| Rated {
                word: self.word(g),
                expected_remaining: e,
                is_candidate: c,
            })
            .collect()
    }

    /// The guess to play next.
    pub fn best_guess(&self, candidates: &[u32]) -> u32 {
        match candidates.len() {
            // Nothing left that we know of -- the answer is outside our list.
            // Fall back to a broad opener rather than giving up.
            0 => self.index_of("raise").unwrap_or(0),
            // One candidate: play it and win.
            1 => self.answers[candidates[0] as usize],
            // Two candidates: no guess can distinguish them and also win, so
            // take the coin flip rather than spending a turn.
            2 => self.answers[candidates[0] as usize],
            _ => self
                .index_of(&self.rank(candidates, 1)[0].word)
                .expect("ranked word is always in the list"),
        }
    }

    /// Play a whole game against a known answer, without letting the guesser
    /// see it. Returns the guesses played.
    pub fn play(&self, answer: &str, opener: u32) -> Vec<(String, Pattern)> {
        let answer_bytes: [u8; 5] = answer.as_bytes().try_into().expect("5 letters");
        let mut candidates = self.all_candidates();
        let mut guess = opener;
        let mut history = Vec::new();

        for _ in 0..12 {
            // The oracle: only this line touches the answer.
            let observed = pattern(&self.words[guess as usize], &answer_bytes);
            history.push((self.word(guess), observed));
            if observed == CORRECT {
                break;
            }
            candidates = self.filter(&candidates, guess, observed);
            guess = self.best_guess(&candidates);
        }
        history
    }
}
