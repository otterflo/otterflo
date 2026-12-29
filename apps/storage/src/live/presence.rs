//! A workspace's live sessions and rooms on this instance (contracts/live.md, "Presence").
//!
//! Every session sees every other, cut down to what its own token may see: a person's `view.node`
//! and `view.title` go only to sessions whose token can `list` the node's root (a private root
//! only to tokens that name it), everyone else gets `view.activity` alone. Each person gets a
//! color index while any of their sessions is here, `reconnecting` included.
//!
//! The workspace also follows the change feed's hub (`feed.rs`): versions saved outside a room go
//! to that room as outside writes, and renames and moves update what people are viewing.

use std::cmp::Reverse;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::room::{self, RoomHandle, RoomMsg};
use super::session::{Out, SessionLink};
use super::wire::{App, Kind, Person, PersonView, PresenceState, ServerMessage};
use super::{LiveConfig, clock_ms};
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db;
use crate::feed::Notice;
use crate::model::{Author, ChangeKind, Event, NodeKind};

/// Colors handed out, as indexes into the web app's palette.
pub const COLORS: u8 = 8;

/// A newer socket of the same tab takes over a session whose socket has been silent this long
/// (a healthy one answers the pings every 25 seconds).
const TAKEOVER_AFTER: Duration = Duration::from_secs(30);

/// Journal entries read at a time when the hub's notices don't line up.
const JOURNAL_PAGE: i64 = 500;

/// Longest someone who joins a room waits for the workspace's changes to be followed.
const FOLLOW_WAIT: Duration = Duration::from_secs(5);

/// The file a session has open, with the root it's in (for the cut) and its name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ViewNode {
    pub id: Uuid,
    pub root: Uuid,
    pub title: String,
}

/// A session's socket arriving with its `hello`.
pub struct Arrival {
    pub tab: String,
    pub app: App,
    pub state: PresenceState,
    pub activity: String,
    pub node: Option<ViewNode>,
    pub access: Arc<Access>,
    pub link: SessionLink,
    /// The socket, among every socket this instance has had.
    pub conn: u64,
    /// When its socket last sent a frame ([`clock_ms`]).
    pub heard: Arc<AtomicU64>,
}

pub struct Registered {
    pub session: Arc<str>,
    /// The people list for `welcome`, cut for this session.
    pub people: Vec<Person>,
}

struct Entry {
    id: Arc<str>,
    tab: String,
    author: Author,
    app: App,
    state: PresenceState,
    /// When `state` began.
    since: DateTime<Utc>,
    /// When it was last active, for the order of `welcome`'s list.
    active_at: Instant,
    activity: String,
    node: Option<ViewNode>,
    /// The session's token: what it may see of others.
    access: Arc<Access>,
    /// `None` while `reconnecting`.
    link: Option<SessionLink>,
    conn: u64,
    heard: Arc<AtomicU64>,
}

impl Entry {
    fn person(&self, color: u8, viewer: &Access) -> Person {
        let seen = self
            .node
            .as_ref()
            .filter(|node| viewer.can(node.root, Action::List));
        Person {
            session: self.id.clone(),
            user_id: self.author.user_id.clone(),
            name: self.author.name.clone(),
            app: self.app,
            device: self.author.device.clone(),
            state: self.state,
            color,
            view: PersonView {
                activity: self.activity.clone(),
                node: seen.map(|node| node.id),
                title: seen.map(|node| node.title.clone()),
            },
            since: self.since,
        }
    }

    fn sees(&self, node: Option<&ViewNode>) -> bool {
        node.is_some_and(|node| self.access.can(node.root, Action::List))
    }
}

#[derive(Default)]
struct Inner {
    sessions: HashMap<Arc<str>, Entry>,
    /// Person (user id) → color index, while any of their sessions is listed.
    colors: HashMap<String, u8>,
    /// Person (user id) → rooms their sockets are in together.
    rooms_held: HashMap<String, Held>,
}

/// The rooms one person's sockets are in, and how many of them are page rooms.
#[derive(Debug, Default, Clone, Copy)]
struct Held {
    rooms: usize,
    pages: usize,
}

impl Inner {
    fn color(&self, user_id: &str) -> u8 {
        self.colors.get(user_id).copied().unwrap_or(0)
    }

