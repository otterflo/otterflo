//! The local socket `otterflo-mcp` asks for tokens on (apps/desktop/mcp; contracts/agents-anywhere.md,
//! "Through the Otterflo app on this Mac", "The socket"): `~/Library/Application Support/Otterflo/mcp.sock`,
//! 0600 in the hook's 0700 folder, while the app runs. One JSON line asked, one answered, then
//! closed. Only a caller running as this user is answered (`getpeereid`); what it is given is
//! `AgentFiles::mcp_token`'s to decide.

use std::future::Future;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::time::Duration;

use otterflo_mcp::{MAX_LINE, TokenAnswer, TokenRequest};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

use crate::state::AppState;

/// A caller has this long to ask.
const READ_FOR: Duration = Duration::from_secs(5);

pub async fn listen(app: AppHandle) -> anyhow::Result<()> {
    let path = app.state::<AppState>().hook_dir()?.join(otterflo_mcp::SOCKET_NAME);
    let _ = std::fs::remove_file(&path);
    let listener = UnixListener::bind(&path)?;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    // The socket is ours: its owner is this user.
    let uid = std::fs::metadata(&path)?.uid();
    loop {
        let (stream, _) = listener.accept().await?;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            serve(stream, uid, |request| async move {
                let state = app.state::<AppState>();
                let name = state.known_workspace_name(&request.user_id, &request.workspace_id);
                state.folders().shared().agent_files.mcp_token(&request, name.as_deref()).await
            })
            .await;
        });
    }
}

/// One caller: its line read, answered by `answer`, and closed. A caller of another user, or a
/// line that isn't an ask, is closed without an answer.
pub async fn serve<F, Fut>(stream: UnixStream, uid: u32, answer: F)
where
    F: FnOnce(TokenRequest) -> Fut,
    Fut: Future<Output = TokenAnswer>,
{
    match stream.peer_cred() {
        Ok(cred) if cred.uid() == uid => {}
        Ok(cred) => {
            tracing::warn!("mcp socket: a caller of user {} was turned away", cred.uid());
            return;
        }
        Err(error) => {
            tracing::warn!("mcp socket: {error}");
            return;
        }
    }
    let (read, mut write) = stream.into_split();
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

    fn me() -> u32 {
        let dir = tempfile::tempdir().unwrap();
        std::fs::metadata(dir.path()).unwrap().uid()
    }

    async fn ask(line: &str, uid: u32) -> (String, Option<TokenRequest>) {
        let (app_side, mut helper_side) = UnixStream::pair().unwrap();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(None));
        let record = seen.clone();
        let server = tokio::spawn(serve(app_side, uid, move |request| async move {
            *record.lock().unwrap() = Some(request);
            TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, "Codex isn't connected to Acme in Otterflo. Turn it on in Settings › This Mac › Agents.")
        }));
        // A caller turned away may find the socket closed already.
        let _ = helper_side.write_all(line.as_bytes()).await;
        let mut answer = String::new();
        let _ = helper_side.read_to_string(&mut answer).await;
        server.await.unwrap();
        let request = seen.lock().unwrap().take();
        (answer, request)
    }

    #[tokio::test]
    async fn answers_one_line_with_one_line() {
        let (answer, request) = ask("{\"v\":1,\"userId\":\"u1\",\"workspaceId\":\"w1\",\"agent\":\"codex\",\"cwd\":\"/Users/alex/Code/acme\"}\n", me()).await;
        let request = request.expect("asked");
        assert_eq!((request.user_id.as_str(), request.workspace_id.as_str(), request.agent.as_str()), ("u1", "w1", "codex"));
        assert!(answer.ends_with('\n') && answer.matches('\n').count() == 1);
        let answer: TokenAnswer = serde_json::from_str(answer.trim()).unwrap();
        assert_eq!(answer.code.as_deref(), Some("not_connected"));
    }

    #[tokio::test]
    async fn turns_away_another_user_and_lines_that_arent_asks() {
        let (answer, request) = ask("{\"v\":1,\"userId\":\"u1\",\"workspaceId\":\"w1\",\"agent\":\"codex\"}\n", me().wrapping_add(1)).await;
        assert_eq!((answer.as_str(), request), ("", None));
        let (answer, request) = ask("hello\n", me()).await;
        assert_eq!((answer.as_str(), request), ("", None));
    }
}
