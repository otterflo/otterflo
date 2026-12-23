//! The view: one person's workspace as a tree of inodes (`contracts/workspace-view.md`).
//!
//! - **Storage entries** come from folder listings, made the first time something looks in a
//!   folder and again once the listing is older than the folder TTL. An inode stays the same
//!   for a node across listings.
//! - **The draft** holds every change. A file from storage is copied up (downloaded into the
//!   draft) when it is first opened to write. Deleting or moving a storage entry leaves a
//!   whiteout where storage has it, so a later listing doesn't bring it back; an entry made
//!   at a whiteout's name takes the place of what it hides (an editor's "write a temporary
//!   file, then rename it over the original" is the next version of the original).
//! - **Repo folders** are holes: a local folder passed through, or an empty folder to mount
//!   a worktree over. Nothing in them comes from storage or is saved back.
//! - **Virtual files** sit at the root, read-only.
//!
//! The operations are the file system's, by inode, async, with no FUSE types: `fs.rs` is the
//! FUSE front end, and the tests call them directly.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::OpenOptions;
use std::os::unix::fs::{FileExt, OpenOptionsExt};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use otterflo_chunk::Hash;
use otterflo_sync::{Engine, Node, NodeKind, SyncError};
use serde::Serialize;
use tokio::time::Instant;

use crate::access::Gate;
use crate::config::{Hole, MAX_FILE_BYTES, ViewConfig, VirtualSource, in_scope, normalize_path};
use crate::error::{Result, ViewError};
use crate::local::{LocalPath, is_entry_name};
use crate::reader::{FileRef, Reader};
use crate::stats::{Counters, Stats};

pub type Ino = u64;

/// The view's root: the workspace.
pub const ROOT_INO: Ino = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    File,
    Dir,
    Symlink,
}

/// What `stat` shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attr {
    pub ino: Ino,
    pub kind: Kind,
    pub size: u64,
    pub perm: u16,
    pub mtime: SystemTime,
    pub nlink: u32,
    pub uid: u32,
    pub gid: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirEntry {
    pub ino: Ino,
    pub kind: Kind,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenMode {
    Read,
    Write,
    ReadWrite,
}

impl OpenMode {
    pub fn reads(self) -> bool {
        self != Self::Write
    }

    pub fn writes(self) -> bool {
        self != Self::Read
    }
}

/// An open file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Opened {
    pub fh: u64,
    /// The content is what the kernel cached at the last open: keep its pages.
    pub keep_cache: bool,
}

/// What a `setattr` changes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SetAttr {
    pub size: Option<u64>,
    pub mode: Option<u32>,
    pub mtime: Option<SystemTime>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StatFs {
    pub blocks: u64,
    pub free: u64,
    pub files: u64,
    pub free_files: u64,
    pub block_size: u32,
    pub name_max: u32,
}

/// A storage node's version as the view last saw it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Remote {
    pub id: String,
    pub version: Option<u64>,
    pub hash: Option<Hash>,
    pub size: u64,
    pub mtime: SystemTime,
}

impl Remote {
    pub fn from_node(node: &Node) -> Self {
        Self {
            id: node.id.clone(),
            version: node.version,
            hash: node
                .content_hash
                .as_deref()
                .and_then(|hex| Hash::from_hex(hex).ok()),
            size: node.size.unwrap_or(0),
            mtime: node
                .updated_at
                .as_deref()
                .and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
                .map(|time| UNIX_EPOCH + Duration::from_millis(time.timestamp_millis() as u64))
                .unwrap_or(UNIX_EPOCH),
        }
    }

