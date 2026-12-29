//! One open file's room (contracts/live.md, "Rooms", "Saving" and "Snapshots"), run by one task.
//!
//! Every room passes awareness between its sessions. A page room also holds the page as a Yjs
//! document: the first session that may write builds it from the file's latest version (the
//! seed), sessions sync with it, and one of them, the writer, turns it back into markdown and
//! saves it through the room as a version stamped with the people who edited it. Versions the
//! room didn't save reach it from the change feed and go to the writer to merge. The document is
//! kept in `storage.live_rooms` while the room is open and for a while after.
//!
//! Everything yrs does with what a client sent runs under `catch_unwind`. The room never keeps
//! changes that wait on others it doesn't have (yrs can't always encode those again), and a
//! document yrs fails on is let go without being saved: its sessions rejoin from the last
//! snapshot, and a drop guard takes the room out of the registry however its task ends.
//!
//! Logs name nodes and sessions, never what a document or an awareness entry says.

use std::collections::HashSet;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use bytes::Bytes;
use chrono::{DateTime, Utc};
use tokio::sync::{mpsc, oneshot};
use tokio::time::MissedTickBehavior;
use uuid::Uuid;
use yrs::sync::{AwarenessUpdate, SyncMessage};
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{Doc, ReadTxn, StateVector, Transact, Update, WriteTxn};

use super::awareness::Awareness;
use super::presence::Workspace;
use super::session::{Out, SessionLink};
use super::snapshots::{self, Snapshot};
use super::wire::{
    self, Body, Code, Have, Kind, OutsideKind, PresenceState, Reason, Role, RoomOut, ServerMessage,
};
use super::{HEAP_PER_STATE_BYTE, Live};
use crate::AppState;
use crate::auth::{Access, Action, Actions};
use crate::db;
use crate::error::ApiError;
use crate::ingest;
use crate::model::{Author, ChangeKind, Editor, Event, Version};
use crate::ops::{self, Caller, SaveVersion};
use crate::repo_folders;

/// How sessions and the workspace reach a room.
#[derive(Clone)]
pub struct RoomHandle {
    /// Tells this room apart from a later one for the same node.
    pub id: u64,
    tx: mpsc::Sender<RoomMsg>,
    /// Set while nobody is in the room.
    empty: Arc<AtomicBool>,
    /// Set while the room holds a page (it counts as a page room).
    holds_page: Arc<AtomicBool>,
    /// Set when the room has to look its file up again; checked on every tick, so a move or a
    /// delete reaches a room whose inbox is full.
    look_again: Arc<AtomicBool>,
}

impl RoomHandle {
    /// Sends a message; `false` when the room has closed.
    pub async fn send(&self, message: RoomMsg) -> bool {
        self.tx.send(message).await.is_ok()
    }

    /// Sends a message, waiting at most `wait` for room in the inbox.
    pub async fn send_within(&self, message: RoomMsg, wait: Duration) -> bool {
        self.tx.send_timeout(message, wait).await.is_ok()
    }

    /// Asks an empty room of a kind to close now rather than at the end of its linger.
    pub fn evict_if_empty(&self, kind: Kind) {
        let page = self.holds_page.load(Ordering::Relaxed);
        if self.empty.load(Ordering::Relaxed) && page == (kind == Kind::Page) {
            let _ = self.tx.try_send(RoomMsg::Evict);
        }
    }

    /// Tells the room to look its file up again (it moved, or was deleted), without waiting:
    /// at once when its inbox has room, else at its next tick.
    pub fn look_again(&self) {
        self.look_again.store(true, Ordering::Relaxed);
        let _ = self.tx.try_send(RoomMsg::Recheck);
    }
}

pub struct JoinRequest {
    pub session: Arc<str>,
    /// The socket, so a leave from a socket the session has since replaced changes nothing.
    pub conn: u64,
    pub access: Arc<Access>,
    pub link: SessionLink,
    pub kind: Kind,
    pub body: Option<Body>,
    pub have: Option<Have>,
    pub state: PresenceState,
    pub reply: oneshot::Sender<JoinReply>,
}

pub enum JoinReply {
    Joined,
    Refused(Code, String),
    /// The workspace holds as many page rooms as it may; empty ones were asked to close.
    Full,
    /// Another instance holds the room's lease: the socket closes with 4409.
    HeldElsewhere,
}

pub enum RoomMsg {
    Join(Box<JoinRequest>),
    Leave {
        session: Arc<str>,
        conn: u64,
    },
    Frame {
        session: Arc<str>,
        channel: u8,
        payload: Bytes,
    },
    Seed {
        session: Arc<str>,
        seed: wire::Seed,
    },
    Flush {
        session: Arc<str>,
        flush: wire::Flush,
    },
    Merged {
        session: Arc<str>,
        merged: wire::Merged,
    },
    State {
        session: Arc<str>,
        state: PresenceState,
    },
    Access {
        session: Arc<str>,
        access: Arc<Access>,
    },
    /// A committed change to this room's node.
    Event(Arc<Event>),
    /// A folder above may have been deleted or moved: look at the node again.
    Recheck,
    Saved(Box<SaveDone>),
    /// Close now if empty: the workspace needs the room for another file.
    Evict,
}

/// A save the room started, finished.
pub struct SaveDone {
    generation: Uuid,
    result: Result<Version, ApiError>,
}

/// Opens a room for `node` in `workspace`.
pub fn spawn(state: AppState, workspace: Arc<Workspace>, node: Uuid) -> RoomHandle {
    let live = state.live.clone();
    let (tx, rx) = mpsc::channel(live.config.limits.room_inbox.max(1));
    let id = live.next_id();
    let empty = Arc::new(AtomicBool::new(true));
    let holds_page = Arc::new(AtomicBool::new(false));
    let look_again = Arc::new(AtomicBool::new(false));
    live.room_started();
    let exit = Exit {
        live: live.clone(),
        workspace: workspace.clone(),
        node,
        id,
        charged: Arc::new(AtomicUsize::new(0)),
        holds_page: holds_page.clone(),
    };
    let room = Room {
        me: tx.downgrade(),
        workspace_id: workspace.id,
        state,
        live,
        workspace,
        id,
        node,
        root: node,
        in_repo: false,
        looked_up: false,
        known_version: None,
        members: Vec::new(),
        next_order: 0,
        awareness: Awareness::default(),
        page: None,
        // Empty from the start: a room nobody gets into (a refused join) closes after the linger.
        empty_since: Some(Instant::now()),
        empty: empty.clone(),
        look_again: look_again.clone(),
        evicted: false,
        done: false,
        exit,
    };
    tokio::spawn(room.run(rx));
    RoomHandle {
        id,
        tx,
        empty,
        holds_page,
        look_again,
    }
}

/// Whatever ends a room's task, a return or a panic, this takes the room out of the registry,
/// gives back the memory budget its page held, and counts the room as gone.
struct Exit {
    live: Arc<Live>,
    workspace: Arc<Workspace>,
    node: Uuid,
    id: u64,
    /// The memory budget the page holds, as estimated.
    charged: Arc<AtomicUsize>,
    /// The room counts as one of the workspace's page rooms.
    holds_page: Arc<AtomicBool>,
}

impl Drop for Exit {
    fn drop(&mut self) {
        self.workspace.unregister_if(self.node, self.id, || false);
        if self.holds_page.swap(false, Ordering::Relaxed) {
            self.workspace.give_page_room();
        }
        let charged = self.charged.swap(0, Ordering::Relaxed);
        self.workspace
            .state_held
            .fetch_sub(charged, Ordering::Relaxed);
        self.live.state_held.fetch_sub(charged, Ordering::Relaxed);
        self.live.room_finished();
        self.live.retire_if_idle(&self.workspace);
    }
}

struct Member {
    session: Arc<str>,
    conn: u64,
    /// The session's token: who it is (the author of its edits) and what it may do.
    access: Arc<Access>,
    link: SessionLink,
    kind: Kind,
    /// `write` in the node's root, outside repo folders.
    can_write: bool,
    /// Join order.
    order: u64,
    state: PresenceState,
    away_since: Option<Instant>,
    /// Holds a copy of the room's current document (it got `room` with it, or built it).
    attached: bool,
    last_edit: Option<Instant>,
}

/// Someone who edited since the last save.
#[derive(Debug, Clone)]
struct EditorEntry {
    author: Author,
    /// The room's edit count at their latest edit.
    edit: u64,
    /// `None` for editors loaded from a snapshot.
    at: Option<Instant>,
    session: Option<Arc<str>>,
}

struct Outside {
    version: i32,
    kind: OutsideKind,
    by: Author,
}

struct Saving {
    /// The edit count and time when the flush came in.
    edits: u64,
    at: Instant,
    writer: Arc<str>,
}

