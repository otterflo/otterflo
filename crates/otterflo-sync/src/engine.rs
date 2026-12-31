//! The engine: one per drive (File Provider domain), shaped for File Provider's replicated
//! model. The system owns the files; the engine answers its questions (items, enumeration,
//! changes) and carries out its requests (fetch, create, modify, delete) over the storage API.

use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use bytes::Bytes;
use futures::StreamExt;
use futures::stream::FuturesUnordered;
use otterflo_chunk::{ChunkRef, ContentVerifier, Hash, Layout, Manifest, ReadChunker};
use tokio::io::AsyncWriteExt;

use crate::cache::{ChunkCache, DEFAULT_CACHE_MAX_BYTES};
use crate::client::{Client, CommitRequest, CommitTarget, Failure};
use crate::error::{Result, SyncError};
use crate::labels::Labels;
use crate::marks::{self, FolderMark, Holds, ItemLock};
use crate::model::{
    ChangeSet, CommitResult, EngineStatus, FetchedContents, ItemCapabilities, ItemChanges,
    ItemKind, ItemPage, ItemVersion, Node, NodeKind, ROOT_ITEM_ID, SyncConflict, SyncItem,
    WriteOutcome, parse_time_ms,
};
use crate::names::{conflict_copy_name, is_valid_name, media_type_for};
use crate::never_synced::{
    FAVORITES_FOLDER, is_never_synced, is_never_synced_name, is_private_name, join,
};
use crate::shared::{self, ITEMS_META, SHARED_FOLDER_ID, SHARED_FOLDER_NAME, SharedItems};
use crate::state::{Held, State, StoredItem};
use crate::token::{Credentials, Tokens, now_ms};

/// For a lazy view of the workspace (`crates/otterflo-fuse`).
pub(crate) mod view;

/// How a drive's engine is set up.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EngineConfig {
    /// The workspace this drive shows. Tokens for any other workspace are refused.
    pub workspace_id: String,
    /// Where the drive's state lives: the SQLite file and the chunk cache. One folder per
    /// drive, such as `<App Group>/Sync/<userId>.<workspaceId>`.
    pub state_dir: String,
    /// Where downloads are written before File Provider takes them. Use the domain's
    /// `NSFileProviderManager.temporaryDirectoryURL()`; `<state_dir>/tmp` when `None`.
    pub temp_dir: Option<String>,
    /// The Mac's name, such as "Alex's Mac": sent with every token request (the `dev` claim)
    /// and used in the names of conflict copies. At most 64 characters are used.
    pub device_name: Option<String>,
    /// The chunk cache's cap; 2 GB when `None`.
    pub cache_max_bytes: Option<u64>,
    /// The root item's name, the workspace's name; "Otterflo" when `None`.
    pub display_name: Option<String>,
}

/// How to settle a conflict (D15).
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ConflictChoice {
    /// Keep Otterflo's version: this device's copy is deleted (it stays in history).
    UseOtterflo,
    /// Keep this device's: the copy becomes the file's next version, then is deleted.
    UseThisMac,
    /// Keep both files as they are.
    KeepBoth,
}

/// Progress of one download or upload. Return `false` to cancel it.
#[uniffi::export(foreign)]
pub trait ProgressListener: Send + Sync {
    fn progress(&self, completed: u64, total: u64) -> bool;
}

/// A file is at most 16 GiB (`contracts/storage-api.yaml`).
const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const MAX_CHUNKS: usize = 65_537;
/// Items per page of an enumeration.
const PAGE_SIZE: usize = 500;
/// Anchors are `t1:<cursor>`: the storage tree cursor, versioned so the format can change.
const ANCHOR_PREFIX: &str = "t1:";
/// Chunk downloads and uploads in flight at once.
const PARALLEL_CHUNKS: usize = 4;

/// Content ready to commit: inline, or chunks the server has.
#[derive(Debug, Clone)]
pub(crate) struct Prepared {
    pub size: u64,
    pub hash: Hash,
    pub inline: Option<Vec<u8>>,
    pub chunks: Vec<ChunkRef>,
}

impl Prepared {
    fn empty() -> Self {
        Self {
            size: 0,
            hash: Hash::of(b""),
            inline: Some(Vec::new()),
            chunks: Vec::new(),
        }
    }
}

enum DownloadError {
    /// A cached chunk didn't match its hash: drop it and download again.
    DamagedCache(String),
    Other(SyncError),
}

impl From<SyncError> for DownloadError {
    fn from(err: SyncError) -> Self {
        Self::Other(err)
    }
}

impl From<Failure> for DownloadError {
    fn from(failure: Failure) -> Self {
        Self::Other(failure.into())
    }
}

impl From<io::Error> for DownloadError {
    fn from(err: io::Error) -> Self {
        Self::Other(err.into())
    }
}

pub struct Engine {
    workspace_id: String,
    state_dir: PathBuf,
    device_name: Option<String>,
    display_name: String,
    temp_dir: PathBuf,
    state: State,
    labels: Labels,
    cache: ChunkCache,
    client: Client,
    tokens: Arc<Tokens>,
    /// The workspace's repo folders (`/Development/web`), in lower case: a drive leaves them out
    /// ([`Engine::set_repo_folders`]).
    repo_folders: std::sync::RwLock<Vec<String>>,
}

/// Where an item is against the repo folders: git owns what is inside one, and the storage
/// service refuses every change there, and to the folder itself or a folder holding one
/// (`409 repo_folder`, `holds_repo_folder`; contracts/agents-anywhere.md, "Read only on the
/// computer"). On a drive a repo folder is left out, so the app's link to a clone outside the
/// drive can take its path (contracts/desktop.md, "Repo folders on a drive").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RepoPlace {
    Outside,
    /// A folder with a repo folder somewhere inside it: it can't be renamed, moved or deleted,
    /// so the repo folder's path, where the link is, stays put.
    Holds,
    /// A repo folder, or in one: left out of the drive.
    Inside,
}

pub(crate) fn repo_place(repo_folders: &[String], path: &str) -> RepoPlace {
    let path = path.trim_end_matches('/').to_lowercase();
    if path.is_empty() {
        return RepoPlace::Outside;
    }
    let mut place = RepoPlace::Outside;
    for repo in repo_folders {
        if path == *repo || path.starts_with(&format!("{repo}/")) {
            return RepoPlace::Inside;
        }
        if repo.starts_with(&format!("{path}/")) {
            place = RepoPlace::Holds;
        }
    }
    place
}

/// Where an item is against "Shared with you" (`shared.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SharedPlace {
    /// The folder itself.
    Folder,
    /// In a shared item; `top` for the item's own node.
    Item { top: bool, read: bool, write: bool },
}

