//! The local endpoint `otterflo-hook` writes to (apps/desktop/hook): one JSON line for each file
//! Claude Code changed. A socket in the helpers' folder (`~/Library/Application Support/Otterflo/hook.sock`
//! on a Mac, 0600 in a 0700 folder) or a named pipe on Windows (`otterflo_mcp::local`), so only this
//! user connects; anything that isn't an edit inside a drive or a workspace folder is dropped.

use otterflo_mcp::local::{Endpoint, Listener};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

use crate::hook_protocol::{self, Edit};
use crate::state::AppState;

/// A line longer than this is not from the helper.
const MAX_LINE: u64 = 64 * 1024;

pub async fn listen(app: AppHandle) -> anyhow::Result<()> {
    let dir = app.state::<AppState>().hook_dir()?;
    let mut listener = Listener::bind(&Endpoint::in_dir(&dir, hook_protocol::HOOK_ENDPOINT))?;
    loop {
        let stream = listener.accept().await?;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stream.take(MAX_LINE)).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(edit) = serde_json::from_str::<Edit>(&line) {
                    app.state::<AppState>().record_edit(edit);
                }
            }
        });
    }
}