/// A page room's document and where it stands.
struct Page {
    body: Body,
    generation: Uuid,
    /// The room's version: the file version the document stands on.
    version: i32,
    /// Every version after this one up to `version` is the room's own save.
    own_since: i32,
    /// `None` while seeding.
    doc: Option<Doc>,
    seeder: Option<Arc<str>>,
    seed_deadline: Option<Instant>,
    /// Sessions that let a seed run out of time.
    failed: HashSet<Arc<str>>,
    writer: Option<Arc<str>>,
    dirty: bool,
    /// Most recent first, one per person.
    editors: Vec<EditorEntry>,
    edits: u64,
    /// The newest version saved outside the room, not merged yet.
    outside: Option<Outside>,
    saving: Option<Saving>,
    /// A flush that came in while a save ran.
    queued: Option<(Arc<str>, wire::Flush)>,
    /// Changes that came in while a save ran: they wait for it, so the room tells its own save
    /// from someone else's.
    held: Vec<Arc<Event>>,
    /// The snapshot is behind.
    changed: bool,
    last_write: Instant,
    /// About how big the document is as one update: every byte the room took since it last
    /// measured.
    estimate: usize,
    lease_until: DateTime<Utc>,
    renewed: Instant,
}

impl Page {
    fn seeding(body: Body, version: i32, lease_until: DateTime<Utc>) -> Self {
        let now = Instant::now();
        Self {
            body,
            generation: Uuid::new_v4(),
            version,
            own_since: version,
            doc: None,
            seeder: None,
            seed_deadline: None,
            failed: HashSet::new(),
            writer: None,
            dirty: false,
            editors: Vec::new(),
            edits: 0,
            outside: None,
            saving: None,
            queued: None,
            held: Vec::new(),
            changed: false,
            last_write: now,
            estimate: 0,
            lease_until,
            renewed: now,
        }
    }

    /// Starts over with a new document for `body`, from the newest version.
    fn restart(&mut self, body: Body) {
        let version = self
            .outside
            .take()
            .map_or(self.version, |outside| outside.version.max(self.version));
        let fresh = Self::seeding(body, version, self.lease_until);
        *self = Self {
            renewed: self.renewed,
            changed: true,
            ..fresh
        };
    }

    /// After a save of what the room held when its flush came in: editors whose edits are in
    /// it are done. Others' edits shortly before the flush may not have reached the writer yet,
    /// so they stay, and the room stays dirty until a save includes them for sure.
    fn settle(&mut self, saving: &Saving, window: Duration) {
        self.editors.retain(|entry| {
            let in_text = entry.edit <= saving.edits
                && (entry.session.as_ref() == Some(&saving.writer)
                    || entry.at.is_none_or(|at| at + window <= saving.at));
            !in_text
        });
        self.dirty = !self.editors.is_empty();
    }
}

/// Runs `work`, turning a panic into `None`.
fn guarded<T>(work: impl FnOnce() -> T) -> Option<T> {
    catch_unwind(AssertUnwindSafe(work)).ok()
}

/// A Yjs update, read without ever panicking on what a client sent.
fn decode_update(bytes: &[u8]) -> Option<Update> {
    guarded(|| Update::decode_v1(bytes))?.ok()
}

fn decode_sync(bytes: &[u8]) -> Option<SyncMessage> {
    guarded(|| SyncMessage::decode_v1(bytes))?.ok()
}

fn decode_awareness(bytes: &[u8]) -> Option<AwarenessUpdate> {
    guarded(|| AwarenessUpdate::decode_v1(bytes))?.ok()
}

/// What applying an update did.
#[derive(Debug, PartialEq, Eq)]
enum Applied {
    /// What it changed, as one update (`None`: nothing new). `partly`: yrs refused part of it,
    /// or part of it waited on changes the document doesn't have, which the room dropped.
    Done {
        changes: Option<Vec<u8>>,
        partly: bool,
    },
    /// yrs refused it and nothing changed.
    Refused,
    /// yrs panicked: the document can't be trusted any more.
    Broken,
}

/// Applies an update. yrs keeps what waits on missing changes and can't always encode it again
/// (a crafted update once made the next encode panic), so the room drops it at once:
/// `prune_pending` takes it out of the store before merging it, so even a panic there leaves the
/// document clean. A client's updates arrive in order on one socket, so nothing it sends
/// honestly ever waits.
fn apply(doc: &Doc, update: Update) -> Applied {
    guarded(|| {
        let mut txn = doc.transact_mut();
        let refused = txn.apply_update(update).is_err();
        let waiting = txn.has_missing_updates();
        if waiting {
            guarded(|| {
                txn.prune_pending();
            });
        }
        let changes = txn.has_changes().then(|| txn.encode_update_v1());
        if refused && changes.is_none() {
            Applied::Refused
        } else {
            Applied::Done {
                changes,
                partly: refused || waiting,
            }
        }
    })
    .unwrap_or(Applied::Broken)
}

/// A document built from one whole update (a seed, a snapshot): nothing in it may be missing.
fn document(state: &[u8]) -> Option<Doc> {
    let update = decode_update(state)?;
    let doc = Doc::new();
    match apply(&doc, update) {
        Applied::Done { partly: false, .. } => {}
        _ => return None,
    }
    full_state(&doc)?;
    Some(doc)
}

/// The document as one update; `None` when yrs fails on it.
fn full_state(doc: &Doc) -> Option<Vec<u8>> {
    guarded(|| {
        doc.transact()
            .encode_state_as_update_v1(&StateVector::default())
    })
}

/// What a session with `state_vector` is missing (sync step 2); `None` when yrs fails.
fn missing(doc: &Doc, state_vector: &StateVector) -> Option<Vec<u8>> {
    guarded(|| doc.transact().encode_state_as_update_v1(state_vector))
}

fn step1(node: Uuid, doc: &Doc) -> Option<Bytes> {
    let message = guarded(|| SyncMessage::SyncStep1(doc.transact().state_vector()).encode_v1())?;
    Some(wire::frame(wire::SYNC, node, &message))
}

struct Room {
    state: AppState,
    live: Arc<Live>,
    workspace: Arc<Workspace>,
    workspace_id: Uuid,
    /// For the results of the room's own saves.
    me: mpsc::WeakSender<RoomMsg>,
    id: u64,
    node: Uuid,
    /// Where the node is, from the room's own lookups.
    root: Uuid,
    in_repo: bool,
    looked_up: bool,
    /// The file's newest version the room knows of.
    known_version: Option<i32>,
    members: Vec<Member>,
    next_order: u64,
    awareness: Awareness,
    page: Option<Page>,
    empty_since: Option<Instant>,
    empty: Arc<AtomicBool>,
    look_again: Arc<AtomicBool>,
    /// Asked to close early, to make way for another room.
    evicted: bool,
    /// The room is finished (its file was deleted).
    done: bool,
    exit: Exit,
}

impl Room {
    async fn run(mut self, mut rx: mpsc::Receiver<RoomMsg>) {
        let mut tick = tokio::time::interval(self.live.config.timings.tick);
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let shutdown = self.state.shutdown.clone();
        loop {
            tokio::select! {
                message = rx.recv() => match message {
                    Some(message) => self.handle(message).await,
                    None => break,
                },
                _ = tick.tick() => self.tick().await,
                _ = shutdown.cancelled() => {
                    self.shut_down().await;
                    break;
                }
            }
            self.empty.store(self.members.is_empty(), Ordering::Relaxed);
            if self.done {
                break;
            }
            if self.linger_over() && self.close(&rx).await {
                break;
            }
        }
        // Out of the registry first, so sessions open a new room; what's still queued here is
        // dropped (a join gets no answer, and its session opens the room again). The drop guard
        // does the rest.
        self.workspace.unregister_if(self.node, self.id, || false);
        rx.close();
        while rx.try_recv().is_ok() {}
    }

    async fn handle(&mut self, message: RoomMsg) {
        match message {
            RoomMsg::Join(request) => self.join(*request).await,
            RoomMsg::Leave { session, conn } => {
                if let Some(i) = self.index(&session)
                    && self.members[i].conn == conn
                {
                    self.remove(i, None).await;
                }
            }
            RoomMsg::Frame {
                session,
                channel,
                payload,
            } => {
                if let Some(i) = self.index(&session) {
                    if channel == wire::SYNC {
                        self.sync(i, &payload).await;
                    } else {
                        self.awareness(i, &payload);
                    }
                }
            }
            RoomMsg::Seed { session, seed } => self.seed(&session, seed).await,
            RoomMsg::Flush { session, flush } => self.flush(session, flush).await,
            RoomMsg::Merged { session, merged } => self.merged(&session, merged).await,
            RoomMsg::State { session, state } => self.member_state(&session, state),
            RoomMsg::Access { session, access } => {
                if let Some(i) = self.index(&session) {
                    self.members[i].access = access;
                    self.check_access(&session).await;
                }
            }
            RoomMsg::Event(event) => self.event(event).await,
            RoomMsg::Recheck => {
                self.look_again.store(false, Ordering::Relaxed);
                self.recheck().await;
            }
            RoomMsg::Saved(done) => self.saved(*done).await,
            RoomMsg::Evict => self.evicted = self.members.is_empty(),
        }
    }