    /// The person's color, handing one out if they have none: the lowest index nobody present
    /// holds, else the least used.
    fn color_for(&mut self, user_id: &str) -> u8 {
        if let Some(color) = self.colors.get(user_id) {
            return *color;
        }
        let mut used = [0usize; COLORS as usize];
        for color in self.colors.values() {
            used[usize::from(*color)] += 1;
        }
        let color = (0..COLORS)
            .min_by_key(|color| (used[usize::from(*color)], *color))
            .unwrap_or(0);
        self.colors.insert(user_id.to_string(), color);
        color
    }

    /// Frees a person's color once their last session has gone.
    fn release_color(&mut self, user_id: &str) {
        if !self
            .sessions
            .values()
            .any(|entry| entry.author.user_id == user_id)
        {
            self.colors.remove(user_id);
        }
    }

    /// Tells every session but `except` about `changed`, each cut for its own token.
    fn announce(&self, changed: &Arc<str>, except: Option<&Arc<str>>) {
        let Some(entry) = self.sessions.get(changed) else {
            return;
        };
        let color = self.color(&entry.author.user_id);
        let mut full = None;
        let mut cut = None;
        for viewer in self.sessions.values() {
            if Some(&viewer.id) == except {
                continue;
            }
            let Some(link) = &viewer.link else {
                continue;
            };
            let slot = if viewer.sees(entry.node.as_ref()) {
                &mut full
            } else {
                &mut cut
            };
            let text = slot
                .get_or_insert_with(|| {
                    let person = entry.person(color, &viewer.access);
                    ServerMessage::People {
                        upsert: std::slice::from_ref(&person),
                        remove: &[],
                    }
                    .text()
                })
                .clone();
            link.send(Out::Text(text));
        }
    }

    fn announce_removal(&self, gone: &Arc<str>) {
        let text = ServerMessage::People {
            upsert: &[],
            remove: std::slice::from_ref(gone),
        }
        .text();
        for viewer in self.sessions.values() {
            if let Some(link) = &viewer.link {
                link.send(Out::Text(text.clone()));
            }
        }
    }
}

/// One workspace's sessions and rooms on this instance.
pub struct Workspace {
    pub id: Uuid,
    inner: Mutex<Inner>,
    rooms: Mutex<HashMap<Uuid, RoomHandle>>,
    /// Whether the workspace's changes are followed yet ([`Self::followed`]).
    following: watch::Sender<bool>,
    stopped: CancellationToken,
    /// Memory the workspace's pages take, as estimated (`Limits::workspace_page_memory`).
    pub(crate) state_held: AtomicUsize,
    /// Rooms holding a page (`Limits::page_rooms_per_workspace`); the rest are presence rooms.
    pub(crate) page_rooms: AtomicUsize,
}

/// Why a session couldn't be listed.
#[derive(Debug)]
pub struct TooManySockets;

/// The workspace holds as many rooms as it may; empty ones were asked to close.
#[derive(Debug)]
pub struct RoomsFull;

impl Workspace {
    /// A workspace, following its changes until it retires.
    pub(crate) fn start(state: &AppState, id: Uuid) -> Arc<Self> {
        let workspace = Arc::new(Self {
            id,
            inner: Mutex::default(),
            rooms: Mutex::default(),
            following: watch::Sender::new(false),
            stopped: state.shutdown.child_token(),
            state_held: AtomicUsize::new(0),
            page_rooms: AtomicUsize::new(0),
        });
        tokio::spawn(follow_changes(state.clone(), workspace.clone()));
        workspace
    }

    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn rooms_map(&self) -> MutexGuard<'_, HashMap<Uuid, RoomHandle>> {
        self.rooms
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn stop(&self) {
        self.stopped.cancel();
    }

    /// Waits until the workspace's changes are followed, which begins with its first session. A
    /// room looks its file up after that: a version saved between the two would reach nobody.
    pub(crate) async fn followed(&self) {
        let mut following = self.following.subscribe();
        tokio::select! {
            _ = following.wait_for(|on| *on) => {}
            _ = self.stopped.cancelled() => {}
            _ = tokio::time::sleep(FOLLOW_WAIT) => {}
        }
    }

    pub(crate) fn is_idle(&self) -> bool {
        self.inner().sessions.is_empty() && self.rooms_map().is_empty()
    }

