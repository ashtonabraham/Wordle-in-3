//! Wordle feedback patterns, encoded as a base-3 integer.
//!
//! Trit `i` holds the mark for guess position `i`: 0 = gray, 1 = yellow, 2 = green.
//! Position 0 is the least significant trit, so there are 3^5 = 243 patterns.

pub type Pattern = u8;

/// Every letter green.
pub const CORRECT: Pattern = 242;
pub const N_PATTERNS: usize = 243;

/// Score `guess` against `answer` the way Wordle does.
///
/// Two passes, because duplicate letters only earn a yellow if the answer has
/// an unmatched copy left over: greens claim their letter first, then each
/// remaining guess letter takes from what is still unclaimed.
pub fn pattern(guess: &[u8; 5], answer: &[u8; 5]) -> Pattern {
    let mut unclaimed = [0u8; 26];
    let mut marks = [0u8; 5];

    for i in 0..5 {
        if guess[i] == answer[i] {
            marks[i] = 2;
        } else {
            unclaimed[(answer[i] - b'a') as usize] += 1;
        }
    }

    for i in 0..5 {
        if marks[i] == 0 {
            let c = (guess[i] - b'a') as usize;
            if unclaimed[c] > 0 {
                marks[i] = 1;
                unclaimed[c] -= 1;
            }
        }
    }

    let mut p = 0u8;
    for i in (0..5).rev() {
        p = p * 3 + marks[i];
    }
    p
}

/// Unpack a pattern back into its five marks.
pub fn marks(mut p: Pattern) -> [u8; 5] {
    let mut out = [0u8; 5];
    for slot in out.iter_mut() {
        *slot = p % 3;
        p /= 3;
    }
    out
}

/// Render a pattern as emoji squares, matching the shareable grid.
pub fn render(p: Pattern) -> String {
    marks(p)
        .iter()
        .map(|m| match m {
            2 => '\u{1F7E9}',
            1 => '\u{1F7E8}',
            _ => '\u{2B1B}',
        })
        .collect()
}

/// Parse a hand-typed pattern: `g`/`+` green, `y`/`?` yellow, `x`/`-`/`.` gray.
pub fn parse(s: &str) -> Option<Pattern> {
    let t: Vec<char> = s.trim().to_lowercase().chars().collect();
    if t.len() != 5 {
        return None;
    }
    let mut p = 0u8;
    for i in (0..5).rev() {
        let m = match t[i] {
            'g' | '+' | '2' => 2,
            'y' | '?' | '1' => 1,
            'x' | '-' | '.' | '0' => 0,
            _ => return None,
        };
        p = p * 3 + m;
    }
    Some(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(s: &str) -> [u8; 5] {
        s.as_bytes().try_into().unwrap()
    }
    fn pat(g: &str, a: &str) -> String {
        marks(pattern(&w(g), &w(a)))
            .iter()
            .map(|m| match m {
                2 => 'g',
                1 => 'y',
                _ => 'x',
            })
            .collect()
    }

    #[test]
    fn exact_match_is_all_green() {
        assert_eq!(pattern(&w("crane"), &w("crane")), CORRECT);
        assert_eq!(pat("crane", "crane"), "ggggg");
    }

    #[test]
    fn no_overlap_is_all_gray() {
        assert_eq!(pat("squid", "brave"), "xxxxx");
    }

    // The duplicate-letter cases that trip up naive implementations.
    #[test]
    fn guess_has_more_copies_than_answer() {
        // Answer has one 'l' and one 'a', guess has two of each: only the
        // first copy of each earns a yellow, the second goes gray.
        assert_eq!(pat("llama", "vital"), "yxyxx");
        // No 'e', 'r' or 'i' anywhere in the answer.
        assert_eq!(pat("eerie", "handy"), "xxxxx");
        assert_eq!(pat("geese", "those"), "xxxgg");
    }

    #[test]
    fn answer_has_more_copies_than_guess() {
        assert_eq!(pat("stale", "eeeee"), "xxxxg");
    }

    #[test]
    fn greens_claim_before_yellows() {
        // Trailing 'e' is green and claims the answer's only 'e', so the
        // leading 'e' finds nothing unclaimed and stays gray.
        assert_eq!(pat("erase", "abide"), "xxyxg");
    }

    #[test]
    fn roundtrip_encoding() {
        for p in 0..N_PATTERNS as u8 {
            let m = marks(p);
            let mut back = 0u8;
            for i in (0..5).rev() {
                back = back * 3 + m[i];
            }
            assert_eq!(back, p);
        }
    }
}