    fn index(&self, session: &Arc<str>) -> Option<usize> {
        self.members.iter().position(|m| &m.session == session)
    }

    // -----------------------------------------------------------------------------------------
    // Where the node is
    // -----------------------------------------------------------------------------------------

    /// Looks the node up: its root, whether it's in a repo folder, its version. When the room
    /// already knew where it was and anything changed, every member's access is checked again.
    /// `Ok(false)` when the node is gone.
    /// What a token may do with the room's file: its root's actions, and for a file of a private
    /// root shared with the person, those of the items it is reached through
    /// (`contracts/person-shares.md`). Fails closed: a lookup that fails adds nothing.
    async fn actions_for(&self, access: &Access) -> Actions {
        let grants = &access.grants;
        let by_root = Actions {
            list: grants.can(self.root, Action::List),
            read: grants.can(self.root, Action::Read),
            write: grants.can(self.root, Action::Write),
        };
        if (by_root.list && by_root.read && by_root.write)
            || grants.items_in(self.root).next().is_none()
        {
            return by_root;
        }
        let Ok(mut conn) = self.state.db.acquire().await else {
            return by_root;
        };
        let Ok(Some(node)) = db::live_node(&mut conn, self.workspace_id, self.node).await else {
            return by_root;
        };
        match crate::items::reach(&mut conn, grants, &node).await {
            Ok(Some(item)) => by_root.union(item.actions),
            _ => by_root,
        }
    }

    async fn refresh_node(&mut self) -> Result<bool, sqlx::Error> {
        self.refresh_node_checking(false).await
    }

    /// `refresh_node`, checking every member's access again when `always`: after a move or a
    /// delete, which can take the file out of an item shared with a member while it stays in the
    /// same root (`contracts/person-shares.md`).
    async fn refresh_node_checking(&mut self, always: bool) -> Result<bool, sqlx::Error> {
        let found = {
            let mut conn = self.state.db.acquire().await?;
            match db::live_node(&mut conn, self.workspace_id, self.node).await? {
                Some(node) => {
                    let in_repo = node.is_file()
                        && repo_folders::refuse_inside(&mut conn, self.workspace_id, node.id)
                            .await
                            .is_err();
                    Some((node.root_id, in_repo, node.version))
                }
                None => None,
            }
        };
        let Some((root, in_repo, version)) = found else {
            return Ok(false);
        };
        if let Some(version) = version {
            self.known_version = Some(self.known_version.map_or(version, |k| k.max(version)));
        }
        let moved = self.looked_up && (always || root != self.root || in_repo != self.in_repo);
        self.root = root;
        self.in_repo = in_repo;
        self.looked_up = true;
        if moved {
            let sessions: Vec<Arc<str>> = self.members.iter().map(|m| m.session.clone()).collect();
            for session in sessions {
                self.check_access(&session).await;
            }
        }
        Ok(true)
    }

    // -----------------------------------------------------------------------------------------
    // Joining and leaving
    // -----------------------------------------------------------------------------------------

    async fn join(&mut self, request: JoinRequest) {
        let limits = self.live.config.limits;
        if let Some(i) = self.index(&request.session) {
            self.remove(i, None).await;
        }
        if self.members.len() >= limits.sessions_per_room {
            let _ = request.reply.send(JoinReply::Refused(
                Code::RoomFull,
                format!("A room holds at most {} sessions", limits.sessions_per_room),
            ));
            return;
        }
        self.workspace.followed().await;
        // The room's own lookup, never the joiner's: the node may have moved since.
        match self.refresh_node().await {
            Ok(true) => {}
            Ok(false) => {
                let _ = request
                    .reply
                    .send(JoinReply::Refused(Code::NotFound, "Node not found".into()));
                self.deleted().await;
                return;
            }
            Err(err) => {
                tracing::warn!(error = %err, node = %self.node, "could not look a live room's file up");
                let _ = request.reply.send(JoinReply::Refused(
                    Code::Unavailable,
                    "The database is not reachable; try again".into(),
                ));
                return;
            }
        }
        let actions = self.actions_for(&request.access).await;
        if !actions.list {
            let _ = request
                .reply
                .send(JoinReply::Refused(Code::NotFound, "Node not found".into()));
            return;
        }
        if !actions.read {
            let _ = request.reply.send(JoinReply::Refused(
                Code::Forbidden,
                "You can't read files in this team folder".into(),
            ));
            return;
        }
        let can_write = !self.in_repo && actions.write;
        if request.kind == Kind::Page
            && let Err(reply) = self.open_page(&request, can_write).await
        {
            let _ = request.reply.send(reply);
            return;
        }
        let order = self.next_order;
        self.next_order += 1;
        self.members.push(Member {
            session: request.session.clone(),
            conn: request.conn,
            access: request.access.clone(),
            link: request.link.clone(),
            kind: request.kind,
            can_write,
            order,
            state: request.state,
            away_since: (request.state == PresenceState::Away).then(Instant::now),
            attached: false,
            last_edit: None,
        });
        self.empty_since = None;
        self.evicted = false;
        let i = self.members.len() - 1;
        if request.reply.send(JoinReply::Joined).is_err() {
            // The session went away while it waited.
            self.remove(i, None).await;
            return;
        }
        // A page waiting for its document: the first joiner who may write builds it.
        self.offer_seed(i);
        if !self.introduce(i) {
            self.broken().await;
            return;
        }
        tracing::info!(node = %self.node, session = %request.session, kind = ?request.kind, "joined a live room");
        self.elect();
    }

    /// Opens the page if the room has none, and checks the join's body and generation. Only a
    /// joiner who may write starts an idle page over with another body.
    async fn open_page(&mut self, request: &JoinRequest, can_write: bool) -> Result<(), JoinReply> {
        let body = request.body.unwrap_or(Body::Whole);
        if self.page.is_none() {
            // A page room counts against the workspace's page rooms while it holds its page.
            if !self
                .workspace
                .take_page_room(self.live.config.limits.page_rooms_per_workspace)
            {
                return Err(JoinReply::Full);
            }
            self.exit.holds_page.store(true, Ordering::Relaxed);
            let page = match self.load_page(body).await {
                Ok(page) => page,
                Err(reply) => {
                    self.give_page_room();
                    return Err(reply);
                }
            };
            self.charge(page.estimate);
            self.page = Some(page);
            if self.over_budget() {
                self.drop_page_for_budget().await;
                return Err(budget_refusal());
            }
        }
        let page_members = self.members.iter().filter(|m| m.kind == Kind::Page).count();
        let Some(page) = self.page.as_mut() else {
            return Err(JoinReply::Refused(Code::Unavailable, "Try again".into()));
        };
        if page.body != body {
            if can_write && page_members == 0 && !page.dirty && page.saving.is_none() {
                // Nobody is in the page and nothing is unsaved: start over with the new body.
                page.restart(body);
                self.charge(0);
            } else {
                return Err(JoinReply::Refused(
                    Code::BodyMismatch,
                    format!("This room edits the {} body", page.body.as_str()),
                ));
            }
        }
        let page = self.page.as_ref().expect("opened above");
        if let Some(have) = request.have
            && (page.doc.is_none() || have.generation != page.generation)
        {
            return Err(JoinReply::Refused(
                Code::WrongGeneration,
                "The room's document is another generation: join without it".into(),
            ));
        }
        Ok(())
    }