    /// Lists a session: a new one, or the same entry again for a tab that comes back within the
    /// grace period (or whose old socket has gone silent), so faces don't flicker. Refused past
    /// the sockets a person, or the workspace, may have open.
    pub(crate) fn arrive(
        &self,
        arrival: Arrival,
        config: &LiveConfig,
    ) -> Result<Registered, TooManySockets> {
        let mut inner = self.inner();
        let now = Instant::now();
        let silent = |entry: &Entry| {
            clock_ms().saturating_sub(entry.heard.load(Ordering::Relaxed))
                >= TAKEOVER_AFTER.as_millis() as u64
        };
        let user_id = &arrival.access.author.user_id;
        let resumed = inner
            .sessions
            .values()
            .find(|entry| {
                &entry.author.user_id == user_id
                    && entry.tab == arrival.tab
                    && (entry.link.is_none() || silent(entry))
            })
            .map(|entry| entry.id.clone());
        // Open sockets besides the one this arrival replaces.
        let open = inner
            .sessions
            .values()
            .filter(|entry| entry.link.is_some() && Some(&entry.id) != resumed.as_ref());
        let (mut workspace_open, mut person_open) = (0, 0);
        for entry in open {
            workspace_open += 1;
            if &entry.author.user_id == user_id {
                person_open += 1;
            }
        }
        if person_open >= config.limits.sockets_per_person
            || workspace_open >= config.limits.sockets_per_workspace
        {
            return Err(TooManySockets);
        }
        let id = match resumed {
            Some(id) => {
                if let Some(entry) = inner.sessions.get_mut(&id)
                    && let Some(old) = entry.link.take()
                {
                    old.send(Out::Close {
                        code: super::wire::CLOSE_REPLACED,
                        reason: "a newer connection of this tab took over",
                    });
                }
                id
            }
            None => Arc::from(format!("s_{}", &Uuid::new_v4().simple().to_string()[..16])),
        };
        let entry = Entry {
            id: id.clone(),
            tab: arrival.tab,
            author: arrival.access.author.clone(),
            app: arrival.app,
            state: arrival.state,
            since: crate::model::now(),
            active_at: now,
            activity: arrival.activity,
            node: arrival.node,
            access: arrival.access,
            link: Some(arrival.link),
            conn: arrival.conn,
            heard: arrival.heard,
        };
        let user_id = entry.author.user_id.clone();
        inner.sessions.insert(id.clone(), entry);
        inner.color_for(&user_id);
        inner.announce(&id, Some(&id));

        // The newcomer's list: the most recently active first, itself included.
        let mut listed: Vec<&Entry> = inner.sessions.values().collect();
        listed.sort_by_key(|entry| Reverse(entry.active_at));
        listed.truncate(config.limits.people_listed);
        let viewer = &inner.sessions[&id];
        let people = listed
            .into_iter()
            .map(|entry| entry.person(inner.color(&entry.author.user_id), &viewer.access))
            .collect();
        Ok(Registered {
            session: id,
            people,
        })
    }

    /// Takes one of the rooms a person may be in, a page room counting toward their share of
    /// those too. `false` when they're in as many as they may.
    pub(crate) fn take_room(&self, user_id: &str, kind: Kind, config: &LiveConfig) -> bool {
        let mut inner = self.inner();
        let held = inner.rooms_held.entry(user_id.to_string()).or_default();
        let page = kind == Kind::Page;
        if held.rooms >= config.limits.rooms_per_person
            || (page && held.pages >= config.limits.page_rooms_per_person)
        {
            return false;
        }
        held.rooms += 1;
        held.pages += usize::from(page);
        true
    }

    /// Gives a room back (the person's socket left it, or never got in).
    pub(crate) fn give_room(&self, user_id: &str, kind: Kind) {
        let mut inner = self.inner();
        if let Some(held) = inner.rooms_held.get_mut(user_id) {
            held.rooms = held.rooms.saturating_sub(1);
            if kind == Kind::Page {
                held.pages = held.pages.saturating_sub(1);
            }
            if held.rooms == 0 {
                inner.rooms_held.remove(user_id);
            }
        }
    }

    /// A session's new `state` and `view`.
    pub(crate) fn update_view(
        &self,
        session: &Arc<str>,
        conn: u64,
        state: PresenceState,
        activity: String,
        node: Option<ViewNode>,
    ) {
        let mut inner = self.inner();
        let Some(entry) = inner.sessions.get_mut(session).filter(|e| e.conn == conn) else {
            return;
        };
        if entry.state == state && entry.activity == activity && entry.node == node {
            return;
        }
        if entry.state != state {
            entry.since = crate::model::now();
        }
        if state == PresenceState::Active {
            entry.active_at = Instant::now();
        }
        entry.state = state;
        entry.activity = activity;
        entry.node = node;
        inner.announce(session, Some(session));
    }