impl Engine {
    /// Opens a drive's engine: its state, its chunk cache, and an HTTP client. Nothing is
    /// fetched until asked.
    pub fn open(config: EngineConfig, credentials: Arc<dyn Credentials>) -> Result<Arc<Self>> {
        if config.workspace_id.trim().is_empty() {
            return Err(SyncError::invalid("workspace_id is required"));
        }
        let state_dir = PathBuf::from(&config.state_dir);
        let state = State::open(&state_dir)?;
        let temp_dir = config
            .temp_dir
            .as_deref()
            .map(PathBuf::from)
            .unwrap_or_else(|| state_dir.join("tmp"));
        std::fs::create_dir_all(&temp_dir)?;
        let device_name = config
            .device_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| name.chars().take(64).collect::<String>());
        let tokens = Arc::new(Tokens::new(
            credentials,
            config.workspace_id.clone(),
            device_name.clone(),
        ));
        let client = Client::new(tokens.clone())?;
        let cache = ChunkCache::new(
            &state_dir,
            config.cache_max_bytes.unwrap_or(DEFAULT_CACHE_MAX_BYTES),
        );
        Ok(Arc::new(Self {
            workspace_id: config.workspace_id,
            labels: Labels::for_state_dir(&state_dir),
            state_dir,
            device_name,
            display_name: config.display_name.unwrap_or_else(|| "Otterflo".into()),
            temp_dir,
            state,
            cache,
            client,
            tokens,
            repo_folders: std::sync::RwLock::new(Vec::new()),
        }))
    }

    /// The workspace's repo folders (`/Development/web`), as the app learned them from the
    /// product API (contracts/desktop.md, "Repo folders on a drive"). A drive leaves them out,
    /// with everything in them: they leave listings, the working set and changes, and a new
    /// local item at one's path never syncs ([`Self::never_syncs`]), so the app's link to a clone
    /// outside the drive can take the path. A folder holding one can't be renamed, moved or
    /// deleted. Returns whether they changed: the caller then has the drive listed again, which
    /// drops new repo folders and brings back ones that are no longer repos.
    pub fn set_repo_folders(&self, paths: Vec<String>) -> bool {
        let mut paths: Vec<String> = paths
            .iter()
            .map(|path| format!("/{}", path.trim_matches('/')).to_lowercase())
            .filter(|path| path.len() > 1)
            .collect();
        paths.sort();
        paths.dedup();
        let mut current = self
            .repo_folders
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let changed = *current != paths;
        *current = paths;
        changed
    }

    pub fn workspace_id(&self) -> &str {
        &self.workspace_id
    }

    pub(crate) fn state(&self) -> &State {
        &self.state
    }

    pub(crate) fn client(&self) -> &Client {
        &self.client
    }

    pub(crate) fn device_label(&self) -> &str {
        self.device_name.as_deref().unwrap_or("this device")
    }

    /// Whether this person may change what is in a team folder (its share root), as their last
    /// token says: the mirror's read-only modes (contracts/agents-anywhere.md).
    pub(crate) fn writes_root(&self, root_id: &str) -> bool {
        self.tokens.roots().allows(root_id, "write")
    }

    /// The items shared with the person, as their last token named them (none before one).
    pub fn shared_items(&self) -> SharedItems {
        self.tokens.items().unwrap_or_default()
    }

    /// Whether the person has items shared with them: the feed doesn't carry their changes, so
    /// the drive asks for changes every 2 minutes while they do (`feed.rs`).
    pub fn has_shared_items(&self) -> bool {
        self.tokens.items().is_some_and(|items| !items.is_empty())
    }

    /// Adds the "Shared with you" folder to a whole tree (or the team folders' listing) that has
    /// items in it, parents first, and keeps which items it was read with.
    fn with_shared_folder(&self, nodes: &mut Vec<Node>) -> Result<()> {
        let has = nodes
            .iter()
            .any(|node| node.parent_id.as_deref() == Some(SHARED_FOLDER_ID));
        if has && !nodes.iter().any(|node| node.id == SHARED_FOLDER_ID) {
            nodes.insert(0, shared::folder_node());
        }
        Ok(())
    }

    /// Notes the items the tree was read whole with: when the token's items differ, the
    /// next changes read it whole again.
    fn keep_items_read(&self) -> Result<()> {
        if let Some(items) = self.tokens.items() {
            self.state.set_meta(ITEMS_META, &items.signature())?;
        }
        Ok(())
    }

    /// Whether the token's items changed since the tree was last read whole.
    fn items_changed(&self) -> Result<bool> {
        let Some(items) = self.tokens.items() else {
            return Ok(false);
        };
        let kept = self.state.meta(ITEMS_META)?.unwrap_or_default();
        Ok(kept != items.signature())
    }

    /// The items' own nodes, from the server: what the folder holds now. An item the token names
    /// that the storage service no longer reaches (moved, deleted) is left out.
    async fn shared_nodes(&self) -> Result<Vec<Node>> {
        let mut nodes = Vec::new();
        for item in self.shared_items().items() {
            match self.client.node(&item.node).await {
                Ok(node) if node.parent_id.as_deref() == Some(SHARED_FOLDER_ID) => nodes.push(node),
                Ok(_) => {}
                Err(failure) if matches!(failure.status(), Some(403 | 404)) => {}
                Err(failure) => return Err(failure.into()),
            }
        }
        Ok(nodes)
    }

    fn repo_place(&self, path: &str) -> RepoPlace {
        repo_place(
            &self
                .repo_folders
                .read()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
            path,
        )
    }

    /// Whether `path` is a repo folder or in one: a drive leaves it out.
    fn in_repo_folder(&self, path: &str) -> bool {
        self.repo_place(path) == RepoPlace::Inside
    }

    /// Whether the drive leaves out the item at `path`: on the "Never synced" list, or a repo
    /// folder or in one (contracts/desktop.md, "Repo folders on a drive").
    fn leaves_out(&self, path: &str) -> bool {
        is_never_synced(path) || self.in_repo_folder(path)
    }

    // ---- items ----

    /// The drive's root item: the workspace, holding the team folders.
    pub fn root_item(&self) -> SyncItem {
        SyncItem {
            id: ROOT_ITEM_ID.into(),
            parent_id: ROOT_ITEM_ID.into(),
            name: self.display_name.clone(),
            kind: ItemKind::Folder,
            path: "/".into(),
            size: 0,
            server_version: None,
            version: ItemVersion {
                content: "1".into(),
                metadata: "1".into(),
            },
            content_hash: None,
            media_type: None,
            created_at_ms: None,
            updated_at_ms: None,
            updated_by: None,
            updated_by_agent: None,
            updated_on_device: None,
            is_team_folder: false,
            capabilities: ItemCapabilities {
                read: true,
                write: false,
                rename: false,
                reparent: false,
                delete: false,
                add_children: false,
            },
            mark: None,
            lock: None,
        }
    }

    /// What directly in a folder marks it, as the state knows it (the working set holds the
    /// whole tree). Nothing when the state can't say.
    fn holds(&self, folder_id: &str) -> Holds {
        self.state.holds(folder_id).unwrap_or_default()
    }

    /// A folder's mark, and the lock of the item at `path` (`contracts/desktop.md`, "Marks and
    /// locks on the drive"): a folder's from its path and what it holds, a file's from whether its
    /// folder is a design.
    fn marks_of(&self, stored: &StoredItem, path: &str) -> (Option<FolderMark>, Option<ItemLock>) {
        if stored.kind == ItemKind::Folder {
            let mark = marks::folder_mark(path, self.holds(&stored.id));
            return (mark, marks::lock_of(path, true, false));
        }
        if !marks::is_design_file_name(&stored.name) {
            return (None, None);
        }
        let Some(parent) = stored.parent_id.as_deref() else {
            return (None, None);
        };
        let parent_path = path
            .rsplit_once('/')
            .map(|(parent, _)| parent)
            .unwrap_or("");
        let parent_is_design = marks::is_design(parent_path, self.holds(parent));
        (None, marks::lock_of(path, false, parent_is_design))
    }

    fn to_item(&self, stored: &StoredItem, path: String) -> SyncItem {
        let roots = self.tokens.roots();
        // Shared with you (`shared.rs`): an item's own actions, never the roots'. `"*"` doesn't
        // reach another person's Private, and the folder itself is nobody's.
        let shared_place = if stored.id == SHARED_FOLDER_ID {
            Some(SharedPlace::Folder)
        } else if shared::in_shared_folder(&path) {
            let items = self.shared_items();
            let item = items.of_path(&path);
            Some(SharedPlace::Item {
                top: stored.parent_id.as_deref() == Some(SHARED_FOLDER_ID),
                read: item.is_some_and(|item| item.read),
                write: item.is_some_and(|item| item.write),
            })
        } else {
            None
        };
        let (read, write) = match shared_place {
            Some(SharedPlace::Folder) => (true, false),
            Some(SharedPlace::Item { read, write, .. }) => (read, write),
            None => (
                roots.allows(&stored.root_id, "read"),
                roots.allows(&stored.root_id, "write"),
            ),
        };
        let team = stored.is_team_folder();
        let folder = stored.kind == ItemKind::Folder;
        let repo = self.repo_place(&path);
        let (mark, lock) = self.marks_of(stored, &path);
        // A drive leaves repo folders out; one handed out anyway (a write's answer) can't change.
        let capabilities = if shared_place == Some(SharedPlace::Folder) {
            // Nothing is added at its top, and it is never renamed, moved or deleted.
            ItemCapabilities {
                read: true,
                write: false,
                rename: false,
                reparent: false,
                delete: false,
                add_children: false,
            }
        } else if matches!(shared_place, Some(SharedPlace::Item { top: true, .. })) {
            // Only its owner renames, moves or deletes a shared item; with edit, its content and
            // what is in it change.
            ItemCapabilities {
                read,
                write: write && !folder && lock != Some(ItemLock::OtterflosFile),
                rename: false,
                reparent: false,
                delete: false,
                add_children: write && folder,
            }
        } else if repo == RepoPlace::Inside {
            ItemCapabilities {
                read,
                write: false,
                rename: false,
                reparent: false,
                delete: false,
                add_children: false,
            }
        } else if team {
            ItemCapabilities {
                read,
                write: false,
                rename: false,
                reparent: false,
                delete: false,
                add_children: write,
            }
        } else {
            // Otterflo's own stay where they are; a design's own files can't change either.
            let movable = write && repo == RepoPlace::Outside && lock.is_none();
            ItemCapabilities {
                read,
                write: write && !folder && lock != Some(ItemLock::OtterflosFile),
                rename: movable,
                reparent: movable,
                delete: movable,
                add_children: write && folder,
            }
        };
        let content = if folder {
            stored.child_rev.to_string()
        } else {
            stored.version.unwrap_or(0).to_string()
        };
        let author = stored.updated_by.as_ref();
        SyncItem {
            id: stored.id.clone(),
            parent_id: stored
                .parent_id
                .clone()
                .unwrap_or_else(|| ROOT_ITEM_ID.into()),
            // A team folder named like Otterflo's own folders at the top shows as `<name> (team)`;
            // Shared with you itself, at the top too, is Otterflo's own and keeps its name.
            name: if team && shared_place != Some(SharedPlace::Folder) {
                crate::names::local_top_name(&stored.name)
            } else {
                stored.name.clone()
            },
            kind: stored.kind,
            path,
            size: if folder { 0 } else { stored.size.unwrap_or(0) },
            server_version: if folder { None } else { stored.version },
            version: ItemVersion {
                content,
                metadata: format!("{}{}", stored.meta_rev, marks::version_tag(mark, lock)),
            },
            content_hash: stored.content_hash.clone(),
            media_type: stored.media_type.clone(),
            created_at_ms: parse_time_ms(stored.created_at.as_deref()),
            updated_at_ms: parse_time_ms(stored.updated_at.as_deref()),
            updated_by: author
                .map(|a| a.name.clone())
                .filter(|name| !name.is_empty()),
            updated_by_agent: author
                .and_then(|a| a.agent.as_ref())
                .map(|agent| agent.name.clone()),
            updated_on_device: author.and_then(|a| a.device.clone()),
            is_team_folder: team,
            capabilities,
            mark,
            lock,
        }
    }

    /// Stores a node from the server and returns it as an item.
    fn node_item(&self, node: &Node) -> Result<SyncItem> {
        self.state.upsert(std::slice::from_ref(node))?;
        let stored = self
            .state
            .item(&node.id)?
            .ok_or_else(|| SyncError::local("an item vanished from the sync state"))?;
        let path = if node.path.is_empty() {
            self.state.path_of(&node.id)?.unwrap_or_default()
        } else {
            node.path.clone()
        };
        Ok(self.to_item(&stored, path))
    }

    fn stored_item(&self, id: &str) -> Result<Option<SyncItem>> {
        let Some(stored) = self.state.item(id)? else {
            return Ok(None);
        };
        let path = self.state.path_of(id)?.unwrap_or_default();
        Ok(Some(self.to_item(&stored, path)))
    }

    /// One item, fresh from the server (or as last seen, while offline).
    pub async fn item(&self, id: &str) -> Result<SyncItem> {
        if id == ROOT_ITEM_ID {
            return Ok(self.root_item());
        }
        if id == SHARED_FOLDER_ID {
            return match self.stored_item(id)? {
                Some(item) => Ok(item),
                None => Err(SyncError::not_found("nothing is shared with you")),
            };
        }
        let item = match self.client.node(id).await {
            Ok(node) => self.node_item(&node)?,
            Err(failure) if failure.status() == Some(404) => {
                self.state.remove_subtree(id)?;
                return Err(SyncError::not_found(format!(
                    "item {id} is not in Otterflo"
                )));
            }
            Err(failure) => {
                let err = SyncError::from(failure);
                match self.stored_item(id)? {
                    Some(item) if err.is_offline() => item,
                    _ => return Err(err),
                }
            }
        };
        if is_never_synced(&item.path) {
            return Err(SyncError::not_found(format!("{} never syncs", item.path)));
        }
        if self.in_repo_folder(&item.path) {
            // The system drops it, so the app's link can take its path. It stays in the state,
            // and comes back once it is no longer a repo folder.
            return Err(SyncError::not_found(format!(
                "{} is a repo folder, which a drive leaves out",
                item.path
            )));
        }
        Ok(item)
    }

    async fn path_of(&self, id: &str) -> Result<String> {
        if id == ROOT_ITEM_ID {
            return Ok("/".into());
        }
        if id == SHARED_FOLDER_ID {
            return Ok(format!("/{SHARED_FOLDER_NAME}"));
        }
        if let Some(path) = self.state.path_of(id)? {
            return Ok(path);
        }
        let node = self.client.node(id).await?;
        self.state.upsert(std::slice::from_ref(&node))?;
        Ok(node.path)
    }

    // ---- enumeration ----

    /// What is in a folder ([`ROOT_ITEM_ID`] for the team folders), a page at a time. The
    /// first page (`page = None`) reads the folder from the server; later pages come from the
    /// state it stored. While offline, the folder as last listed. What never syncs and repo
    /// folders are left out, and a repo folder itself is not found.
    pub async fn enumerate_items(
        &self,
        container_id: &str,
        page: Option<&str>,
    ) -> Result<ItemPage> {
        let parent = (container_id != ROOT_ITEM_ID).then_some(container_id);
        let offset = parse_page(page)?;
        if offset == 0 && parent == Some(SHARED_FOLDER_ID) {
            // The folder is a view: its children are the items' own nodes, asked for one by one.
            match self.shared_nodes().await {
                Ok(nodes) => self.state.replace_children(parent, &nodes)?,
                Err(err) if err.is_offline() => {}
                Err(err) => return Err(err),
            }
        } else if offset == 0 {
            match self.client.listing(parent).await {
                Ok(mut listing) => {
                    if parent.is_none() && self.has_shared_items() {
                        // The folder stays at the top while something in it is shared; its items
                        // come with the first look when the state has none yet.
                        let known = !self
                            .state
                            .children(Some(SHARED_FOLDER_ID), 0, 1)?
                            .is_empty();
                        if known {
                            listing.nodes.push(shared::folder_node());
                        } else {
                            let items = self.shared_nodes().await.unwrap_or_default();
                            if !items.is_empty() {
                                self.state.upsert(&items)?;
                                listing.nodes.push(shared::folder_node());
                            }
                        }
                    }
                    self.state.replace_children(parent, &listing.nodes)?;
                    if self.state.cursor()?.is_none() {
                        self.state.set_cursor(&listing.cursor)?;
                    }
                }
                Err(failure) => {
                    let err = SyncError::from(failure);
                    if matches!(err, SyncError::NotFound { .. })
                        && let Some(id) = parent
                    {
                        self.state.remove_subtree(id)?;
                    }
                    let known = match parent {
                        None => true,
                        Some(id) => self.state.item(id)?.is_some(),
                    };
                    if !(err.is_offline() && known) {
                        return Err(err);
                    }
                }
            }
        }
        let parent_path = match parent {
            None => "/".to_string(),
            Some(id) => self
                .state
                .path_of(id)?
                .ok_or_else(|| SyncError::not_found(format!("folder {id} is not in Otterflo")))?,
        };
        if self.in_repo_folder(&parent_path) {
            return Err(SyncError::not_found(format!(
                "{parent_path} is a repo folder, which a drive leaves out"
            )));
        }
        let rows = self.state.children(parent, offset, PAGE_SIZE + 1)?;
        let more = rows.len() > PAGE_SIZE;
        let items = rows
            .iter()
            .take(PAGE_SIZE)
            .map(|row| (row, join(&parent_path, &row.name)))
            .filter(|(_, path)| !self.leaves_out(path))
            .map(|(row, path)| self.to_item(row, path))
            .collect();
        Ok(ItemPage {
            items,
            next_page: more.then(|| (offset + PAGE_SIZE).to_string()),
        })
    }

    /// The working set: every item of the drive, but what never syncs and repo folders. The
    /// first page reads the whole tree and sets the cursor to match it, so
    /// [`Self::current_anchor`] after it reports exactly the changes after this snapshot.
    pub async fn enumerate_working_set(&self, page: Option<&str>) -> Result<ItemPage> {
        let offset = parse_page(page)?;
        if offset == 0 {
            match self.client.tree().await {
                Ok(mut tree) => {
                    self.with_shared_folder(&mut tree.nodes)?;
                    self.state.replace_all(&tree.nodes)?;
                    self.state.set_cursor(&tree.cursor)?;
                    self.keep_items_read()?;
                }
                Err(failure) => {
                    let err = SyncError::from(failure);
                    if !(err.is_offline() && self.state.cursor()?.is_some()) {
                        return Err(err);
                    }
                }
            }
        }
        let paths = self.state.all_paths()?;
        let rows = self.state.items_page(offset, PAGE_SIZE + 1)?;
        let more = rows.len() > PAGE_SIZE;
        let items = rows
            .iter()
            .take(PAGE_SIZE)
            .filter_map(|row| paths.get(&row.id).map(|path| (row, path.clone())))
            .filter(|(_, path)| !self.leaves_out(path))
            .map(|(row, path)| self.to_item(row, path))
            .collect();
        Ok(ItemPage {
            items,
            next_page: more.then(|| (offset + PAGE_SIZE).to_string()),
        })
    }

    /// The anchor to ask for changes from: the stored cursor, or the server's position now.
    pub async fn current_anchor(&self) -> Result<String> {
        if let Some(cursor) = self.state.cursor()? {
            return Ok(anchor_for(&cursor));
        }
        let cursor = self.client.cursor_now().await?;
        self.state.set_cursor(&cursor)?;
        Ok(anchor_for(&cursor))
    }

    /// What changed in the drive after `anchor`, from `GET /v1/tree?since=`. The state is
    /// updated and its cursor moves forward. [`SyncError::AnchorExpired`] means the anchor
    /// can't be used (malformed, or from another server): enumerate the working set again.
    /// A change to a repo folder, or to anything in one, is reported as deleted.
    pub async fn enumerate_changes(&self, anchor: &str) -> Result<ChangeSet> {
        let cursor = parse_anchor(anchor).ok_or(SyncError::AnchorExpired)?;
        let tree = match self.client.tree_since(&cursor).await {
            Ok(tree) => tree,
            Err(failure) if failure.status() == Some(400) => return Err(SyncError::AnchorExpired),
            Err(failure) => return Err(failure.into()),
        };
        if tree.full {
            // The cursor is ahead of the server's journal (a reset database, say).
            return Err(SyncError::AnchorExpired);
        }
        if self.items_changed()? {
            // Shared with you changed (a share revoked, left or added, an item moved or renamed):
            // changes since a cursor can't say what left, so the tree is read whole again.
            return Err(SyncError::AnchorExpired);
        }
        let mut nodes = tree.nodes;
        let had_folder = self.state.item(SHARED_FOLDER_ID)?.is_some();
        if !had_folder {
            self.with_shared_folder(&mut nodes)?;
        }
        let marked = self.folders_marks_may_change(&nodes, &tree.removed)?;
        self.state.upsert(&nodes)?;
        for id in &tree.removed {
            self.state.remove_subtree(id)?;
        }
        let mut removed = tree.removed;
        // The folder goes with its last item.
        if self.state.item(SHARED_FOLDER_ID)?.is_some()
            && self
                .state
                .children(Some(SHARED_FOLDER_ID), 0, 1)?
                .is_empty()
        {
            self.state.remove_subtree(SHARED_FOLDER_ID)?;
            removed.push(SHARED_FOLDER_ID.into());
        }
        self.state.advance_cursor(&tree.cursor)?;
        let (mut updated, deleted) = self.changed_items(&nodes, removed)?;
        self.report_marked(&mut updated, &deleted, marked)?;
        Ok(ChangeSet {
            updated,
            deleted,
            anchor: anchor_for(&tree.cursor),
            more_coming: false,
        })
    }

    /// The items of changed nodes (already in the state), and the ids gone. What never syncs is
    /// left out; a repo folder, or anything in one, joins the ids gone, so the system drops it
    /// if it still has it (contracts/desktop.md, "Repo folders on a drive").
    fn changed_items(
        &self,
        nodes: &[Node],
        mut deleted: Vec<String>,
    ) -> Result<(Vec<SyncItem>, Vec<String>)> {
        let mut updated = Vec::with_capacity(nodes.len());
        for node in nodes {
            if is_never_synced(&node.path) {
                continue;
            }
            if self.in_repo_folder(&node.path) {
                if !deleted.contains(&node.id) {
                    deleted.push(node.id.clone());
                }
                continue;
            }
            if let Some(stored) = self.state.item(&node.id)? {
                updated.push(self.to_item(&stored, node.path.clone()));
            }
        }
        Ok((updated, deleted))
    }

    /// The folders whose mark (and whose design's own files' lock) these changes may change,
    /// read before the state takes them: the folder a `design.json` or `project.md` comes into,
    /// leaves or is renamed in, and a folder renamed or moved itself (its own files'
    /// lock follows its name: `<name>.design`).
    fn folders_marks_may_change(&self, nodes: &[Node], removed: &[String]) -> Result<Vec<String>> {
        let mut folders = Vec::new();
        for node in nodes {
            let before = self.state.item(&node.id)?;
            let renamed_or_moved = before
                .as_ref()
                .is_some_and(|old| old.name != node.name || old.parent_id != node.parent_id);
            if marks::marks_its_folder(&node.name)
                && (before.is_none() || renamed_or_moved)
                && let Some(parent) = &node.parent_id
            {
                folders.push(parent.clone());
            }
            if let Some(old) = &before
                && renamed_or_moved
            {
                if marks::marks_its_folder(&old.name)
                    && let Some(parent) = &old.parent_id
                {
                    folders.push(parent.clone());
                }
                if node.kind == NodeKind::Folder {
                    folders.push(node.id.clone());
                }
            }
        }
        for id in removed {
            if let Some(old) = self.state.item(id)?
                && marks::marks_its_folder(&old.name)
                && let Some(parent) = old.parent_id
            {
                folders.push(parent);
            }
        }
        folders.sort();
        folders.dedup();
        Ok(folders)
    }

    /// Reports the folders [`Self::folders_marks_may_change`] found, with a design's own files in
    /// them, unless they are reported already or gone, so the system draws a new glyph and takes
    /// the new locks.
    fn report_marked(
        &self,
        updated: &mut Vec<SyncItem>,
        deleted: &[String],
        folders: Vec<String>,
    ) -> Result<()> {
        let mut reported: HashSet<String> = updated.iter().map(|item| item.id.clone()).collect();
        reported.extend(deleted.iter().cloned());
        for folder in folders {
            let mut items = self.state.item(&folder)?.into_iter().collect::<Vec<_>>();
            items.extend(
                self.state
                    .children_named(&folder, &[marks::DESIGN_FILE, marks::DESIGN_INDEX])?,
            );
            for stored in items {
                if reported.contains(&stored.id) {
                    continue;
                }
                let Some(path) = self.state.path_of(&stored.id)? else {
                    continue;
                };
                if self.leaves_out(&path) {
                    continue;
                }
                reported.insert(stored.id.clone());
                updated.push(self.to_item(&stored, path));
            }
        }
        Ok(())
    }

    /// Brings the state up to date: the whole tree the first time, then the changes since the
    /// stored cursor. For the mirror and the CLI, which don't hold anchors of their own.
    pub async fn refresh(&self) -> Result<ChangeSet> {
        if let Some(cursor) = self.state.cursor()? {
            match self.enumerate_changes(&anchor_for(&cursor)).await {
                Err(SyncError::AnchorExpired) => {}
                other => return other,
            }
        }
        let mut tree = self.client.tree().await?;
        self.with_shared_folder(&mut tree.nodes)?;
        self.state.replace_all(&tree.nodes)?;
        self.state.set_cursor(&tree.cursor)?;
        self.keep_items_read()?;
        let updated = tree
            .nodes
            .iter()
            .filter(|node| !self.leaves_out(&node.path))
            .filter_map(|node| {
                self.state
                    .item(&node.id)
                    .ok()
                    .flatten()
                    .map(|stored| self.to_item(&stored, node.path.clone()))
            })
            .collect();
        Ok(ChangeSet {
            updated,
            deleted: Vec::new(),
            anchor: anchor_for(&tree.cursor),
            more_coming: false,
        })
    }

    // ---- downloads ----

    /// Downloads a file (its latest version, or `version`) into a new file in the temporary
    /// folder, through its manifest and the chunk cache.
    pub async fn fetch_contents(
        &self,
        id: &str,
        version: Option<u64>,
        progress: Option<&dyn ProgressListener>,
    ) -> Result<FetchedContents> {
        let node = match self.client.node(id).await {
            Ok(node) => node,
            Err(failure) if failure.status() == Some(404) => {
                self.state.remove_subtree(id)?;
                return Err(SyncError::not_found(format!(
                    "item {id} is not in Otterflo"
                )));
            }
            Err(failure) => return Err(failure.into()),
        };
        let mut item = self.node_item(&node)?;
        if item.is_folder() {
            return Err(SyncError::invalid("folders have no content to fetch"));
        }
        tokio::fs::create_dir_all(&self.temp_dir).await?;
        let dest = self.temp_dir.join(format!(
            "{}-{}",
            uuid::Uuid::new_v4().simple(),
            safe_file_name(&item.name)
        ));
        let manifest = match self
            .download_to(id, version.or(node.version), &dest, progress)
            .await
        {
            Ok(manifest) => manifest,
            Err(err) => {
                let _ = tokio::fs::remove_file(&dest).await;
                return Err(err);
            }
        };
        self.state.set_held(&Held {
            item_id: id.to_string(),
            kind: ItemKind::File,
            version: Some(manifest.version),
            content_hash: Some(manifest.content_hash.to_hex()),
            size: Some(manifest.size),
            local_path: None,
            local_mtime_ns: None,
        })?;
        item.server_version = Some(manifest.version);
        item.version.content = manifest.version.to_string();
        item.size = manifest.size;
        item.content_hash = Some(manifest.content_hash.to_hex());
        Ok(FetchedContents {
            path: dest.to_string_lossy().into_owned(),
            item,
        })
    }

    /// Downloads a version into `dest` (created or replaced), checking every chunk and the
    /// whole file against the manifest.
    pub(crate) async fn download_to(
        &self,
        id: &str,
        version: Option<u64>,
        dest: &Path,
        progress: Option<&dyn ProgressListener>,
    ) -> Result<Manifest> {
        for attempt in 0..2 {
            match self.download_once(id, version, dest, progress).await {
                Ok(manifest) => return Ok(manifest),
                Err(DownloadError::DamagedCache(hash)) if attempt == 0 => {
                    tracing::warn!(%hash, "a cached chunk was damaged; downloading it again");
                    self.cache.remove(&self.state, &hash).await?;
                }
                Err(DownloadError::DamagedCache(_)) => {
                    return Err(SyncError::local("a cached chunk is damaged"));
                }
                Err(DownloadError::Other(err)) => return Err(err),
            }
        }
        unreachable!("the loop returns")
    }

    async fn download_once(
        &self,
        id: &str,
        version: Option<u64>,
        dest: &Path,
        progress: Option<&dyn ProgressListener>,
    ) -> std::result::Result<Manifest, DownloadError> {
        let manifest = self.client.manifest(id, version).await?;
        manifest
            .validate()
            .map_err(|err| SyncError::local(format!("the manifest is malformed: {err}")))?;
        let content = manifest.to_content();
        let mut verifier = ContentVerifier::new(&content);
        let mut file = tokio::fs::File::create(dest).await?;
        let total = manifest.size;
        let mut done = 0u64;
        report(progress, done, total)?;
        if let Some(data) = &manifest.inline {
            verifier
                .update(data)
                .map_err(|err| SyncError::local(format!("downloaded content: {err}")))?;
            file.write_all(data).await?;
            done = data.len() as u64;
            report(progress, done, total)?;
        } else {
            let hashes: Vec<Hash> = manifest.chunks.iter().map(|chunk| chunk.hash).collect();
            let mut chunks = futures::stream::iter(hashes)
                .map(|hash: Hash| async move {
                    let hex = hash.to_hex();
                    self.chunk_bytes(&hash, &hex)
                        .await
                        .map(|(bytes, cached)| (bytes, cached, hex))
                })
                .buffered(PARALLEL_CHUNKS);
            while let Some(next) = chunks.next().await {
                let (bytes, cached, hex) = next?;
                if verifier.update(&bytes).is_err() {
                    if cached {
                        return Err(DownloadError::DamagedCache(hex));
                    }
                    return Err(SyncError::local("a downloaded chunk didn't match").into());
                }
                file.write_all(&bytes).await?;
                done += bytes.len() as u64;
                report(progress, done, total)?;
            }
        }
        verifier
            .finish()
            .map_err(|err| SyncError::local(format!("downloaded content: {err}")))?;
        file.flush().await?;
        Ok(manifest)
    }

    /// A chunk from the cache, or from the server (then cached). True when from the cache.
    async fn chunk_bytes(&self, hash: &Hash, hex: &str) -> Result<(Bytes, bool)> {
        if let Some(bytes) = self.cache.get(&self.state, hex).await? {
            return Ok((bytes, true));
        }
        let bytes = self.client.chunk(hex).await?;
        if Hash::of(&bytes) != *hash {
            return Err(SyncError::local(format!("chunk {hex} changed in transit")));
        }
        self.cache.put(&self.state, hex, &bytes).await?;
        Ok((bytes, false))
    }

    // ---- uploads ----

    /// Chunks a file, asks which chunks are missing and uploads them.
    pub(crate) async fn prepare(
        &self,
        path: &Path,
        agent: Option<&str>,
        progress: Option<&dyn ProgressListener>,
    ) -> Result<Prepared> {
        let owned = path.to_path_buf();
        let content = tokio::task::spawn_blocking(move || {
            otterflo_chunk::scan(io::BufReader::new(std::fs::File::open(owned)?))
        })
        .await??;
        if content.size > MAX_FILE_BYTES {
            return Err(SyncError::TooLarge {
                message: "a file is at most 16 GiB".into(),
            });
        }
        match content.layout {
            Layout::Inline(data) => {
                report(progress, content.size, content.size)?;
                Ok(Prepared {
                    size: content.size,
                    hash: content.hash,
                    inline: Some(data),
                    chunks: Vec::new(),
                })
            }
            Layout::Chunks(chunks) => {
                if chunks.len() > MAX_CHUNKS {
                    return Err(SyncError::TooLarge {
                        message: "the file has too many chunks".into(),
                    });
                }
                self.upload_missing(path, &chunks, content.size, agent, progress)
                    .await?;
                Ok(Prepared {
                    size: content.size,
                    hash: content.hash,
                    inline: None,
                    chunks,
                })
            }
        }
    }

    /// Uploads the chunks of `path` the server says it is missing, checking that the file
    /// still cuts into `chunks`.
    async fn upload_missing(
        &self,
        path: &Path,
        chunks: &[ChunkRef],
        total: u64,
        agent: Option<&str>,
        progress: Option<&dyn ProgressListener>,
    ) -> Result<()> {
        let mut seen = HashSet::new();
        let unique: Vec<ChunkRef> = chunks
            .iter()
            .filter(|chunk| seen.insert(chunk.hash))
            .copied()
            .collect();
        let missing: HashSet<String> = self
            .client
            .missing(&unique, agent)
            .await?
            .into_iter()
            .collect();
        if missing.is_empty() {
            report(progress, total, total)?;
            return Ok(());
        }
        let changed = || SyncError::local("the file changed while it was uploading; try again");
        let (tx, mut rx) = tokio::sync::mpsc::channel::<io::Result<otterflo_chunk::Chunk>>(2);
        let owned = path.to_path_buf();
        let reader = tokio::task::spawn_blocking(move || -> io::Result<()> {
            let file = std::fs::File::open(owned)?;
            for chunk in ReadChunker::new(file) {
                if tx.blocking_send(chunk).is_err() {
                    break;
                }
            }
            Ok(())
        });
        let mut index = 0usize;
        let mut done = 0u64;
        let mut uploaded = HashSet::new();
        let mut in_flight = FuturesUnordered::new();
        while let Some(chunk) = rx.recv().await {
            let chunk = chunk?;
            if chunks.get(index).map(|c| c.hash) != Some(chunk.hash) {
                return Err(changed());
            }
            index += 1;
            let size = chunk.size();
            let hex = chunk.hash.to_hex();
            if missing.contains(&hex) && uploaded.insert(hex.clone()) {
                let data = Bytes::from(chunk.data);
                in_flight.push(async move {
                    self.client
                        .put_chunk(&hex, data, agent)
                        .await
                        .map(|()| size)
                });
                while in_flight.len() >= PARALLEL_CHUNKS {
                    if let Some(sent) = in_flight.next().await {
                        done += sent?;
                        report(progress, done, total)?;
                    }
                }
            } else {
                done += size;
                report(progress, done, total)?;
            }
        }
        while let Some(sent) = in_flight.next().await {
            done += sent?;
            report(progress, done, total)?;
        }
        reader.await??;
        if index != chunks.len() {
            return Err(changed());
        }
        Ok(())
    }

    /// Commits prepared content; uploads chunks again once if the server lost some.
    async fn commit(
        &self,
        target: CommitTarget,
        name: &str,
        prepared: &Prepared,
        contents: Option<&Path>,
        agent: Option<&str>,
    ) -> std::result::Result<CommitResult, Failure> {
        let request = CommitRequest {
            target,
            size: prepared.size,
            content_hash: prepared.hash.to_hex(),
            media_type: Some(media_type_for(name)),
            inline: prepared.inline.clone(),
            chunks: prepared.chunks.clone(),
        };
        match self.client.commit(&request, agent).await {
            Err(failure) if failure.is(422, "missing_chunks") => {
                if let Some(path) = contents {
                    self.upload_missing(path, &prepared.chunks, prepared.size, agent, None)
                        .await?;
                }
                self.client.commit(&request, agent).await
            }
            other => other,
        }
    }

    /// Saves this device's content as a new file next to `name`, under the first free
    /// conflict-copy name.
    async fn commit_copy(
        &self,
        parent_id: &str,
        name: &str,
        prepared: &Prepared,
        contents: Option<&Path>,
        agent: Option<&str>,
    ) -> Result<Node> {
        for attempt in 1..=50 {
            let copy_name = conflict_copy_name(name, self.device_label(), attempt);
            let target = CommitTarget::New {
                parent_id: parent_id.to_string(),
                name: copy_name.clone(),
            };
            match self
                .commit(target, &copy_name, prepared, contents, agent)
                .await
            {
                Ok(result) => return Ok(result.node),
                Err(failure) if failure.is(409, "name_taken") => continue,
                Err(failure) => return Err(failure.into()),
            }
        }
        Err(SyncError::NameTaken {
            message: format!("no free name for a copy of {name}"),
        })
    }

    fn record_held(&self, node: &Node, prepared: &Prepared) -> Result<()> {
        self.state.set_held(&Held {
            item_id: node.id.clone(),
            kind: ItemKind::File,
            version: node.version,
            content_hash: Some(prepared.hash.to_hex()),
            size: Some(prepared.size),
            local_path: None,
            local_mtime_ns: None,
        })
    }

    /// The agent a content commit of the file at `path` is labeled for: the one the caller
    /// named, else Claude Code when the app recorded its edit of the file in the last 2 minutes
    /// (`labels.rs`; the label is used up). Asked right before the commit, so a label the hook
    /// writes while the file uploads still counts.
    fn agent_for(&self, explicit: Option<&str>, path: &str) -> Result<Option<String>> {
        if let Some(agent) = explicit {
            return Ok(Some(agent.to_string()));
        }
        self.labels.take(&self.state, path)
    }

    /// Creates a folder, or a file from `contents` (an empty file when `None`).
    ///
    /// When the name is taken: the existing folder is used; a file with the same content is
    /// used; otherwise "Keep both" saves this content as `<name> (<device>).<ext>` and the
    /// outcome's item is that copy, with the conflict.
    ///
    /// A new file whose name says it holds keys never syncs ([`is_private_name`]). Only this asks:
    /// one that is in Otterflo already can be changed, renamed and moved as any other.
    pub async fn create_item(
        &self,
        parent_id: &str,
        name: &str,
        kind: ItemKind,
        contents: Option<&Path>,
        agent: Option<&str>,
        progress: Option<&dyn ProgressListener>,
    ) -> Result<WriteOutcome> {
        if !is_valid_name(name) {
            return Err(SyncError::invalid(format!("{name:?} is not a valid name")));
        }
        if parent_id == ROOT_ITEM_ID {
            return Err(SyncError::not_permitted(
                "Team folders are made in Otterflo, not in a drive",
            ));
        }
        if parent_id == SHARED_FOLDER_ID {
            return Err(SyncError::not_permitted(
                "Only what others share with you goes in Shared with you",
            ));
        }
        let parent_path = self.path_of(parent_id).await?;
        let path = join(&parent_path, name);
        if let Some(read_only) = self.shared_read_only(&path) {
            return Err(SyncError::not_permitted(read_only));
        }
        if self.leaves_out(&path) || (kind == ItemKind::File && is_private_name(name)) {
            return Err(SyncError::NeverSynced {
                name: name.to_string(),
            });
        }
        if kind == ItemKind::Folder {
            return match self.client.create_folder(parent_id, name, agent).await {
                Ok(node) => Ok(written(self.node_item(&node)?)),
                Err(failure) if failure.is(409, "name_taken") => {
                    match self.client.resolve(&path).await? {
                        Some(node) if node.kind == NodeKind::Folder => {
                            Ok(written(self.node_item(&node)?))
                        }
                        _ => Err(failure.into()),
                    }
                }
                Err(failure) => Err(failure.into()),
            };
        }
        let prepared = match contents {
            Some(path) => self.prepare(path, None, progress).await?,
            None => Prepared::empty(),
        };
        let agent = self.agent_for(agent, &path)?;
        let agent = agent.as_deref();
        let target = CommitTarget::New {
            parent_id: parent_id.to_string(),
            name: name.to_string(),
        };
        match self.commit(target, name, &prepared, contents, agent).await {
            Ok(result) => {
                self.record_held(&result.node, &prepared)?;
                Ok(written(self.node_item(&result.node)?))
            }
            Err(failure) if failure.is(409, "name_taken") => {
                let existing = self.client.resolve(&path).await?;
                if let Some(node) = &existing
                    && node.kind == NodeKind::File
                    && node.content_hash.as_deref() == Some(prepared.hash.to_hex().as_str())
                {
                    self.record_held(node, &prepared)?;
                    return Ok(written(self.node_item(node)?));
                }
                if let Some(node) = &existing
                    && node.kind == NodeKind::Folder
                {
                    return Err(failure.into());
                }
                let copy = self
                    .commit_copy(parent_id, name, &prepared, contents, agent)
                    .await?;
                self.record_held(&copy, &prepared)?;
                if let Some(node) = &existing {
                    self.state.upsert(std::slice::from_ref(node))?;
                }
                let conflict = self.state.add_conflict(&SyncConflict {
                    id: 0,
                    item_id: existing.as_ref().map(|n| n.id.clone()).unwrap_or_default(),
                    item_path: path.clone(),
                    copy_id: copy.id.clone(),
                    copy_path: copy.path.clone(),
                    server_version: existing.as_ref().and_then(|n| n.version).unwrap_or(0),
                    at_ms: now_ms(),
                })?;
                Ok(WriteOutcome {
                    item: self.node_item(&copy)?,
                    should_fetch_content: false,
                    conflict: Some(conflict),
                })
            }
            Err(failure) => Err(failure.into()),
        }
    }

    /// Renames, moves and/or saves new content for an item. `base_version` is the version
    /// File Provider based the change on: a content commit is made against
    /// `base_version.content`. If Otterflo has a newer version, "Keep both": Otterflo's version
    /// stays the item (`should_fetch_content` is set) and this content is saved as
    /// `<name> (<device>).<ext>`, reported in `conflict`.
    pub async fn modify_item(
        &self,
        id: &str,
        base_version: &ItemVersion,
        changes: &ItemChanges,
        agent: Option<&str>,
        progress: Option<&dyn ProgressListener>,
    ) -> Result<WriteOutcome> {
        if id == ROOT_ITEM_ID || id == SHARED_FOLDER_ID {
            return Err(SyncError::not_permitted(
                "the drive's root can't be changed",
            ));
        }
        let mut node = match self.client.node(id).await {
            Ok(node) => node,
            Err(failure) if failure.status() == Some(404) => {
                self.state.remove_subtree(id)?;
                return Err(SyncError::not_found(format!(
                    "item {id} is not in Otterflo"
                )));
            }
            Err(failure) => return Err(failure.into()),
        };
        self.state.upsert(std::slice::from_ref(&node))?;

        let rename = changes.name.as_deref().filter(|name| *name != node.name);
        let new_parent = changes
            .parent_id
            .as_deref()
            .filter(|parent| Some(*parent) != node.parent_id.as_deref());
        // Otterflo's own (`contracts/desktop.md`, "Marks and locks on the drive"): the drive gave
        // the change no capability, so one that still arrives is put back. The item comes back as
        // it is, with its content fetched again when that was what changed.
        let current = self.node_item(&node)?;
        let moves = rename.is_some() || new_parent.is_some();
        let put_back = match current.lock {
            Some(ItemLock::OtterflosFile) => moves || changes.contents_path.is_some(),
            Some(ItemLock::FixedFolder) => moves,
            None => false,
        } || self.shared_puts_back(
            &current,
            moves,
            changes.contents_path.is_some(),
            new_parent,
        )?;
        if put_back {
            tracing::info!(path = %current.path, "Otterflo's own: putting it back");
            return Ok(WriteOutcome {
                should_fetch_content: changes.contents_path.is_some() && !current.is_folder(),
                item: current,
                conflict: None,
            });
        }
        if rename.is_some() || new_parent.is_some() {
            node = self
                .rename_or_move(&node, rename, new_parent, agent)
                .await?;
        }

        if let Some(contents) = changes.contents_path.as_deref() {
            if node.kind == NodeKind::Folder {
                return Err(SyncError::invalid("folders have no content"));
            }
            let base: u64 = base_version.content.parse().map_err(|_| {
                SyncError::invalid(format!("{:?} is not a file version", base_version.content))
            })?;
            let contents = Path::new(contents);
            let prepared = self.prepare(contents, None, progress).await?;
            if node.version == Some(base)
                && node.content_hash.as_deref() == Some(prepared.hash.to_hex().as_str())
            {
                // Nothing new to save.
                self.record_held(&node, &prepared)?;
                return Ok(written(self.node_item(&node)?));
            }
            let agent = self.agent_for(agent, &node.path)?;
            let agent = agent.as_deref();
            let target = CommitTarget::Existing {
                node_id: id.to_string(),
                base_version: base,
            };
            match self
                .commit(target, &node.name, &prepared, Some(contents), agent)
                .await
            {
                Ok(result) => {
                    self.record_held(&result.node, &prepared)?;
                    return Ok(written(self.node_item(&result.node)?));
                }
                Err(failure) => {
                    let Some(current) = failure.conflict_version() else {
                        return Err(failure.into());
                    };
                    return self
                        .keep_both(id, current, &prepared, contents, agent)
                        .await;
                }
            }
        }
        Ok(written(self.node_item(&node)?))
    }

    /// Why nothing can be added at `path` in Shared with you: an item given to view. None
    /// elsewhere, and in an item given to edit.
    fn shared_read_only(&self, path: &str) -> Option<String> {
        if !shared::in_shared_folder(path) {
            return None;
        }
        let items = self.shared_items();
        match items.of_path(path) {
            Some(item) if item.write => None,
            Some(item) => Some(format!(
                "{} was shared with you to view, not to change",
                item.name
            )),
            None => Some("that isn't shared with you any more".into()),
        }
    }

    /// Whether a change to an item in Shared with you is put back: the item's own node renamed or
    /// moved, anything in an item given to view changed, or something moved out of its item.
    fn shared_puts_back(
        &self,
        current: &SyncItem,
        moves: bool,
        content: bool,
        new_parent: Option<&str>,
    ) -> Result<bool> {
        if !shared::in_shared_folder(&current.path) {
            return Ok(false);
        }
        let caps = &current.capabilities;
        if (moves && !caps.rename) || (content && !caps.write) {
            return Ok(true);
        }
        if let Some(parent) = new_parent {
            // A move stays inside its item: the storage service refuses anything else.
            let parent_path = match self.state.path_of(parent)? {
                Some(path) => path,
                None => return Ok(true),
            };
            let items = self.shared_items();
            let from = items.of_path(&current.path).map(|item| item.node.clone());
            let to = items.of_path(&parent_path).map(|item| item.node.clone());
            if from.is_none()
                || from != to
                || parent_path.eq_ignore_ascii_case(&format!("/{SHARED_FOLDER_NAME}"))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// A content commit hit `409 conflict`: Otterflo's version stays the item and this
    /// content goes next to it as a copy.
    async fn keep_both(
        &self,
        id: &str,
        server_version: u64,
        prepared: &Prepared,
        contents: &Path,
        agent: Option<&str>,
    ) -> Result<WriteOutcome> {
        let node = self.client.node(id).await?;
        if node.content_hash.as_deref() == Some(prepared.hash.to_hex().as_str()) {
            // Both sides saved the same content: nothing to keep twice.
            self.record_held(&node, prepared)?;
            return Ok(WriteOutcome {
                item: self.node_item(&node)?,
                should_fetch_content: false,
                conflict: None,
            });
        }
        let parent_id = node
            .parent_id
            .clone()
            .ok_or_else(|| SyncError::invalid("team folders have no content"))?;
        let copy = self
            .commit_copy(&parent_id, &node.name, prepared, Some(contents), agent)
            .await?;
        self.state.upsert(std::slice::from_ref(&copy))?;
        self.record_held(&copy, prepared)?;
        let conflict = self.state.add_conflict(&SyncConflict {
            id: 0,
            item_id: id.to_string(),
            item_path: node.path.clone(),
            copy_id: copy.id.clone(),
            copy_path: copy.path.clone(),
            server_version: node.version.unwrap_or(server_version),
            at_ms: now_ms(),
        })?;
        tracing::info!(
            item = %node.path,
            copy = %copy.path,
            "kept both: Otterflo's version stays, this device's is saved as a copy"
        );
        Ok(WriteOutcome {
            item: self.node_item(&node)?,
            should_fetch_content: true,
            conflict: Some(conflict),
        })
    }

    async fn rename_or_move(
        &self,
        node: &Node,
        rename: Option<&str>,
        new_parent: Option<&str>,
        agent: Option<&str>,
    ) -> Result<Node> {
        if node.parent_id.is_none() {
            return Err(SyncError::not_permitted(
                "Team folders are renamed and moved in Otterflo, not in a drive",
            ));
        }
        if new_parent == Some(ROOT_ITEM_ID) {
            return Err(SyncError::not_permitted(
                "Only team folders sit at the top of a drive",
            ));
        }
        let name = rename.unwrap_or(&node.name);
        if !is_valid_name(name) {
            return Err(SyncError::invalid(format!("{name:?} is not a valid name")));
        }
        let parent_id = new_parent.or(node.parent_id.as_deref()).unwrap_or_default();
        let parent_path = self.path_of(parent_id).await?;
        if self.leaves_out(&join(&parent_path, name)) {
            return Err(SyncError::NeverSynced {
                name: name.to_string(),
            });
        }
        let mut ticket = None;
        if let Some(parent) = new_parent {
            let parent_root = match self.state.item(parent)? {
                Some(stored) => stored.root_id,
                None => self.client.node(parent).await?.root_id,
            };
            if parent_root != node.root_id {
                ticket = Some(self.move_ticket(&node.id, parent).await?);
            }
        }
        let moved = match self
            .client
            .patch(&node.id, rename, new_parent, ticket.as_deref(), agent)
            .await
        {
            Err(failure) if failure.is(403, "cross_root_move") && ticket.is_none() => {
                let parent = new_parent.unwrap_or_default();
                let ticket = self.move_ticket(&node.id, parent).await?;
                self.client
                    .patch(&node.id, rename, new_parent, Some(&ticket), agent)
                    .await?
            }
            other => other?,
        };
        self.state.upsert(std::slice::from_ref(&moved))?;
        Ok(moved)
    }

    async fn move_ticket(&self, node_id: &str, parent_id: &str) -> Result<String> {
        Ok(self
            .tokens
            .credentials()
            .move_ticket(node_id.to_string(), parent_id.to_string())
            .await?)
    }

    /// Deletes an item (a soft delete in Otterflo, restorable from version history). A file
    /// that changed in Otterflo after `base_version` is kept: [`SyncError::DeletionRejected`].
    /// An item already gone counts as deleted.
    pub async fn delete_item(&self, id: &str, base_version: &ItemVersion) -> Result<()> {
        if id == ROOT_ITEM_ID {
            return Err(SyncError::not_permitted(
                "the drive's root can't be deleted",
            ));
        }
        if id == SHARED_FOLDER_ID {
            return Err(SyncError::DeletionRejected {
                message: "Shared with you stays while something is shared with you".into(),
            });
        }
        let node = match self.client.node(id).await {
            Ok(node) => node,
            Err(failure) if failure.status() == Some(404) => {
                self.state.remove_subtree(id)?;
                return Ok(());
            }
            Err(failure) => return Err(failure.into()),
        };
        if node.parent_id.is_none() {
            return Err(SyncError::not_permitted(
                "Team folders are removed in Otterflo, not in a drive",
            ));
        }
        let current = self.node_item(&node)?;
        if shared::in_shared_folder(&current.path) && !current.capabilities.delete {
            // Only its owner deletes a shared item, and nothing in one given to view: it stays.
            return Err(SyncError::DeletionRejected {
                message: format!("{} is shared with you, so it stays", current.path),
            });
        }
        if current.lock.is_some() {
            // Otterflo's own: the system puts it back. A design goes as a whole, with its own
            // files (contracts/desktop.md, "Marks and locks on the drive").
            return Err(SyncError::DeletionRejected {
                message: format!("{} is Otterflo's own, so it stays", current.path),
            });
        }
        if node.kind == NodeKind::File
            && let Ok(base) = base_version.content.parse::<u64>()
            && node.version.unwrap_or(0) > base
        {
            self.state.upsert(std::slice::from_ref(&node))?;
            return Err(SyncError::DeletionRejected {
                message: format!(
                    "{} changed in Otterflo (version {}) after version {base}; it was kept",
                    node.path,
                    node.version.unwrap_or(0)
                ),
            });
        }
        match self.client.delete(id, None).await {
            Ok(()) => {}
            Err(failure) if failure.status() == Some(404) => {}
            Err(failure) => return Err(failure.into()),
        }
        self.state.remove_subtree(id)?;
        Ok(())
    }

    // ---- conflicts, labels, status ----

    pub fn conflicts(&self) -> Result<Vec<SyncConflict>> {
        self.state.conflicts()
    }

    pub fn dismiss_conflict(&self, id: i64) -> Result<()> {
        self.state.dismiss_conflict(id)
    }

    /// Whether a new item named `name` in the folder `parent_id` would never sync: on the
    /// "Never synced" list, or at a repo folder's path or in one (case-insensitive), such as the
    /// app's link to the repo's clone (contracts/desktop.md, "Repo folders on a drive"). In a
    /// folder the engine hasn't seen, the name alone decides. The app's Favorites folder at the
    /// top never syncs either: nothing new is made there from a drive (only team folders, and
    /// those are made in Otterflo).
    pub fn never_syncs(&self, parent_id: &str, name: &str) -> bool {
        if parent_id == ROOT_ITEM_ID && name.eq_ignore_ascii_case(FAVORITES_FOLDER) {
            return true;
        }
        let parent_path = if parent_id == ROOT_ITEM_ID {
            Some("/".to_string())
        } else {
            self.state.path_of(parent_id).ok().flatten()
        };
        match parent_path {
            Some(parent_path) => self.leaves_out(&join(&parent_path, name)),
            None => is_never_synced_name(name),
        }
    }

    /// Claude Code changed the file at `path` (a storage path): its next commit within 2
    /// minutes is labeled for `agent`. The same as the app's `record_agent_edit` with this
    /// engine's state folder.
    pub fn note_agent_edit(&self, path: &str, agent: &str) -> Result<()> {
        crate::labels::record(&self.state_dir, path, agent)
    }

    /// Settles a conflict "Keep both" made (D15):
    ///
    /// - [`ConflictChoice::UseOtterflo`]: deletes this device's copy (a soft delete, so it stays
    ///   in history).
    /// - [`ConflictChoice::UseThisMac`]: saves the copy's content as the file's next version,
    ///   then deletes the copy. The content isn't downloaded or uploaded again: the commit
    ///   names the copy's chunks.
    /// - [`ConflictChoice::KeepBoth`]: leaves both files, and the conflict is no longer listed.
    ///
    /// Either way the conflict leaves [`Self::conflicts`], as it does whenever its copy is
    /// deleted some other way (the web app's dialog does these same steps itself).
    pub async fn resolve_conflict(&self, conflict_id: i64, choice: ConflictChoice) -> Result<()> {
        let conflict = self
            .state
            .conflict(conflict_id)?
            .ok_or_else(|| SyncError::not_found(format!("no conflict {conflict_id}")))?;
        match choice {
            ConflictChoice::KeepBoth => {}
            ConflictChoice::UseOtterflo => self.delete_copy(&conflict.copy_id).await?,
            ConflictChoice::UseThisMac => {
                let copy = match self.client.node(&conflict.copy_id).await {
                    Ok(copy) => copy,
                    Err(failure) if failure.status() == Some(404) => {
                        self.state.remove_subtree(&conflict.copy_id)?;
                        return Err(SyncError::not_found(format!(
                            "{} is gone, so there is nothing to use",
                            conflict.copy_path
                        )));
                    }
                    Err(failure) => return Err(failure.into()),
                };
                let item = self.client.node(&conflict.item_id).await?;
                let manifest = self.client.manifest(&copy.id, copy.version).await?;
                let content = manifest.to_content();
                let prepared = Prepared {
                    size: content.size,
                    hash: content.hash,
                    inline: manifest.inline.clone(),
                    chunks: match &content.layout {
                        Layout::Inline(_) => Vec::new(),
                        Layout::Chunks(chunks) => chunks.clone(),
                    },
                };
                if item.content_hash.as_deref() != Some(prepared.hash.to_hex().as_str()) {
                    let target = CommitTarget::Existing {
                        node_id: item.id.clone(),
                        base_version: item.version.unwrap_or(0),
                    };
                    let saved = self
                        .commit(target, &item.name, &prepared, None, None)
                        .await?;
                    self.state.upsert(std::slice::from_ref(&saved.node))?;
                }
                self.delete_copy(&conflict.copy_id).await?;
            }
        }
        self.state.dismiss_conflict(conflict_id)
    }

    async fn delete_copy(&self, copy_id: &str) -> Result<()> {
        match self.client.delete(copy_id, None).await {
            Ok(()) => {}
            Err(failure) if failure.status() == Some(404) => {}
            Err(failure) => return Err(failure.into()),
        }
        self.state.remove_subtree(copy_id)
    }

    /// The version of an item this device holds (fetched, uploaded or mirrored), if any.
    pub fn held(&self, id: &str) -> Result<Option<Held>> {
        self.state.held(id)
    }

    pub fn status(&self) -> Result<EngineStatus> {
        Ok(EngineStatus {
            cursor: self.state.cursor()?,
            items: self.state.item_count()?,
            conflicts: self.state.conflicts()?.len() as u64,
            cache_bytes: self.cache.bytes(&self.state)?,
            cache_max_bytes: self.cache.max_bytes(),
        })
    }
}

fn written(item: SyncItem) -> WriteOutcome {
    WriteOutcome {
        item,
        should_fetch_content: false,
        conflict: None,
    }
}

fn report(progress: Option<&dyn ProgressListener>, done: u64, total: u64) -> Result<()> {
    match progress {
        Some(listener) if !listener.progress(done, total) => Err(SyncError::Canceled),
        _ => Ok(()),
    }
}

fn parse_page(page: Option<&str>) -> Result<usize> {
    match page.map(str::trim).filter(|p| !p.is_empty()) {
        None => Ok(0),
        Some(page) => page
            .parse()
            .map_err(|_| SyncError::invalid(format!("{page:?} is not a page from this engine"))),
    }
}

pub(crate) fn anchor_for(cursor: &str) -> String {
    format!("{ANCHOR_PREFIX}{cursor}")
}

pub(crate) fn parse_anchor(anchor: &str) -> Option<String> {
    anchor
        .strip_prefix(ANCHOR_PREFIX)
        .filter(|cursor| !cursor.is_empty() && cursor.bytes().all(|b| b.is_ascii_digit()))
        .map(str::to_string)
}

fn safe_file_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| if c == '/' || c == '\0' { '-' } else { c })
        .take(100)
        .collect();
    if safe.is_empty() { "file".into() } else { safe }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn where_items_are_against_repo_folders() {
        let repos = vec!["/development/web".to_string()];
        assert_eq!(repo_place(&repos, "/Development/web"), RepoPlace::Inside);
        assert_eq!(
            repo_place(&repos, "/Development/web/src/app.ts"),
            RepoPlace::Inside
        );
        assert_eq!(repo_place(&repos, "/Development"), RepoPlace::Holds);
        assert_eq!(
            repo_place(&repos, "/Development/website"),
            RepoPlace::Outside
        );
        assert_eq!(repo_place(&repos, "/Marketing/plan.md"), RepoPlace::Outside);
        assert_eq!(repo_place(&repos, "/"), RepoPlace::Outside);
        assert_eq!(repo_place(&[], "/Development/web"), RepoPlace::Outside);
    }

    /// Credentials that never answer: every server call is offline, so the engine answers from
    /// its state.
    struct Offline;

    #[async_trait::async_trait]
    impl Credentials for Offline {
        async fn storage_token(
            &self,
            _: crate::token::TokenRequest,
        ) -> std::result::Result<crate::token::StorageToken, crate::token::CredentialsError>
        {
            Err(crate::token::CredentialsError::Failed {
                message: "offline".into(),
            })
        }

        async fn move_ticket(
            &self,
            _: String,
            _: String,
        ) -> std::result::Result<String, crate::token::CredentialsError> {
            Err(crate::token::CredentialsError::Failed {
                message: "offline".into(),
            })
        }
    }

    fn node(id: &str, parent: Option<&str>, kind: NodeKind, path: &str) -> Node {
        Node {
            id: id.into(),
            parent_id: parent.map(str::to_string),
            root_id: "dev".into(),
            kind,
            name: path.rsplit('/').next().unwrap_or_default().into(),
            path: path.into(),
            size: (kind == NodeKind::File).then_some(1),
            version: (kind == NodeKind::File).then_some(1),
            media_type: None,
            content_hash: None,
            created_at: None,
            updated_at: None,
            updated_by: None,
        }
    }

    /// `/Development/apps/web` (a repo folder, with its README) beside `/Development/apps/notes.md`.
    fn nodes() -> Vec<Node> {
        vec![
            node("dev", None, NodeKind::Folder, "/Development"),
            node("apps", Some("dev"), NodeKind::Folder, "/Development/apps"),
            node(
                "web",
                Some("apps"),
                NodeKind::Folder,
                "/Development/apps/web",
            ),
            node(
                "readme",
                Some("web"),
                NodeKind::File,
                "/Development/apps/web/README.md",
            ),
            node(
                "notes",
                Some("apps"),
                NodeKind::File,
                "/Development/apps/notes.md",
            ),
        ]
    }

    fn offline_engine() -> (Arc<Engine>, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "otterflo-sync-repos-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let engine = Engine::open(
            EngineConfig {
                workspace_id: "ws-1".into(),
                state_dir: dir.to_string_lossy().into_owned(),
                temp_dir: None,
                device_name: Some("Alex's Mac".into()),
                cache_max_bytes: None,
                display_name: Some("Acme".into()),
            },
            Arc::new(Offline),
        )
        .unwrap();
        engine.state().replace_all(&nodes()).unwrap();
        engine.state().set_cursor("7").unwrap();
        (engine, dir)
    }

    fn ids(page: &ItemPage) -> Vec<&str> {
        let mut ids: Vec<&str> = page.items.iter().map(|item| item.id.as_str()).collect();
        ids.sort();
        ids
    }

    #[tokio::test]
    async fn a_drive_leaves_repo_folders_out_until_they_are_no_longer_repos() {
        let (engine, dir) = offline_engine();
        assert!(engine.set_repo_folders(vec!["development/APPS/web/".into()]));
        assert!(!engine.set_repo_folders(vec!["/Development/apps/web".into()]));

        // Gone from its folder's listing, the working set and item lookups.
        let apps = engine.enumerate_items("apps", None).await.unwrap();
        assert_eq!(ids(&apps), ["notes"]);
        let all = engine.enumerate_working_set(None).await.unwrap();
        assert_eq!(ids(&all), ["apps", "dev", "notes"]);
        for id in ["web", "readme"] {
            assert!(
                matches!(engine.item(id).await, Err(SyncError::NotFound { .. })),
                "{id}"
            );
        }
        assert!(matches!(
            engine.enumerate_items("web", None).await,
            Err(SyncError::NotFound { .. })
        ));

        // The folder holding it stays, and still can't be renamed, moved or deleted.
        let holder = engine.item("apps").await.unwrap();
        assert!(!holder.capabilities.rename);
        assert!(!holder.capabilities.reparent);
        assert!(!holder.capabilities.delete);
        assert!(holder.capabilities.add_children);
        let notes = engine.item("notes").await.unwrap();
        assert!(
            notes.capabilities.delete,
            "a file beside the repo is the person's"
        );

        // A local item at its path (the app's link) never syncs, whatever its case.
        assert!(engine.never_syncs("apps", "web"));
        assert!(engine.never_syncs("apps", "WEB"));
        assert!(engine.never_syncs("web", "src"));
        assert!(!engine.never_syncs("apps", "website"));
        assert!(!engine.never_syncs("dev", "web"));
        assert!(engine.never_syncs("apps", ".DS_Store"));
        // The app's Favorites folder at the top, never one in a team folder.
        assert!(engine.never_syncs(ROOT_ITEM_ID, "Favorites"));
        assert!(engine.never_syncs(ROOT_ITEM_ID, "favorites"));
        assert!(!engine.never_syncs("apps", "Favorites"));

        // Unmounted: it comes back on the next listing.
        assert!(engine.set_repo_folders(Vec::new()));
        let apps = engine.enumerate_items("apps", None).await.unwrap();
        assert_eq!(ids(&apps), ["notes", "web"]);
        let all = engine.enumerate_working_set(None).await.unwrap();
        assert_eq!(ids(&all), ["apps", "dev", "notes", "readme", "web"]);
        let web = engine.item("web").await.unwrap();
        assert!(web.capabilities.rename && web.capabilities.add_children);
        assert!(engine.item("apps").await.unwrap().capabilities.rename);
        assert!(!engine.never_syncs("apps", "web"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn changes_to_a_repo_folder_or_in_it_report_it_gone() {
        let (engine, dir) = offline_engine();
        engine.set_repo_folders(vec!["/Development/apps/web".into()]);
        let changed = nodes();
        let (updated, deleted) = engine
            .changed_items(&changed, vec!["gone".into(), "readme".into()])
            .unwrap();
        let mut updated: Vec<&str> = updated.iter().map(|item| item.id.as_str()).collect();
        updated.sort();
        assert_eq!(updated, ["apps", "dev", "notes"]);
        assert_eq!(deleted, ["gone", "readme", "web"]);

        engine.set_repo_folders(Vec::new());
        let (updated, deleted) = engine.changed_items(&changed, Vec::new()).unwrap();
        assert_eq!(updated.len(), 5);
        assert!(deleted.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// A team with its tasks and projects folders, a project and a design. Without a token yet,
    /// the engine takes every team folder as writable.
    fn marked_nodes() -> Vec<Node> {
        let file = NodeKind::File;
        let folder = NodeKind::Folder;
        vec![
            node("mkt", None, folder, "/Marketing"),
            node("tasks", Some("mkt"), folder, "/Marketing/tasks"),
            node(
                "task",
                Some("tasks"),
                file,
                "/Marketing/tasks/MKT-1 Draft.md",
            ),
            node("projects", Some("mkt"), folder, "/Marketing/projects"),
            node(
                "launch",
                Some("projects"),
                folder,
                "/Marketing/projects/Launch",
            ),
            node(
                "launch-md",
                Some("launch"),
                file,
                "/Marketing/projects/Launch/project.md",
            ),
            node("social", Some("mkt"), folder, "/Marketing/Social posts"),
            node(
                "manifest",
                Some("social"),
                file,
                "/Marketing/Social posts/design.json",
            ),
            node(
                "index",
                Some("social"),
                file,
                "/Marketing/Social posts/index.html",
            ),
            node(
                "artboard",
                Some("social"),
                file,
                "/Marketing/Social posts/instagram-post.html",
            ),
            node("site", Some("mkt"), folder, "/Marketing/site"),
            node(
                "site-index",
                Some("site"),
                file,
                "/Marketing/site/index.html",
            ),
        ]
    }

    #[tokio::test]
    async fn marks_folders_and_locks_otterflos_own() {
        let (engine, dir) = offline_engine();
        engine.state().replace_all(&marked_nodes()).unwrap();
        let item = |id: &'static str| {
            let engine = engine.clone();
            async move { engine.item(id).await.unwrap() }
        };

        let tasks = item("tasks").await;
        assert_eq!(tasks.mark, Some(FolderMark::Tasks));
        assert_eq!(tasks.lock, Some(ItemLock::FixedFolder));
        assert!(tasks.capabilities.add_children, "tasks still come and go");
        assert!(!tasks.capabilities.rename && !tasks.capabilities.reparent);
        assert!(!tasks.capabilities.delete);
        let task = item("task").await;
        assert!(task.capabilities.write && task.capabilities.rename && task.capabilities.delete);

        let projects = item("projects").await;
        assert_eq!(projects.mark, Some(FolderMark::Projects));
        assert_eq!(projects.lock, Some(ItemLock::FixedFolder));
        let launch = item("launch").await;
        assert_eq!(launch.mark, Some(FolderMark::Project));
        assert_eq!(launch.lock, None);
        assert!(launch.capabilities.rename && launch.capabilities.delete);
        assert!(
            item("launch-md").await.capabilities.write,
            "project.md is editable"
        );

        let social = item("social").await;
        assert_eq!(social.mark, Some(FolderMark::Design));
        assert!(social.capabilities.rename && social.capabilities.delete);
        assert!(social.version.metadata.ends_with(".d"));
        for id in ["manifest", "index"] {
            let own = item(id).await;
            assert_eq!(own.lock, Some(ItemLock::OtterflosFile), "{id}");
            let caps = &own.capabilities;
            assert!(caps.read, "{id}");
            assert!(
                !(caps.write || caps.rename || caps.reparent || caps.delete),
                "{id}"
            );
        }
        let artboard = item("artboard").await;
        assert_eq!(artboard.lock, None);
        assert!(artboard.capabilities.write && artboard.capabilities.delete);

        let site = item("site").await;
        assert_eq!(site.mark, None);
        assert_eq!(site.version.metadata, "1");
        let site_index = item("site-index").await;
        assert_eq!(site_index.lock, None, "index.html outside a design");
        assert!(site_index.capabilities.write);
        assert_eq!(item("mkt").await.mark, None, "a team folder keeps its look");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_marker_file_arriving_or_leaving_reports_its_folder_again() {
        let (engine, dir) = offline_engine();
        let mut nodes = marked_nodes();
        nodes.retain(|node| node.id != "manifest");
        engine.state().replace_all(&nodes).unwrap();

        // design.json arrives: the folder is a design now, and its index.html locked.
        let arrived = vec![node(
            "manifest",
            Some("social"),
            NodeKind::File,
            "/Marketing/Social posts/design.json",
        )];
        let marked = engine.folders_marks_may_change(&arrived, &[]).unwrap();
        assert_eq!(marked, ["social"]);
        engine.state().upsert(&arrived).unwrap();
        let (mut updated, deleted) = engine.changed_items(&arrived, Vec::new()).unwrap();
        engine
            .report_marked(&mut updated, &deleted, marked)
            .unwrap();
        let mut ids: Vec<&str> = updated.iter().map(|item| item.id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, ["index", "manifest", "social"]);
        let social = updated.iter().find(|item| item.id == "social").unwrap();
        assert_eq!(social.mark, Some(FolderMark::Design));
        let index = updated.iter().find(|item| item.id == "index").unwrap();
        assert_eq!(index.lock, Some(ItemLock::OtterflosFile));

        // project.md goes: its folder is reported without the mark.
        let marked = engine
            .folders_marks_may_change(&[], &["launch-md".to_string()])
            .unwrap();
        assert_eq!(marked, ["launch"]);
        engine.state().remove_subtree("launch-md").unwrap();
        let mut updated = Vec::new();
        engine
            .report_marked(&mut updated, &["launch-md".to_string()], marked)
            .unwrap();
        assert_eq!(updated.len(), 1);
        assert_eq!(updated[0].mark, None);

        // A plain edit marks nothing.
        let mut edited = node(
            "artboard",
            Some("social"),
            NodeKind::File,
            "/Marketing/Social posts/instagram-post.html",
        );
        edited.version = Some(2);
        assert!(
            engine
                .folders_marks_may_change(&[edited], &[])
                .unwrap()
                .is_empty()
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn anchors_wrap_the_cursor() {
        assert_eq!(anchor_for("42"), "t1:42");
        assert_eq!(parse_anchor("t1:42").as_deref(), Some("42"));
        assert_eq!(parse_anchor("t1:"), None);
        assert_eq!(parse_anchor("t1:4x"), None);
        assert_eq!(parse_anchor("42"), None);
        assert_eq!(parse_anchor("t2:42"), None);
    }

    #[test]
    fn pages() {
        assert_eq!(parse_page(None).unwrap(), 0);
        assert_eq!(parse_page(Some("")).unwrap(), 0);
        assert_eq!(parse_page(Some("500")).unwrap(), 500);
        assert!(parse_page(Some("x")).is_err());
        assert_eq!(safe_file_name("a/b"), "a-b");
        assert_eq!(safe_file_name(""), "file");
    }
}
