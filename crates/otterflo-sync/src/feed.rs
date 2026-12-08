//! The live feed (`GET /v1/feed`, `contracts/change-events.md`) as a signal: when something
//! changes in the workspace, tell the listener, so File Provider enumerates the working set's
//! changes (`signalEnumerator`) within a second or so. The changes themselves always come from
//! `enumerate_changes`, never from the feed's events.

use std::sync::Arc;
use std::time::Duration;

use futures::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::watch;
use tokio::time::{Instant, sleep, sleep_until};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::http::header::SEC_WEBSOCKET_PROTOCOL;

use crate::engine::Engine;

/// Told when the workspace changed, and how the feed is doing.
#[uniffi::export(foreign)]
pub trait ChangeListener: Send + Sync {
    /// Something changed: enumerate changes (in Swift, `signalEnumerator(for: .workingSet)`).
    /// Several changes close together are one call.
    fn changes_available(&self);
    fn feed_status(&self, status: FeedStatus);
}

/// The feed's connection, for the app's sync status.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum FeedStatus {
    Connecting,
    Live,
    /// Not connected; it retries with a growing pause (at most 30 seconds).
    Offline {
        message: String,
    },
    Stopped,
}

/// Changes this close together make one signal.
const DEBOUNCE: Duration = Duration::from_millis(250);

/// The feed doesn't carry changes to items shared with the person (`contracts/person-shares.md`,
/// "On the Mac"), so while they have some, the listener is told this often to look anyway.
pub const SHARED_ITEMS_EVERY: Duration = Duration::from_secs(120);

/// A running feed. Dropping it doesn't stop it: call [`FeedHandle::stop`].
pub struct FeedHandle {
    stop: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl FeedHandle {
    pub fn stop(&self) {
        let _ = self.stop.send(true);
    }

    /// Stops the feed and waits for it to end.
    pub async fn stopped(self) {
        self.stop();
        let _ = self.task.await;
    }
}

/// Starts listening on the current Tokio runtime.
pub fn start_feed(engine: Arc<Engine>, listener: Arc<dyn ChangeListener>) -> FeedHandle {
    let (stop, stopped) = watch::channel(false);
    let task = tokio::spawn(run(engine, listener, stopped));
    FeedHandle { stop, task }
}

enum Ended {
    Stopped,
    /// The token expired (`4401`): connect again with a fresh one.
    Reconnect,
    /// The server can't replay from our cursor (`4410`): start from its position now.
    Reload,
    Failed(String),
}

#[derive(Deserialize)]
struct FeedMessage {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    event: Option<FeedEvent>,
}

#[derive(Deserialize)]
struct FeedEvent {
    #[serde(default)]
    seq: Option<i64>,
}

async fn run(
    engine: Arc<Engine>,
    listener: Arc<dyn ChangeListener>,
    mut stop: watch::Receiver<bool>,
) {
    let mut since = engine.state().cursor().ok().flatten();
    let mut failures: u32 = 0;
    loop {
        if *stop.borrow() {
            break;
        }
        listener.feed_status(FeedStatus::Connecting);
        match session(&engine, listener.as_ref(), &mut since, &mut stop).await {
            Ended::Stopped => break,
            Ended::Reconnect => failures = 0,
            Ended::Reload => {
                failures = 0;
                since = engine.client().cursor_now().await.ok();
                listener.changes_available();
            }
            Ended::Failed(message) => {
                failures += 1;
                tracing::debug!(%message, "the change feed is offline");
                listener.feed_status(FeedStatus::Offline { message });
                let pause = Duration::from_secs(u64::from(failures.min(5)).pow(2).clamp(1, 30));
                tokio::select! {
                    _ = sleep(pause) => {}
                    _ = stop.changed() => break,
                }
            }
        }
    }
    listener.feed_status(FeedStatus::Stopped);
}

async fn session(
    engine: &Engine,
    listener: &dyn ChangeListener,
    since: &mut Option<String>,
    stop: &mut watch::Receiver<bool>,
) -> Ended {
    let tokens = engine.client().tokens();
    let token = match tokens.get(None).await {
        Ok(token) => token,
        Err(err) => return Ended::Failed(err.to_string()),
    };
    // http → ws, https → wss.
    let base = token.storage_url.replacen("http", "ws", 1);
    let url = match since.as_deref() {
        Some(cursor) => format!("{base}/v1/feed?since={cursor}"),
        None => format!("{base}/v1/feed"),
    };
    let mut request = match url.into_client_request() {
        Ok(request) => request,
        Err(err) => return Ended::Failed(format!("feed address: {err}")),
    };
    // The token goes in a subprotocol, never in the URL.
    let protocols = match HeaderValue::from_str(&format!("otterflo.feed, bearer.{}", token.token)) {
        Ok(value) => value,
        Err(_) => return Ended::Failed("the storage token isn't a header value".into()),
    };
    request
        .headers_mut()
        .insert(SEC_WEBSOCKET_PROTOCOL, protocols);
    let connecting = tokio_tungstenite::connect_async(request);
    let (socket, _) = tokio::select! {
        connected = connecting => match connected {
            Ok(socket) => socket,
            Err(err) => return Ended::Failed(format!("the feed can't connect ({err})")),
        },
        _ = stop.changed() => return Ended::Stopped,
    };
    listener.feed_status(FeedStatus::Live);
    // Whatever happened while disconnected.
    listener.changes_available();
    let (mut write, mut read) = socket.split();
    let mut pending = false;
    let deadline = sleep_until(Instant::now() + Duration::from_secs(3600));
    tokio::pin!(deadline);
    let mut shared_tick =
        tokio::time::interval_at(Instant::now() + SHARED_ITEMS_EVERY, SHARED_ITEMS_EVERY);
    shared_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            message = read.next() => match message {
                None => return Ended::Failed("the feed closed".into()),
                Some(Err(err)) => return Ended::Failed(format!("the feed broke off ({err})")),
                Some(Ok(Message::Text(text))) => {
                    let Ok(message) = serde_json::from_str::<FeedMessage>(&text) else {
                        continue;
                    };
                    if message.kind != "event" {
                        continue;
                    }
                    if let Some(seq) = message.event.and_then(|event| event.seq) {
                        *since = Some(seq.to_string());
                    }
                    if !pending {
                        pending = true;
                        deadline.as_mut().reset(Instant::now() + DEBOUNCE);
                    }
                }
                Some(Ok(Message::Close(frame))) => {
                    let code = frame.map(|frame| u16::from(frame.code));
                    return match code {
                        Some(4401) => {
                            tokens.invalidate(None, &token.token).await;
                            Ended::Reconnect
                        }
                        Some(4410) => Ended::Reload,
                        other => Ended::Failed(format!("the feed closed ({other:?})")),
                    };
                }
                Some(Ok(_)) => {}
            },
            _ = &mut deadline, if pending => {
                pending = false;
                listener.changes_available();
            }
            _ = shared_tick.tick() => {
                if engine.has_shared_items() {
                    listener.changes_available();
                }
            }
            _ = stop.changed() => {
                let _ = write.send(Message::Close(None)).await;
                return Ended::Stopped;
            }
        }
    }
}
