//! The daemon's control socket (`contracts/workspace-view.md`, "Control socket"): a Unix
//! socket, `0600`, one JSON request per line and one JSON answer per line. What runs the view
//! (the runner, through the sandbox) asks it to save back, list changes, discard drafts, add
//! or remove repo folders, report the share roots it touched, and unmount.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::watch;

use crate::config::Hole;
use crate::view::View;

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
pub enum Request {
    Status,
    Changes,
    SaveBack,
    Discard {
        paths: Vec<String>,
    },
    DiscardAll,
    Hole {
        path: String,
        #[serde(default)]
        local: Option<PathBuf>,
    },
    Unhole {
        path: String,
    },
    /// The share roots touched since the last `roots` (`contracts/workspace-view.md`,
    /// "Reporting reads").
    Roots,
    Unmount,
}

/// Answers one request.
pub async fn answer(view: &View, request: Request, unmount: &watch::Sender<bool>) -> Value {
    let done = |result: crate::Result<()>| match result {
        Ok(()) => json!({ "ok": true }),
        Err(err) => json!({ "error": err.to_string() }),
    };
    match request {
        Request::Status => json!(view.stats()),
        Request::Changes => json!({ "changes": view.changes() }),
        Request::SaveBack => json!(view.save_back().await),
        Request::Discard { paths } => json!({ "discarded": view.discard(&paths) }),
        Request::DiscardAll => json!({ "discarded": view.discard_all() }),
        Request::Hole { path, local } => done(view.add_hole(Hole { path, local })),
        Request::Unhole { path } => done(view.remove_hole(&path)),
        Request::Roots => json!({ "roots": view.take_roots() }),
        Request::Unmount => {
            let _ = unmount.send(true);
            json!({ "ok": true })
        }
    }
}

/// Serves the socket until the process ends. A socket left by an earlier daemon is replaced.
pub async fn serve(
    view: Arc<View>,
    socket: &Path,
    unmount: watch::Sender<bool>,
) -> std::io::Result<tokio::task::JoinHandle<()>> {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::remove_file(socket);
    let listener = UnixListener::bind(socket)?;
    std::fs::set_permissions(socket, std::fs::Permissions::from_mode(0o600))?;
    let unmount = Arc::new(unmount);
    Ok(tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let view = view.clone();
            let unmount = unmount.clone();
            tokio::spawn(async move {
                let (read, mut write) = stream.into_split();
                let mut lines = BufReader::new(read).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let answer = match serde_json::from_str::<Request>(&line) {
                        Ok(request) => answer(&view, request, &unmount).await,
                        Err(err) => json!({ "error": format!("not a request: {err}") }),
                    };
                    let mut text = answer.to_string();
                    text.push('\n');
                    if write.write_all(text.as_bytes()).await.is_err() {
                        break;
                    }
                }
            });
        }
    }))
}

/// Sends one request and returns the answer.
pub async fn call(socket: &Path, request: &Value) -> std::io::Result<Value> {
    let stream = UnixStream::connect(socket).await?;
    let (read, mut write) = stream.into_split();
    let mut text = request.to_string();
    text.push('\n');
    write.write_all(text.as_bytes()).await?;
    let mut lines = BufReader::new(read).lines();
    let line = lines.next_line().await?.ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "the daemon hung up")
    })?;
    serde_json::from_str(&line)
        .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Harness;

    #[tokio::test]
    async fn the_socket_saves_back_and_unmounts() {
        let h = Harness::new(|s| {
            s.file("/Marketing/plan.md", b"# Plan\n");
        })
        .await;
        h.view
            .write_path("/Marketing/plan.md", b"# Plan v2\n")
            .await
            .unwrap();
        // Socket paths are short (about 100 bytes): not in the scratch folder.
        let socket = std::env::temp_dir().join(format!(
            "otterflo-fuse-{}.sock",
            &uuid::Uuid::new_v4().simple().to_string()[..8]
        ));
        let (unmount, mut unmounted) = watch::channel(false);
        serve(h.view.clone(), &socket, unmount).await.unwrap();

        let changes = call(&socket, &json!({ "op": "changes" })).await.unwrap();
        assert_eq!(changes["changes"][0]["path"], "/Marketing/plan.md");
        assert_eq!(changes["changes"][0]["kind"], "changed");
        assert_eq!(changes["changes"][0]["baseVersion"], 1);
        let saved = call(&socket, &json!({ "op": "save-back" })).await.unwrap();
        assert_eq!(saved["saved"], json!(["/Marketing/plan.md"]));
        let status = call(&socket, &json!({ "op": "status" })).await.unwrap();
        assert_eq!(status["listings"], 2);
        let bad = call(&socket, &json!({ "op": "explode" })).await.unwrap();
        assert!(bad["error"].as_str().unwrap().starts_with("not a request"));
        let hole = call(&socket, &json!({ "op": "hole", "path": "/" }))
            .await
            .unwrap();
        assert!(hole["error"].is_string());
        // The write above touched Marketing; asked again, nothing new.
        let roots = call(&socket, &json!({ "op": "roots" })).await.unwrap();
        assert_eq!(roots["roots"].as_array().unwrap().len(), 1);
        let again = call(&socket, &json!({ "op": "roots" })).await.unwrap();
        assert_eq!(again["roots"], json!([]));

        call(&socket, &json!({ "op": "unmount" })).await.unwrap();
        unmounted.changed().await.unwrap();
        assert!(*unmounted.borrow());
        let _ = std::fs::remove_file(socket);
    }
}
