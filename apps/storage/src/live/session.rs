//! One tab's socket (contracts/live.md, "Connecting"): its `hello`, its rates, its token, and the
//! rooms it joined.
//!
//! Every frame the client sends counts against a rate, whatever it holds. What the server sends
//! waits in a queue bounded in frames and in bytes, and a socket that doesn't take a frame within
//! the write timeout is dropped: a client that stops reading never holds the server's memory.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket};
use bytes::Bytes;
use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, MissedTickBehavior};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::presence::{Arrival, ViewNode, Workspace};
use super::rate::Bucket;
use super::room::{JoinReply, JoinRequest, RoomHandle, RoomMsg};
use super::wire::{self, ClientMessage, Code, Kind, Parsed, PresenceState, Reason, ServerMessage};
use super::{Live, clock_ms};
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db;
use crate::ops::{self, Caller};

/// Frames waiting for a session's socket, at most (`Limits::queued_bytes` bounds their bytes).
const OUTBOUND: usize = 1024;

/// Text frames up to this size are read before choosing their rate: a `view` is always small.
const SMALL_TEXT: usize = 4 * 1024;

/// How often, and how long, a join waits for the workspace's empty rooms to close.
const ROOMS_FULL_RETRIES: u32 = 10;
const ROOMS_FULL_WAIT: Duration = Duration::from_millis(100);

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

impl Out {
    fn bytes(&self) -> usize {
        match self {
            Out::Text(text) => text.len(),
            Out::Binary(data) => data.len(),
            Out::Left { .. } | Out::Close { .. } => 0,
        }
    }
}

/// How rooms and the workspace reach a session.
#[derive(Debug, Clone)]
pub struct SessionLink {
    tx: mpsc::Sender<Out>,
    behind: CancellationToken,
    queued: Arc<AtomicUsize>,
    max_queued: usize,
}

impl SessionLink {
    fn new(tx: mpsc::Sender<Out>, max_queued: usize) -> Self {
        Self {
            tx,
            behind: CancellationToken::new(),
            queued: Arc::new(AtomicUsize::new(0)),
            max_queued,
        }
    }

    /// Queues a frame without waiting. A session whose queue is full, in frames or in bytes,
    /// has fallen behind: it is closed, and its client reconnects and syncs again.
    pub fn send(&self, out: Out) {
        let size = out.bytes();
        let queued = self.queued.fetch_add(size, Ordering::Relaxed) + size;
        if queued > self.max_queued {
            self.queued.fetch_sub(size, Ordering::Relaxed);
            self.behind.cancel();
            return;
        }
        if let Err(err) = self.tx.try_send(out) {
            self.queued.fetch_sub(size, Ordering::Relaxed);
            if matches!(err, mpsc::error::TrySendError::Full(_)) {
                self.behind.cancel();
            }
        }
    }

    pub fn text(&self, message: &ServerMessage) {
        self.send(Out::Text(message.text()));
    }