    /// Takes the room's lease and loads its snapshot, or gets ready to seed.
    async fn load_page(&mut self, body: Body) -> Result<Page, JoinReply> {
        let unavailable = || {
            JoinReply::Refused(
                Code::Unavailable,
                "The database is not reachable; try again".into(),
            )
        };
        // No new page while the workspace's (or the instance's) pages hold all they may.
        if self.over_budget() {
            self.workspace.evict_empty_rooms(Kind::Page);
            return Err(budget_refusal());
        }
        // Read now that the room is registered: every later version reaches it as an event.
        let (version, latest) = {
            let mut conn = self.state.db.acquire().await.map_err(|_| unavailable())?;
            let node = db::live_node(&mut conn, self.workspace_id, self.node)
                .await
                .map_err(|_| unavailable())?
                .ok_or_else(|| JoinReply::Refused(Code::NotFound, "Node not found".into()))?;
            let version = node.version.unwrap_or(1);
            let latest = db::version(&mut conn, self.node, version)
                .await
                .map_err(|_| unavailable())?;
            (version, latest)
        };
        let config = &self.live.config;
        let row = snapshots::take_lease(
            &self.state.db,
            self.node,
            self.workspace_id,
            &config.host,
            config.timings.lease,
            version,
            body.as_str(),
        )
        .await
        .map_err(|err| {
            tracing::warn!(error = %err, node = %self.node, "could not take a live room's lease");
            unavailable()
        })?
        .ok_or(JoinReply::HeldElsewhere)?;
        let loaded = match (row.generation, row.state.as_deref()) {
            (Some(generation), Some(state)) => match document(state) {
                Some(doc) => {
                    let mut page = Page::seeding(
                        Body::parse(&row.body).unwrap_or(body),
                        row.version as i32,
                        row.lease_until,
                    );
                    page.generation = generation;
                    page.doc = Some(doc);
                    page.dirty = row.dirty;
                    page.estimate = state.len();
                    page.editors = row
                        .editors
                        .0
                        .into_iter()
                        .map(|author| EditorEntry {
                            author,
                            edit: 0,
                            at: None,
                            session: None,
                        })
                        .collect();
                    Some(page)
                }
                None => {
                    tracing::warn!(node = %self.node, "a live room's snapshot didn't load; seeding it again");
                    None
                }
            },
            _ => None,
        };
        let mut page = match loaded {
            Some(page) => {
                tracing::info!(node = %self.node, generation = %page.generation, "loaded a live page");
                page
            }
            None => {
                let mut page = Page::seeding(body, version, row.lease_until);
                page.changed = true;
                page
            }
        };
        // Versions saved while the room was closed reach its writer as an outside write.
        if page.doc.is_some()
            && version > page.version
            && let Some(latest) = latest
        {
            page.outside = Some(Outside {
                version,
                kind: if latest.restored_from.is_some() {
                    OutsideKind::Restore
                } else {
                    OutsideKind::Update
                },
                by: latest.created_by.0.clone(),
            });
        }
        Ok(page)
    }

    /// Tells a member where the room stands: `room`, then (pages with a document) the server's
    /// sync step 1, the awareness entries and an outside write waiting to be merged. `false`
    /// when yrs fails on the document.
    fn introduce(&mut self, i: usize) -> bool {
        let node = self.node;
        let room = self.room_out(&self.members[i]);
        let member = &self.members[i];
        member.link.text(&ServerMessage::Room(&room));
        let mut attached = false;
        if member.kind == Kind::Page
            && let Some(page) = &self.page
            && let Some(doc) = &page.doc
        {
            let Some(frame) = step1(node, doc) else {
                return false;
            };
            member.link.send(Out::Binary(frame));
            attached = true;
        }
        if let Some(update) = self.awareness.current(Instant::now()) {
            member.link.send(Out::Binary(wire::frame(
                wire::AWARENESS,
                node,
                &update.encode_v1(),
            )));
        }
        if let Some(page) = &self.page
            && let Some(outside) = &page.outside
        {
            member.link.text(&ServerMessage::Outside {
                node,
                version: outside.version,
                kind: outside.kind,
                by: &outside.by,
            });
        }
        self.members[i].attached = attached;
        true
    }

    fn room_out(&self, member: &Member) -> RoomOut {
        match (&self.page, member.kind) {
            (Some(page), Kind::Page) => RoomOut {
                node: self.node,
                kind: Kind::Page,
                generation: Some(page.generation),
                version: Some(page.version),
                role: if page.doc.is_none() && page.seeder.as_ref() == Some(&member.session) {
                    Role::Seed
                } else {
                    Role::Sync
                },
                seeding: page.doc.is_none(),
                writer: page.writer.as_ref() == Some(&member.session),
                read_only: !member.can_write,
                body: Some(page.body),
                dirty: page.dirty,
            },
            _ => RoomOut {
                node: self.node,
                kind: Kind::Presence,
                generation: None,
                version: self.known_version,
                role: Role::Sync,
                seeding: false,
                writer: false,
                read_only: !member.can_write,
                body: None,
                dirty: false,
            },
        }
    }

    /// Sends every page member `room` again (the document arrived, or the seeding moved on).
    fn tell_page(&self) {
        for member in self.members.iter().filter(|m| m.kind == Kind::Page) {
            member
                .link
                .text(&ServerMessage::Room(&self.room_out(member)));
        }
    }

    async fn remove(&mut self, i: usize, reason: Option<Reason>) {
        let member = self.members.remove(i);
        if let Some(reason) = reason {
            member.link.send(Out::Left {
                node: self.node,
                room: self.id,
                reason,
            });
        }
        if let Some(removed) = self.awareness.remove_session(&member.session) {
            let frame = wire::frame(wire::AWARENESS, self.node, &removed.encode_v1());
            for other in &self.members {
                other.link.send(Out::Binary(frame.clone()));
            }
        }
        let mut reseed = false;
        if let Some(page) = &mut self.page {
            page.failed.remove(&member.session);
            if page.writer.as_ref() == Some(&member.session) {
                page.writer = None;
            }
            if page.doc.is_none() && page.seeder.as_ref() == Some(&member.session) {
                page.seeder = None;
                reseed = true;
            }
        }
        tracing::info!(node = %self.node, session = %member.session, ?reason, "left a live room");
        if reseed {
            self.reseed();
        }
        self.elect();
        if self.members.is_empty() {
            self.empty_since = Some(Instant::now());
            // The room closes: its snapshot when something changed, no more often than a
            // changing room's. Anything held back goes at the next tick, or when it closes.
            let interval = self.live.config.timings.snapshot;
            let due = self
                .page
                .as_ref()
                .is_some_and(|page| page.changed && page.last_write.elapsed() >= interval);
            if due {
                self.write_snapshot(true).await;
            }
        }
    }

    fn linger_over(&self) -> bool {
        let lingered = self
            .empty_since
            .is_some_and(|since| since.elapsed() >= self.live.config.timings.linger);
        self.members.is_empty()
            && (lingered || self.evicted)
            && self.page.as_ref().is_none_or(|page| page.saving.is_none())
    }

    /// Closes an empty room that has lingered long enough (or was asked to make way). `false`
    /// when a message is waiting for it, which may be a join.
    async fn close(&mut self, rx: &mpsc::Receiver<RoomMsg>) -> bool {
        if self.page.as_ref().is_some_and(|page| page.changed) {
            self.write_snapshot(true).await;
        }
        if !self
            .workspace
            .unregister_if(self.node, self.id, || !rx.is_empty())
        {
            return false;
        }
        if let Some(page) = &self.page
            && let Err(err) = snapshots::release(
                &self.state.db,
                self.node,
                &self.live.config.host,
                page.lease_until,
            )
            .await
        {
            tracing::warn!(error = %err, node = %self.node, "could not let a live room's lease go");
        }
        tracing::info!(node = %self.node, "closed a live room");
        true
    }

    /// The service is stopping: the snapshot as it stands, and the lease goes.
    async fn shut_down(&mut self) {
        if self.page.is_none() {
            return;
        }
        self.write_snapshot(true).await;
        if let Some(page) = &self.page {
            let _ = snapshots::release(
                &self.state.db,
                self.node,
                &self.live.config.host,
                page.lease_until,
            )
            .await;
        }
    }

    // -----------------------------------------------------------------------------------------
    // Memory
    // -----------------------------------------------------------------------------------------

    /// Holds `bytes` of the workspace's and the instance's state budgets for this room's page.
    /// Holds the page's memory, estimated from `state` (its size as one update), against the
    /// workspace's and the instance's budgets.
    fn charge(&mut self, state: usize) {
        let bytes = state.saturating_mul(HEAP_PER_STATE_BYTE);
        let before = self.exit.charged.swap(bytes, Ordering::Relaxed);
        let (workspace, instance) = (&self.workspace.state_held, &self.live.state_held);
        if bytes >= before {
            workspace.fetch_add(bytes - before, Ordering::Relaxed);
            instance.fetch_add(bytes - before, Ordering::Relaxed);
        } else {
            workspace.fetch_sub(before - bytes, Ordering::Relaxed);
            instance.fetch_sub(before - bytes, Ordering::Relaxed);
        }
    }

    /// Whether the workspace's pages, or every page on this instance, take more memory than
    /// they may.
    fn over_budget(&self) -> bool {
        let limits = self.live.config.limits;
        self.workspace.state_held.load(Ordering::Relaxed) > limits.workspace_page_memory
            || self.live.state_held.load(Ordering::Relaxed) > limits.instance_page_memory
    }

    /// No longer a page room: the workspace may open another.
    fn give_page_room(&mut self) {
        if self.exit.holds_page.swap(false, Ordering::Relaxed) {
            self.workspace.give_page_room();
        }
    }

    /// Lets the page go: its memory and its place among the workspace's page rooms.
    fn drop_page(&mut self) -> Option<Page> {
        let page = self.page.take();
        self.charge(0);
        self.give_page_room();
        page
    }

