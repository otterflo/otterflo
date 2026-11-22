//! The live change feed: `GET /v1/feed` (contracts/change-events.md).
//!
//! Every commit sends `NOTIFY otterflo_changes` in its transaction, so each instance hears about
//! every change once it is committed. Each instance runs one listener that hands notices to the
//! sessions of that workspace through a [`Hub`]. Sessions treat notices as hints: they deliver an
//! event straight away only if it is the next `seq` they expect, and otherwise read the journal
//! (`storage.changes`), so a client never sees a gap or a duplicate.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use sqlx::postgres::PgListener;
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::{Notify, broadcast};
use tokio::time::{Instant, MissedTickBehavior};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::AppState;
use crate::auth::{Access, Action};
use crate::db;
use crate::model::{Event, FeedMessage};

/// How often an open feed sends `{"type":"ping"}`.
pub const PING_INTERVAL: Duration = Duration::from_secs(25);

/// Close code when the access token expires; the client reconnects with a fresh token.
pub const CLOSE_UNAUTHORIZED: u16 = 4401;
/// Close code when the feed can't replay from the client's cursor (ahead of the journal, or not
/// a cursor); the client reloads the tree with `GET /v1/tree` and reconnects with its cursor.
pub const CLOSE_RELOAD: u16 = 4410;
/// Close code when the token's workspace has no storage.
pub const CLOSE_NOT_FOUND: u16 = 4404;
const CLOSE_GOING_AWAY: u16 = 1001;
const CLOSE_INTERNAL: u16 = 1011;
const CLOSE_TRY_AGAIN: u16 = 1013;

const CHANNEL_CAPACITY: usize = 256;
const JOURNAL_PAGE: i64 = 500;

/// What a session hears from the listener.
#[derive(Debug, Clone)]
pub enum Notice {
    /// A committed event.
    Event(Arc<Event>),
    /// Something was committed (or may have been, after a reconnect): read the journal.
    Check,
}

/// Fans notices out to the open feeds of each workspace on this instance.
#[derive(Default)]
pub struct Hub {
    channels: Mutex<HashMap<Uuid, broadcast::Sender<Notice>>>,
}

impl Hub {
    fn channels(&self) -> MutexGuard<'_, HashMap<Uuid, broadcast::Sender<Notice>>> {
        self.channels
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn subscribe(&self, workspace_id: Uuid) -> broadcast::Receiver<Notice> {
        let mut channels = self.channels();
        channels.retain(|_, sender| sender.receiver_count() > 0);
        channels
            .entry(workspace_id)
            .or_insert_with(|| broadcast::channel(CHANNEL_CAPACITY).0)
            .subscribe()
    }

    pub fn publish(&self, workspace_id: Uuid, notice: Notice) {
        if let Some(sender) = self.channels().get(&workspace_id) {
            let _ = sender.send(notice);
        }
    }

    /// Tells every session to read the journal.
    pub fn check_all(&self) {
        for sender in self.channels().values() {
            let _ = sender.send(Notice::Check);
        }
    }

