//! `otterflo-hook`: Claude Code's `PostToolUse` hook for its file tools (contracts/desktop.md,
//! "Labeling Claude Code's edits").
//!
//! It reads the hook's JSON from stdin, and when the file Claude Code changed is in an Otterflo
//! drive, tells the app over its local socket. It never blocks Claude Code: whatever happens
//! (no app running, no drives, bad input, a slow pipe), it prints nothing and exits 0 within a
//! fraction of a second.

use std::io::{Read, Write};
use otterflo_hook as hook_protocol;
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

/// Hook inputs are small; anything bigger is cut off rather than read.
const MAX_INPUT: u64 = 4 * 1024 * 1024;
const READ_FOR: Duration = Duration::from_millis(800);
const SEND_FOR: Duration = Duration::from_millis(300);

fn main() {
    // Every failure ends the same way.
    let _ = run();
    std::process::exit(0);
}

fn run() -> Option<()> {
    let input = read_stdin()?;
    let value: serde_json::Value = serde_json::from_slice(&input).ok()?;
    let edit = hook_protocol::edit_from_hook_input(&value)?;

    let data_dir = hook_protocol::helper_dir(&std::env::home_dir()?);
    let roots = hook_protocol::parse_roots(&std::fs::read_to_string(data_dir.join(hook_protocol::ROOTS_NAME)).ok()?);
    if !hook_protocol::inside_a_drive(&PathBuf::from(&edit.path), &roots) {
        return None;
    }

    let mut line = serde_json::to_vec(&edit).ok()?;
    line.push(b'\n');
    send(&hook_protocol::Endpoint::in_dir(&data_dir, hook_protocol::HOOK_ENDPOINT), &line)
}

/// The line, to the app's socket.
#[cfg(unix)]
fn send(endpoint: &hook_protocol::Endpoint, line: &[u8]) -> Option<()> {
    let mut stream = std::os::unix::net::UnixStream::connect(&endpoint.path).ok()?;
    stream.set_write_timeout(Some(SEND_FOR)).ok()?;
    stream.write_all(line).ok()
}

/// The line, to the app's named pipe (Windows): opened as a file, written on a thread so a pipe
/// that never reads can't hold Claude Code up.
#[cfg(windows)]
fn send(endpoint: &hook_protocol::Endpoint, line: &[u8]) -> Option<()> {
    let name = endpoint.pipe_name().ok()?;
    let line = line.to_vec();
    let (done, wait) = mpsc::channel();
    std::thread::spawn(move || {
        let sent = std::fs::OpenOptions::new().write(true).open(&name).and_then(|mut pipe| pipe.write_all(&line));
        let _ = done.send(sent.is_ok());
    });
    wait.recv_timeout(SEND_FOR).ok().filter(|sent| *sent).map(|_| ())
}

/// Stdin, read on a thread so a pipe that never closes can't hold Claude Code up.
fn read_stdin() -> Option<Vec<u8>> {
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let result = std::io::stdin().take(MAX_INPUT).read_to_end(&mut buffer).map(|_| buffer);
        let _ = send.send(result.ok());
    });
    receive.recv_timeout(READ_FOR).ok().flatten()
}
