//! The live view (`contracts/live.md`): who is in the workspace and where, and pages several
//! people edit at once, over one WebSocket per tab (`GET /v1/live`).
//!
//! - A [`session`] task runs each socket: the `hello`, rates, token refresh and the rooms it
//!   joined.
//! - A [`presence::Workspace`] holds a workspace's sessions on this instance (the people list, cut
//!   for each viewer by what its token may list) and its rooms, and follows the change feed's hub
//!   for versions saved outside the rooms.
//! - A [`room`] task runs each open file's room: awareness for any file and, for a page, a Yjs
//!   document (`yrs`) with its seeding, its writer, saves into versions and its snapshot in
//!   `storage.live_rooms` ([`snapshots`]).
//!
//! Files stay plain versions: the live layer sits in front of them, and with `LIVE=off` the route
//! answers `404` and nothing else changes.

pub mod awareness;
pub mod presence;
pub mod rate;
pub mod room;
pub mod session;
pub mod snapshots;
pub mod wire;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use tokio::sync::Notify;
use uuid::Uuid;

use crate::AppState;
pub use rate::{Rate, Rates};

/// The subprotocol the live view speaks, and the only one the server answers with.
pub const PROTOCOL: &str = "otterflo.live";

/// What one session, person, room, page and workspace may hold. The first six go to clients in
/// `welcome.limits`; the rest keep one workspace, or one person, from taking the server's memory.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub rooms_per_session: usize,
    pub sessions_per_room: usize,
    /// The largest frame, text or binary.
    pub frame_bytes: usize,
    /// The largest page, as markdown.
    pub page_bytes: usize,
    /// The largest document, as one Yjs update.
    pub state_bytes: usize,
    /// Sessions listed in `welcome`, the most recently active.
    pub people_listed: usize,
    /// Sockets one person may have open in a workspace; more close with 1013.
    pub sockets_per_person: usize,
    /// Sockets a workspace may have open on this instance; more close with 1013.
    pub sockets_per_workspace: usize,
    /// Rooms one person may be in at once, all their sockets together.
    pub rooms_per_person: usize,
    /// Page rooms one person may be in at once, all their sockets together: their fair share
    /// of the workspace's.
    pub page_rooms_per_person: usize,
    /// Page rooms a workspace may hold in memory, empty ones included (they close early to
    /// make way).
    pub page_rooms_per_workspace: usize,
    /// Presence rooms a workspace may hold in memory: they hold awareness only, and cost little.
    pub presence_rooms_per_workspace: usize,
    /// Memory a workspace's pages may take together, as estimated ([`HEAP_PER_STATE_BYTE`]).
    pub workspace_page_memory: usize,
    /// Memory every page on this instance may take together, as estimated.
    pub instance_page_memory: usize,
    /// Bytes waiting for one socket; a session further behind is closed (1013).
    pub queued_bytes: usize,
    /// Messages waiting for one room.
    pub room_inbox: usize,
}

/// A Yjs document takes up to about this many bytes of memory for each byte of its state as
/// one update. A security review measured shapes with yrs 0.28: empty paragraphs took 56 times
/// their state, nested empty maps 35, text typed a character at a time 27, formatted text 18.
/// Pages are charged against the memory budgets at the worst case's rate, so no shape of page
/// takes more memory than the budgets say.
pub const HEAP_PER_STATE_BYTE: usize = 60;

impl Default for Limits {
    fn default() -> Self {
        Self {
            rooms_per_session: 20,
            sessions_per_room: 50,
            frame_bytes: 4 * 1024 * 1024,
            page_bytes: 2 * 1024 * 1024,
            state_bytes: 8 * 1024 * 1024,
            people_listed: 500,
            sockets_per_person: 10,
            sockets_per_workspace: 1000,
            rooms_per_person: 40,
            page_rooms_per_person: 16,
            page_rooms_per_workspace: 64,
            presence_rooms_per_workspace: 1000,
            // A 4 GiB host: at most 1.5 GiB for pages, half a GiB for any one workspace (enough
            // for one page at `state_bytes`).
            workspace_page_memory: 512 * 1024 * 1024,
            instance_page_memory: 1536 * 1024 * 1024,
            queued_bytes: 16 * 1024 * 1024,
            room_inbox: 1024,
        }
    }
}

/// How long things take, from the contract. Tests shorten them.
#[derive(Debug, Clone, Copy)]
pub struct Timings {
    /// The first frame must be `hello` within this.
    pub hello: Duration,
    /// How often the server pings.
    pub ping: Duration,
    /// A socket that sends nothing (not even a pong) for this long is dropped.
    pub silence: Duration,
    /// A dropped session stays listed as `reconnecting` this long.
    pub reconnecting: Duration,
    /// A seeder that sends nothing within this loses the job.
    pub seed: Duration,
    /// A writer away this long hands the job on.
    pub away_handoff: Duration,
    /// A changing room writes its snapshot at most this often.
    pub snapshot: Duration,
    /// How often a room renews its lease, and how long a lease lasts.
    pub lease_renew: Duration,
    pub lease: Duration,
    /// An empty room stays in memory this long.
    pub linger: Duration,
    /// How often a room checks its clocks (seeding, the writer, snapshots, the lease).
    pub tick: Duration,
    /// Edits from others this close before a flush may not be in its text: they stay unsaved.
    pub flush_window: Duration,
    /// A socket that takes longer than this to accept a frame is dropped.
    pub write_timeout: Duration,
    /// Longest the change follower waits for a busy room's inbox; a change that can't wait
    /// (a move, a delete) leaves the room a flag to look again instead.
    pub dispatch_wait: Duration,
    /// After a close, frames already queued go first for at most this long.
    pub close_drain: Duration,
}

