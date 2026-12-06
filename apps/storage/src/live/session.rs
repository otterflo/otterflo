//! One tab's socket (contracts/live.md, "Connecting"): its `hello`, its rates, its token, and the
//! rooms it joined.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket};
use bytes::Bytes;
use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, MissedTickBehavior};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::presence::{Arrival, ViewNode, Workspace};
use super::rate::Bucket;
use super::room::{JoinReply, JoinRequest, NodeInfo, RoomHandle, RoomMsg};
use super::wire::{self, ClientMessage, Code, Kind, Parsed, PresenceState, Reason, ServerMessage};
use super::{Live, clock_ms};
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db;
use crate::ops::{self, Caller};
use crate::repo_folders;

/// Frames waiting for a session's socket. A session this far behind is closed (1013) and
/// reconnects, rather than holding up its rooms.
const OUTBOUND: usize = 1024;

/// What rooms and the workspace send a session.
#[derive(Debug)]
pub enum Out {
    Text(Utf8Bytes),
    Binary(Bytes),
    /// The session is no longer in the room `room` holds `node` with: it forgets the room, then
    /// gets `left`.
    Left {
        node: Uuid,
        room: u64,
        reason: Reason,
    },
    Close {
        code: u16,
        reason: &'static str,
    },
}

/// How rooms and the workspace reach a session.
#[derive(Debug, Clone)]
pub struct SessionLink {
    tx: mpsc::Sender<Out>,
    behind: CancellationToken,
}

impl SessionLink {
    fn new(tx: mpsc::Sender<Out>) -> Self {
        Self {
            tx,
            behind: CancellationToken::new(),
        }
    }

    /// Queues a frame without waiting. A session whose queue is full has fallen behind: it is
    /// closed, and its client reconnects and syncs again.
    pub fn send(&self, out: Out) {
        if let Err(mpsc::error::TrySendError::Full(_)) = self.tx.try_send(out) {
            self.behind.cancel();
        }
    }

    pub fn text(&self, message: &ServerMessage) {
        self.send(Out::Text(message.text()));
    }

    pub fn error(&self, node: Option<Uuid>, code: Code, message: &str, version: Option<i32>) {
        self.text(&ServerMessage::Error {
            node,
            code,
            message,
            version,
        });
    }
}

/// A room the session is in.
struct Joined {
    handle: RoomHandle,
    kind: Kind,
}

