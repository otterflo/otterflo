//! The local endpoint `otterflo-mcp` asks for tokens on (apps/desktop/mcp; contracts/agents-anywhere.md,
//! "Through the Otterflo app on this Mac", "The socket"): `~/Library/Application Support/Otterflo/mcp.sock`
//! on a Mac, 0600 in the hook's 0700 folder, while the app runs; on Linux the same in
//! `~/.local/share/otterflo`; on Windows a named pipe (`otterflo_mcp::local`). One JSON line asked,
//! one answered, then closed. Only a caller running as this user is answered (`peer_cred` on macOS
//! and Linux; the pipe's name and security on Windows); what it is given is
//! `AgentFiles::mcp_token`'s to decide, or, for `otterflo-mcp --local`, `AgentFiles::local_launch`'s
//! (how to start one of the person's own servers on this computer).

use std::future::Future;
use std::time::Duration;

use otterflo_mcp::local::{Endpoint, Listener};
use otterflo_mcp::{MAX_LINE, TokenAnswer, TokenRequest};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

use crate::state::AppState;

/// A caller has this long to ask.
const READ_FOR: Duration = Duration::from_secs(5);

pub async fn listen(app: AppHandle) -> anyhow::Result<()> {
    let dir = app.state::<AppState>().hook_dir()?;
    let mut listener = Listener::bind(&Endpoint::in_dir(&dir, otterflo_mcp::ENDPOINT))?;
    loop {
        // Callers of another user are turned away by the listener.
        let stream = listener.accept().await?;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            serve(stream, |request| async move {
                let state = app.state::<AppState>();
                let name = state.known_workspace_name(&request.user_id, &request.workspace_id);
                state.folders().shared().agent_files.answer_ask(&request, name.as_deref()).await
            })
            .await;
        });
    }
}

/// One caller: its line read, answered by `answer`, and closed. A line that isn't an ask is
/// closed without an answer.
pub async fn serve<S, F, Fut>(stream: S, answer: F)
where
    S: AsyncRead + AsyncWrite,
    F: FnOnce(TokenRequest) -> Fut,
    Fut: Future<Output = TokenAnswer>,
{
    let (read, mut write) = tokio::io::split(stream);
    let mut line = String::new();
    let read = tokio::time::timeout(READ_FOR, BufReader::new(read.take(MAX_LINE as u64)).read_line(&mut line)).await;
    if !matches!(read, Ok(Ok(count)) if count > 0) {
        return;
    }
    let request: TokenRequest = match serde_json::from_str(line.trim()) {
        Ok(request) => request,
        Err(error) => {
            tracing::debug!("mcp socket: not an ask: {error}");
            return;
        }
    };
    let agent = request.agent.clone();
    let answer = answer(request).await;
    if !answer.ok {
        tracing::info!("mcp socket: {agent}: {}", answer.code.as_deref().unwrap_or("refused"));
    }
    let Ok(mut out) = serde_json::to_vec(&answer) else { return };
    out.push(b'\n');
    let _ = write.write_all(&out).await;
    let _ = write.shutdown().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn ask(line: &str) -> (String, Option<TokenRequest>) {
        let (app_side, mut helper_side) = tokio::io::duplex(1 << 16);
        let seen = std::sync::Arc::new(std::sync::Mutex::new(None));
        let record = seen.clone();
        let server = tokio::spawn(serve(app_side, move |request| async move {
            *record.lock().unwrap() = Some(request);
            TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, "Codex isn't connected to Acme in Otterflo. Turn it on in Settings › This computer › Agents.")
        }));
        let _ = helper_side.write_all(line.as_bytes()).await;
        let mut answer = String::new();
        let _ = helper_side.read_to_string(&mut answer).await;
        server.await.unwrap();
        let request = seen.lock().unwrap().take();
        (answer, request)
    }

    #[tokio::test]
    async fn answers_one_line_with_one_line() {
        let (answer, request) = ask("{\"v\":1,\"userId\":\"u1\",\"workspaceId\":\"w1\",\"agent\":\"codex\",\"cwd\":\"/Users/alex/Code/acme\"}\n").await;
        let request = request.expect("asked");
        assert_eq!((request.user_id.as_str(), request.workspace_id.as_str(), request.agent.as_str()), ("u1", "w1", "codex"));
        assert!(answer.ends_with('\n') && answer.matches('\n').count() == 1);
        let answer: TokenAnswer = serde_json::from_str(answer.trim()).unwrap();
        assert_eq!(answer.code.as_deref(), Some("not_connected"));
    }

    #[tokio::test]
    async fn closes_on_lines_that_arent_asks() {
        let (answer, request) = ask("hello\n").await;
        assert_eq!((answer.as_str(), request), ("", None));
    }
}