    pub fn file_ref(&self) -> FileRef {
        FileRef {
            id: self.id.clone(),
            version: self.version,
            hash: self.hash,
            size: self.size,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Origin {
    Root,
    /// From a storage listing (or saved there since).
    Storage,
    /// Made in the draft.
    New,
    /// One of the config's virtual files.
    Virtual(usize),
    /// A repo folder's mount point.
    Hole,
    /// Inside a repo folder's local folder.
    Local,
}

/// A file's content in the draft.
#[derive(Debug)]
pub(crate) struct Draft {
    pub object: PathBuf,
    pub file: Arc<std::fs::File>,
    pub size: u64,
    /// Bumped by every change.
    pub generation: u64,
    /// The generation storage has (the inode's `remote`), if any.
    pub saved: Option<u64>,
}

/// A storage entry the draft removed or moved away, so listings leave it out.
#[derive(Debug, Clone)]
pub(crate) struct Whiteout {
    pub remote: Remote,
    pub kind: Kind,
    /// The inode that was there.
    pub ino: Ino,
    /// Something else took its name: it is saved as that entry's next version.
    pub replaced: bool,
}

#[derive(Debug, Default)]
pub(crate) struct Dir {
    pub children: BTreeMap<String, Ino>,
    pub whiteouts: BTreeMap<String, Whiteout>,
    pub listed: Option<Instant>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Identity {
    /// A storage version (an inode is one node for life).
    Remote(Option<u64>),
    Draft,
}

#[derive(Debug)]
pub(crate) struct Inode {
    pub kind: Kind,
    pub origin: Origin,
    /// The folder it is in; 0 once it is out of the view.
    pub parent: Ino,
    pub name: String,
    /// The share root it is under (`None`: the view's root, its virtual files, repo folders).
    pub root: Option<String>,
    pub remote: Option<Remote>,
    /// Where storage has it: its folder and name.
    pub home: Option<(Ino, String)>,
    /// The storage file whose place it took (the base for saving it).
    pub replaces: Option<Box<Remote>>,
    pub draft: Option<Box<Draft>>,
    pub dir: Option<Box<Dir>>,
    /// From `chmod` or `create`; storage keeps no modes.
    pub perm: Option<u16>,
    pub mtime: SystemTime,
    pub link: Option<Box<str>>,
    /// A repo folder's local folder.
    pub hole_local: Option<Box<PathBuf>>,
    pub opens: u32,
    served: Option<Identity>,
}

impl Inode {
    fn new(kind: Kind, origin: Origin, parent: Ino, name: &str, root: Option<String>) -> Self {
        Self {
            kind,
            origin,
            parent,
            name: name.to_string(),
            root,
            remote: None,
            home: None,
            replaces: None,
            draft: None,
            dir: (kind == Kind::Dir).then(Box::default),
            perm: None,
            mtime: SystemTime::now(),
            link: None,
            hole_local: None,
            opens: 0,
            served: None,
        }
    }

    fn storage(node: &Node, parent: Ino) -> Self {
        let kind = match node.kind {
            NodeKind::File => Kind::File,
            NodeKind::Folder => Kind::Dir,
        };
        let remote = Remote::from_node(node);
        let mut inode = Self::new(
            kind,
            Origin::Storage,
            parent,
            &node.name,
            Some(node.root_id.clone()),
        );
        inode.mtime = remote.mtime;
        inode.remote = Some(remote);
        inode.home = Some((parent, node.name.clone()));
        inode
    }

    pub fn in_home(&self) -> bool {
        self.home
            .as_ref()
            .is_some_and(|(parent, name)| *parent == self.parent && *name == self.name)
    }

    fn identity(&self) -> Option<Identity> {
        if self.draft.is_some() {
            return Some(Identity::Draft);
        }
        self.remote.as_ref().map(|r| Identity::Remote(r.version))
    }
}

pub(crate) struct Tree {
    pub inodes: HashMap<Ino, Inode>,
    next: Ino,
    /// Inodes the draft made, changed or moved: what a save-back looks at.
    pub touched: BTreeSet<Ino>,
    /// Folders with whiteouts: what a save-back reports as deleted.
    pub with_whiteouts: BTreeSet<Ino>,
    pub holes: Vec<Hole>,
}

impl Tree {
    pub fn get(&self, ino: Ino) -> Result<&Inode> {
        self.inodes.get(&ino).ok_or(ViewError::NotFound)
    }

    pub fn get_mut(&mut self, ino: Ino) -> Result<&mut Inode> {
        self.inodes.get_mut(&ino).ok_or(ViewError::NotFound)
    }

    fn add(&mut self, inode: Inode) -> Ino {
        self.next += 1;
        self.inodes.insert(self.next, inode);
        self.next
    }

    fn dir_mut(&mut self, ino: Ino) -> Result<&mut Dir> {
        self.get_mut(ino)?
            .dir
            .as_deref_mut()
            .ok_or(ViewError::NotDir)
    }

    fn child(&self, parent: Ino, name: &str) -> Option<Ino> {
        self.inodes
            .get(&parent)?
            .dir
            .as_ref()?
            .children
            .get(name)
            .copied()
    }

    /// The entry `name` in `parent`, as a path names it: [`Tree::child`], or for `tasks` and
    /// `projects` in any case, the folder of that name in another case. The workspace's own
    /// folders were `tasks` and `projects` before 2026-12-08 and are `Tasks` and `Projects`
    /// now (`contracts/tasks-api.md`, "Capitalized folders"): an agent that writes
    /// `/Marketing/tasks/x.md` from memory lands in `Tasks`, and never makes a second folder
    /// beside it. Every other name compares exactly, as on Linux.
    fn entry_child(&self, parent: Ino, name: &str) -> Option<Ino> {
        if let Some(ino) = self.child(parent, name) {
            return Some(ino);
        }
        if !is_fixed_folder_name(name) {
            return None;
        }
        let lower = name.to_lowercase();
        let dir = self.inodes.get(&parent)?.dir.as_ref()?;
        dir.children
            .iter()
            .filter(|(other, _)| other.to_lowercase() == lower)
            .map(|(_, ino)| *ino)
            .find(|ino| {
                self.inodes
                    .get(ino)
                    .is_some_and(|inode| inode.kind == Kind::Dir)
            })
    }

    /// The view path of an inode in the view (`None` once it is out of it).
    pub fn path_of(&self, ino: Ino) -> Option<String> {
        let mut names = Vec::new();
        let mut at = ino;
        while at != ROOT_INO {
            let inode = self.inodes.get(&at)?;
            if inode.parent == 0 {
                return None;
            }
            names.push(inode.name.as_str());
            at = inode.parent;
        }
        names.reverse();
        Some(format!("/{}", names.join("/")))
    }

    /// Where storage has a storage inode, by its home links.
    pub fn home_path_of(&self, ino: Ino) -> Option<String> {
        let mut names = Vec::new();
        let mut at = ino;
        while at != ROOT_INO {
            let (parent, name) = self.inodes.get(&at)?.home.as_ref()?;
            names.push(name.as_str());
            at = *parent;
        }
        names.reverse();
        Some(format!("/{}", names.join("/")))
    }

    /// The repo folder an inode is in (or is): the hole's inode.
    fn hole_of(&self, ino: Ino) -> Option<Ino> {
        let mut at = ino;
        loop {
            let inode = self.inodes.get(&at)?;
            match inode.origin {
                Origin::Hole => return Some(at),
                Origin::Local => at = inode.parent,
                _ => return None,
            }
        }
    }

    /// The local entry behind a repo folder's inode (`None` for an empty mount point): its
    /// folder's root and the names below it, reached without following a link (`local.rs`).
    fn local_path(&self, ino: Ino) -> Result<Option<LocalPath>> {
        let mut names = Vec::new();
        let mut at = ino;
        loop {
            let inode = self.get(at)?;
            match inode.origin {
                Origin::Hole => {
                    let Some(local) = &inode.hole_local else {
                        return Ok(None);
                    };
                    names.reverse();
                    return Ok(Some(LocalPath::new(PathBuf::clone(local), names)));
                }
                Origin::Local if inode.parent != 0 => {
                    names.push(inode.name.clone());
                    at = inode.parent;
                }
                _ => return Err(ViewError::NotFound),
            }
        }
    }

    /// Whether `ino` is `ancestor` or inside it.
    fn is_within(&self, mut ino: Ino, ancestor: Ino) -> bool {
        while ino != 0 {
            if ino == ancestor {
                return true;
            }
            if ino == ROOT_INO {
                return false;
            }
            ino = self.inodes.get(&ino).map(|i| i.parent).unwrap_or(0);
        }
        false
    }
}

struct Handle {
    ino: Ino,
    mode: OpenMode,
    /// The storage version the open saw, read until the file is opened again.
    pinned: Option<FileRef>,
    local: Option<Arc<std::fs::File>>,
}

pub struct View {
    pub(crate) engine: Arc<Engine>,
    pub(crate) config: ViewConfig,
    pub(crate) tree: Mutex<Tree>,
    pub(crate) reader: Reader,
    pub(crate) gate: Gate,
    pub(crate) counters: Arc<Counters>,
    locks: Mutex<HashMap<Ino, Arc<tokio::sync::Mutex<()>>>>,
    handles: Mutex<HashMap<u64, Handle>>,
    next_fh: AtomicU64,
    pub(crate) draft_bytes: AtomicU64,
    /// One save-back at a time.
    pub(crate) saving: tokio::sync::Mutex<()>,
    /// Share roots touched since the last `take_roots` (`contracts/workspace-view.md`,
    /// "Reporting reads").
    touched_roots: Mutex<BTreeSet<String>>,
    /// The draft's files.
    pub(crate) objects: PathBuf,
    started: SystemTime,
}

impl View {
    /// Sets the view up. One token is minted first, so a view that can't sign in fails here;
    /// nothing is listed or downloaded.
    pub async fn open(engine: Arc<Engine>, config: ViewConfig) -> Result<Arc<Self>> {
        let objects = config.draft_dir.join("objects");
        std::fs::create_dir_all(&objects)?;
        let mut holes = Vec::new();
        for hole in &config.holes {
            holes.push(checked_hole(hole)?);
        }
        let counters = Arc::new(Counters::default());
        let mut root = Inode::new(Kind::Dir, Origin::Root, ROOT_INO, "", None);
        root.mtime = SystemTime::now();
        let mut tree = Tree {
            inodes: HashMap::from([(ROOT_INO, root)]),
            next: ROOT_INO,
            touched: BTreeSet::new(),
            with_whiteouts: BTreeSet::new(),
            holes,
        };
        for (index, file) in config.virtual_files.iter().enumerate() {
            let ino = tree.add(Inode::new(
                Kind::File,
                Origin::Virtual(index),
                ROOT_INO,
                &file.name,
                None,
            ));
            tree.dir_mut(ROOT_INO)?
                .children
                .insert(file.name.clone(), ino);
        }
        let view = Arc::new(Self {
            reader: Reader::new(
                engine.clone(),
                config.limits.memory_cache_bytes,
                config.limits.manifests_kept,
                counters.clone(),
            ),
            gate: Gate::new(engine.clone(), config.access_ttl, counters.clone()),
            engine,
            tree: Mutex::new(tree),
            counters,
            locks: Mutex::new(HashMap::new()),
            handles: Mutex::new(HashMap::new()),
            next_fh: AtomicU64::new(1),
            draft_bytes: AtomicU64::new(0),
            saving: tokio::sync::Mutex::new(()),
            touched_roots: Mutex::new(BTreeSet::new()),
            objects,
            started: SystemTime::now(),
            config,
        });
        view.gate.current().await?;
        Ok(view)
    }

    pub fn config(&self) -> &ViewConfig {
        &self.config
    }

    pub(crate) fn tree(&self) -> MutexGuard<'_, Tree> {
        self.tree.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn inode_lock(&self, ino: Ino) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = self.locks.lock().unwrap_or_else(|p| p.into_inner());
        if locks.len() > 1024 {
            locks.retain(|_, lock| Arc::strong_count(lock) > 1);
        }
        locks.entry(ino).or_default().clone()
    }

    fn handles(&self) -> MutexGuard<'_, HashMap<u64, Handle>> {
        self.handles.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn stats(&self) -> Stats {
        let mut stats = self.counters.snapshot();
        let tree = self.tree();
        stats.inodes = tree.inodes.len() as u64;
        stats.draft_files = tree
            .inodes
            .values()
            .filter(|inode| inode.draft.is_some())
            .count() as u64;
        stats.draft_bytes = self.draft_bytes.load(Ordering::Relaxed);
        stats
    }

    fn hidden(&self, name: &str) -> bool {
        self.config.hidden.iter().any(|h| h == name)
    }

    // ---- reporting reads ----

    /// Notes that something in `root` was listed, looked up, read or changed.
    fn touch(&self, root: Option<&str>) {
        if let Some(root) = root {
            let mut touched = self.touched_roots.lock().unwrap_or_else(|p| p.into_inner());
            if !touched.contains(root) {
                touched.insert(root.to_string());
            }
        }
    }

    /// `action` on `root`, as the token allows it, noting the root as touched when it does.
    async fn checked(&self, root: Option<&str>, action: &str) -> Result<()> {
        self.gate.check(root, action).await?;
        self.touch(root);
        Ok(())
    }

    /// The share roots touched since the last call, and those of files open now: a file kept
    /// open is read again through the kernel's cache without the view seeing it
    /// (`contracts/workspace-view.md`, "Reporting reads"). Sorted.
    pub fn take_roots(&self) -> Vec<String> {
        let mut roots =
            std::mem::take(&mut *self.touched_roots.lock().unwrap_or_else(|p| p.into_inner()));
        let open: Vec<Ino> = self.handles().values().map(|handle| handle.ino).collect();
        let tree = self.tree();
        for ino in open {
            if let Some(root) = tree.inodes.get(&ino).and_then(|inode| inode.root.clone()) {
                roots.insert(root);
            }
        }
        roots.into_iter().collect()
    }

    // ---- write scope ----

    /// Whether changes may go to `path` (`contracts/workspace-view.md`, "Write scope").
    fn may_write_at(&self, path: &str) -> bool {
        in_scope(&self.config.write_under, path)
    }

    /// Refuses a change at `path` outside the write scope.
    fn scoped(&self, path: Option<String>) -> Result<()> {
        if self.config.write_under.is_empty() {
            return Ok(());
        }
        match path {
            Some(path) if self.may_write_at(&path) => Ok(()),
            _ => Err(ViewError::denied(self.scope_refusal())),
        }
    }

    /// Why a change outside the write scope is refused, or skipped at save-back.
    pub(crate) fn scope_refusal(&self) -> String {
        format!(
            "This run can change files only in {}.",
            self.config.write_under.join(", ")
        )
    }

    /// Whether save-back may save `path`.
    pub(crate) fn saves_at(&self, path: &str) -> bool {
        self.may_write_at(path)
    }

    // ---- attributes ----

    fn attr_of(&self, tree: &Tree, ino: Ino) -> Result<Attr> {
        let inode = tree.get(ino)?;
        let mut attr = Attr {
            ino,
            kind: inode.kind,
            size: 0,
            perm: 0o755,
            mtime: inode.mtime,
            nlink: if inode.kind == Kind::Dir { 2 } else { 1 },
            uid: self.config.uid,
            gid: self.config.gid,
        };
        let writable = self.gate.peek(inode.root.as_deref(), "write")
            && (self.config.write_under.is_empty()
                || tree
                    .path_of(ino)
                    .is_some_and(|path| self.may_write_at(&path)));
        match inode.origin {
            Origin::Root => attr.mtime = self.started,
            Origin::Virtual(index) => {
                attr.perm = 0o444;
                match &self.config.virtual_files[index].source {
                    VirtualSource::Bytes(bytes) => {
                        attr.size = bytes.len() as u64;
                        attr.mtime = self.started;
                    }
                    VirtualSource::File(path) => {
                        let meta = std::fs::metadata(path).map_err(|_| ViewError::NotFound)?;
                        attr.size = meta.len();
                        attr.mtime = meta.modified().unwrap_or(self.started);
                    }
                }
            }
            Origin::Hole | Origin::Local => match tree.local_path(ino)? {
                None => attr.perm = 0o555,
                Some(local) => {
                    let meta = local.metadata()?;
                    attr.kind = meta.kind;
                    attr.size = meta.size;
                    attr.perm = meta.perm;
                    attr.mtime = meta.mtime;
                    attr.nlink = meta.nlink;
                }
            },
            Origin::Storage | Origin::New => match inode.kind {
                Kind::Dir => attr.perm = if writable { 0o755 } else { 0o555 },
                Kind::Symlink => {
                    attr.perm = 0o777;
                    attr.size = inode.link.as_ref().map_or(0, |l| l.len() as u64);
                }
                Kind::File => {
                    attr.perm = inode.perm.unwrap_or(if writable { 0o644 } else { 0o444 });
                    attr.size = match (&inode.draft, &inode.remote) {
                        (Some(draft), _) => draft.size,
                        (None, Some(remote)) => remote.size,
                        (None, None) => 0,
                    };
                }
            },
        }
        if inode.kind == Kind::Dir
            && let Some(perm) = inode.perm
            && matches!(inode.origin, Origin::Storage | Origin::New)
        {
            attr.perm = perm;
        }
        Ok(attr)
    }

    pub fn getattr(&self, ino: Ino) -> Result<Attr> {
        let tree = self.tree();
        self.attr_of(&tree, ino)
    }

    // ---- listings ----

    /// Lists a storage folder (or the root) when it was never listed or its listing is older
    /// than the folder TTL.
    async fn ensure_listed(&self, ino: Ino) -> Result<()> {
        // What to list (the folder's id, its root, whether it was listed before), if it needs it.
        type ToList = Option<(Option<String>, Option<String>, bool)>;
        let fresh = |view: &Self| -> Result<ToList> {
            let tree = view.tree();
            let inode = tree.get(ino)?;
            let dir = inode.dir.as_ref().ok_or(ViewError::NotDir)?;
            let listable = match inode.origin {
                Origin::Root => true,
                Origin::Storage => inode.remote.is_some() && inode.in_home(),
                _ => false,
            };
            let stale = dir
                .listed
                .is_none_or(|at| at.elapsed() >= view.config.folder_ttl);
            if !listable || !stale {
                return Ok(None);
            }
            let id = inode.remote.as_ref().map(|r| r.id.clone());
            Ok(Some((id, inode.root.clone(), dir.listed.is_some())))
        };
        if fresh(self)?.is_none() {
            return Ok(());
        }
        let lock = self.inode_lock(ino);
        let _one = lock.lock().await;
        let Some((id, root, listed_before)) = fresh(self)? else {
            return Ok(());
        };
        self.checked(root.as_deref(), "list").await?;
        Counters::one(&self.counters.listings);
        let nodes = match self.engine.list_folder(id.as_deref()).await {
            Ok(nodes) => nodes,
            // The folder is gone from storage: only the draft's entries stay.
            Err(SyncError::NotFound { .. }) => Vec::new(),
            Err(err) if err.is_offline() && listed_before => {
                tracing::warn!(error = %err, "listing again failed; the last listing stands");
                return Ok(());
            }
            Err(err) => return Err(err.into()),
        };
        let mut tree = self.tree();
        self.merge(&mut tree, ino, nodes)
    }

    fn pinned(tree: &Tree, ino: Ino) -> bool {
        let Some(inode) = tree.inodes.get(&ino) else {
            return false;
        };
        tree.touched.contains(&ino)
            || inode.draft.is_some()
            || !matches!(inode.origin, Origin::Storage)
    }

    fn merge(&self, tree: &mut Tree, dir_ino: Ino, nodes: Vec<Node>) -> Result<()> {
        let dir_path = tree.path_of(dir_ino).unwrap_or_default();
        let holes_here: Vec<(String, Option<PathBuf>)> = tree
            .holes
            .iter()
            .filter_map(|hole| {
                let (parent, name) = hole.path.rsplit_once('/')?;
                let parent = if parent.is_empty() { "/" } else { parent };
                (parent == dir_path).then(|| (name.to_string(), hole.local.clone()))
            })
            .collect();
        let is_root = dir_ino == ROOT_INO;
        let virtual_name =
            |name: &str| is_root && self.config.virtual_files.iter().any(|v| v.name == name);
        let mut seen = HashSet::new();
        for node in nodes {
            let name = node.name.clone();
            if self.hidden(&name) || virtual_name(&name) || holes_here.iter().any(|h| h.0 == name) {
                continue;
            }
            seen.insert(name.clone());
            let dir = tree.dir_mut(dir_ino)?;
            if dir.whiteouts.contains_key(&name) {
                continue;
            }
            match dir.children.get(&name).copied() {
                Some(child) => {
                    let pinned = Self::pinned(tree, child);
                    let inode = tree.get_mut(child)?;
                    let same = inode.origin == Origin::Storage
                        && inode.remote.as_ref().is_some_and(|r| r.id == node.id)
                        && matches!(
                            (inode.kind, node.kind),
                            (Kind::File, NodeKind::File) | (Kind::Dir, NodeKind::Folder)
                        );
                    if same {
                        if inode.draft.is_none() && inode.replaces.is_none() {
                            let remote = Remote::from_node(&node);
                            inode.mtime = remote.mtime;
                            inode.remote = Some(remote);
                        }
                    } else if !pinned {
                        inode.parent = 0;
                        let ino = tree.add(Inode::storage(&node, dir_ino));
                        tree.dir_mut(dir_ino)?.children.insert(name, ino);
                    }
                }
                None => {
                    let ino = tree.add(Inode::storage(&node, dir_ino));
                    tree.dir_mut(dir_ino)?.children.insert(name, ino);
                }
            }
        }
        let gone: Vec<(String, Ino)> = tree
            .dir_mut(dir_ino)?
            .children
            .iter()
            .filter(|(name, _)| !seen.contains(*name))
            .map(|(name, ino)| (name.clone(), *ino))
            .collect();
        for (name, child) in gone {
            let removable = {
                let inode = tree.get(child)?;
                inode.origin == Origin::Storage && inode.in_home() && !Self::pinned(tree, child)
            };
            if removable {
                tree.dir_mut(dir_ino)?.children.remove(&name);
                tree.get_mut(child)?.parent = 0;
            }
        }
        let root = tree.get(dir_ino)?.root.clone();
        for (name, local) in holes_here {
            let present = tree
                .child(dir_ino, &name)
                .is_some_and(|ino| tree.inodes[&ino].origin == Origin::Hole);
            if !present {
                if let Some(old) = tree.child(dir_ino, &name) {
                    tree.get_mut(old)?.parent = 0;
                }
                let mut hole = Inode::new(Kind::Dir, Origin::Hole, dir_ino, &name, root.clone());
                hole.hole_local = local.map(Box::new);
                let ino = tree.add(hole);
                tree.dir_mut(dir_ino)?.children.insert(name, ino);
            }
        }
        tree.dir_mut(dir_ino)?.listed = Some(Instant::now());
        Ok(())
    }

    /// Folders and files directly in a repo folder's local folder, read from disk each time.
    /// Never `.`, `..` or a name with `/`: one entry of this folder, its link not followed.
    fn local_child(&self, tree: &mut Tree, parent: Ino, name: &str) -> Result<Ino> {
        if !is_entry_name(name) {
            return Err(ViewError::Invalid(format!(
                "{name:?} isn't a name in a repo folder"
            )));
        }
        let Some(dir) = tree.local_path(parent)? else {
            return Err(ViewError::NotFound);
        };
        let meta = match dir.join(name).and_then(|entry| entry.metadata()) {
            Ok(meta) => meta,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                if let Some(old) = tree.dir_mut(parent)?.children.remove(name) {
                    tree.get_mut(old)?.parent = 0;
                }
                return Err(ViewError::NotFound);
            }
            Err(err) => return Err(err.into()),
        };
        let kind = meta.kind;
        if let Some(ino) = tree.child(parent, name) {
            if tree.get(ino)?.kind == kind {
                return Ok(ino);
            }
            tree.get_mut(ino)?.parent = 0;
        }
        let ino = tree.add(Inode::new(kind, Origin::Local, parent, name, None));
        tree.dir_mut(parent)?.children.insert(name.to_string(), ino);
        Ok(ino)
    }

    fn is_local(&self, ino: Ino) -> Result<bool> {
        Ok(matches!(
            self.tree().get(ino)?.origin,
            Origin::Hole | Origin::Local
        ))
    }

    pub async fn lookup(&self, parent: Ino, name: &str) -> Result<Attr> {
        let origin = {
            let tree = self.tree();
            let inode = tree.get(parent)?;
            if inode.kind != Kind::Dir {
                return Err(ViewError::NotDir);
            }
            inode.origin
        };
        if matches!(origin, Origin::Hole | Origin::Local) {
            let mut tree = self.tree();
            let ino = self.local_child(&mut tree, parent, name)?;
            return self.attr_of(&tree, ino);
        }
        self.ensure_listed(parent).await?;
        let (ino, root) = {
            let tree = self.tree();
            let ino = tree.entry_child(parent, name).ok_or(ViewError::NotFound)?;
            (ino, tree.get(ino)?.root.clone())
        };
        // A team folder looked up from the root shows only its name, as the run's map does: it
        // isn't a touch (`contracts/workspace-view.md`, "Reporting reads").
        if parent == ROOT_INO {
            self.gate.check(root.as_deref(), "list").await?;
        } else {
            self.checked(root.as_deref(), "list").await?;
        }
        let tree = self.tree();
        self.attr_of(&tree, ino)
    }

    /// What is in a folder, sorted by name (without `.` and `..`).
    pub async fn readdir(&self, ino: Ino) -> Result<Vec<DirEntry>> {
        if self.is_local(ino)? {
            let Some(dir) = self.tree().local_path(ino)? else {
                return Ok(Vec::new());
            };
            let mut names = dir.read_dir()?;
            let mut tree = self.tree();
            let gone: Vec<String> = tree
                .dir_mut(ino)?
                .children
                .keys()
                .filter(|name| !names.contains(name))
                .cloned()
                .collect();
            for name in gone {
                if let Some(old) = tree.dir_mut(ino)?.children.remove(&name) {
                    tree.get_mut(old)?.parent = 0;
                }
            }
            names.sort();
            let mut entries = Vec::new();
            for name in names {
                if let Ok(child) = self.local_child(&mut tree, ino, &name) {
                    entries.push(DirEntry {
                        ino: child,
                        kind: tree.get(child)?.kind,
                        name,
                    });
                }
            }
            return Ok(entries);
        }
        self.ensure_listed(ino).await?;
        let root = self.tree().get(ino)?.root.clone();
        self.checked(root.as_deref(), "list").await?;
        let tree = self.tree();
        let dir = tree.get(ino)?.dir.as_ref().ok_or(ViewError::NotDir)?;
        Ok(dir
            .children
            .iter()
            .filter_map(|(name, child)| {
                let inode = tree.inodes.get(child)?;
                if let Origin::Virtual(index) = inode.origin
                    && let VirtualSource::File(path) = &self.config.virtual_files[index].source
                    && !path.exists()
                {
                    return None;
                }
                if !self.gate.peek(inode.root.as_deref(), "list") {
                    return None;
                }
                Some(DirEntry {
                    ino: *child,
                    kind: inode.kind,
                    name: name.clone(),
                })
            })
            .collect())
    }

    // ---- the draft ----

    /// Accounts for a draft file growing from `old` to `new` bytes.
    fn grow(&self, old: u64, new: u64) -> Result<()> {
        if new <= old {
            self.draft_bytes.fetch_sub(old - new, Ordering::Relaxed);
            return Ok(());
        }
        let delta = new - old;
        let max = self.config.limits.max_draft_bytes;
        self.draft_bytes
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
                (used + delta <= max).then_some(used + delta)
            })
            .map(|_| ())
            .map_err(|_| ViewError::NoSpace)
    }