enum Flow {
    Continue,
    Close(u16, &'static str),
    /// The client went away.
    Ended,
}

/// Runs one socket until it closes. The token was checked when it connected.
pub async fn run(state: AppState, access: Access, mut socket: WebSocket) {
    let live = state.live.clone();
    let timings = live.config.timings;
    let hello = tokio::time::timeout(timings.hello, first_text(&mut socket)).await;
    let hello = match hello {
        Ok(Some(text)) => match wire::parse(&text) {
            Parsed::Message(ClientMessage::Hello(hello)) => match hello.check() {
                Ok(()) => hello,
                Err(why) => return close(&mut socket, wire::CLOSE_BAD_HELLO, &why).await,
            },
            Parsed::Message(_) => {
                return close(
                    &mut socket,
                    wire::CLOSE_BAD_HELLO,
                    "the first frame must be hello",
                )
                .await;
            }
            Parsed::Invalid { message, .. } => {
                return close(&mut socket, wire::CLOSE_BAD_HELLO, &message).await;
            }
        },
        Ok(None) => return,
        Err(_) => {
            return close(
                &mut socket,
                wire::CLOSE_BAD_HELLO,
                "no hello within 10 seconds",
            )
            .await;
        }
    };
    let access = Arc::new(access);
    let node = view_node(&state, &access, hello.view.node).await;
    let (tx, rx) = mpsc::channel(OUTBOUND);
    let link = SessionLink::new(tx);
    let heard = Arc::new(AtomicU64::new(clock_ms()));
    let conn = live.next_id();
    let (workspace, registered) = live.arrive(
        &state,
        access.workspace_id,
        Arrival {
            tab: hello.tab,
            app: hello.app,
            state: hello.state,
            activity: hello.view.activity,
            node,
            access: access.clone(),
            link: link.clone(),
            conn,
            heard: heard.clone(),
        },
    );
    tracing::info!(session = %registered.session, "live session started");
    let welcome = ServerMessage::Welcome {
        session: &registered.session,
        people: &registered.people,
        limits: live.config.limits.into(),
    };
    if socket.send(Message::Text(welcome.text())).await.is_err() {
        finish(&live, &state, &workspace, &registered.session, conn);
        return;
    }
    let rates = live.config.rates;
    let mut session = Session {
        expires_at: expiry(&access, state.tokens.leeway()),
        state: state.clone(),
        live: live.clone(),
        workspace: workspace.clone(),
        id: registered.session.clone(),
        conn,
        access,
        link,
        heard,
        presence: hello.state,
        rooms: HashMap::new(),
        sync_rate: Bucket::new(rates.sync),
        awareness_rate: Bucket::new(rates.awareness),
        view_rate: Bucket::new(rates.view),
        other_rate: Bucket::new(rates.other),
    };
    session.run(socket, rx).await;
    session.leave_rooms().await;
    finish(&live, &state, &workspace, &registered.session, conn);
    tracing::info!(session = %registered.session, "live session ended");
}

/// After the socket closes: the session stays listed as `reconnecting` for the grace period,
/// then goes unless its tab came back.
fn finish(
    live: &Arc<Live>,
    state: &AppState,
    workspace: &Arc<Workspace>,
    id: &Arc<str>,
    conn: u64,
) {
    if !workspace.dropped(id, conn) {
        return;
    }
    let (live, workspace, id) = (live.clone(), workspace.clone(), id.clone());
    let grace = live.config.timings.reconnecting;
    let shutdown = state.shutdown.clone();
    tokio::spawn(async move {
        tokio::select! {
            _ = tokio::time::sleep(grace) => {}
            _ = shutdown.cancelled() => {}
        }
        if workspace.expire(&id, conn) {
            live.retire_if_idle(&workspace);
        }
    });
}

/// The first text frame, skipping pings; `None` if the socket closes first.
async fn first_text(socket: &mut WebSocket) -> Option<Utf8Bytes> {
    loop {
        match socket.recv().await? {
            Ok(Message::Text(text)) => return Some(text),
            Ok(Message::Binary(_)) => return Some(Utf8Bytes::from_static("binary")),
            Ok(Message::Ping(_) | Message::Pong(_)) => continue,
            Ok(Message::Close(_)) | Err(_) => return None,
        }
    }
}

async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    // A close reason is at most 123 bytes.
    let mut end = reason.len().min(123);
    while !reason.is_char_boundary(end) {
        end -= 1;
    }
    let _ = socket
        .send(Message::Close(Some(CloseFrame {
            code,
            reason: Utf8Bytes::from(&reason[..end]),
        })))
        .await;
}

/// When the token stops working, with the verifier's leeway.
fn expiry(access: &Access, leeway: u64) -> Instant {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Instant::now() + Duration::from_secs((access.expires_at + leeway).saturating_sub(now))
}

/// The file a view names, if the session's token may list it; otherwise the view goes without.
async fn view_node(state: &AppState, access: &Access, node: Option<Uuid>) -> Option<ViewNode> {
    let id = node?;
    let mut conn = state.db.acquire().await.ok()?;
    let row = db::live_node(&mut conn, access.workspace_id, id)
        .await
        .ok()??;
    access.can(row.root_id, Action::List).then_some(ViewNode {
        id,
        root: row.root_id,
        title: row.name,
    })
}

/// Whether a file is a page: markdown by name or media type.
fn is_markdown(name: &str, media_type: Option<&str>) -> bool {
    let lower = name.to_ascii_lowercase();
    [".md", ".markdown", ".mdx"]
        .iter()
        .any(|ending| lower.ends_with(ending))
        || media_type
            .and_then(|text| text.parse::<mime::Mime>().ok())
            .is_some_and(|mime| mime.essence_str() == "text/markdown")
}

struct Session {
    state: AppState,
    live: Arc<Live>,
    workspace: Arc<Workspace>,
    id: Arc<str>,
    conn: u64,
    access: Arc<Access>,
    expires_at: Instant,
    link: SessionLink,
    heard: Arc<AtomicU64>,
    presence: PresenceState,
    rooms: HashMap<Uuid, Joined>,
    sync_rate: Bucket,
    awareness_rate: Bucket,
    view_rate: Bucket,
    other_rate: Bucket,
}