    /// A session's fresh token: what it may see of the others is cut again, and its own name or
    /// device may have changed.
    pub(crate) fn update_access(&self, session: &Arc<str>, conn: u64, access: Arc<Access>) {
        let mut inner = self.inner();
        let Some(entry) = inner.sessions.get_mut(session).filter(|e| e.conn == conn) else {
            return;
        };
        let old = std::mem::replace(&mut entry.access, access.clone());
        let renamed = entry.author != access.author;
        entry.author = access.author.clone();
        let link = entry.link.clone();
        if renamed {
            inner.announce(session, Some(session));
        }
        let Some(link) = link else {
            return;
        };
        let changed: Vec<Person> = inner
            .sessions
            .values()
            .filter(|other| &other.id != session)
            .filter(|other| {
                let node = other.node.as_ref();
                let before = node.is_some_and(|n| old.can(n.root, Action::List));
                let after = node.is_some_and(|n| access.can(n.root, Action::List));
                before != after
            })
            .map(|other| other.person(inner.color(&other.author.user_id), &access))
            .collect();
        if !changed.is_empty() {
            link.send(Out::Text(
                ServerMessage::People {
                    upsert: &changed,
                    remove: &[],
                }
                .text(),
            ));
        }
    }

    /// A session's socket closed: it stays listed as `reconnecting` until [`Self::expire`].
    /// `false` when a newer socket already holds it.
    pub(crate) fn dropped(&self, session: &Arc<str>, conn: u64) -> bool {
        let mut inner = self.inner();
        let Some(entry) = inner.sessions.get_mut(session).filter(|e| e.conn == conn) else {
            return false;
        };
        entry.link = None;
        entry.state = PresenceState::Reconnecting;
        entry.since = crate::model::now();
        inner.announce(session, None);
        true
    }

    /// Ends a session still `reconnecting` on the socket that dropped. `true` if it went.
    pub(crate) fn expire(&self, session: &Arc<str>, conn: u64) -> bool {
        let mut inner = self.inner();
        let gone = inner
            .sessions
            .get(session)
            .is_some_and(|entry| entry.conn == conn && entry.link.is_none());
        if !gone {
            return false;
        }
        if let Some(entry) = inner.sessions.remove(session) {
            inner.release_color(&entry.author.user_id);
        }
        inner.announce_removal(session);
        true
    }

    /// The files sessions are viewing.
    fn viewed(&self) -> Vec<Uuid> {
        let mut nodes: Vec<Uuid> = self
            .inner()
            .sessions
            .values()
            .filter_map(|entry| entry.node.as_ref().map(|node| node.id))
            .collect();
        nodes.sort();
        nodes.dedup();
        nodes
    }

    /// Viewed files after a change: `None` for one that's gone (no longer named in the view).
    fn update_viewed(&self, found: &HashMap<Uuid, Option<(Uuid, String)>>) {
        let mut inner = self.inner();
        let mut changed = Vec::new();
        for entry in inner.sessions.values_mut() {
            let Some(node) = &entry.node else {
                continue;
            };
            let Some(now) = found.get(&node.id) else {
                continue;
            };
            let next = now.as_ref().map(|(root, title)| ViewNode {
                id: node.id,
                root: *root,
                title: title.clone(),
            });
            if next.as_ref() != entry.node.as_ref() {
                entry.node = next;
                changed.push(entry.id.clone());
            }
        }
        for id in changed {
            inner.announce(&id, None);
        }
    }

    // -----------------------------------------------------------------------------------------
    // Rooms
    // -----------------------------------------------------------------------------------------

