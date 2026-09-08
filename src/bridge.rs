//! A tiny localhost server the Wordle page talks to.
//!
//! The protocol is stateless on purpose: the page sends the whole board it can
//! see, and gets back one word. Nothing to reset, nothing to desync, and a
//! page reload mid-game just works.
//!
//! Request body (POST /guess), one line per completed row:
//!     crate xyyxy
//!     lager xgggg
//! Response:
//!     wager 1          <- next guess, and how many candidates remain
//!     ! <reason>       <- something went wrong

use crate::feedback::{parse, CORRECT};
use crate::solver::Solver;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};

const AUTOPLAY_JS: &str = include_str!("../web/autoplay.js");

pub fn serve(s: &Solver, port: u16) {
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("could not bind 127.0.0.1:{port}: {e}");
            return;
        }
    };

    println!("\n  listening on http://localhost:{port}\n");
    println!("  One-time setup: make a bookmark whose URL is this line.");
    println!("  ---------------------------------------------------------------");
    println!("  javascript:(()=>{{fetch('http://localhost:{port}/autoplay.js').then(r=>r.text()).then(t=>eval(t))}})()");
    println!("  ---------------------------------------------------------------\n");
    println!("  Then: open Wordle, click the bookmark, watch.\n");

    for stream in listener.incoming() {
        match stream {
            Ok(st) => handle(s, st, port),
            Err(e) => eprintln!("connection failed: {e}"),
        }
    }
}

fn handle(s: &Solver, mut stream: TcpStream, port: u16) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(c) => c,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    let mut content_length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line.trim().is_empty() {
            break;
        }
        if let Some(v) = line.to_lowercase().strip_prefix("content-length:") {
            content_length = v.trim().parse().unwrap_or(0);
        }
    }

    let mut body = vec![0u8; content_length];
    if content_length > 0 && reader.read_exact(&mut body).is_err() {
        return;
    }
    let body = String::from_utf8_lossy(&body).to_string();

    let (status, content_type, payload) = match (method, path) {
        // Chrome sends a preflight before letting a public page reach localhost.
        ("OPTIONS", _) => ("204 No Content", "text/plain", String::new()),
        ("GET", "/autoplay.js") => (
            "200 OK",
            "application/javascript",
            // The script is served from this port, so bake it in rather than
            // making the page guess where the solver lives.
            AUTOPLAY_JS.replace("__PORT__", &port.to_string()),
        ),
        ("POST", "/guess") => ("200 OK", "text/plain", next_guess(s, &body)),
        _ => ("404 Not Found", "text/plain", "! no such route".into()),
    };

    let response = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type\r\n\
         Access-Control-Allow-Private-Network: true\r\n\
         Connection: close\r\n\r\n{}",
        payload.len(),
        payload
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

/// Replay the board the page reported, then name the next word.
fn next_guess(s: &Solver, body: &str) -> String {
    let mut candidates = s.all_candidates();
    let mut rows = 0;

    for line in body.lines().filter(|l| !l.trim().is_empty()) {
        let mut it = line.split_whitespace();
        let (Some(word), Some(pat)) = (it.next(), it.next()) else {
            return "! malformed row".into();
        };
        let Some(guess) = s.index_of(&word.to_lowercase()) else {
            return format!("! unknown word: {word}");
        };
        let Some(observed) = parse(pat) else {
            return format!("! bad pattern: {pat}");
        };
        if observed == CORRECT {
            return "! solved".into();
        }
        candidates = s.filter(&candidates, guess, observed);
        rows += 1;
    }

    if rows >= 6 {
        return "! out of turns".into();
    }
    // The opener is fixed, so skip scoring 2315 candidates on an empty board.
    if rows == 0 {
        let g = s.opening_guess();
        println!("  row 1 -> {} (fresh board)", s.word(g));
        return format!("{} {}", s.word(g), candidates.len());
    }
    if candidates.is_empty() {
        // NYT has added answers the classic list never had, so this is a real
        // possibility rather than a bug. Say so instead of guessing blind.
        return "! no candidates left -- answer is outside my word list".into();
    }

    let guess = s.best_guess(&candidates);
    println!(
        "  row {} -> {} ({} candidate{} left)",
        rows + 1,
        s.word(guess),
        candidates.len(),
        if candidates.len() == 1 { "" } else { "s" }
    );
    format!("{} {}", s.word(guess), candidates.len())
}
