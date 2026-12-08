//! One app at a time (Windows and Linux). There, opening an `otterflo://` link (the browser coming
//! back from sign-in) or starting the app again starts a second process; it hands its arguments to
//! the running app over the local endpoint `instance` (`otterflo_mcp::local`) and quits, and the
//! running app follows the links and comes forward. macOS does this itself.

use std::path::Path;

use otterflo_mcp::local::{self, Endpoint, Listener};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

/// The endpoint's name in the helpers' folder.
pub const ENDPOINT: &str = "instance";
/// A line longer than this isn't a second instance's.
const MAX_LINE: u64 = 64 * 1024;

/// What a second instance hands over: its arguments, the program's own left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Handoff {
    pub args: Vec<String>,
}

/// Whether this process is the app, or handed its arguments to the app already running.
pub enum Claim {
    First(Listener),
    HandedOver,
}

/// Hands `args` to a running app, or becomes the app. Never fails: when the endpoint can't be made,
/// the app runs anyway (as it would without this).
pub async fn claim(dir: &Path, args: Vec<String>) -> Option<Claim> {
    let endpoint = Endpoint::in_dir(dir, ENDPOINT);
    if hand_over(&endpoint, &Handoff { args }).await {
        return Some(Claim::HandedOver);
    }
    let _ = std::fs::create_dir_all(dir);
    match Listener::bind(&endpoint) {
        Ok(listener) => Some(Claim::First(listener)),
        Err(error) => {
            tracing::warn!("single instance: {error}");
            None
        }
    }
}

async fn hand_over(endpoint: &Endpoint, handoff: &Handoff) -> bool {
    let Ok(stream) = local::connect(endpoint).await else { return false };
    let (read, mut write) = tokio::io::split(stream);
    let Ok(mut line) = serde_json::to_vec(handoff) else { return false };
    line.push(b'\n');
    if write.write_all(&line).await.is_err() {
        return false;
    }
    let mut answer = String::new();
    let read = tokio::time::timeout(std::time::Duration::from_secs(5), BufReader::new(read.take(16)).read_line(&mut answer)).await;
    matches!(read, Ok(Ok(_))) && answer.trim() == "ok"
}

/// Serves second instances for as long as the app runs: each one's arguments go to `on_args`.
pub async fn serve(mut listener: Listener, on_args: impl Fn(Vec<String>) + Send + Sync + 'static) {
    let on_args = std::sync::Arc::new(on_args);
    loop {
        let stream = match listener.accept().await {
            Ok(stream) => stream,
            Err(error) => {
                tracing::warn!("single instance: {error}");
                return;
            }
        };
        let on_args = on_args.clone();
        tokio::spawn(async move {
            let (read, mut write) = tokio::io::split(stream);
            let mut line = String::new();
            if !matches!(BufReader::new(read.take(MAX_LINE)).read_line(&mut line).await, Ok(count) if count > 0) {
                return;
            }
            let Ok(handoff) = serde_json::from_str::<Handoff>(line.trim()) else { return };
            let _ = write.write_all(b"ok\n").await;
            let _ = write.shutdown().await;
            on_args(handoff.args);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_second_start_hands_its_link_to_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let Some(Claim::First(listener)) = claim(dir.path(), vec![]).await else { panic!("the first claims it") };
        let (got, heard) = tokio::sync::mpsc::unbounded_channel();
        tokio::spawn(serve(listener, move |args| {
            let _ = got.send(args);
        }));
        let link = "otterflo://signed-in?code=c1&state=s1".to_string();
        assert!(matches!(claim(dir.path(), vec![link.clone()]).await, Some(Claim::HandedOver)));
        let mut heard = heard;
        assert_eq!(tokio::time::timeout(std::time::Duration::from_secs(5), heard.recv()).await.unwrap(), Some(vec![link]));
    }
}