impl Default for Timings {
    fn default() -> Self {
        Self {
            hello: Duration::from_secs(10),
            ping: Duration::from_secs(25),
            silence: Duration::from_secs(60),
            reconnecting: Duration::from_secs(30),
            seed: Duration::from_secs(10),
            away_handoff: Duration::from_secs(10),
            snapshot: Duration::from_secs(2),
            lease_renew: Duration::from_secs(10),
            lease: Duration::from_secs(30),
            linger: Duration::from_secs(60),
            tick: Duration::from_millis(250),
            flush_window: Duration::from_secs(2),
            write_timeout: Duration::from_secs(10),
            dispatch_wait: Duration::from_secs(1),
            close_drain: Duration::from_secs(1),
        }
    }
}

/// `LIVE` and how the live view runs on this instance.
#[derive(Debug, Clone)]
pub struct LiveConfig {
    /// `LIVE=on|off`. Off: `GET /v1/live` answers `404`.
    pub enabled: bool,
    /// This instance's name in room leases (`storage.live_rooms.host`).
    pub host: String,
    pub limits: Limits,
    pub rates: Rates,
    pub timings: Timings,
}

impl Default for LiveConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            host: format!("instance-{}", &Uuid::new_v4().simple().to_string()[..12]),
            limits: Limits::default(),
            rates: Rates::default(),
            timings: Timings::default(),
        }
    }
}

/// This instance's name for room leases: its host name and port, so a restarted instance takes
/// its own rooms back at once. Unknown host names get a random one.
pub fn host_name(port: u16) -> String {
    let name = std::env::var("HOSTNAME")
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty() && name.len() <= 200);
    match name {
        Some(name) => format!("{name}:{port}"),
        None => LiveConfig::default().host,
    }
}

/// Milliseconds on a clock that only goes forward, for "last heard" times shared between tasks.
pub(crate) fn clock_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// The live view on this instance: its settings and the workspaces with live sessions.
pub struct Live {
    pub config: LiveConfig,
    workspaces: Mutex<HashMap<Uuid, Arc<presence::Workspace>>>,
    next_id: AtomicU64,
    rooms_running: AtomicUsize,
    room_ended: Notify,
    /// Memory every page on this instance takes, as estimated (`Limits::instance_page_memory`).
    pub(crate) state_held: AtomicUsize,
}

impl Live {
    pub fn new(config: LiveConfig) -> Self {
        Self {
            config,
            workspaces: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            rooms_running: AtomicUsize::new(0),
            room_ended: Notify::new(),
            state_held: AtomicUsize::new(0),
        }
    }

    pub fn enabled(&self) -> bool {
        self.config.enabled
    }

    fn workspaces(&self) -> MutexGuard<'_, HashMap<Uuid, Arc<presence::Workspace>>> {
        self.workspaces
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A number no other socket or room on this instance has.
    pub(crate) fn next_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    /// Registers a session in its workspace, starting the workspace if it's the first. Both
    /// happen under the registry's lock, so a workspace never retires under a new session.
    /// Refused past the sockets a person, or the workspace, may have open.
    pub(crate) fn arrive(
        &self,
        state: &AppState,
        workspace_id: Uuid,
        arrival: presence::Arrival,
    ) -> Result<(Arc<presence::Workspace>, presence::Registered), presence::TooManySockets> {
        let mut workspaces = self.workspaces();
        let workspace = workspaces
            .entry(workspace_id)
            .or_insert_with(|| presence::Workspace::start(state, workspace_id))
            .clone();
        let registered = workspace.arrive(arrival, &self.config)?;
        Ok((workspace, registered))
    }

    /// Forgets a workspace with no sessions and no rooms left, and stops following its changes.
    pub(crate) fn retire_if_idle(&self, workspace: &presence::Workspace) {
        let mut workspaces = self.workspaces();
        let same = workspaces
            .get(&workspace.id)
            .is_some_and(|current| std::ptr::eq(current.as_ref(), workspace));
        if same && workspace.is_idle() {
            workspaces.remove(&workspace.id);
            workspace.stop();
        }
    }

    pub(crate) fn room_started(&self) {
        self.rooms_running.fetch_add(1, Ordering::SeqCst);
    }

    pub(crate) fn room_finished(&self) {
        self.rooms_running.fetch_sub(1, Ordering::SeqCst);
        self.room_ended.notify_waiters();
    }

    /// After shutdown: waits, at most `wait`, for every room to write its snapshot and let its
    /// lease go, so a restart picks each room up where it was.
    pub async fn closed(&self, wait: Duration) {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            let ended = self.room_ended.notified();
            let running = self.rooms_running.load(Ordering::SeqCst);
            if running == 0 {
                return;
            }
            if tokio::time::timeout_at(deadline, ended).await.is_err() {
                tracing::warn!(
                    rooms = running,
                    "live rooms still open after the grace period"
                );
                return;
            }
        }
    }
}