impl Session {
    async fn run(&mut self, mut socket: WebSocket, mut outbound: mpsc::Receiver<Out>) {
        let timings = self.live.config.timings;
        let mut ping = tokio::time::interval_at(Instant::now() + timings.ping, timings.ping);
        ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let behind = self.link.behind.clone();
        let shutdown = self.state.shutdown.clone();
        loop {
            let flow = tokio::select! {
                incoming = socket.recv() => match incoming {
                    Some(Ok(message)) => {
                        self.heard.store(clock_ms(), Ordering::Relaxed);
                        self.inbound(message).await
                    }
                    Some(Err(_)) | None => Flow::Ended,
                },
                Some(out) = outbound.recv() => match self.outbound(out) {
                    Ok(Some(message)) => {
                        if socket.send(message).await.is_err() {
                            Flow::Ended
                        } else {
                            Flow::Continue
                        }
                    }
                    Ok(None) => Flow::Continue,
                    Err((code, reason)) => Flow::Close(code, reason),
                },
                _ = behind.cancelled() => Flow::Close(wire::CLOSE_OVERLOADED, "too far behind; reconnect"),
                _ = ping.tick() => {
                    let silent = clock_ms().saturating_sub(self.heard.load(Ordering::Relaxed));
                    // The text ping is for the client's own check; the WebSocket ping makes a
                    // browser answer, so a socket that went away goes quiet.
                    let alive = silent < timings.silence.as_millis() as u64
                        && socket.send(Message::Text(ServerMessage::Ping.text())).await.is_ok()
                        && socket.send(Message::Ping(Bytes::new())).await.is_ok();
                    if alive { Flow::Continue } else { Flow::Ended }
                }
                _ = tokio::time::sleep_until(self.expires_at) => {
                    Flow::Close(wire::CLOSE_UNAUTHORIZED, "token expired")
                }
                _ = shutdown.cancelled() => Flow::Close(wire::CLOSE_RESTARTING, "server restarting"),
            };
            match flow {
                Flow::Continue => {}
                Flow::Ended => return,
                Flow::Close(code, reason) => {
                    // Frames already queued for the client (an error, say) go before the close.
                    while let Ok(out) = outbound.try_recv() {
                        match self.outbound(out) {
                            Ok(Some(message)) => {
                                if socket.send(message).await.is_err() {
                                    return;
                                }
                            }
                            Ok(None) => {}
                            Err(_) => break,
                        }
                    }
                    close(&mut socket, code, reason).await;
                    return;
                }
            }
        }
    }

    /// A frame for the socket, if any; an `Err` closes it.
    fn outbound(&mut self, out: Out) -> Result<Option<Message>, (u16, &'static str)> {
        match out {
            Out::Text(text) => Ok(Some(Message::Text(text))),
            Out::Binary(data) => Ok(Some(Message::Binary(data))),
            Out::Left { node, room, reason } => {
                if !self.rooms.get(&node).is_some_and(|j| j.handle.id == room) {
                    // From a room the session already left.
                    return Ok(None);
                }
                self.rooms.remove(&node);
                Ok(Some(Message::Text(
                    ServerMessage::Left { node, reason }.text(),
                )))
            }
            Out::Close { code, reason } => Err((code, reason)),
        }
    }

    fn error(&self, node: Option<Uuid>, code: Code, message: &str) {
        self.link.error(node, code, message, None);
    }

    fn rate_limited(&self) -> Flow {
        self.error(None, Code::RateLimited, "Too many messages");
        Flow::Close(wire::CLOSE_TOO_MANY, "too many messages")
    }

    async fn inbound(&mut self, message: Message) -> Flow {
        let frame_bytes = self.live.config.limits.frame_bytes;
        match message {
            Message::Text(text) => {
                if text.len() > frame_bytes {
                    self.error(None, Code::TooLarge, "A frame is at most frameBytes");
                    return Flow::Continue;
                }
                match wire::parse(&text) {
                    Parsed::Message(message) => self.handle(message).await,
                    Parsed::Invalid { node, message } => {
                        self.error(node, Code::Invalid, &message);
                        Flow::Continue
                    }
                }
            }
            Message::Binary(data) => {
                if data.len() > frame_bytes {
                    self.error(None, Code::TooLarge, "A frame is at most frameBytes");
                    return Flow::Continue;
                }
                self.binary(data).await
            }
            Message::Ping(_) | Message::Pong(_) => Flow::Continue,
            Message::Close(_) => Flow::Ended,
        }
    }

    async fn binary(&mut self, data: Bytes) -> Flow {
        let Some((channel, node, payload)) = wire::parse_frame(&data) else {
            self.error(
                None,
                Code::Invalid,
                "A binary frame is [channel][node: 16 bytes][payload]",
            );
            return Flow::Continue;
        };
        let allowed = match channel {
            wire::SYNC => self.sync_rate.take(),
            wire::AWARENESS => self.awareness_rate.take(),
            _ => {
                self.error(
                    Some(node),
                    Code::Invalid,
                    "Channels are 0 (sync) and 1 (awareness)",
                );
                return Flow::Continue;
            }
        };
        if !allowed {
            return self.rate_limited();
        }
        let Some(joined) = self.rooms.get(&node) else {
            self.error(Some(node), Code::Invalid, "Join the room first");
            return Flow::Continue;
        };
        if channel == wire::SYNC && joined.kind != Kind::Page {
            self.error(Some(node), Code::Invalid, "Sync messages go to page rooms");
            return Flow::Continue;
        }
        let message = RoomMsg::Frame {
            session: self.id.clone(),
            channel,
            payload,
        };
        self.forward(node, message).await;
        Flow::Continue
    }