    /// Lets go of a page that would take the memory budget past its limit, keeping its
    /// snapshot.
    async fn drop_page_for_budget(&mut self) {
        self.workspace.evict_empty_rooms(Kind::Page);
        if let Some(page) = self.drop_page()
            && let Err(err) = snapshots::release(
                &self.state.db,
                self.node,
                &self.live.config.host,
                page.lease_until,
            )
            .await
        {
            tracing::warn!(error = %err, node = %self.node, "could not let a live room's lease go");
        }
    }

    /// Counts `bytes` the page took in. `true` when the document is past `stateBytes`, or the
    /// state budgets are spent: then the page has to go. The running estimate only ever adds, so
    /// past either limit the document is measured before the room decides.
    fn took_in(&mut self, bytes: usize) -> Result<bool, ()> {
        let limit = self.live.config.limits.state_bytes;
        let Some(page) = &mut self.page else {
            return Ok(false);
        };
        page.estimate += bytes;
        let estimate = page.estimate;
        self.charge(estimate);
        if estimate <= limit && !self.over_budget() {
            return Ok(false);
        }
        let exact = match self.page.as_ref().and_then(|page| page.doc.as_ref()) {
            Some(doc) => full_state(doc).ok_or(())?.len(),
            None => estimate,
        };
        if let Some(page) = &mut self.page {
            page.estimate = exact;
        }
        self.charge(exact);
        Ok(exact > limit || self.over_budget())
    }

    /// The page grew past its limits: it stops taking edits, and the file stays editable as
    /// versions.
    async fn too_large(&mut self) {
        tracing::info!(node = %self.node, "a live page passed its size limits; the room let it go");
        if self.drop_page().is_some()
            && let Err(err) = snapshots::forget(&self.state.db, self.node).await
        {
            tracing::warn!(error = %err, node = %self.node, "could not drop a live room's snapshot");
        }
        while let Some(i) = self.members.iter().rposition(|m| m.kind == Kind::Page) {
            self.remove(i, Some(Reason::TooLarge)).await;
        }
    }

    /// yrs failed on the document: the room lets it go without saving it. The last snapshot
    /// stays, and the page's sessions rejoin from it with what they hold.
    async fn broken(&mut self) {
        tracing::error!(node = %self.node, "a live page's document failed; the room let it go unsaved");
        self.drop_page();
        while let Some(i) = self.members.iter().rposition(|m| m.kind == Kind::Page) {
            Box::pin(self.remove(i, Some(Reason::Closed))).await;
        }
    }

    // -----------------------------------------------------------------------------------------
    // Frames
    // -----------------------------------------------------------------------------------------

    async fn sync(&mut self, i: usize, payload: &[u8]) {
        let node = self.node;
        let member = &self.members[i];
        let link = member.link.clone();
        if member.kind != Kind::Page || !member.attached {
            return;
        }
        let can_write = member.can_write;
        let Some(page) = &self.page else {
            return;
        };
        // While the page waits for its seed there is nothing to sync with.
        let Some(doc) = &page.doc else {
            return;
        };
        let Some(message) = decode_sync(payload) else {
            link.error(Some(node), Code::Invalid, "Not a Yjs sync message", None);
            return;
        };
        let update = match message {
            SyncMessage::SyncStep1(state_vector) => {
                let Some(missing) = missing(doc, &state_vector) else {
                    self.broken().await;
                    return;
                };
                let reply = SyncMessage::SyncStep2(missing).encode_v1();
                link.send(Out::Binary(wire::frame(wire::SYNC, node, &reply)));
                return;
            }
            SyncMessage::SyncStep2(update) | SyncMessage::Update(update) => update,
        };
        // Read-only sessions can load the page, never change it.
        if !can_write {
            return;
        }
        let Some(decoded) = decode_update(&update) else {
            link.error(Some(node), Code::Invalid, "Not a Yjs update", None);
            return;
        };
        let (changes, partly) = match apply(doc, decoded) {
            Applied::Done { changes, partly } => (changes, partly),
            Applied::Refused => {
                link.error(Some(node), Code::Invalid, "That update doesn't apply", None);
                return;
            }
            Applied::Broken => {
                self.broken().await;
                return;
            }
        };
        if partly {
            link.error(
                Some(node),
                Code::Invalid,
                "Part of that update didn't apply: it depends on changes the room doesn't have",
                None,
            );
        }
        let Some(changes) = changes else {
            return;
        };
        let frame = wire::frame(wire::SYNC, node, &SyncMessage::Update(changes).encode_v1());
        for (j, other) in self.members.iter().enumerate() {
            if j != i && other.kind == Kind::Page && other.attached {
                other.link.send(Out::Binary(frame.clone()));
            }
        }
        self.record_edit(i);
        match self.took_in(update.len().max(frame.len())) {
            Ok(false) => {}
            Ok(true) => self.too_large().await,
            Err(()) => self.broken().await,
        }
    }

    fn record_edit(&mut self, i: usize) {
        let now = Instant::now();
        let member = &mut self.members[i];
        member.last_edit = Some(now);
        let author = member.access.author.clone();
        let session = member.session.clone();
        let Some(page) = &mut self.page else {
            return;
        };
        page.edits += 1;
        page.dirty = true;
        page.changed = true;
        page.editors
            .retain(|entry| entry.author.user_id != author.user_id);
        page.editors.insert(
            0,
            EditorEntry {
                author,
                edit: page.edits,
                at: Some(now),
                session: Some(session),
            },
        );
    }

    fn awareness(&mut self, i: usize, payload: &[u8]) {
        let node = self.node;
        let member = &self.members[i];
        let Some(update) = decode_awareness(payload) else {
            member.link.error(
                Some(node),
                Code::Invalid,
                "Not a Yjs awareness update",
                None,
            );
            return;
        };
        let session = member.session.clone();
        let user_id = member.access.author.user_id.clone();
        let Some(passed) = self
            .awareness
            .apply(&session, &user_id, update, Instant::now())
        else {
            return;
        };
        let frame = wire::frame(wire::AWARENESS, node, &passed.encode_v1());
        for (j, other) in self.members.iter().enumerate() {
            if j != i {
                other.link.send(Out::Binary(frame.clone()));
            }
        }
    }

    // -----------------------------------------------------------------------------------------
    // Seeding and the writer
    // -----------------------------------------------------------------------------------------

    async fn seed(&mut self, session: &Arc<str>, seed: wire::Seed) {
        let node = self.node;
        let Some(i) = self.index(session) else {
            return;
        };
        let link = self.members[i].link.clone();
        let Some(page) = &mut self.page else {
            return;
        };
        // Only the seeder, for its generation, once. Anything else is ignored.
        if page.doc.is_some()
            || page.seeder.as_ref() != Some(session)
            || seed.generation != page.generation
        {
            tracing::debug!(node = %node, session = %session, "ignored a seed");
            return;
        }
        let Some(bytes) = wire::decode_base64(&seed.update) else {
            link.error(Some(node), Code::Invalid, "seed.update is base64", None);
            return;
        };
        let Some(doc) = document(&bytes) else {
            link.error(
                Some(node),
                Code::Invalid,
                "seed.update is not a whole Yjs document",
                None,
            );
            return;
        };
        page.doc = Some(doc);
        page.seeder = None;
        page.seed_deadline = None;
        page.failed.clear();
        page.estimate = 0;
        page.changed = true;
        tracing::info!(node = %node, session = %session, generation = %page.generation, "seeded a live page");
        match self.took_in(bytes.len()) {
            Ok(false) => {}
            Ok(true) => return self.too_large().await,
            Err(()) => return self.broken().await,
        }
        // Everyone in the page syncs with it now.
        for member in self.members.iter_mut().filter(|m| m.kind == Kind::Page) {
            member.attached = true;
        }
        self.tell_page();
        let frame = self
            .page
            .as_ref()
            .and_then(|page| page.doc.as_ref())
            .and_then(|doc| step1(node, doc));
        let Some(frame) = frame else {
            return self.broken().await;
        };
        for member in self.members.iter().filter(|m| m.kind == Kind::Page) {
            member.link.send(Out::Binary(frame.clone()));
        }
        self.elect();
    }

    /// The seeder left or ran out of time: a new generation, and the next session that may
    /// write (and hasn't run out of time) builds it.
    fn reseed(&mut self) {
        let seed_timeout = self.live.config.timings.seed;
        let Some(page) = &mut self.page else {
            return;
        };
        if page.doc.is_some() {
            return;
        }
        page.generation = Uuid::new_v4();
        page.seeder = self
            .members
            .iter()
            .filter(|m| m.kind == Kind::Page && m.can_write && !page.failed.contains(&m.session))
            .min_by_key(|m| m.order)
            .map(|m| m.session.clone());
        page.seed_deadline = page.seeder.as_ref().map(|_| Instant::now() + seed_timeout);
        page.changed = true;
        self.tell_page();
    }

