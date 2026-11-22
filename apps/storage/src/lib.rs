//! The Otterflo storage service: the file tree, file contents (chunks in S3-compatible object
//! storage), history (versions and Rewind) and the live change feed.
//!
//! The wire contracts are in `contracts/`: `storage-api.yaml` (routes), `access-token.md`
//! (who may do what) and `change-events.md` (the event journal and feed).

pub mod auth;
pub mod config;
pub mod db;
pub mod dev;
pub mod error;
pub mod feed;
pub mod ingest;
pub mod model;
pub mod names;
pub mod objects;
pub mod ops;
pub mod relay;
pub mod routes;
pub mod server;

use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use tokio_util::sync::CancellationToken;

pub use routes::router;

/// Everything a request handler needs. Cheap to clone.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub objects: objects::Objects,
    pub tokens: Arc<auth::TokenVerifier>,
    pub service_token: Arc<str>,
    pub hub: Arc<feed::Hub>,
    /// Whether changes are queued for the Redis Stream (`REDIS_URL` is set).
    pub relay: bool,
    /// How often the feed sends `{"type":"ping"}`.
    pub feed_ping: Duration,
    /// Cancelled when the service shuts down; open feeds close.
    pub shutdown: CancellationToken,
}

impl AppState {
    pub fn new(
        db: PgPool,
        objects: objects::Objects,
        tokens: auth::TokenVerifier,
        service_token: impl Into<Arc<str>>,
        relay: bool,
    ) -> Self {
        Self {
            db,
            objects,
            tokens: Arc::new(tokens),
            service_token: service_token.into(),
            hub: Arc::new(feed::Hub::default()),
            relay,
            feed_ping: feed::PING_INTERVAL,
            shutdown: CancellationToken::new(),
        }
    }
}