    /// The session's socket task has ended.
    pub fn is_closed(&self) -> bool {
        self.tx.is_closed()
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
    /// The client went away, or stopped taking frames.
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
                Err(why) => return close(&mut socket, wire::CLOSE_BAD_HELLO, &why, timings).await,
            },
            Parsed::Message(_) => {
                let why = "the first frame must be hello";
                return close(&mut socket, wire::CLOSE_BAD_HELLO, why, timings).await;
            }
            Parsed::Invalid { message, .. } => {
                return close(&mut socket, wire::CLOSE_BAD_HELLO, &message, timings).await;
            }
        },
        Ok(None) => return,
        Err(_) => {
            let why = "no hello within 10 seconds";
            return close(&mut socket, wire::CLOSE_BAD_HELLO, why, timings).await;
        }
    };
    let access = Arc::new(access);
    let node = view_node(&state, &access, hello.view.node).await;
    let (tx, rx) = mpsc::channel(OUTBOUND);
    let link = SessionLink::new(tx, live.config.limits.queued_bytes);
    let heard = Arc::new(AtomicU64::new(clock_ms()));
    let conn = live.next_id();
    let arrived = live.arrive(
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
    let Ok((workspace, registered)) = arrived else {
        let why = "too many connections; try again later";
        return close(&mut socket, wire::CLOSE_OVERLOADED, why, timings).await;
    };
    tracing::info!(session = %registered.session, "live session started");
    let welcome = ServerMessage::Welcome {
        session: &registered.session,
        people: &registered.people,
        limits: live.config.limits.into(),
    };
    if !write(
        &mut socket,
        Message::Text(welcome.text()),
        timings.write_timeout,
    )
    .await
    {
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

/// Sends a frame; `false` when the socket fails or doesn't take it within `wait`.
async fn write(socket: &mut WebSocket, message: Message, wait: Duration) -> bool {
    matches!(
        tokio::time::timeout(wait, socket.send(message)).await,
        Ok(Ok(()))
    )
}

async fn close(socket: &mut WebSocket, code: u16, reason: &str, timings: super::Timings) {
    // A close reason is at most 123 bytes.
    let mut end = reason.len().min(123);
    while !reason.is_char_boundary(end) {
        end -= 1;
    }
    let frame = Message::Close(Some(CloseFrame {
        code,
        reason: Utf8Bytes::from(&reason[..end]),
    }));
    write(socket, frame, timings.write_timeout).await;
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
                    // A write that waits on a client that stopped reading gives way to the
                    // write timeout, to falling behind, to the token's expiry and to a restart.
                    Ok(Some(message)) => tokio::select! {
                        sent = write(&mut socket, message, timings.write_timeout) => {
                            if sent { Flow::Continue } else { Flow::Ended }
                        }
                        _ = behind.cancelled() => Flow::Ended,
                        _ = tokio::time::sleep_until(self.expires_at) => {
                            Flow::Close(wire::CLOSE_UNAUTHORIZED, "token expired")
                        }
                        _ = shutdown.cancelled() => {
                            Flow::Close(wire::CLOSE_RESTARTING, "server restarting")
                        }
                    },
                    Ok(None) => Flow::Continue,
                    Err((code, reason)) => Flow::Close(code, reason),
                },
                _ = behind.cancelled() => Flow::Close(wire::CLOSE_OVERLOADED, "too far behind; reconnect"),
                _ = ping.tick() => {
                    let silent = clock_ms().saturating_sub(self.heard.load(Ordering::Relaxed));
                    // The text ping is for the client's own check; the WebSocket ping makes a
                    // browser answer, so a socket that went away goes quiet.
                    let alive = silent < timings.silence.as_millis() as u64
                        && write(&mut socket, Message::Text(ServerMessage::Ping.text()), timings.write_timeout).await
                        && write(&mut socket, Message::Ping(Bytes::new()), timings.write_timeout).await;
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
                    // Out of every room first, so nothing new is queued for a socket that's
                    // closing (after a 4401, no more of anyone's edits).
                    self.leave_rooms().await;
                    // What was queued before the close (an error, say) goes first, unless the
                    // client is behind on it, within a short deadline.
                    let deadline = Instant::now() + timings.close_drain;
                    let queued = if code == wire::CLOSE_OVERLOADED {
                        0
                    } else {
                        outbound.len()
                    };
                    for _ in 0..queued {
                        let Ok(out) = outbound.try_recv() else {
                            break;
                        };
                        match self.outbound(out) {
                            Ok(Some(message)) => {
                                let left = deadline.saturating_duration_since(Instant::now());
                                if !write(&mut socket, message, left).await {
                                    return;
                                }
                            }
                            Ok(None) => {}
                            Err(_) => break,
                        }
                    }
                    close(&mut socket, code, reason, timings).await;
                    return;
                }
            }
        }
    }

    /// A frame for the socket, if any; an `Err` closes it.
    fn outbound(&mut self, out: Out) -> Result<Option<Message>, (u16, &'static str)> {
        self.link.queued.fetch_sub(out.bytes(), Ordering::Relaxed);
        match out {
            Out::Text(text) => Ok(Some(Message::Text(text))),
            Out::Binary(data) => Ok(Some(Message::Binary(data))),
            Out::Left { node, room, reason } => {
                if !self.rooms.get(&node).is_some_and(|j| j.handle.id == room) {
                    // From a room the session already left.
                    return Ok(None);
                }
                self.forget_room(node);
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

    /// Takes the room out of the session's list, giving the person's room back.
    fn forget_room(&mut self, node: Uuid) -> Option<Joined> {
        let joined = self.rooms.remove(&node)?;
        self.workspace
            .give_room(&self.access.author.user_id, joined.kind);
        Some(joined)
    }

    /// Every frame counts against a rate: sync and awareness frames against theirs, a small
    /// `view` against its own, and everything else (other messages, unknown or invalid ones,
    /// oversized frames, bad channels, pings) against the rest.
    async fn inbound(&mut self, message: Message) -> Flow {
        let frame_bytes = self.live.config.limits.frame_bytes;
        match message {
            Message::Text(text) => {
                let parsed = (text.len() <= SMALL_TEXT).then(|| wire::parse(&text));
                let view = matches!(parsed, Some(Parsed::Message(ClientMessage::View(_))));
                let allowed = if view {
                    self.view_rate.take()
                } else {
                    self.other_rate.take()
                };
                if !allowed {
                    return self.rate_limited();
                }
                if text.len() > frame_bytes {
                    self.error(None, Code::TooLarge, "A frame is at most frameBytes");
                    return Flow::Continue;
                }
                match parsed.unwrap_or_else(|| wire::parse(&text)) {
                    Parsed::Message(message) => self.handle(message).await,
                    Parsed::Invalid { node, message } => {
                        self.error(node, Code::Invalid, &message);
                        Flow::Continue
                    }
                }
            }
            Message::Binary(data) => {
                let allowed = match data.first() {
                    Some(&wire::SYNC) => self.sync_rate.take(),
                    Some(&wire::AWARENESS) => self.awareness_rate.take(),
                    _ => self.other_rate.take(),
                };
                if !allowed {
                    return self.rate_limited();
                }
                if data.len() > frame_bytes {
                    self.error(None, Code::TooLarge, "A frame is at most frameBytes");
                    return Flow::Continue;
                }
                self.binary(data).await
            }
            Message::Ping(_) => {
                if self.other_rate.take() {
                    Flow::Continue
                } else {
                    self.rate_limited()
                }
            }
            Message::Pong(_) => {
                if self.other_rate.take() {
                    Flow::Continue
                } else {
                    self.rate_limited()
                }
            }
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
        if channel != wire::SYNC && channel != wire::AWARENESS {
            self.error(
                Some(node),
                Code::Invalid,
                "Channels are 0 (sync) and 1 (awareness)",
            );
            return Flow::Continue;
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
            self.forget_room(node);
            self.link.text(&ServerMessage::Left {
                node,
                reason: Reason::Closed,
            });
        }
    }

    async fn handle(&mut self, message: ClientMessage) -> Flow {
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
                if let Some(joined) = self.forget_room(leave.node) {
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
        if let Some(joined) = self.forget_room(node) {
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
        if let Err((code, message)) = self.look_up(node, join.kind).await {
            self.error(Some(node), code, &message);
            return;
        }
        let user_id = self.access.author.user_id.clone();
        if !self
            .workspace
            .take_room(&user_id, join.kind, &self.live.config)
        {
            self.error(
                Some(node),
                Code::TooManyRooms,
                &format!(
                    "One person is in at most {} rooms, {} of them pages, at once",
                    limits.rooms_per_person, limits.page_rooms_per_person
                ),
            );
            return;
        }
        match self.enter(node, &join).await {
            Ok(handle) => {
                self.rooms.insert(
                    node,
                    Joined {
                        handle,
                        kind: join.kind,
                    },
                );
            }
            Err(Some((code, message))) => {
                self.workspace.give_room(&user_id, join.kind);
                self.error(Some(node), code, &message);
            }
            Err(None) => {
                self.workspace.give_room(&user_id, join.kind);
                self.link.send(Out::Close {
                    code: wire::CLOSE_HELD_ELSEWHERE,
                    reason: "another storage instance holds this workspace's rooms",
                });
            }
        }
    }

    /// Asks the node's room to take the session. A room that closes in between is opened again;
    /// with the workspace's rooms (or page rooms) full, it waits a moment for empty ones to
    /// close. `Err(None)`: another instance holds the room.
    async fn enter(
        &mut self,
        node: Uuid,
        join: &wire::Join,
    ) -> Result<RoomHandle, Option<(Code, String)>> {
        let mut gone = 0;
        let mut full = 0;
        let rooms_full = || {
            Some((
                Code::TooManyRooms,
                "This workspace has as many rooms open as it may; try again later".to_string(),
            ))
        };
        loop {
            let handle = match self.workspace.room(&self.state, node, join.kind) {
                Ok(handle) => handle,
                Err(_) if full < ROOMS_FULL_RETRIES => {
                    full += 1;
                    tokio::time::sleep(ROOMS_FULL_WAIT).await;
                    continue;
                }
                Err(_) => return Err(rooms_full()),
            };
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
                reply,
            };
            if handle.send(RoomMsg::Join(Box::new(request))).await {
                match replied.await {
                    Ok(JoinReply::Joined) => return Ok(handle),
                    Ok(JoinReply::Refused(code, message)) => return Err(Some((code, message))),
                    Ok(JoinReply::HeldElsewhere) => return Err(None),
                    Ok(JoinReply::Full) if full < ROOMS_FULL_RETRIES => {
                        full += 1;
                        tokio::time::sleep(ROOMS_FULL_WAIT).await;
                        continue;
                    }
                    Ok(JoinReply::Full) => return Err(rooms_full()),
                    Err(_) => {}
                }
            }
            gone += 1;
            if gone == 3 {
                return Err(Some((
                    Code::Unavailable,
                    "The room could not be opened; try again".into(),
                )));
            }
        }
    }

    /// Whether the session may read the node (and, for a page room, whether it is one). The
    /// room checks again with its own lookup.
    async fn look_up(&self, node: Uuid, kind: Kind) -> Result<(), (Code, String)> {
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
        Ok(())
    }

    /// Leaves every room. A room too busy to take the leave soon finds the session's socket
    /// gone on its next tick, and lets it go then.
    async fn leave_rooms(&mut self) {
        let wait = self.live.config.timings.dispatch_wait;
        let nodes: Vec<Uuid> = self.rooms.keys().copied().collect();
        for node in nodes {
            if let Some(joined) = self.forget_room(node) {
                let leave = RoomMsg::Leave {
                    session: self.id.clone(),
                    conn: self.conn,
                };
                joined.handle.send_within(leave, wait).await;
            }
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

    #[tokio::test]
    async fn the_queue_is_bounded_in_bytes() {
        let (tx, mut rx) = mpsc::channel(OUTBOUND);
        let link = SessionLink::new(tx, 10);
        link.send(Out::Binary(Bytes::from_static(b"12345")));
        link.send(Out::Binary(Bytes::from_static(b"12345")));
        assert!(!link.behind.is_cancelled());
        // One byte past the bound: dropped, and the session is behind.
        link.send(Out::Binary(Bytes::from_static(b"x")));
        assert!(link.behind.is_cancelled());
        assert_eq!(link.queued.load(Ordering::Relaxed), 10);
        assert!(rx.try_recv().is_ok() && rx.try_recv().is_ok() && rx.try_recv().is_err());
    }
}