    /// Makes member `i` the seeder if the page waits for one and it may write (and hasn't let a
    /// seed run out of time).
    fn offer_seed(&mut self, i: usize) {
        let seed_timeout = self.live.config.timings.seed;
        let member = &self.members[i];
        if member.kind == Kind::Page
            && member.can_write
            && let Some(page) = &mut self.page
            && page.doc.is_none()
            && page.seeder.is_none()
            && !page.failed.contains(&member.session)
        {
            page.seeder = Some(member.session.clone());
            page.seed_deadline = Some(Instant::now() + seed_timeout);
        }
    }

    /// Picks the page's writer: the one it has while it can write and hasn't been away too
    /// long; else the session that may write, isn't away and edited most recently, else the
    /// earliest to join. With everyone who could write away, an away writer keeps the job.
    fn elect(&mut self) {
        let node = self.node;
        let handoff = self.live.config.timings.away_handoff;
        let Some(page) = &mut self.page else {
            return;
        };
        if page.doc.is_none() {
            return;
        }
        let now = Instant::now();
        let able = |m: &&Member| m.kind == Kind::Page && m.can_write && m.attached;
        let current = page
            .writer
            .as_ref()
            .and_then(|writer| self.members.iter().find(|m| &m.session == writer))
            .filter(able);
        let keep = current.is_some_and(|m| {
            m.away_since
                .is_none_or(|since| now.duration_since(since) < handoff)
        });
        if keep {
            return;
        }
        let candidate = self
            .members
            .iter()
            .filter(able)
            .filter(|m| m.state != PresenceState::Away)
            .max_by(|a, b| a.last_edit.cmp(&b.last_edit).then(b.order.cmp(&a.order)))
            .map(|m| m.session.clone());
        let next = candidate.or_else(|| current.map(|m| m.session.clone()));
        if next == page.writer {
            return;
        }
        let previous = std::mem::replace(&mut page.writer, next.clone());
        let version = page.version;
        for member in &self.members {
            if previous.as_ref() == Some(&member.session) {
                member.link.text(&ServerMessage::Writer {
                    node,
                    writer: false,
                    version,
                });
            }
            if next.as_ref() == Some(&member.session) {
                member.link.text(&ServerMessage::Writer {
                    node,
                    writer: true,
                    version,
                });
            }
        }
        tracing::info!(node = %node, writer = ?next.as_deref(), "a live page has a new writer");
    }

    fn member_state(&mut self, session: &Arc<str>, state: PresenceState) {
        let Some(i) = self.index(session) else {
            return;
        };
        let member = &mut self.members[i];
        member.state = state;
        member.away_since = if state == PresenceState::Away {
            member.away_since.or(Some(Instant::now()))
        } else {
            None
        };
        self.elect();
    }

    /// A member's access, again: it leaves when it can no longer read the node's root, and
    /// hears `room` again when it gains or loses `write`.
    async fn check_access(&mut self, session: &Arc<str>) {
        let Some(i) = self.index(session) else {
            return;
        };
        let access = self.members[i].access.clone();
        let actions = self.actions_for(&access).await;
        // The member may have left while the lookup ran.
        let Some(i) = self.index(session) else {
            return;
        };
        let member = &self.members[i];
        let readable = actions.list && actions.read;
        if !readable {
            Box::pin(self.remove(i, Some(Reason::Forbidden))).await;
            return;
        }
        let can_write = !self.in_repo && actions.write;
        if can_write == member.can_write {
            return;
        }
        self.members[i].can_write = can_write;
        // While the page waits for its seed, the job follows `write`.
        let lost_seeder = self.page.as_ref().is_some_and(|page| {
            page.doc.is_none() && !can_write && page.seeder.as_ref() == Some(session)
        });
        if lost_seeder {
            if let Some(page) = &mut self.page {
                page.seeder = None;
            }
            self.reseed();
        } else {
            self.offer_seed(i);
            let room = self.room_out(&self.members[i]);
            self.members[i].link.text(&ServerMessage::Room(&room));
        }
        self.elect();
    }

    // -----------------------------------------------------------------------------------------
    // Saving
    // -----------------------------------------------------------------------------------------

    async fn flush(&mut self, session: Arc<str>, flush: wire::Flush) {
        let node = self.node;
        let page_bytes = self.live.config.limits.page_bytes;
        let Some(i) = self.index(&session) else {
            return;
        };
        let link = self.members[i].link.clone();
        let Some(page) = &mut self.page else {
            return;
        };
        if page.doc.is_none() {
            link.error(
                Some(node),
                Code::Invalid,
                "The page has no document yet",
                None,
            );
            return;
        }
        if page.writer.as_ref() != Some(&session) {
            link.error(
                Some(node),
                Code::NotWriter,
                "Only the room's writer saves",
                None,
            );
            return;
        }
        if flush.generation != page.generation {
            link.error(
                Some(node),
                Code::WrongGeneration,
                "That flush is for another generation",
                None,
            );
            return;
        }
        if page.saving.is_some() {
            page.queued = Some((session, flush));
            return;
        }
        // The writer merges a waiting outside version first. A base older only by the room's
        // own saves still stands for the same document.
        if page.outside.is_some() || flush.base < page.own_since || flush.base > page.version {
            link.error(
                Some(node),
                Code::Conflict,
                "The page changed: merge the newer version first",
                Some(page.version),
            );
            return;
        }
        if flush.text.len() > page_bytes {
            self.too_large().await;
            return;
        }
        // createdBy: whoever edited most recently since the last save. The writer may not have
        // edited at all.
        let (author, editors): (Author, Vec<Editor>) = match page.editors.first() {
            Some(first) => (
                first.author.clone(),
                page.editors
                    .iter()
                    .map(|e| Editor::from(&e.author))
                    .collect(),
            ),
            None => (self.members[i].access.author.clone(), Vec::new()),
        };
        page.saving = Some(Saving {
            edits: page.edits,
            at: Instant::now(),
            writer: session.clone(),
        });
        let job = SaveJob {
            state: self.state.clone(),
            workspace_id: self.workspace_id,
            node,
            access: self.members[i].access.clone(),
            author,
            editors,
            base: page.version,
            text: flush.text,
        };
        let generation = page.generation;
        let me = self.me.clone();
        tokio::spawn(async move {
            let result = job.run().await;
            if let Some(room) = me.upgrade() {
                let _ = room
                    .send(RoomMsg::Saved(Box::new(SaveDone { generation, result })))
                    .await;
            }
        });
    }

    async fn saved(&mut self, done: SaveDone) {
        let node = self.node;
        let window = self.live.config.timings.flush_window;
        let Some(page) = &mut self.page else {
            return;
        };
        let saving = page.saving.take();
        let mut newer: Option<Version> = None;
        if done.generation == page.generation {
            match done.result {
                Ok(version) => {
                    if version.version > page.version {
                        page.version = version.version;
                    }
                    if let Some(saving) = &saving {
                        page.settle(saving, window);
                    }
                    page.changed = true;
                    tracing::info!(node = %node, version = version.version, "saved a live page");
                    let text = ServerMessage::Saved {
                        node,
                        version: version.version,
                        by: &version.created_by,
                        editors: &version.editors,
                    }
                    .text();
                    for member in &self.members {
                        member.link.send(Out::Text(text.clone()));
                    }
                }
                Err(err) => {
                    let code = match err.code {
                        "conflict" => Code::Conflict,
                        "forbidden" => Code::Forbidden,
                        "not_found" => Code::NotFound,
                        "too_large" => Code::TooLarge,
                        _ => Code::Unavailable,
                    };
                    tracing::info!(node = %node, code = err.code, "a live page's save was refused");
                    let version = (code == Code::Conflict).then_some(page.version);
                    if let Some(writer) = saving.as_ref().map(|s| &s.writer)
                        && let Some(member) = self.members.iter().find(|m| &m.session == writer)
                    {
                        member.link.error(Some(node), code, &err.message, version);
                    }
                    // A version saved since: the change feed brings it too, but the room
                    // needn't wait for it.
                    newer = err.current.map(|current| *current);
                }
            }
        }
        if let Some(current) = newer {
            let kind = if current.restored_from.is_some() {
                OutsideKind::Restore
            } else {
                OutsideKind::Update
            };
            self.outside(current.version, kind, &current.created_by);
        }
        // Changes that came in during the save, then the flush that waited for it.
        let (held, queued) = match &mut self.page {
            Some(page) => (std::mem::take(&mut page.held), page.queued.take()),
            None => return,
        };
        for event in held {
            Box::pin(self.event(event)).await;
        }
        if let Some((session, flush)) = queued {
            Box::pin(self.flush(session, flush)).await;
        }
    }