    fn new_object(&self, ino: Ino) -> Result<(PathBuf, std::fs::File)> {
        let object = self
            .objects
            .join(format!("{ino}-{}", uuid::Uuid::new_v4().simple()));
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&object)?;
        Ok((object, file))
    }

    /// Gives a storage file a draft: its content downloaded (none when truncating to 0), then
    /// cut to `truncate_to`.
    async fn copy_up(&self, ino: Ino, truncate_to: Option<u64>) -> Result<()> {
        let lock = self.inode_lock(ino);
        let _one = lock.lock().await;
        let remote = {
            let mut tree = self.tree();
            let inode = tree.get_mut(ino)?;
            if inode.kind != Kind::File {
                return Err(ViewError::IsDir);
            }
            if let Some(draft) = &inode.draft {
                if let Some(size) = truncate_to {
                    let old = draft.size;
                    draft.file.set_len(size)?;
                    self.grow(old, size)?;
                    let draft = inode.draft.as_mut().expect("checked above");
                    draft.size = size;
                    draft.generation += 1;
                    inode.mtime = SystemTime::now();
                    tree.touched.insert(ino);
                }
                return Ok(());
            }
            inode.remote.clone()
        };
        let (object, file) = self.new_object(ino)?;
        let mut size = 0;
        let mut changed = remote.is_none();
        if let Some(remote) = &remote
            && truncate_to != Some(0)
        {
            self.grow(0, remote.size)?;
            Counters::one(&self.counters.copy_ups);
            match self.reader.copy_into(&remote.file_ref(), &file).await {
                Ok(written) => size = written,
                Err(err) => {
                    self.grow(remote.size, 0)?;
                    let _ = std::fs::remove_file(&object);
                    return Err(err);
                }
            }
            self.grow(remote.size, size)?;
        }
        if let Some(cut) = truncate_to
            && cut != size
        {
            if let Err(err) = self.grow(size, cut) {
                self.grow(size, 0)?;
                let _ = std::fs::remove_file(&object);
                return Err(err);
            }
            file.set_len(cut)?;
            size = cut;
            changed = true;
        }
        let mut tree = self.tree();
        let inode = tree.get_mut(ino)?;
        inode.draft = Some(Box::new(Draft {
            object,
            file: Arc::new(file),
            size,
            generation: if changed { 1 } else { 0 },
            saved: (!changed && inode.replaces.is_none() && inode.in_home()).then_some(0),
        }));
        if changed {
            inode.mtime = SystemTime::now();
        }
        tree.touched.insert(ino);
        Ok(())
    }

    /// Drops an inode's draft content (it left the view and nothing has it open).
    pub(crate) fn drop_draft(&self, inode: &mut Inode) {
        if let Some(draft) = inode.draft.take() {
            let _ = std::fs::remove_file(&draft.object);
            self.draft_bytes.fetch_sub(draft.size, Ordering::Relaxed);
        }
    }

    // ---- open, read, write ----

    pub async fn open_file(&self, ino: Ino, mode: OpenMode) -> Result<Opened> {
        let (origin, kind, root) = {
            let tree = self.tree();
            let inode = tree.get(ino)?;
            (inode.origin, inode.kind, inode.root.clone())
        };
        match kind {
            Kind::Dir => return Err(ViewError::IsDir),
            Kind::Symlink => return Err(ViewError::Invalid("a symbolic link".into())),
            Kind::File => {}
        }
        let mut local = None;
        let mut pinned = None;
        let mut keep_cache = false;
        match origin {
            Origin::Virtual(_) if mode.writes() => {
                return Err(ViewError::denied("the workspace map is read-only"));
            }
            Origin::Virtual(_) => {}
            Origin::Local => {
                let path = self.tree().local_path(ino)?.ok_or(ViewError::NotFound)?;
                let file = path.open(mode.reads(), mode.writes())?;
                local = Some(Arc::new(file));
            }
            Origin::Root | Origin::Hole => return Err(ViewError::IsDir),
            Origin::Storage | Origin::New => {
                if mode.reads() {
                    self.checked(root.as_deref(), "read").await?;
                }
                // Copy-up waits for the first write or truncate: `O_TRUNC` reaches the view as
                // a truncate after the open, and some programs open to write and only read.
                if mode.writes() {
                    self.checked(root.as_deref(), "write").await?;
                    let path = self.tree().path_of(ino);
                    self.scoped(path)?;
                }
                let mut tree = self.tree();
                let inode = tree.get_mut(ino)?;
                if inode.draft.is_none() {
                    pinned = inode.remote.as_ref().map(Remote::file_ref);
                }
                let now = inode.identity();
                keep_cache = now.is_some() && inode.served == now;
                inode.served = now;
            }
        }
        let fh = self.new_handle(ino, mode, pinned, local)?;
        Ok(Opened { fh, keep_cache })
    }

    fn new_handle(
        &self,
        ino: Ino,
        mode: OpenMode,
        pinned: Option<FileRef>,
        local: Option<Arc<std::fs::File>>,
    ) -> Result<u64> {
        self.tree().get_mut(ino)?.opens += 1;
        let fh = self.next_fh.fetch_add(1, Ordering::Relaxed);
        self.handles().insert(
            fh,
            Handle {
                ino,
                mode,
                pinned,
                local,
            },
        );
        Ok(fh)
    }

    /// A repo folder's file someone has open to write, if anyone does.
    fn open_to_write(&self, ino: Ino) -> Option<Arc<std::fs::File>> {
        self.handles()
            .values()
            .find(|handle| handle.ino == ino && handle.mode.writes())
            .and_then(|handle| handle.local.clone())
    }

    pub async fn read(&self, fh: u64, offset: u64, len: u32) -> Result<Bytes> {
        let (ino, pinned, local) = {
            let handles = self.handles();
            let handle = handles
                .get(&fh)
                .ok_or(ViewError::Invalid("not open".into()))?;
            (handle.ino, handle.pinned.clone(), handle.local.clone())
        };
        if let Some(file) = local {
            return read_at(&file, offset, len);
        }
        let (origin, root, draft, remote) = {
            let tree = self.tree();
            let inode = tree.get(ino)?;
            (
                inode.origin,
                inode.root.clone(),
                inode.draft.as_ref().map(|d| (d.file.clone(), d.size)),
                inode.remote.as_ref().map(Remote::file_ref),
            )
        };
        if let Origin::Virtual(index) = origin {
            return self.read_virtual(index, offset, len);
        }
        if let Some((file, size)) = draft {
            if offset >= size {
                return Ok(Bytes::new());
            }
            let len = (len as u64).min(size - offset) as u32;
            return read_at(&file, offset, len);
        }
        let file = pinned.or(remote).ok_or(ViewError::NotFound)?;
        self.checked(root.as_deref(), "read").await?;
        self.reader.read(&file, offset, len as usize).await
    }

    fn read_virtual(&self, index: usize, offset: u64, len: u32) -> Result<Bytes> {
        match &self.config.virtual_files[index].source {
            VirtualSource::Bytes(bytes) => {
                let start = (offset as usize).min(bytes.len());
                let end = (start + len as usize).min(bytes.len());
                Ok(bytes.slice(start..end))
            }
            VirtualSource::File(path) => {
                let file = std::fs::File::open(path).map_err(|_| ViewError::NotFound)?;
                read_at(&file, offset, len)
            }
        }
    }

    pub async fn write(&self, fh: u64, offset: u64, data: &[u8]) -> Result<u32> {
        let (ino, mode, local) = {
            let handles = self.handles();
            let handle = handles
                .get(&fh)
                .ok_or(ViewError::Invalid("not open".into()))?;
            (handle.ino, handle.mode, handle.local.clone())
        };
        if !mode.writes() {
            return Err(ViewError::denied("not open for writing"));
        }
        if let Some(file) = local {
            file.write_all_at(data, offset)?;
            return Ok(data.len() as u32);
        }
        let end = offset + data.len() as u64;
        if end > MAX_FILE_BYTES {
            return Err(ViewError::TooLarge);
        }
        if self.tree().get(ino)?.draft.is_none() {
            self.copy_up(ino, None).await?;
        }
        let file = {
            let mut tree = self.tree();
            let inode = tree.get_mut(ino)?;
            let draft = inode.draft.as_mut().ok_or(ViewError::NotFound)?;
            let size = draft.size.max(end);
            self.grow(draft.size, size)?;
            draft.size = size;
            draft.generation += 1;
            let file = draft.file.clone();
            inode.mtime = SystemTime::now();
            tree.touched.insert(ino);
            file
        };
        file.write_all_at(data, offset)?;
        Ok(data.len() as u32)
    }

    pub fn fsync(&self, fh: u64) -> Result<()> {
        let ino = self
            .handles()
            .get(&fh)
            .map(|h| h.ino)
            .ok_or(ViewError::Invalid("not open".into()))?;
        let file = self.tree().get(ino)?.draft.as_ref().map(|d| d.file.clone());
        if let Some(file) = file {
            file.sync_data()?;
        }
        Ok(())
    }

    pub fn release(&self, fh: u64) {
        let Some(handle) = self.handles().remove(&fh) else {
            return;
        };
        let mut tree = self.tree();
        if let Some(inode) = tree.inodes.get_mut(&handle.ino) {
            inode.opens = inode.opens.saturating_sub(1);
            if inode.opens == 0 && inode.parent == 0 {
                self.drop_draft(inode);
            }
        }
    }

    // ---- making and removing ----

    /// Puts `ino` at `name` in `parent`, settling any whiteout there: an inode back where
    /// storage has it ends the whiteout; a file at a storage file's name takes its place.
    fn attach(tree: &mut Tree, parent: Ino, name: &str, ino: Ino) -> Result<()> {
        let (kind, home) = {
            let inode = tree.get(ino)?;
            (inode.kind, inode.home.clone())
        };
        let parent_root = tree.get(parent)?.root.clone();
        let mut replaces = None;
        let dir = tree.dir_mut(parent)?;
        if let Some(whiteout) = dir.whiteouts.get_mut(name) {
            if whiteout.ino == ino && home == Some((parent, name.to_string())) {
                dir.whiteouts.remove(name);
            } else if kind == Kind::File && whiteout.kind == Kind::File && !whiteout.replaced {
                whiteout.replaced = true;
                replaces = Some(Box::new(whiteout.remote.clone()));
            }
        }
        dir.children.insert(name.to_string(), ino);
        let inode = tree.get_mut(ino)?;
        inode.parent = parent;
        inode.name = name.to_string();
        if replaces.is_some() {
            inode.replaces = replaces;
        }
        if inode.root != parent_root && matches!(inode.origin, Origin::New | Origin::Storage) {
            set_root(tree, ino, parent_root);
        }
        Ok(())
    }

    /// Takes `ino` out of its place, leaving a whiteout where storage has it.
    pub(crate) fn detach(tree: &mut Tree, ino: Ino) -> Result<()> {
        let (parent, name, kind, remote, at_home, replaces) = {
            let inode = tree.get(ino)?;
            (
                inode.parent,
                inode.name.clone(),
                inode.kind,
                inode.remote.clone(),
                inode.origin == Origin::Storage && inode.in_home(),
                inode.replaces.is_some(),
            )
        };
        if parent == 0 {
            return Ok(());
        }
        let dir = tree.dir_mut(parent)?;
        dir.children.remove(&name);
        if replaces && let Some(whiteout) = dir.whiteouts.get_mut(&name) {
            whiteout.replaced = false;
        }
        if at_home && let Some(remote) = remote {
            dir.whiteouts.insert(
                name,
                Whiteout {
                    remote,
                    kind,
                    ino,
                    replaced: false,
                },
            );
            tree.with_whiteouts.insert(parent);
        }
        let inode = tree.get_mut(ino)?;
        inode.parent = 0;
        inode.replaces = None;
        Ok(())
    }

    /// Checks a new entry's folder and name, and that the draft may change the folder.
    async fn prepare_new(&self, parent: Ino, name: &str) -> Result<Origin> {
        check_name(name)?;
        let origin = {
            let tree = self.tree();
            let inode = tree.get(parent)?;
            if inode.kind != Kind::Dir {
                return Err(ViewError::NotDir);
            }
            inode.origin
        };
        match origin {
            Origin::Hole | Origin::Local => {
                if self.tree().local_path(parent)?.is_none() {
                    return Err(ViewError::denied("a repo folder's mount point"));
                }
                return Ok(origin);
            }
            Origin::Root | Origin::Storage => self.ensure_listed(parent).await?,
            Origin::New => {}
            Origin::Virtual(_) => return Err(ViewError::NotDir),
        }
        let root = self.tree().get(parent)?.root.clone();
        self.checked(root.as_deref(), "write").await?;
        let path = self
            .tree()
            .path_of(parent)
            .map(|folder| join_path(&folder, name));
        self.scoped(path)?;
        if self.tree().entry_child(parent, name).is_some() {
            return Err(ViewError::Exists);
        }
        Ok(origin)
    }

    fn local_new_path(&self, parent: Ino, name: &str) -> Result<LocalPath> {
        Ok(self
            .tree()
            .local_path(parent)?
            .ok_or(ViewError::NotFound)?
            .join(name)?)
    }

    /// A new file, open to read and write.
    pub async fn create(&self, parent: Ino, name: &str, mode: u32) -> Result<(Attr, Opened)> {
        let origin = self.prepare_new(parent, name).await?;
        if matches!(origin, Origin::Hole | Origin::Local) {
            // The new file itself is what the handle writes to, never the name opened again: a file
            // made read-only (git's objects and packs, 0444) can be written by whoever made it and
            // by nobody who opens it after.
            let file = self.local_new_path(parent, name)?.create_new(mode)?;
            let ino = {
                let mut tree = self.tree();
                self.local_child(&mut tree, parent, name)?
            };
            let opened = Opened {
                fh: self.new_handle(ino, OpenMode::ReadWrite, None, Some(Arc::new(file)))?,
                keep_cache: false,
            };
            return Ok((self.getattr(ino)?, opened));
        }
        let ino = {
            let mut tree = self.tree();
            let root = tree.get(parent)?.root.clone();
            let mut inode = Inode::new(Kind::File, Origin::New, parent, name, root);
            inode.perm = Some((mode & 0o7777) as u16);
            let ino = tree.add(inode);
            let (object, file) = self.new_object(ino)?;
            tree.get_mut(ino)?.draft = Some(Box::new(Draft {
                object,
                file: Arc::new(file),
                size: 0,
                generation: 1,
                saved: None,
            }));
            Self::attach(&mut tree, parent, name, ino)?;
            tree.touched.insert(ino);
            ino
        };
        let opened = self.open_file(ino, OpenMode::ReadWrite).await?;
        Ok((self.getattr(ino)?, opened))
    }

    pub async fn mkdir(&self, parent: Ino, name: &str, mode: u32) -> Result<Attr> {
        let origin = self.prepare_new(parent, name).await?;
        if matches!(origin, Origin::Hole | Origin::Local) {
            self.local_new_path(parent, name)?.mkdir(mode)?;
            let mut tree = self.tree();
            let ino = self.local_child(&mut tree, parent, name)?;
            return self.attr_of(&tree, ino);
        }
        let mut tree = self.tree();
        let root = tree.get(parent)?.root.clone();
        let mut inode = Inode::new(Kind::Dir, Origin::New, parent, name, root);
        inode.perm = Some((mode & 0o7777) as u16);
        // The folder storage has here was removed earlier: it comes back, with what the draft
        // removed from it still hidden, so files made in it are saved as their next versions.
        let revived = tree
            .get(parent)?
            .dir
            .as_ref()
            .and_then(|dir| dir.whiteouts.get(name))
            .filter(|w| w.kind == Kind::Dir)
            .map(|w| (w.ino, w.remote.clone()));
        if let Some((old, remote)) = revived
            && let Some(old_inode) = tree.inodes.get_mut(&old)
        {
            inode.origin = Origin::Storage;
            inode.root = old_inode.root.clone();
            inode.remote = Some(remote);
            inode.home = Some((parent, name.to_string()));
            inode.dir = old_inode.dir.take();
            old_inode.dir = Some(Box::default());
            if let Some(dir) = inode.dir.as_mut() {
                dir.children.clear();
                dir.listed = None;
            }
            let ino = tree.add(inode);
            tree.dir_mut(parent)?.whiteouts.remove(name);
            tree.dir_mut(parent)?.children.insert(name.to_string(), ino);
            if tree
                .get(ino)?
                .dir
                .as_ref()
                .is_some_and(|d| !d.whiteouts.is_empty())
            {
                tree.with_whiteouts.insert(ino);
            }
            tree.touched.insert(ino);
            return self.attr_of(&tree, ino);
        }
        let ino = tree.add(inode);
        Self::attach(&mut tree, parent, name, ino)?;
        tree.touched.insert(ino);
        self.attr_of(&tree, ino)
    }

    pub async fn symlink(&self, parent: Ino, name: &str, target: &str) -> Result<Attr> {
        let origin = self.prepare_new(parent, name).await?;
        if matches!(origin, Origin::Hole | Origin::Local) {
            self.local_new_path(parent, name)?.symlink(target)?;
            let mut tree = self.tree();
            let ino = self.local_child(&mut tree, parent, name)?;
            return self.attr_of(&tree, ino);
        }
        let mut tree = self.tree();
        let root = tree.get(parent)?.root.clone();
        let mut inode = Inode::new(Kind::Symlink, Origin::New, parent, name, root);
        inode.link = Some(target.into());
        let ino = tree.add(inode);
        Self::attach(&mut tree, parent, name, ino)?;
        tree.touched.insert(ino);
        self.attr_of(&tree, ino)
    }

    pub fn readlink(&self, ino: Ino) -> Result<String> {
        let tree = self.tree();
        let inode = tree.get(ino)?;
        if inode.origin == Origin::Local {
            let path = tree.local_path(ino)?.ok_or(ViewError::NotFound)?;
            return String::from_utf8(path.read_link()?)
                .map_err(|_| ViewError::Invalid("the link isn't UTF-8".into()));
        }
        inode
            .link
            .as_deref()
            .map(str::to_string)
            .ok_or(ViewError::Invalid("not a symbolic link".into()))
    }

    /// The entry `name` in `parent`, after listing `parent` if it needs it.
    async fn entry(&self, parent: Ino, name: &str) -> Result<Ino> {
        if self.is_local(parent)? {
            let mut tree = self.tree();
            return self.local_child(&mut tree, parent, name);
        }
        self.ensure_listed(parent).await?;
        self.tree()
            .entry_child(parent, name)
            .ok_or(ViewError::NotFound)
    }

    /// Refuses changes to virtual files and repo folders' mount points, and changes the token
    /// doesn't allow.
    async fn may_change(&self, ino: Ino) -> Result<()> {
        let (origin, root) = {
            let tree = self.tree();
            let inode = tree.get(ino)?;
            (inode.origin, inode.root.clone())
        };
        match origin {
            Origin::Virtual(_) => Err(ViewError::denied("the workspace map is read-only")),
            Origin::Hole => Err(ViewError::denied("a repo folder")),
            Origin::Root => Err(ViewError::denied("the workspace")),
            Origin::Local => Ok(()),
            Origin::Storage | Origin::New => {
                self.checked(root.as_deref(), "write").await?;
                let path = self.tree().path_of(ino);
                self.scoped(path)
            }
        }
    }

    pub async fn unlink(&self, parent: Ino, name: &str) -> Result<()> {
        let ino = self.entry(parent, name).await?;
        if self.tree().get(ino)?.kind == Kind::Dir {
            return Err(ViewError::IsDir);
        }
        self.may_change(ino).await?;
        let mut tree = self.tree();
        if tree.get(ino)?.origin == Origin::Local {
            tree.local_path(ino)?
                .ok_or(ViewError::NotFound)?
                .remove_file()?;
            tree.dir_mut(parent)?.children.remove(name);
            tree.get_mut(ino)?.parent = 0;
            return Ok(());
        }
        Self::detach(&mut tree, ino)?;
        tree.touched.remove(&ino);
        let inode = tree.get_mut(ino)?;
        if inode.opens == 0 {
            self.drop_draft(inode);
        }
        Ok(())
    }

    pub async fn rmdir(&self, parent: Ino, name: &str) -> Result<()> {
        let ino = self.entry(parent, name).await?;
        if self.tree().get(ino)?.kind != Kind::Dir {
            return Err(ViewError::NotDir);
        }
        self.may_change(ino).await?;
        if self.is_local(ino)? {
            let mut tree = self.tree();
            tree.local_path(ino)?
                .ok_or(ViewError::NotFound)?
                .remove_dir()?;
            tree.dir_mut(parent)?.children.remove(name);
            tree.get_mut(ino)?.parent = 0;
            return Ok(());
        }
        self.ensure_listed(ino).await?;
        let mut tree = self.tree();
        if !tree.dir_mut(ino)?.children.is_empty() {
            return Err(ViewError::NotEmpty);
        }
        Self::detach(&mut tree, ino)?;
        tree.touched.remove(&ino);
        Ok(())
    }

    /// `renameat2` without flags, or with `RENAME_NOREPLACE` (`no_replace`).
    pub async fn rename(
        &self,
        parent: Ino,
        name: &str,
        new_parent: Ino,
        new_name: &str,
        no_replace: bool,
    ) -> Result<()> {
        check_name(new_name)?;
        let ino = self.entry(parent, name).await?;
        let target = match self.entry(new_parent, new_name).await {
            Ok(target) => Some(target),
            Err(ViewError::NotFound) => None,
            Err(err) => return Err(err),
        };
        if target == Some(ino) {
            return Ok(());
        }
        if target.is_some() && no_replace {
            return Err(ViewError::Exists);
        }
        let (src_hole, dst_hole, kind, origin) = {
            let tree = self.tree();
            let inode = tree.get(ino)?;
            let dst_hole = match tree.get(new_parent)?.origin {
                Origin::Hole | Origin::Local => tree.hole_of(new_parent),
                _ => None,
            };
            (tree.hole_of(ino), dst_hole, inode.kind, inode.origin)
        };
        if src_hole != dst_hole {
            return Err(ViewError::CrossDevice(
                "into or out of a repo folder".into(),
            ));
        }
        if origin == Origin::Hole {
            return Err(ViewError::denied("a repo folder"));
        }
        if let Some(hole) = src_hole {
            return self.rename_local(hole, ino, new_parent, new_name, target);
        }
        if kind == Kind::Dir && origin == Origin::Storage {
            return Err(ViewError::CrossDevice(
                "folders from storage can't be renamed in place".into(),
            ));
        }
        self.may_change(ino).await?;
        let new_root = self.tree().get(new_parent)?.root.clone();
        self.checked(new_root.as_deref(), "write").await?;
        let new_path = self
            .tree()
            .path_of(new_parent)
            .map(|folder| join_path(&folder, new_name));
        self.scoped(new_path)?;
        if let Some(target) = target {
            self.may_change(target).await?;
            let target_kind = self.tree().get(target)?.kind;
            match (kind, target_kind) {
                (Kind::Dir, Kind::Dir) => {
                    self.ensure_listed(target).await?;
                    if !self.tree().dir_mut(target)?.children.is_empty() {
                        return Err(ViewError::NotEmpty);
                    }
                }
                (Kind::Dir, _) => return Err(ViewError::NotDir),
                (_, Kind::Dir) => return Err(ViewError::IsDir),
                _ => {}
            }
        }
        let mut tree = self.tree();
        if kind == Kind::Dir && tree.is_within(new_parent, ino) {
            return Err(ViewError::Invalid("a folder can't move into itself".into()));
        }
        if let Some(target) = target {
            Self::detach(&mut tree, target)?;
            tree.touched.remove(&target);
            let inode = tree.get_mut(target)?;
            if inode.opens == 0 {
                self.drop_draft(inode);
            }
        }
        Self::detach(&mut tree, ino)?;
        Self::attach(&mut tree, new_parent, new_name, ino)?;
        tree.touched.insert(ino);
        Ok(())
    }

    fn rename_local(
        &self,
        hole: Ino,
        ino: Ino,
        new_parent: Ino,
        new_name: &str,
        target: Option<Ino>,
    ) -> Result<()> {
        let mut tree = self.tree();
        if tree.local_path(hole)?.is_none() {
            return Err(ViewError::denied("a repo folder's mount point"));
        }
        let from = tree.local_path(ino)?.ok_or(ViewError::NotFound)?;
        let to = tree
            .local_path(new_parent)?
            .ok_or(ViewError::NotFound)?
            .join(new_name)?;
        from.rename(&to)?;
        if let Some(target) = target {
            tree.get_mut(target)?.parent = 0;
        }
        let (parent, name) = {
            let inode = tree.get(ino)?;
            (inode.parent, inode.name.clone())
        };
        tree.dir_mut(parent)?.children.remove(&name);
        tree.dir_mut(new_parent)?
            .children
            .insert(new_name.to_string(), ino);
        let inode = tree.get_mut(ino)?;
        inode.parent = new_parent;
        inode.name = new_name.to_string();
        Ok(())
    }

    pub async fn setattr(&self, ino: Ino, change: SetAttr) -> Result<Attr> {
        let origin = self.tree().get(ino)?.origin;
        if matches!(origin, Origin::Hole | Origin::Local) {
            // Each change is the entry's own: a link's never reaches its target (`local.rs`).
            if let Some(path) = self.tree().local_path(ino)? {
                if let Some(size) = change.size {
                    // Through the open file where there is one: a read-only file its maker still
                    // has open can't be opened again to write (as in `create`).
                    match self.open_to_write(ino) {
                        Some(file) => file.set_len(size)?,
                        None => path.set_len(size)?,
                    }
                }
                if let Some(mode) = change.mode {
                    path.set_mode(mode)?;
                }
                if let Some(mtime) = change.mtime {
                    path.set_mtime(mtime)?;
                }
            } else if change != SetAttr::default() {
                return Err(ViewError::denied("a repo folder's mount point"));
            }
            return self.getattr(ino);
        }
        if let Some(size) = change.size {
            self.may_change(ino).await?;
            if size > MAX_FILE_BYTES {
                return Err(ViewError::TooLarge);
            }
            self.copy_up(ino, Some(size)).await?;
        }
        if change.mode.is_some() || change.mtime.is_some() {
            if matches!(origin, Origin::Virtual(_) | Origin::Root) {
                return Err(ViewError::denied("read-only"));
            }
            let mut tree = self.tree();
            let inode = tree.get_mut(ino)?;
            if let Some(mode) = change.mode {
                inode.perm = Some((mode & 0o7777) as u16);
            }
            if let Some(mtime) = change.mtime {
                inode.mtime = mtime;
            }
        }
        self.getattr(ino)
    }

    pub fn statfs(&self) -> StatFs {
        let block = 4096u64;
        let max = self.config.limits.max_draft_bytes;
        let used = self.draft_bytes.load(Ordering::Relaxed).min(max);
        let inodes = self.tree().inodes.len() as u64;
        StatFs {
            blocks: max / block,
            free: (max - used) / block,
            files: inodes + 1_000_000,
            free_files: 1_000_000,
            block_size: block as u32,
            name_max: 255,
        }
    }

    // ---- repo folders ----

    /// Makes `path` a repo folder: `local` passed through, or an empty folder to mount over.
    /// Refused when the draft changed something there.
    pub fn add_hole(&self, hole: Hole) -> Result<()> {
        let hole = checked_hole(&hole)?;
        let mut tree = self.tree();
        if tree.holes.iter().any(|h| h.path == hole.path) {
            return Err(ViewError::Exists);
        }
        if tree
            .touched
            .iter()
            .filter_map(|ino| tree.path_of(*ino))
            .any(|path| path == hole.path || path.starts_with(&format!("{}/", hole.path)))
        {
            return Err(ViewError::denied(
                "the draft has changes there; save or discard them first",
            ));
        }
        let (parent_path, _) = hole.path.rsplit_once('/').unwrap_or(("", ""));
        let parent_path = if parent_path.is_empty() {
            "/".to_string()
        } else {
            parent_path.to_string()
        };
        tree.holes.push(hole);
        // The folder is listed again, which puts the hole in.
        if let Some(parent) = self.find(&tree, &parent_path)
            && let Ok(dir) = tree.dir_mut(parent)
        {
            dir.listed = None;
        }
        Ok(())
    }

    pub fn remove_hole(&self, path: &str) -> Result<()> {
        let path = normalize_path(path).map_err(ViewError::Invalid)?;
        let mut tree = self.tree();
        let before = tree.holes.len();
        tree.holes.retain(|h| h.path != path);
        if tree.holes.len() == before {
            return Err(ViewError::NotFound);
        }
        if let Some(ino) = self.find(&tree, &path) {
            let parent = tree.get(ino)?.parent;
            let name = tree.get(ino)?.name.clone();
            if let Ok(dir) = tree.dir_mut(parent) {
                dir.children.remove(&name);
                dir.listed = None;
            }
            tree.get_mut(ino)?.parent = 0;
        }
        Ok(())
    }

    /// The inode at a view path, among what the tree already knows.
    fn find(&self, tree: &Tree, path: &str) -> Option<Ino> {
        let mut at = ROOT_INO;
        for name in path.split('/').filter(|s| !s.is_empty()) {
            at = tree.entry_child(at, name)?;
        }
        Some(at)
    }

    // ---- by path, as a shell would ----

    /// The inode at a view path, looking each folder up.
    pub async fn resolve(&self, path: &str) -> Result<Ino> {
        let path = normalize_path(path).map_err(ViewError::Invalid)?;
        let mut at = ROOT_INO;
        for name in path.split('/').filter(|s| !s.is_empty()) {
            at = self.lookup(at, name).await?.ino;
        }
        Ok(at)
    }

    /// A file's whole content.
    pub async fn read_path(&self, path: &str) -> Result<Vec<u8>> {
        let ino = self.resolve(path).await?;
        let opened = self.open_file(ino, OpenMode::Read).await?;
        let mut out = Vec::new();
        let result = async {
            loop {
                let bytes = self.read(opened.fh, out.len() as u64, 1 << 20).await?;
                if bytes.is_empty() {
                    return Ok(());
                }
                out.extend_from_slice(&bytes);
            }
        }
        .await;
        self.release(opened.fh);
        result.map(|()| out)
    }

    /// Writes a whole file, made if it isn't there (`echo … > path`).
    pub async fn write_path(&self, path: &str, data: &[u8]) -> Result<()> {
        let path = normalize_path(path).map_err(ViewError::Invalid)?;
        let (parent_path, name) = path.rsplit_once('/').ok_or(ViewError::NotFound)?;
        let parent = self.resolve(parent_path).await?;
        let opened = match self.lookup(parent, name).await {
            Ok(attr) => {
                self.setattr(
                    attr.ino,
                    SetAttr {
                        size: Some(0),
                        ..SetAttr::default()
                    },
                )
                .await?;
                self.open_file(attr.ino, OpenMode::Write).await?
            }
            Err(ViewError::NotFound) => self.create(parent, name, 0o644).await?.1,
            Err(err) => return Err(err),
        };
        let result = self.write(opened.fh, 0, data).await;
        self.release(opened.fh);
        result.map(|_| ())
    }

    /// The names in a folder.
    pub async fn list_path(&self, path: &str) -> Result<Vec<String>> {
        let ino = self.resolve(path).await?;
        Ok(self
            .readdir(ino)
            .await?
            .into_iter()
            .map(|e| e.name)
            .collect())
    }

    /// Splits a path into its folder's inode and its name.
    pub async fn parent_of(&self, path: &str) -> Result<(Ino, String)> {
        let path = normalize_path(path).map_err(ViewError::Invalid)?;
        let (parent_path, name) = path.rsplit_once('/').ok_or(ViewError::NotFound)?;
        if name.is_empty() {
            return Err(ViewError::denied("the workspace"));
        }
        Ok((self.resolve(parent_path).await?, name.to_string()))
    }
}

