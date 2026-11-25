//! Otterflo's sync engine: every workspace as a drive in Finder (macOS File Provider), and later
//! the `otterflo` CLI. It works over the storage API (`contracts/storage-api.yaml`) with storage
//! tokens it asks the app for, and keeps its state in SQLite, one file per drive.
//!
//! - [`Engine`]: one drive. Shaped for File Provider's replicated model: [`Engine::item`],
//!   [`Engine::enumerate_items`], [`Engine::enumerate_working_set`],
//!   [`Engine::enumerate_changes`], [`Engine::fetch_contents`], [`Engine::create_item`],
//!   [`Engine::modify_item`] and [`Engine::delete_item`].
//! - [`start_feed`]: the live change feed as a signal to enumerate changes.
//! - [`DriveEngine`]: the same for Swift, through UniFFI (`scripts/swift-bindings.sh`).
//! - [`Mirror`]: a two-way mirror into a plain folder, for testing without File Provider and as
//!   the CLI's start (`otterflo-sync-demo`).
//! - [`never_synced`]: the "Never synced" list, in one place.
//!
//! The README documents the API, the errors and how Swift maps them.

uniffi::setup_scaffolding!("otterflo_sync");

mod api_credentials;
mod cache;
mod client;
mod engine;
mod error;
mod feed;
mod ffi;
mod labels;
pub mod mirror;
mod model;
pub mod names;
pub mod never_synced;
mod state;
mod token;

pub use api_credentials::ApiCredentials;
pub use cache::DEFAULT_CACHE_MAX_BYTES;
pub use engine::{ConflictChoice, Engine, EngineConfig, ProgressListener};
pub use error::SyncError;
pub use feed::{ChangeListener, FeedHandle, FeedStatus, start_feed};
pub use ffi::DriveEngine;
pub use labels::{LABEL_SECS, LABELS_FILE};
pub use mirror::{Mirror, MirrorReport};
pub use model::{
    AgentRef, Author, ChangeSet, EngineStatus, FetchedContents, ItemCapabilities, ItemChanges,
    ItemKind, ItemPage, ItemVersion, ROOT_ITEM_ID, SyncConflict, SyncItem, WriteOutcome,
};
pub use state::{Held, read_conflicts, record_agent_edit};
pub use token::{Credentials, CredentialsError, StorageToken, TokenRequest};

/// Unit tests' scratch folders, in the workspace's `target/tmp`.
#[cfg(test)]
pub(crate) fn test_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/tmp/otterflo-sync-unit")
}