    async fn merged(&mut self, session: &Arc<str>, merged: wire::Merged) {
        let node = self.node;
        let Some(i) = self.index(session) else {
            return;
        };
        let link = self.members[i].link.clone();
        let can_write = self.members[i].can_write;
        let Some(page) = &mut self.page else {
            return;
        };
        let Some(doc) = &page.doc else {
            link.error(
                Some(node),
                Code::Invalid,
                "The page has no document yet",
                None,
            );
            return;
        };
        if page.writer.as_ref() != Some(session) {
            link.error(
                Some(node),
                Code::NotWriter,
                "Only the room's writer merges",
                None,
            );
            return;
        }
        if merged.generation != page.generation {
            link.error(
                Some(node),
                Code::WrongGeneration,
                "That merge is for another generation",
                None,
            );
            return;
        }
        if !can_write {
            link.error(
                Some(node),
                Code::Forbidden,
                "You can't change this page",
                None,
            );
            return;
        }
        let newest = page.outside.as_ref().map(|outside| outside.version);
        if merged.version <= page.version || newest.is_none_or(|newest| merged.version > newest) {
            link.error(
                Some(node),
                Code::Conflict,
                "Merge a version announced to the room, newer than its own",
                Some(page.version),
            );
            return;
        }
        let Some(bytes) = wire::decode_base64(&merged.update) else {
            link.error(Some(node), Code::Invalid, "merged.update is base64", None);
            return;
        };
        let changes = if bytes.is_empty() {
            None
        } else {
            let Some(update) = decode_update(&bytes) else {
                link.error(
                    Some(node),
                    Code::Invalid,
                    "merged.update is not a Yjs update",
                    None,
                );
                return;
            };
            match apply(doc, update) {
                Applied::Done { changes, partly } => {
                    if partly {
                        link.error(
                            Some(node),
                            Code::Invalid,
                            "Part of that merge didn't apply: it depends on changes the room doesn't have",
                            None,
                        );
                    }
                    changes
                }
                Applied::Refused => {
                    link.error(Some(node), Code::Invalid, "That update doesn't apply", None);
                    return;
                }
                Applied::Broken => {
                    self.broken().await;
                    return;
                }
            }
        };
        // Not anyone's typing: the merge never makes its sender an editor.
        page.version = merged.version;
        page.own_since = merged.version;
        if newest == Some(merged.version) {
            page.outside = None;
        }
        page.changed = true;
        tracing::info!(node = %node, session = %session, version = merged.version, "merged an outside version into a live page");
        if let Some(changes) = changes {
            let frame = wire::frame(wire::SYNC, node, &SyncMessage::Update(changes).encode_v1());
            for (j, other) in self.members.iter().enumerate() {
                if j != i && other.kind == Kind::Page && other.attached {
                    other.link.send(Out::Binary(frame.clone()));
                }
            }
            match self.took_in(bytes.len().max(frame.len())) {
                Ok(false) => {}
                Ok(true) => self.too_large().await,
                Err(()) => self.broken().await,
            }
        }
    }

    // -----------------------------------------------------------------------------------------
    // Changes from outside
    // -----------------------------------------------------------------------------------------

    async fn event(&mut self, event: Arc<Event>) {
        if let Some(page) = &mut self.page
            && page.saving.is_some()
        {
            page.held.push(event);
            return;
        }
        match event.kind {
            ChangeKind::Delete => self.deleted().await,
            ChangeKind::Move => self.recheck().await,
            ChangeKind::Rename => {}
            ChangeKind::Update | ChangeKind::Restore | ChangeKind::Create => {
                if let Some(version) = event.version {
                    let kind = if event.kind == ChangeKind::Restore {
                        OutsideKind::Restore
                    } else {
                        OutsideKind::Update
                    };
                    self.outside(version, kind, &event.by);
                }
            }
        }
    }

    /// A version the room didn't save: everyone hears of it, and the writer merges it.
    fn outside(&mut self, version: i32, kind: OutsideKind, by: &Author) {
        let node = self.node;
        let known = match &self.page {
            Some(page) => page
                .outside
                .as_ref()
                .map_or(page.version, |outside| outside.version.max(page.version)),
            None => self.known_version.unwrap_or(0),
        };
        if version <= known {
            return;
        }
        self.known_version = Some(version);
        if let Some(page) = &mut self.page {
            page.outside = Some(Outside {
                version,
                kind,
                by: by.clone(),
            });
        }
        let text = ServerMessage::Outside {
            node,
            version,
            kind,
            by,
        }
        .text();
        for member in &self.members {
            member.link.send(Out::Text(text.clone()));
        }
        tracing::info!(node = %node, version, "a version saved outside a live room reached it");
    }

    /// The node may have moved, into another root or a repo folder, or gone with a folder.
    async fn recheck(&mut self) {
        match self.refresh_node_checking(true).await {
            Ok(true) => {}
            Ok(false) => self.deleted().await,
            Err(err) => {
                tracing::warn!(error = %err, node = %self.node, "could not look a live room's file up again")
            }
        }
    }

    async fn deleted(&mut self) {
        tracing::info!(node = %self.node, "a live room's file was deleted");
        // The file can be brought back, and its versions don't have what nobody saved yet: that
        // stays in the snapshot, as when everyone leaves.
        let unsaved = (self.page.as_ref()).is_some_and(|page| page.dirty && page.doc.is_some());
        if unsaved {
            self.write_snapshot(true).await;
        }
        if let Some(page) = self.drop_page() {
            let (db, host) = (&self.state.db, &self.live.config.host);
            let done = if unsaved {
                snapshots::release(db, self.node, host, page.lease_until).await
            } else {
                snapshots::forget(db, self.node).await
            };
            if let Err(err) = done {
                tracing::warn!(error = %err, node = %self.node, "could not let a deleted page's snapshot go");
            }
        }
        while let Some(i) = self.members.len().checked_sub(1) {
            Box::pin(self.remove(i, Some(Reason::Deleted))).await;
        }
        self.awareness.clear();
        self.done = true;
    }

    // -----------------------------------------------------------------------------------------
    // Clocks, snapshots and the lease
    // -----------------------------------------------------------------------------------------

    async fn tick(&mut self) {
        let timings = self.live.config.timings;
        let now = Instant::now();
        // A move or a delete the inbox had no room for.
        if self.look_again.swap(false, Ordering::Relaxed) {
            self.recheck().await;
            if self.done {
                return;
            }
        }
        // Members whose socket is gone without a leave reaching the room.
        while let Some(i) = self.members.iter().position(|m| m.link.is_closed()) {
            self.remove(i, None).await;
        }
        let late = self.page.as_ref().is_some_and(|page| {
            page.doc.is_none() && page.seed_deadline.is_some_and(|deadline| now >= deadline)
        });
        if late {
            if let Some(page) = &mut self.page
                && let Some(seeder) = page.seeder.take()
            {
                tracing::info!(node = %self.node, session = %seeder, "a seeder sent nothing in time; the job moves on");
                page.failed.insert(seeder);
            }
            self.reseed();
        }
        // A writer away for a while hands the job on.
        self.elect();
        let Some(page) = &self.page else {
            return;
        };
        if page.changed && now.duration_since(page.last_write) >= timings.snapshot {
            let closed = self.members.is_empty();
            self.write_snapshot(closed).await;
        }
        if self
            .page
            .as_ref()
            .is_some_and(|page| now.duration_since(page.renewed) >= timings.lease_renew)
        {
            self.renew().await;
        }
    }

    async fn write_snapshot(&mut self, closed: bool) {
        // No page: nothing to write. No document yet: the row holds the lease alone.
        let encoded = self
            .page
            .as_ref()
            .map(|page| page.doc.as_ref().map(full_state));
        let state = match encoded {
            None => return,
            Some(None) => None,
            Some(Some(None)) => return Box::pin(self.broken()).await,
            Some(Some(Some(state))) => Some(state),
        };
        let Some(page) = &mut self.page else {
            return;
        };
        let editors: Vec<Author> = page.editors.iter().map(|e| e.author.clone()).collect();
        let written = snapshots::write(
            &self.state.db,
            self.node,
            &self.live.config.host,
            Snapshot {
                generation: page.doc.as_ref().map(|_| page.generation),
                version: page.version,
                body: page.body.as_str(),
                state: state.as_deref(),
                dirty: page.dirty,
                editors: &editors,
                closed,
            },
        )
        .await;
        page.last_write = Instant::now();
        match written {
            Ok(true) => {
                page.changed = false;
                if let Some(state) = &state {
                    page.estimate = state.len();
                    self.charge(state.len());
                }
            }
            Ok(false) => self.lost_lease().await,
            Err(err) => {
                tracing::warn!(error = %err, node = %self.node, "could not write a live room's snapshot")
            }
        }
    }