    /// Handles one `NOTIFY` payload (see [`db::notify_payload`]).
    pub fn deliver(&self, payload: &str) {
        if let Ok(event) = serde_json::from_str::<Event>(payload) {
            self.publish(event.workspace_id, Notice::Event(Arc::new(event)));
            return;
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Announcement {
            workspace_id: Uuid,
        }
        match serde_json::from_str::<Announcement>(payload) {
            Ok(short) => self.publish(short.workspace_id, Notice::Check),
            Err(err) => tracing::warn!(error = %err, "unexpected change notification"),
        }
    }
}

/// Listens on `otterflo_changes` until shutdown, reconnecting as needed. `relay` is woken on
/// every change so the Redis relay doesn't have to poll.
pub async fn listen(
    pool: PgPool,
    hub: Arc<Hub>,
    relay: Option<Arc<Notify>>,
    shutdown: CancellationToken,
) {
    loop {
        let result = listen_once(&pool, &hub, relay.as_deref(), &shutdown).await;
        if shutdown.is_cancelled() {
            return;
        }
        if let Err(err) = result {
            tracing::warn!(error = %err, "change listener lost its connection; reconnecting");
        }
        tokio::select! {
            _ = shutdown.cancelled() => return,
            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
        }
    }
}

async fn listen_once(
    pool: &PgPool,
    hub: &Hub,
    relay: Option<&Notify>,
    shutdown: &CancellationToken,
) -> sqlx::Result<()> {
    let wake_relay = || {
        if let Some(relay) = relay {
            relay.notify_one();
        }
    };
    let mut listener = PgListener::connect_with(pool).await?;
    listener.listen(db::NOTIFY_CHANNEL).await?;
    // Changes committed while nobody was listening are in the journal.
    hub.check_all();
    wake_relay();
    loop {
        let next = tokio::select! {
            _ = shutdown.cancelled() => return Ok(()),
            next = listener.try_recv() => next?,
        };
        match next {
            Some(notification) => hub.deliver(notification.payload()),
            // The connection dropped and was re-established: notices may have been missed.
            None => hub.check_all(),
        }
        wake_relay();
    }
}

/// Runs one feed until the client leaves, the token expires or the service shuts down.
pub async fn run(state: AppState, access: Access, since: Option<i64>, mut socket: WebSocket) {
    // Subscribe before reading the journal, so nothing committed in between is missed.
    let mut notices = state.hub.subscribe(access.workspace_id);
    let head = {
        let Some(mut conn) = acquire(&state, &mut socket).await else {
            return;
        };
        db::current_seq(&mut conn, access.workspace_id).await
    };
    let mut last = match (since, head) {
        (Some(seq), Ok(head)) if seq > head => {
            close(
                &mut socket,
                CLOSE_RELOAD,
                "cursor is not in the journal; reload the tree",
            )
            .await;
            return;
        }
        (Some(seq), Ok(_)) => seq,
        // Without a cursor the feed starts at the current position.
        (None, Ok(seq)) => seq,
        (_, Err(err)) if err.status == axum::http::StatusCode::NOT_FOUND => {
            close(&mut socket, CLOSE_NOT_FOUND, "workspace not found").await;
            return;
        }
        (_, Err(_)) => {
            close(&mut socket, CLOSE_INTERNAL, "internal error").await;
            return;
        }
    };
    if catch_up(&state, &access, &mut last, &mut socket)
        .await
        .is_err()
    {
        return;
    }

    let expiry = tokio::time::sleep(until_expiry(&access, state.tokens.leeway()));
    tokio::pin!(expiry);
    let mut ping = tokio::time::interval_at(Instant::now() + state.feed_ping, state.feed_ping);
    ping.set_missed_tick_behavior(MissedTickBehavior::Delay);

    loop {
        tokio::select! {
            notice = notices.recv() => {
                let step = match notice {
                    Ok(Notice::Event(event)) if event.seq <= last => Ok(()),
                    Ok(Notice::Event(event)) if event.seq == last + 1 => {
                        last = event.seq;
                        send_event(&mut socket, &access, &event).await
                    }
                    // A gap, a bare announcement, a reconnect or a slow consumer: the journal has it all.
                    Ok(_) | Err(RecvError::Lagged(_)) => catch_up(&state, &access, &mut last, &mut socket).await,
                    Err(RecvError::Closed) => Err(()),
                };
                if step.is_err() {
                    return;
                }
            }
            incoming = socket.recv() => match incoming {
                // The WebSocket layer answers pings itself; anything else from the client is ignored.
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return,
                Some(Ok(_)) => {}
            },
            _ = ping.tick() => {
                if send(&mut socket, &FeedMessage::Ping).await.is_err() {
                    return;
                }
            }
            _ = &mut expiry => {
                close(&mut socket, CLOSE_UNAUTHORIZED, "token expired").await;
                return;
            }
            _ = state.shutdown.cancelled() => {
                close(&mut socket, CLOSE_GOING_AWAY, "server shutting down").await;
                return;
            }
        }
    }
}

/// Accepts the WebSocket only to close it: browsers can read a close code, not an HTTP status.
pub async fn reject(mut socket: WebSocket, code: u16, reason: String) {
    close(&mut socket, code, &reason).await;
}

/// Close code for a refused token.
pub fn rejection_code(keys_unavailable: bool) -> u16 {
    if keys_unavailable {
        CLOSE_TRY_AGAIN
    } else {
        CLOSE_UNAUTHORIZED
    }
}

fn until_expiry(access: &Access, leeway: u64) -> Duration {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Duration::from_secs((access.expires_at + leeway).saturating_sub(now))
}

async fn acquire(
    state: &AppState,
    socket: &mut WebSocket,
) -> Option<sqlx::pool::PoolConnection<sqlx::Postgres>> {
    match state.db.acquire().await {
        Ok(conn) => Some(conn),
        Err(err) => {
            tracing::warn!(error = %err, "feed could not reach the database");
            close(socket, CLOSE_TRY_AGAIN, "database unavailable").await;
            None
        }
    }
}

/// Sends every event after `last` from the journal, and advances `last`.
async fn catch_up(
    state: &AppState,
    access: &Access,
    last: &mut i64,
    socket: &mut WebSocket,
) -> Result<(), ()> {
    loop {
        let events = {
            let mut conn = acquire(state, socket).await.ok_or(())?;
            match db::changes_after(&mut conn, access.workspace_id, *last, JOURNAL_PAGE).await {
                Ok(events) => events,
                Err(err) => {
                    tracing::warn!(error = %err, "feed could not read the journal");
                    close(socket, CLOSE_TRY_AGAIN, "database unavailable").await;
                    return Err(());
                }
            }
        };
        let page_full = events.len() as i64 == JOURNAL_PAGE;
        for event in &events {
            *last = event.seq;
            send_event(socket, access, event).await?;
        }
        if !page_full {
            return Ok(());
        }
    }
}

/// Sends the event if the token may list its root. A token that can list only the root the node
/// left gets the move without where the node went: `parentId`, `name` and `path` are null.
/// The position moves on either way.
async fn send_event(socket: &mut WebSocket, access: &Access, event: &Event) -> Result<(), ()> {
    let message = FeedMessage::Event { event };
    if access.can(event.root_id, Action::List) {
        return send(socket, &message).await;
    }
    let left_view = event
        .from_root_id
        .is_some_and(|root| access.can(root, Action::List));
    if !left_view {
        return Ok(());
    }
    let mut message = serde_json::to_value(message).map_err(|_| ())?;
    for field in ["parentId", "name", "path"] {
        message["event"][field] = Value::Null;
    }
    send(socket, &message).await
}

async fn send(socket: &mut WebSocket, message: &impl Serialize) -> Result<(), ()> {
    let text = serde_json::to_string(message).map_err(|_| ())?;
    socket
        .send(Message::Text(Utf8Bytes::from(text)))
        .await
        .map_err(|_| ())
}

async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    // A close reason is at most 123 bytes.
    let mut end = reason.len().min(123);
    while !reason.is_char_boundary(end) {
        end -= 1;
    }
    let reason = &reason[..end];
    let _ = socket
        .send(Message::Close(Some(CloseFrame {
            code,
            reason: Utf8Bytes::from(reason),
        })))
        .await;
}
