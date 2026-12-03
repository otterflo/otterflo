//! What Swift sees (through UniFFI): [`DriveEngine`] and a few free functions. Every async
//! method runs on the engine's own Tokio runtime, so Swift can await it from any task; when
//! Swift drops the call (a canceled `Task`), the work stops too.

use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use tokio::runtime::Runtime;
use tokio::task::JoinHandle;

use crate::engine::{ConflictChoice, Engine, EngineConfig, ProgressListener};
use crate::error::SyncError;
use crate::feed::{ChangeListener, FeedHandle, start_feed};
use crate::model::{
    ChangeSet, EngineStatus, FetchedContents, ItemChanges, ItemKind, ItemPage, ItemVersion,
    ROOT_ITEM_ID, SyncConflict, SyncItem, WriteOutcome,
};
use crate::token::Credentials;

fn runtime() -> &'static Runtime {
    static RUNTIME: OnceLock<Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(4)
            .thread_name("otterflo-sync")
            .enable_all()
            .build()
            .expect("the sync engine's runtime starts")
    })
}

/// Aborts the task when the caller stops waiting.
struct Task<T>(JoinHandle<T>);

impl<T> Drop for Task<T> {
    fn drop(&mut self) {
        self.0.abort();
    }
}

async fn on_runtime<T: Send + 'static>(
    work: impl Future<Output = Result<T, SyncError>> + Send + 'static,
) -> Result<T, SyncError> {
    let mut task = Task(runtime().spawn(work));
    (&mut task.0).await?
}

/// One drive's sync engine, for the File Provider extension.
#[derive(uniffi::Object)]
pub struct DriveEngine {
    engine: Arc<Engine>,
    feed: Mutex<Option<FeedHandle>>,
}

impl DriveEngine {
    /// The engine inside, for Rust callers.
    pub fn engine(&self) -> &Arc<Engine> {
        &self.engine
    }
}

#[uniffi::export]
impl DriveEngine {
    /// Opens the drive's state in `config.state_dir`. `credentials` mints storage tokens (and
    /// move tickets) with the account's session.
    #[uniffi::constructor]
    pub fn new(
        config: EngineConfig,
        credentials: Arc<dyn Credentials>,
    ) -> Result<Arc<Self>, SyncError> {
        let _runtime = runtime().enter();
        Ok(Arc::new(Self {
            engine: Engine::open(config, credentials)?,
            feed: Mutex::new(None),
        }))
    }

    /// The root item, the workspace (`NSFileProviderItemIdentifier.rootContainer`).
    pub fn root_item(&self) -> SyncItem {
        self.engine.root_item()
    }