    async fn renew(&mut self) {
        let config = &self.live.config;
        let renewed = snapshots::renew(
            &self.state.db,
            self.node,
            &config.host,
            config.timings.lease,
        )
        .await;
        let Some(page) = &mut self.page else {
            return;
        };
        page.renewed = Instant::now();
        match renewed {
            Ok(Some(until)) => page.lease_until = until,
            Ok(None) => self.lost_lease().await,
            Err(err) => {
                tracing::warn!(error = %err, node = %self.node, "could not renew a live room's lease")
            }
        }
    }

    /// Another instance took the room: its sessions leave the page, which this instance no
    /// longer writes.
    async fn lost_lease(&mut self) {
        tracing::warn!(node = %self.node, "another storage instance took this live room");
        self.drop_page();
        while let Some(i) = self.members.iter().rposition(|m| m.kind == Kind::Page) {
            // Boxed: leaving can write a snapshot, which can find the lease gone. Without a page
            // that never happens again here.
            Box::pin(self.remove(i, Some(Reason::Closed))).await;
        }
    }
}

fn budget_refusal() -> JoinReply {
    JoinReply::Refused(
        Code::TooLarge,
        "Live pages here hold all the memory they may; try again later".into(),
    )
}

/// A save, run beside the room so its sessions keep syncing meanwhile.
struct SaveJob {
    state: AppState,
    workspace_id: Uuid,
    node: Uuid,
    /// The writer's token: the save needs its `write`.
    access: Arc<Access>,
    /// `createdBy`.
    author: Author,
    editors: Vec<Editor>,
    base: i32,
    text: String,
}

impl SaveJob {
    /// Saves as `PUT /v1/nodes/{id}/content?baseVersion` does: the same checks and the same
    /// change event, keeping the file's media type.
    async fn run(self) -> Result<Version, ApiError> {
        let media_type = {
            let mut conn = self.state.db.acquire().await?;
            db::live_node(&mut conn, self.workspace_id, self.node)
                .await?
                .ok_or_else(ApiError::node_not_found)?
                .media_type
        };
        let content = ingest::ingest(
            &self.state,
            self.workspace_id,
            axum::body::Body::from(self.text),
        )
        .await?;
        let caller = Caller {
            workspace_id: self.workspace_id,
            author: &self.author,
            grants: Some(&self.access.grants),
        };
        let written = ops::save_version(
            &self.state,
            &caller,
            SaveVersion {
                node_id: self.node,
                base_version: Some(self.base),
                content: &content,
                media_type: media_type.as_deref(),
                restored_from: None,
                editors: &self.editors,
            },
        )
        .await?;
        written
            .version
            .map(|row| row.to_version())
            .ok_or_else(ApiError::internal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::{GetString, Map, Text, Xml, XmlElementPrelim, XmlFragment, XmlTextPrelim};

    fn author(user_id: &str) -> Author {
        Author {
            user_id: user_id.into(),
            name: user_id.into(),
            agent: None,
            run_id: None,
            device: None,
        }
    }

    #[test]
    fn settling_keeps_what_may_not_be_in_the_text() {
        let now = Instant::now();
        let window = Duration::from_secs(2);
        let writer: Arc<str> = Arc::from("s_writer");
        let mut page = Page::seeding(Body::Whole, 1, Utc::now());
        page.edits = 5;
        page.dirty = true;
        page.editors = vec![
            // After the flush came in: unsaved.
            EditorEntry {
                author: author("u_late"),
                edit: 6,
                at: Some(now),
                session: Some(Arc::from("s_late")),
            },
            // Just before it, from another tab: may not have reached the writer.
            EditorEntry {
                author: author("u_close"),
                edit: 5,
                at: Some(now),
                session: Some(Arc::from("s_close")),
            },
            // The writer's own: always in its text.
            EditorEntry {
                author: author("u_writer"),
                edit: 4,
                at: Some(now),
                session: Some(writer.clone()),
            },
            // From a snapshot.
            EditorEntry {
                author: author("u_loaded"),
                edit: 0,
                at: None,
                session: None,
            },
        ];
        let saving = Saving {
            edits: 5,
            at: now,
            writer,
        };
        page.settle(&saving, window);
        let left: Vec<&str> = page
            .editors
            .iter()
            .map(|e| e.author.user_id.as_str())
            .collect();
        assert_eq!(left, ["u_late", "u_close"]);
        assert!(page.dirty);

        // Later, a save that includes everything.
        let saving = Saving {
            edits: 6,
            at: now + window,
            writer: Arc::from("s_writer"),
        };
        page.settle(&saving, window);
        assert!(page.editors.is_empty());
        assert!(!page.dirty);
    }

    #[test]
    fn updates_apply_and_report_what_changed() {
        let source = Doc::new();
        let text = source.get_or_insert_text("t");
        let update = {
            let mut txn = source.transact_mut();
            text.insert(&mut txn, 0, "Hello");
            txn.encode_update_v1()
        };
        let doc = document(&full_state(&source).unwrap()).unwrap();
        assert_eq!(
            doc.get_or_insert_text("t").get_string(&doc.transact()),
            "Hello"
        );
        // Already there: nothing changes.
        assert_eq!(
            apply(&doc, decode_update(&update).unwrap()),
            Applied::Done {
                changes: None,
                partly: false
            }
        );
        let more = {
            let mut txn = source.transact_mut();
            text.insert(&mut txn, 5, ", Sam");
            txn.encode_update_v1()
        };
        assert!(matches!(
            apply(&doc, decode_update(&more).unwrap()),
            Applied::Done {
                changes: Some(_),
                partly: false
            }
        ));
        assert_eq!(
            doc.get_or_insert_text("t").get_string(&doc.transact()),
            "Hello, Sam"
        );
        // Garbage never panics.
        assert!(
            decode_update(&[0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f]).is_none()
        );
        assert!(decode_sync(&[9, 9, 9]).is_none());
        assert!(document(b"nope").is_none());
    }

    /// The page the crafted update below was made against: two clients' paragraphs, headings,
    /// a map and a text.
    pub(crate) fn crafted_against() -> Vec<u8> {
        let one = |client: u64, who: &str| {
            let doc = Doc::with_client_id(client);
            let page = doc.get_or_insert_xml_fragment("page");
            let meta = doc.get_or_insert_map("meta");
            let text = doc.get_or_insert_text("t");
            {
                let mut txn = doc.transact_mut();
                let paragraph = page.insert(&mut txn, 0, XmlElementPrelim::empty("paragraph"));
                let words = paragraph.insert(
                    &mut txn,
                    0,
                    XmlTextPrelim::new(format!("hello {who} world")),
                );
                words.insert(&mut txn, 2, "zz");
                words.remove_range(&mut txn, 1, 3);
                meta.insert(&mut txn, "generation", format!("g-{who}"));
                meta.insert(&mut txn, "n", 3);
                text.insert(&mut txn, 0, "abcdef");
                text.remove_range(&mut txn, 2, 2);
                let heading = page.insert(&mut txn, 1, XmlElementPrelim::empty("heading"));
                heading.insert_attribute(&mut txn, "level", "2");
            }
            full_state(&doc).unwrap()
        };
        let merged = Doc::new();
        for state in [one(11, "a"), one(22, "b")] {
            apply(&merged, decode_update(&state).unwrap());
        }
        full_state(&merged).unwrap()
    }

    /// A security review's crafted update: it decodes, waits on changes the document doesn't
    /// have, and yrs 0.28.2 panics encoding it again (`Malformed(Utf8)`).
    pub(crate) const CRAFTED: &str = "010d0b000701047061670a030970617261677261706807000b000604000b010168810b0201840b030b6c6c6f206120776f726c64c1fe0b6172616772030b04022801046d6574610a67656e65726174696f6e017703672d612801046d657461016e017d0304010174026162810b1402840b16026566870b00030706656164696e6728000b19056c6576656c01770132010b0303010f021502";

    pub(crate) fn hex(text: &str) -> Vec<u8> {
        (0..text.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn an_update_that_waits_on_missing_changes_is_never_kept() {
        let doc = document(&crafted_against()).unwrap();
        let crafted = decode_update(&hex(CRAFTED)).expect("it decodes");
        assert_eq!(
            apply(&doc, crafted),
            Applied::Done {
                changes: None,
                partly: true
            }
        );
        // Nothing waits, so the document encodes as before: a step 2 and a snapshot.
        assert!(!doc.transact().has_missing_updates());
        assert!(full_state(&doc).is_some());
        assert!(missing(&doc, &StateVector::default()).is_some());
        assert!(step1(Uuid::nil(), &doc).is_some());
        // As a seed or a snapshot, it isn't a whole document.
        assert!(document(&hex(CRAFTED)).is_none());
    }
}