/// `Tasks` and `Projects`, in any case: the workspace's own folders, which a path finds in either
/// case (`Tree::entry_child`).
pub(crate) fn is_fixed_folder_name(name: &str) -> bool {
    name.eq_ignore_ascii_case("tasks") || name.eq_ignore_ascii_case("projects")
}

/// `name` in the view folder `folder`.
fn join_path(folder: &str, name: &str) -> String {
    if folder == "/" {
        format!("/{name}")
    } else {
        format!("{}/{name}", folder.trim_end_matches('/'))
    }
}

fn set_root(tree: &mut Tree, ino: Ino, root: Option<String>) {
    let mut stack = vec![ino];
    while let Some(at) = stack.pop() {
        let Some(inode) = tree.inodes.get_mut(&at) else {
            continue;
        };
        inode.root = root.clone();
        if let Some(dir) = &inode.dir {
            stack.extend(dir.children.values().copied());
        }
    }
}

fn checked_hole(hole: &Hole) -> Result<Hole> {
    let path = normalize_path(&hole.path).map_err(ViewError::Invalid)?;
    if path == "/" {
        return Err(ViewError::Invalid(
            "the whole view can't be a repo folder".into(),
        ));
    }
    if let Some(local) = &hole.local
        && !local.is_dir()
    {
        return Err(ViewError::Invalid(format!(
            "{} isn't a folder",
            local.display()
        )));
    }
    Ok(Hole {
        path,
        local: hole.local.clone(),
    })
}

/// Storage's name rules (`otterflo_save_rules::is_valid_name`): 1 to 255 bytes, not `.` or
/// `..`, without `/` or NUL.
pub(crate) fn check_name(name: &str) -> Result<()> {
    if !otterflo_save_rules::is_valid_name(name) {
        return Err(ViewError::Invalid(format!("{name:?} isn't a valid name")));
    }
    Ok(())
}

/// Up to `len` bytes at `offset`, fewer at the end of the file.
fn read_at(file: &std::fs::File, offset: u64, len: u32) -> Result<Bytes> {
    let mut buf = vec![0u8; len as usize];
    let mut filled = 0;
    while filled < buf.len() {
        match file.read_at(&mut buf[filled..], offset + filled as u64) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => {}
            Err(err) => return Err(err.into()),
        }
    }
    buf.truncate(filled);
    Ok(Bytes::from(buf))
}

#[cfg(test)]
mod tests;