    /// Sends to a room the session is in. A room that has closed meanwhile is forgotten, and
    /// the client hears `left`.
    async fn forward(&mut self, node: Uuid, message: RoomMsg) {
        let Some(joined) = self.rooms.get(&node) else {
            return;
        };
        if !joined.handle.send(message).await {
            self.rooms.remove(&node);
            self.link.text(&ServerMessage::Left {
                node,
                reason: Reason::Closed,
            });
        }
    }

    async fn handle(&mut self, message: ClientMessage) -> Flow {
        let rate = match &message {
            ClientMessage::View(_) => self.view_rate.take(),
            ClientMessage::Unknown => true,
            _ => self.other_rate.take(),
        };
        if !rate {
            return self.rate_limited();
        }
        match message {
            ClientMessage::Hello(_) => {
                self.error(None, Code::Invalid, "hello comes once, first");
                Flow::Continue
            }
            ClientMessage::View(view) => {
                let checked = wire::check_state(view.state).and_then(|()| view.view.check());
                if let Err(why) = checked {
                    self.error(None, Code::Invalid, &why);
                    return Flow::Continue;
                }
                let node = view_node(&self.state, &self.access, view.view.node).await;
                self.workspace.update_view(
                    &self.id,
                    self.conn,
                    view.state,
                    view.view.activity,
                    node,
                );
                if view.state != self.presence {
                    self.presence = view.state;
                    for joined in self.rooms.values() {
                        joined
                            .handle
                            .send(RoomMsg::State {
                                session: self.id.clone(),
                                state: view.state,
                            })
                            .await;
                    }
                }
                Flow::Continue
            }
            ClientMessage::Token(refresh) => self.refresh(&refresh.token).await,
            ClientMessage::Join(join) => {
                self.join(join).await;
                Flow::Continue
            }
            ClientMessage::Leave(leave) => {
                if let Some(joined) = self.rooms.remove(&leave.node) {
                    joined
                        .handle
                        .send(RoomMsg::Leave {
                            session: self.id.clone(),
                            conn: self.conn,
                        })
                        .await;
                }
                Flow::Continue
            }
            ClientMessage::Seed(seed) => {
                let node = seed.node;
                self.send_to_page(
                    node,
                    RoomMsg::Seed {
                        session: self.id.clone(),
                        seed,
                    },
                )
                .await
            }
            ClientMessage::Flush(flush) => {
                let node = flush.node;
                self.send_to_page(
                    node,
                    RoomMsg::Flush {
                        session: self.id.clone(),
                        flush,
                    },
                )
                .await
            }
            ClientMessage::Merged(merged) => {
                let node = merged.node;
                self.send_to_page(
                    node,
                    RoomMsg::Merged {
                        session: self.id.clone(),
                        merged,
                    },
                )
                .await
            }
            ClientMessage::Unknown => Flow::Continue,
        }
    }

    async fn send_to_page(&mut self, node: Uuid, message: RoomMsg) -> Flow {
        match self.rooms.get(&node).map(|joined| joined.kind) {
            Some(Kind::Page) => self.forward(node, message).await,
            Some(Kind::Presence) => {
                self.error(Some(node), Code::NotPage, "This is a presence room")
            }
            None => self.error(Some(node), Code::Invalid, "Join the room first"),
        }
        Flow::Continue
    }

    /// A fresh token, for the same person in the same workspace. With fewer roots, the session
    /// leaves rooms it can no longer read and sees less of the others.
    async fn refresh(&mut self, token: &str) -> Flow {
        let fresh = match self.state.tokens.verify(token).await {
            Ok(fresh) => fresh,
            Err(err) => {
                // The old token holds until it expires.
                let message = crate::error::ApiError::from(err).message;
                self.error(None, Code::Invalid, &message);
                return Flow::Continue;
            }
        };
        if fresh.workspace_id != self.access.workspace_id
            || fresh.author.user_id != self.access.author.user_id
            || fresh.author.agent.is_some()
        {
            return Flow::Close(
                wire::CLOSE_FORBIDDEN,
                "a token for another workspace or person",
            );
        }
        let fresh = Arc::new(fresh);
        self.expires_at = expiry(&fresh, self.state.tokens.leeway());
        self.access = fresh.clone();
        self.workspace
            .update_access(&self.id, self.conn, fresh.clone());
        for joined in self.rooms.values() {
            joined
                .handle
                .send(RoomMsg::Access {
                    session: self.id.clone(),
                    access: fresh.clone(),
                })
                .await;
        }
        Flow::Continue
    }