    /// `item(for:)`.
    pub async fn item(&self, id: String) -> Result<SyncItem, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.item(&id).await }).await
    }

    /// `enumerateItems` for a folder. Pass `next_page` back for the next page.
    pub async fn enumerate_items(
        &self,
        container_id: String,
        page: Option<String>,
    ) -> Result<ItemPage, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.enumerate_items(&container_id, page.as_deref()).await })
            .await
    }

    /// `enumerateItems` for `.workingSet`: every item of the drive.
    pub async fn enumerate_working_set(&self, page: Option<String>) -> Result<ItemPage, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.enumerate_working_set(page.as_deref()).await }).await
    }

    /// `currentSyncAnchor`.
    pub async fn current_anchor(&self) -> Result<String, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.current_anchor().await }).await
    }

    /// `enumerateChanges(from:)`. `AnchorExpired` maps to `.syncAnchorExpired`.
    pub async fn enumerate_changes(&self, anchor: String) -> Result<ChangeSet, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.enumerate_changes(&anchor).await }).await
    }

    /// `fetchContents(for:version:)`: downloads into a new file in the temporary folder.
    pub async fn fetch_contents(
        &self,
        id: String,
        version: Option<u64>,
        progress: Option<Arc<dyn ProgressListener>>,
    ) -> Result<FetchedContents, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move {
            engine
                .fetch_contents(&id, version, progress.as_deref())
                .await
        })
        .await
    }

    /// `createItem(basedOn:fields:contents:)`. `agent` labels the change (`"claude-code"`);
    /// leave it `None` and the engine uses the mark from Claude Code's hook, if any.
    pub async fn create_item(
        &self,
        parent_id: String,
        name: String,
        kind: ItemKind,
        contents_path: Option<String>,
        agent: Option<String>,
        progress: Option<Arc<dyn ProgressListener>>,
    ) -> Result<WriteOutcome, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move {
            engine
                .create_item(
                    &parent_id,
                    &name,
                    kind,
                    contents_path.as_deref().map(Path::new),
                    agent.as_deref(),
                    progress.as_deref(),
                )
                .await
        })
        .await
    }

    /// `modifyItem(_:baseVersion:changedFields:contents:)`.
    pub async fn modify_item(
        &self,
        id: String,
        base_version: ItemVersion,
        changes: ItemChanges,
        agent: Option<String>,
        progress: Option<Arc<dyn ProgressListener>>,
    ) -> Result<WriteOutcome, SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move {
            engine
                .modify_item(
                    &id,
                    &base_version,
                    &changes,
                    agent.as_deref(),
                    progress.as_deref(),
                )
                .await
        })
        .await
    }

    /// `deleteItem(identifier:baseVersion:)`.
    pub async fn delete_item(
        &self,
        id: String,
        base_version: ItemVersion,
    ) -> Result<(), SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.delete_item(&id, &base_version).await }).await
    }

    /// Starts listening to the change feed; `listener.changes_available()` is the cue to
    /// signal the working set's enumerator. Replaces a feed already running.
    pub fn start_feed(&self, listener: Arc<dyn ChangeListener>) {
        let _runtime = runtime().enter();
        let handle = start_feed(self.engine.clone(), listener);
        if let Ok(mut feed) = self.feed.lock()
            && let Some(old) = feed.replace(handle)
        {
            old.stop();
        }
    }

    pub fn stop_feed(&self) {
        if let Ok(mut feed) = self.feed.lock()
            && let Some(old) = feed.take()
        {
            old.stop();
        }
    }

    /// Conflicts "Keep both" resolved that the person hasn't dismissed, newest first.
    pub fn conflicts(&self) -> Result<Vec<SyncConflict>, SyncError> {
        self.engine.conflicts()
    }

    pub fn dismiss_conflict(&self, id: i64) -> Result<(), SyncError> {
        self.engine.dismiss_conflict(id)
    }

    /// Settles a conflict: `UseOtterflo` deletes the copy, `UseThisMac` saves the copy as the
    /// file's next version and deletes it, `KeepBoth` leaves both. Any file type: the content
    /// isn't downloaded. Conflicts also end on their own when the copy is deleted elsewhere.
    pub async fn resolve_conflict(&self, id: i64, choice: ConflictChoice) -> Result<(), SyncError> {
        let engine = self.engine.clone();
        on_runtime(async move { engine.resolve_conflict(id, choice).await }).await
    }

    /// Whether a new item `name` in the folder `parent_id` is on the "Never synced" list, or at a
    /// repo folder's path or in one, such as the app's link to the repo's clone
    /// (contracts/desktop.md, "Repo folders on a drive"). File Provider items that are should fail
    /// with `.excludedFromSync`.
    pub fn never_syncs(&self, parent_id: String, name: String) -> bool {
        self.engine.never_syncs(&parent_id, &name)
    }

    /// The workspace's repo folders (`/Development/web`), which the app shares with the
    /// extension: the drive leaves them out, with everything in them, so the app's link to each
    /// repo's clone can take its path (contracts/desktop.md, "Repo folders on a drive"). Returns
    /// whether they changed (the extension then lists the drive again).
    pub fn set_repo_folders(&self, paths: Vec<String>) -> bool {
        self.engine.set_repo_folders(paths)
    }

    /// Claude Code changed the file at `path` (a storage path, `/Marketing/plan.md`): its next
    /// commit within 2 minutes is labeled for `agent`.
    pub fn note_agent_edit(&self, path: String, agent: String) -> Result<(), SyncError> {
        self.engine.note_agent_edit(&path, &agent)
    }

    pub fn status(&self) -> Result<EngineStatus, SyncError> {
        self.engine.status()
    }
}

impl Drop for DriveEngine {
    fn drop(&mut self) {
        self.stop_feed();
    }
}

/// The root item's identifier, `"root"`.
#[uniffi::export]
pub fn root_item_id() -> String {
    ROOT_ITEM_ID.to_string()
}

/// Whether a path (`/Marketing/.DS_Store`, or relative to the drive) is on the "Never synced"
/// list.
#[uniffi::export]
pub fn is_never_synced(path: String) -> bool {
    crate::never_synced::is_never_synced(&path)
}

/// The "Never synced" list, for display.
#[uniffi::export]
pub fn never_synced_list() -> Vec<String> {
    crate::never_synced::NEVER_SYNCED
        .iter()
        .map(|rule| rule.to_string())
        .collect()
}

/// The name "Keep both" gives a conflict copy: `plan (Alex's Mac).md`.
#[uniffi::export]
pub fn conflict_copy_name(name: String, device: String) -> String {
    crate::names::conflict_copy_name(&name, &device, 1)
}

/// For the app, which gets Claude Code's hook: marks the file at `path` in the drive whose
/// state is in `state_dir`, so its next commit is labeled for `agent`.
#[uniffi::export]
pub fn record_agent_edit(state_dir: String, path: String, agent: String) -> Result<(), SyncError> {
    crate::state::record_agent_edit(Path::new(&state_dir), &path, &agent)
}

/// For the app: the drive's conflicts, read from its state.
#[uniffi::export]
pub fn read_conflicts(state_dir: String) -> Result<Vec<SyncConflict>, SyncError> {
    crate::state::read_conflicts(Path::new(&state_dir))
}