    /// The node's room, opened if it isn't. Page rooms and presence rooms are counted apart (a
    /// room turns into a page room when it loads its page: [`Self::take_page_room`]). A
    /// workspace holding as many of a kind as it may asks its empty ones to close, and opens no
    /// new one until they have.
    pub(crate) fn room(
        self: &Arc<Self>,
        state: &AppState,
        node: Uuid,
        kind: Kind,
    ) -> Result<RoomHandle, RoomsFull> {
        let mut rooms = self.rooms_map();
        if let Some(handle) = rooms.get(&node) {
            return Ok(handle.clone());
        }
        let limits = state.live.config.limits;
        let pages = self.page_rooms.load(Ordering::Relaxed);
        let full = match kind {
            Kind::Page => pages >= limits.page_rooms_per_workspace,
            Kind::Presence => {
                rooms.len().saturating_sub(pages) >= limits.presence_rooms_per_workspace
            }
        };
        if full {
            for handle in rooms.values() {
                handle.evict_if_empty(kind);
            }
            return Err(RoomsFull);
        }
        let handle = room::spawn(state.clone(), self.clone(), node);
        rooms.insert(node, handle.clone());
        Ok(handle)
    }

    /// Asks every empty room of a kind to close now, to make way for one that needs it.
    pub(crate) fn evict_empty_rooms(&self, kind: Kind) {
        for handle in self.rooms_map().values() {
            handle.evict_if_empty(kind);
        }
    }

    /// Counts a room that is loading its page. `false` when the workspace holds as many page
    /// rooms as it may; its empty ones are asked to close.
    pub(crate) fn take_page_room(&self, limit: usize) -> bool {
        if self.page_rooms.fetch_add(1, Ordering::Relaxed) < limit {
            return true;
        }
        self.page_rooms.fetch_sub(1, Ordering::Relaxed);
        self.evict_empty_rooms(Kind::Page);
        false
    }

    pub(crate) fn give_page_room(&self) {
        self.page_rooms.fetch_sub(1, Ordering::Relaxed);
    }

    /// Takes a closing room out of the registry, unless `busy` says a message is waiting for
    /// it. Checked under the registry's lock, so no session gets the handle in between.
    pub(crate) fn unregister_if(&self, node: Uuid, room: u64, busy: impl FnOnce() -> bool) -> bool {
        let mut rooms = self.rooms_map();
        match rooms.get(&node) {
            Some(handle) if handle.id == room => {
                if busy() {
                    return false;
                }
                rooms.remove(&node);
                true
            }
            _ => true,
        }
    }

    fn rooms(&self) -> Vec<(Uuid, RoomHandle)> {
        self.rooms_map()
            .iter()
            .map(|(node, handle)| (*node, handle.clone()))
            .collect()
    }

    /// Hands a committed change to the rooms and the people list.
    async fn dispatch(&self, state: &AppState, event: Arc<Event>) {
        let rooms = self.rooms();
        // A folder deleted or moved takes the files inside with it, with no event of their own:
        // every room checks its file again. A move inside one root counts too, since it can take
        // a file out of an item shared with someone (`contracts/person-shares.md`).
        let wide = event.node_kind == NodeKind::Folder
            && matches!(event.kind, ChangeKind::Delete | ChangeKind::Move);
        // A move or a delete is never lost: the room is told to look its file up again, by a
        // flag it checks on every tick when its inbox is full. A room too busy to take a new
        // version within the wait misses it; it reaches the room anyway, as the conflict on its
        // next save.
        let wait = state.live.config.timings.dispatch_wait;
        let moved = matches!(event.kind, ChangeKind::Move | ChangeKind::Delete);
        for (node, handle) in rooms {
            if node == event.node_id {
                if moved {
                    handle.look_again();
                } else {
                    handle
                        .send_within(RoomMsg::Event(event.clone()), wait)
                        .await;
                }
            } else if wide {
                handle.look_again();
            }
        }
        match event.kind {
            ChangeKind::Rename | ChangeKind::Move | ChangeKind::Delete => {
                self.recheck_viewed(state, &event).await
            }
            _ => {}
        }
    }

    /// Renames, moves and deletes change what people see of each other's views.
    async fn recheck_viewed(&self, state: &AppState, event: &Event) {
        let viewed = self.viewed();
        let wide = event.node_kind == NodeKind::Folder
            && (event.kind == ChangeKind::Delete || event.from_root_id.is_some());
        let nodes: Vec<Uuid> = if wide {
            viewed
        } else if viewed.contains(&event.node_id) {
            vec![event.node_id]
        } else {
            return;
        };
        if nodes.is_empty() {
            return;
        }
        match viewed_nodes(state, self.id, &nodes).await {
            Ok(found) => self.update_viewed(&found),
            Err(err) => tracing::warn!(error = %err, "could not look up the files people view"),
        }
    }
}

