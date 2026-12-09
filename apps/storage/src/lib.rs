//! The Otterflo storage service: the file tree, file contents (chunks in object storage: a local
//! folder, an S3-compatible bucket or Otterflo Cloud, encrypted when `STORAGE_ENCRYPTION` is on),
//! history (versions and Rewind) and the live change feed.
//!
//! The wire contracts are in `contracts/`: `storage-api.yaml` (routes), `access-token.md`
//! (who may do what), `change-events.md` (the event journal and feed) and `live.md` (presence
//! and editing together).

pub mod auth;
pub mod backend;
pub mod chunks;
pub mod cloud;
pub mod config;
pub mod db;
pub mod dev;
pub mod downloads;
pub mod encryption;
pub mod error;
pub mod feed;
pub mod gates;
pub mod grep;
pub mod grep_literals;
pub mod iam;
pub mod ingest;
pub mod items;
pub mod live;
pub mod migrate;
pub mod model;
pub mod names;
pub mod objects;
pub mod ops;
pub mod probe;
pub mod quota;
pub mod rekey;
pub mod relay;
pub mod repo_folders;
pub mod routes;
pub mod server;
pub mod store;

use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use tokio_util::sync::CancellationToken;

pub use routes::router;

/// How long work may take.
#[derive(Debug, Clone, Copy)]
pub struct Timeouts {
    /// Longest a change waits for the workspace's other changes before `503`.
    pub lock: Duration,
    /// Longest one statement of a change may run.
    pub write: Duration,
    /// Longest `POST /v1/commit` may take, reading the chunks back included.
    pub commit: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Self {
            lock: Duration::from_secs(5),
            write: Duration::from_secs(30),
            commit: Duration::from_secs(600),
        }
    }
}

/// Everything a request handler needs. Cheap to clone.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub objects: objects::Objects,
    pub tokens: Arc<auth::TokenVerifier>,
    pub service_token: Arc<str>,
    /// Signs and checks download links, with a key derived from the service token.
    pub downloads: Arc<downloads::DownloadLinks>,
    pub hub: Arc<feed::Hub>,
    /// Whether changes are queued for the Redis Stream (`REDIS_URL` is set).
    pub relay: bool,
    /// How often the feed sends `{"type":"ping"}`.
    pub feed_ping: Duration,
    /// The gates that keep one workspace's changes from taking every database connection.
    pub writers: Arc<gates::Gates>,
    /// How many commits may read their chunks back at once, and how much a minute.
    pub commits: Arc<gates::CommitGates>,
    /// What one workspace may store (`WORKSPACE_STORAGE_LIMIT_BYTES`).
    pub quotas: Arc<quota::Quotas>,
    pub timeouts: Timeouts,
    /// How much one `POST /v1/grep` may do.
    pub grep_limits: grep::Limits,
    /// Canceled when the service shuts down; open feeds close.
    pub shutdown: CancellationToken,
    /// Whether chunks are encrypted, and with which key file (`GET /internal/v1/storage-key`).
    pub encryption: encryption::Encryption,
    /// The live view (`GET /v1/live`): its settings, sessions and rooms.
    pub live: Arc<live::Live>,
}

impl AppState {
    pub fn new(
        db: PgPool,
        objects: objects::Objects,
        tokens: auth::TokenVerifier,
        service_token: impl Into<Arc<str>>,
        relay: bool,
    ) -> Self {
        let service_token = service_token.into();
        Self {
            db,
            objects,
            tokens: Arc::new(tokens),
            downloads: Arc::new(downloads::DownloadLinks::new(&service_token)),
            service_token,
            hub: Arc::new(feed::Hub::default()),
            relay,
            feed_ping: feed::PING_INTERVAL,
            writers: Arc::new(gates::Gates::new(ops::WRITERS_PER_WORKSPACE)),
            commits: Arc::default(),
            quotas: Arc::default(),
            timeouts: Timeouts::default(),
            grep_limits: grep::Limits::default(),
            shutdown: CancellationToken::new(),
            encryption: encryption::Encryption::Off,
            live: Arc::new(live::Live::new(live::LiveConfig::default())),
        }
    }
}