    async fn join(&mut self, join: wire::Join) {
        let limits = self.live.config.limits;
        let node = join.node;
        if join.kind == Kind::Page && join.body.is_none() {
            self.error(
                Some(node),
                Code::Invalid,
                "A page room needs a body: whole or description",
            );
            return;
        }
        // Joining again starts over.
        if let Some(joined) = self.rooms.remove(&node) {
            joined
                .handle
                .send(RoomMsg::Leave {
                    session: self.id.clone(),
                    conn: self.conn,
                })
                .await;
        }
        if self.rooms.len() >= limits.rooms_per_session {
            self.error(
                Some(node),
                Code::TooManyRooms,
                &format!("A session is in at most {} rooms", limits.rooms_per_session),
            );
            return;
        }
        let info = match self.look_up(node, join.kind).await {
            Ok(info) => info,
            Err((code, message)) => {
                self.error(Some(node), code, &message);
                return;
            }
        };
        // A room that closes between the lookup and the join is opened again.
        for _ in 0..3 {
            let handle = self.workspace.room(&self.state, node);
            let (reply, replied) = oneshot::channel();
            let request = JoinRequest {
                session: self.id.clone(),
                conn: self.conn,
                access: self.access.clone(),
                link: self.link.clone(),
                kind: join.kind,
                body: join.body,
                have: join.have,
                state: self.presence,
                info,
                reply,
            };
            if !handle.send(RoomMsg::Join(Box::new(request))).await {
                continue;
            }
            match replied.await {
                Ok(JoinReply::Joined) => {
                    self.rooms.insert(
                        node,
                        Joined {
                            handle,
                            kind: join.kind,
                        },
                    );
                    return;
                }
                Ok(JoinReply::Refused(code, message)) => {
                    self.error(Some(node), code, &message);
                    return;
                }
                Ok(JoinReply::HeldElsewhere) => {
                    self.link.send(Out::Close {
                        code: wire::CLOSE_HELD_ELSEWHERE,
                        reason: "another storage instance holds this workspace's rooms",
                    });
                    return;
                }
                Err(_) => continue,
            }
        }
        self.error(
            Some(node),
            Code::Unavailable,
            "The room could not be opened; try again",
        );
    }

    /// The node, if the session may read it (and, for a page room, if it is one).
    async fn look_up(&self, node: Uuid, kind: Kind) -> Result<NodeInfo, (Code, String)> {
        let unavailable = || {
            (
                Code::Unavailable,
                "The database is not reachable".to_string(),
            )
        };
        let mut conn = self.state.db.acquire().await.map_err(|_| unavailable())?;
        let row = ops::node_for(&mut conn, &Caller::token(&self.access), node, Action::Read)
            .await
            .map_err(|err| match err.code {
                "not_found" => (Code::NotFound, err.message),
                "forbidden" => (Code::Forbidden, err.message),
                _ => unavailable(),
            })?;
        if kind == Kind::Page {
            let size = row.size.unwrap_or(0).max(0) as u64;
            if !row.is_file()
                || !is_markdown(&row.name, row.media_type.as_deref())
                || size > self.live.config.limits.page_bytes as u64
            {
                return Err((
                    Code::NotPage,
                    "Page rooms are for markdown files of at most pageBytes".into(),
                ));
            }
        }
        // Nothing inside a repo folder is written through the API (`repo_folders.rs`): a page
        // there is read only for everyone.
        let in_repo = row.is_file()
            && repo_folders::refuse_inside(&mut conn, self.access.workspace_id, row.id)
                .await
                .is_err();
        Ok(NodeInfo {
            root: row.root_id,
            version: row.version,
            in_repo,
        })
    }

    async fn leave_rooms(&mut self) {
        for (_, joined) in self.rooms.drain() {
            joined
                .handle
                .send(RoomMsg::Leave {
                    session: self.id.clone(),
                    conn: self.conn,
                })
                .await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_files() {
        assert!(is_markdown("Plan.md", None));
        assert!(is_markdown(
            "notes.MARKDOWN",
            Some("application/octet-stream")
        ));
        assert!(is_markdown("page.mdx", None));
        assert!(is_markdown("README", Some("text/markdown; charset=utf-8")));
        assert!(!is_markdown("photo.png", Some("image/png")));
        assert!(!is_markdown("plan.md.txt", Some("text/plain")));
    }
}