/// Where each node is now and its name; `None` for one deleted.
async fn viewed_nodes(
    state: &AppState,
    workspace_id: Uuid,
    nodes: &[Uuid],
) -> sqlx::Result<HashMap<Uuid, Option<(Uuid, String)>>> {
    let mut conn = state.db.acquire().await?;
    let rows: Vec<(Uuid, Uuid, String)> = sqlx::query_as(
        "SELECT id, root_id, name FROM storage.nodes \
         WHERE workspace_id = $1 AND id = ANY($2) AND deleted_at IS NULL",
    )
    .bind(workspace_id)
    .bind(nodes)
    .fetch_all(&mut *conn)
    .await?;
    let mut found: HashMap<Uuid, Option<(Uuid, String)>> =
        nodes.iter().map(|node| (*node, None)).collect();
    for (id, root, name) in rows {
        found.insert(id, Some((root, name)));
    }
    Ok(found)
}

/// Follows the workspace's committed changes, in order, until it retires. Like a feed session,
/// it treats the hub's notices as hints and reads the journal when they don't line up.
async fn follow_changes(state: AppState, workspace: Arc<Workspace>) {
    let mut notices = state.hub.subscribe(workspace.id);
    let mut last = loop {
        let head = match state.db.acquire().await {
            Ok(mut conn) => db::current_seq(&mut conn, workspace.id)
                .await
                .map_err(|e| e.message),
            Err(err) => Err(err.to_string()),
        };
        match head {
            Ok(seq) => break seq,
            // A workspace without storage has no files to watch.
            Err(_) if !workspace_exists(&state, workspace.id).await => break 0,
            Err(err) => {
                tracing::warn!(error = %err, "live view could not read the change journal; retrying");
                tokio::select! {
                    _ = workspace.stopped.cancelled() => return,
                    _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                }
            }
        }
    };
    workspace.following.send_replace(true);
    loop {
        let notice = tokio::select! {
            _ = workspace.stopped.cancelled() => return,
            notice = notices.recv() => notice,
        };
        match notice {
            Ok(Notice::Event(event)) if event.seq <= last => {}
            Ok(Notice::Event(event)) if event.seq == last + 1 => {
                last = event.seq;
                workspace.dispatch(&state, event).await;
            }
            Ok(_) | Err(RecvError::Lagged(_)) => {
                catch_up(&state, &workspace, &mut last).await;
            }
            Err(RecvError::Closed) => return,
        }
    }
}

async fn workspace_exists(state: &AppState, id: Uuid) -> bool {
    match state.db.acquire().await {
        Ok(mut conn) => db::workspace_exists(&mut conn, id).await.unwrap_or(true),
        Err(_) => true,
    }
}

async fn catch_up(state: &AppState, workspace: &Workspace, last: &mut i64) {
    loop {
        let events = match state.db.acquire().await {
            Ok(mut conn) => db::changes_after(&mut conn, workspace.id, *last, JOURNAL_PAGE).await,
            Err(err) => Err(err),
        };
        let events = match events {
            Ok(events) => events,
            Err(err) => {
                tracing::warn!(error = %err, "live view could not read the change journal");
                return;
            }
        };
        let full = events.len() as i64 == JOURNAL_PAGE;
        for event in events {
            *last = event.seq;
            workspace.dispatch(state, Arc::new(event)).await;
        }
        if !full {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colors_go_to_the_lowest_free_index_then_the_least_used() {
        let mut inner = Inner::default();
        for (n, user) in ["a", "b", "c"].iter().enumerate() {
            assert_eq!(inner.color_for(user), n as u8);
        }
        // Kept while they're here.
        assert_eq!(inner.color_for("b"), 1);
        // A person who leaves frees theirs, and the next newcomer gets the lowest free one.
        inner.colors.remove("b");
        assert_eq!(inner.color_for("d"), 1);
        for user in ["e", "f", "g", "h", "i"] {
            inner.color_for(user);
        }
        assert_eq!(inner.colors.len(), 8);
        let mut used: Vec<u8> = inner.colors.values().copied().collect();
        used.sort();
        assert_eq!(used, (0..8).collect::<Vec<u8>>());
        // Past eight, the least used, lowest first.
        assert_eq!(inner.color_for("j"), 0);
        assert_eq!(inner.color_for("k"), 1);
        inner.colors.remove("c");
        assert_eq!(inner.color_for("l"), 2);
    }
}
