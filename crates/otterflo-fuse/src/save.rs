//! Save-back: the draft becomes versions, with the runs' conflict rule
//! (`contracts/workspace-view.md`, "Save-back"; `contracts/agent-runs.md`, step 5). Only what
//! the draft holds is looked at: nothing is listed or read from storage to find changes.
//!
//! - A changed file is committed against the version it was based on. Someone else's newer
//!   version is a conflict: the agent's isn't saved, and its draft stays.
//! - A new file is committed into its folder, made if the draft made it. A name someone took
//!   meanwhile is a conflict.
//! - Deleted files are reported, at every save-back, and kept.
//!
//! What a run may save is `otterflo-save-rules`' (`crates/otterflo-save-rules`), the same as the
//! runner's copy mode, with the same words: a new file goes inside a team folder storage has; a
//! team's AGENTS.md, what Otterflo remembers, and a new project.md beside a MEMORY.md stay as
//! storage has them, said why; and an `icon:` line is kept as people set it, said in `notes`.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::rc::Rc;

use otterflo_chunk::Hash;
use otterflo_names::{name_key, same_name};
use otterflo_save_rules::{
    Budget, HIDDEN_NOT_SAVED, has_hidden_name, icon, is_agent_scratch, is_memory_file_name,
    kept_from_runs, larger_than, new_project_file_note, placement_refusal,
};
use otterflo_sync::{Node, NodeKind, SaveContent, SaveOutcome, SaveTarget, SyncError};
use serde::Serialize;

use crate::error::ViewError;
use crate::view::{Ino, Kind, Origin, ROOT_INO, Remote, Tree, View};

/// What a save-back would do to one file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub path: String,
    pub kind: ChangeKind,
    /// The storage file it changes or deleted.
    pub node_id: Option<String>,
    /// The version a change is based on.
    pub base_version: Option<u64>,
    pub size: u64,
    /// Where its content is in the draft; `None` when it is a version storage has (a file
    /// moved without changes).
    pub draft: Option<PathBuf>,
    /// A rename only in letter case: the path storage has.
    pub renamed_from: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Changed,
    Created,
    Deleted,
}

/// What a save-back did, by view path (the same as storage paths).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct SaveResult {
    pub saved: Vec<String>,
    pub created: Vec<String>,
    /// Deleted in the draft: reported, and kept in storage.
    pub deleted: Vec<String>,
    /// Someone else changed or took them during the run: the agent's version wasn't saved.
    pub conflicts: Vec<(String, String)>,
    /// Not saved, with the reason.
    pub skipped: Vec<(String, String)>,
    /// What the run's summary says about the save, such as an icon line kept as people set it.
    pub notes: Vec<String>,
    /// Set when save-back stopped early (storage out of reach): the rest is what it did first.
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
enum Content {
    Draft { object: PathBuf, generation: u64 },
    Remote(Remote),
}

#[derive(Debug, Clone)]
struct Planned {
    ino: Ino,
    path: String,
    parent: Ino,
    name: String,
    base: Option<Remote>,
    /// A rename only in case: the name storage has.
    case_from: Option<String>,
    content: Content,
    size: u64,
}

struct Plan {
    changed: Vec<Planned>,
    created: Vec<Planned>,
    deleted: Vec<(String, String)>,
    skipped: Vec<(String, String)>,
    /// Changes in place to files only Otterflo's own tools change, with why they aren't saved:
    /// said unless the draft holds what storage has.
    kept: Vec<(Planned, String)>,
}

/// Which change a planned file is.
enum Class {
    /// The next version of the storage file at its place.
    InPlace,
    /// The next version of a storage file renamed only in letter case.
    CaseRename,
    /// A new file, or a storage file moved to a new place.
    New,
}

/// What a file is saved as when its `icon:` line is kept: the kept bytes, in a file of the
/// draft's own, removed once saved.
struct KeptIcon(PathBuf);

impl Drop for KeptIcon {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Why a file wasn't saved, or that save-back must stop.
enum Failure {
    Fatal(String),
    Conflict(String),
    Skipped(String),
}

fn failure_of(err: SyncError) -> Failure {
    if err.is_offline() {
        Failure::Fatal(err.to_string())
    } else {
        Failure::Skipped(err.to_string())
    }
}

impl View {
    fn excluded(&self, path: &str) -> bool {
        self.never_saved(path) || has_hidden_name(path, &self.config.hidden)
    }

    /// Whether a path has a name never saved in it (build output, git's folder): left out
    /// without a word.
    fn never_saved(&self, path: &str) -> bool {
        path.split('/')
            .any(|segment| self.config.never_saved.iter().any(|n| n == segment))
    }

    fn plan(&self) -> Plan {
        let tree = self.tree();
        let mut plan = Plan {
            changed: Vec::new(),
            created: Vec::new(),
            deleted: Vec::new(),
            skipped: Vec::new(),
            kept: Vec::new(),
        };
        // Whether a folder holds a project.md, in storage or the draft: its MEMORY.md is then a
        // project's memory.
        let folders = Folders::new(&tree);
        let holds_project = |folder: &str| folders.holds(folder, "project.md", false);
        let mut renamed_in_case = HashSet::new();
        for &ino in &tree.touched {
            let Some(inode) = tree.inodes.get(&ino) else {
                continue;
            };
            if inode.kind == Kind::Dir || !matches!(inode.origin, Origin::Storage | Origin::New) {
                continue;
            }
            let Some(path) = tree.path_of(ino) else {
                continue;
            };
            if self.never_saved(&path) {
                continue;
            }
            // What the agent never gets from storage (Claude Code's settings and MCP servers) is
            // never saved, and said, but for the files Claude Code writes for itself.
            if has_hidden_name(&path, &self.config.hidden) {
                if !is_agent_scratch(&path) {
                    plan.skipped.push((path, HIDDEN_NOT_SAVED.into()));
                }
                continue;
            }
            // Refused at the change already; kept out here too (`contracts/workspace-view.md`,
            // "Write scope").
            if !self.saves_at(&path) {
                plan.skipped.push((path, self.scope_refusal()));
                continue;
            }
            if inode.kind == Kind::Symlink {
                plan.skipped
                    .push((path, "Symbolic links are not saved.".into()));
                continue;
            }
            let clean = inode
                .draft
                .as_ref()
                .is_none_or(|d| d.saved == Some(d.generation));
            let (content, size) = match (&inode.draft, &inode.remote) {
                (Some(draft), _) => (
                    Content::Draft {
                        object: draft.object.clone(),
                        generation: draft.generation,
                    },
                    draft.size,
                ),
                (None, Some(remote)) => (Content::Remote(remote.clone()), remote.size),
                (None, None) => continue,
            };
            let mut item = Planned {
                ino,
                path,
                parent: inode.parent,
                name: inode.name.clone(),
                base: None,
                case_from: None,
                content,
                size,
            };
            let home = inode.home.clone();
            let class = if let Some(base) = &inode.replaces {
                item.base = Some((**base).clone());
                Class::InPlace
            } else if inode.origin == Origin::Storage && inode.in_home() {
                if clean {
                    continue;
                }
                item.base = inode.remote.clone();
                Class::InPlace
            } else if inode.origin == Origin::Storage
                && let Some((home_parent, home_name)) = home
                && home_parent == inode.parent
                && same_name(&home_name, &inode.name)
            {
                item.base = inode.remote.clone();
                item.case_from = Some(home_name);
                if clean {
                    item.size = 0;
                }
                Class::CaseRename
            } else {
                Class::New
            };
            // A team's AGENTS.md and what Otterflo remembers stay as storage has them. A file
            // renamed in case is said at both names, its old one as deleted files are (below).
            if let Some(note) = kept_from_runs(&item.path, holds_project) {
                match class {
                    Class::InPlace => plan.kept.push((item, note)),
                    Class::CaseRename | Class::New => plan.skipped.push((item.path, note)),
                }
                continue;
            }
            // A new file goes inside a team folder storage has, and is no project.md that would
            // make a MEMORY.md storage has a project's.
            if let Class::New = class {
                // A MEMORY.md beside it matters only to a project.md.
                let refusal = placement_refusal(&item.path, team_in_storage(&tree, &item.path))
                    .map(str::to_string)
                    .or_else(|| {
                        same_name(&item.name, "project.md")
                            .then(|| {
                                let beside =
                                    folders.holds(parent_path(&item.path), "MEMORY.md", true);
                                new_project_file_note(&item.path, beside)
                            })
                            .flatten()
                    });
                if let Some(why) = refusal {
                    plan.skipped.push((item.path, why));
                    continue;
                }
            }
            match class {
                Class::InPlace => plan.changed.push(item),
                Class::CaseRename => {
                    renamed_in_case.insert(ino);
                    plan.changed.push(item);
                }
                Class::New => plan.created.push(item),
            }
        }
        for &dir in &tree.with_whiteouts {
            let Some(whiteouts) = tree
                .inodes
                .get(&dir)
                .and_then(|inode| inode.dir.as_ref())
                .map(|d| &d.whiteouts)
            else {
                continue;
            };
            let Some(folder) = home_or_root_path(&tree, dir) else {
                continue;
            };
            for (name, whiteout) in whiteouts {
                if whiteout.kind != Kind::File
                    || whiteout.replaced
                    || renamed_in_case.contains(&whiteout.ino)
                {
                    continue;
                }
                let path = join(&folder, name);
                if self.excluded(&path) {
                    continue;
                }
                // Reported, and kept; one only Otterflo's own tools change says why instead.
                match kept_from_runs(&path, holds_project) {
                    Some(note) => plan.skipped.push((path, note)),
                    None => plan.deleted.push((path, whiteout.remote.id.clone())),
                }
            }
        }
        plan.changed.sort_by(|a, b| a.path.cmp(&b.path));
        plan.created.sort_by(|a, b| a.path.cmp(&b.path));
        plan.deleted.sort();
        plan
    }

    /// What a save-back would do now, without a request.
    pub fn changes(&self) -> Vec<Change> {
        let plan = self.plan();
        let draft = |content: &Content| match content {
            Content::Draft { object, .. } => Some(object.clone()),
            Content::Remote(_) => None,
        };
        let mut changes = Vec::new();
        for item in &plan.changed {
            changes.push(Change {
                path: item.path.clone(),
                kind: ChangeKind::Changed,
                node_id: item.base.as_ref().map(|b| b.id.clone()),
                base_version: item.base.as_ref().and_then(|b| b.version),
                size: item.size,
                draft: draft(&item.content),
                renamed_from: item.case_from.as_ref().map(|old| {
                    let folder = item.path.rsplit_once('/').map(|(f, _)| f).unwrap_or("");
                    format!("{folder}/{old}")
                }),
            });
        }
        for item in &plan.created {
            changes.push(Change {
                path: item.path.clone(),
                kind: ChangeKind::Created,
                node_id: None,
                base_version: None,
                size: item.size,
                draft: draft(&item.content),
                renamed_from: None,
            });
        }
        for (path, node_id) in &plan.deleted {
            changes.push(Change {
                path: path.clone(),
                kind: ChangeKind::Deleted,
                node_id: Some(node_id.clone()),
                base_version: None,
                size: 0,
                draft: None,
                renamed_from: None,
            });
        }
        changes
    }

    /// Saves the draft as versions. The runner stops the agent's processes first, so nothing
    /// changes a draft file while it is read.
    pub async fn save_back(&self) -> SaveResult {
        let _one_at_a_time = self.saving.lock().await;
        let plan = self.plan();
        let limits = self.config.limits.save;
        let mut result = SaveResult {
            skipped: plan.skipped,
            ..SaveResult::default()
        };
        for (item, note) in plan.kept {
            if !self.same_as_base(&item).await {
                result.skipped.push((item.path, note));
            }
        }
        let mut budget = Budget::new(limits);
        let mut fits = |item: &Planned, skipped: &mut Vec<(String, String)>| {
            if item.size > limits.max_file_bytes {
                skipped.push((item.path.clone(), larger_than(limits.max_file_bytes)));
                return false;
            }
            match budget.take(item.size) {
                Ok(()) => true,
                Err(why) => {
                    skipped.push((item.path.clone(), why));
                    false
                }
            }
        };
        let to_change: Vec<Planned> = plan
            .changed
            .into_iter()
            .filter(|item| fits(item, &mut result.skipped))
            .collect();
        let to_create: Vec<Planned> = plan
            .created
            .into_iter()
            .filter(|item| fits(item, &mut result.skipped))
            .collect();

        // Task files and project.md whose `icon:` line the agent changed: put back.
        let mut icons_kept: Vec<String> = Vec::new();
        for item in &to_change {
            match self.save_changed(item).await {
                Ok(kept) => {
                    if kept {
                        icons_kept.push(item.path.clone());
                    }
                    result.saved.push(item.path.clone());
                }
                Err(Failure::Conflict(why)) => result.conflicts.push((item.path.clone(), why)),
                Err(Failure::Skipped(why)) => result.skipped.push((item.path.clone(), why)),
                Err(Failure::Fatal(why)) => {
                    result.error = Some(why);
                    break;
                }
            }
        }
        if result.error.is_none() {
            // The folder storage writes each new file into, as storage spells it, by the folder
            // the agent named.
            let mut stored_folders: HashMap<String, String> = HashMap::new();
            for item in &to_create {
                match self.save_created(item, &mut stored_folders).await {
                    Ok(kept) => {
                        if kept {
                            icons_kept.push(item.path.clone());
                        }
                        result.created.push(item.path.clone());
                    }
                    Err(Failure::Conflict(why)) => result.conflicts.push((item.path.clone(), why)),
                    Err(Failure::Skipped(why)) => result.skipped.push((item.path.clone(), why)),
                    Err(Failure::Fatal(why)) => {
                        result.error = Some(why);
                        break;
                    }
                }
            }
        }
        if !icons_kept.is_empty() {
            result.notes.push(icon::kept_note(&icons_kept));
        }
        // Storage keeps deleted files, and every save-back reports them again, as a session's
        // runs do (`contracts/agent-runs.md`, "Sessions").
        result.deleted = plan.deleted.into_iter().map(|(path, _)| path).collect();
        result.saved.sort();
        result.created.sort();
        result
    }

    /// Saves a change against its base version. Ok(true): its icon line was kept.
    async fn save_changed(&self, item: &Planned) -> Result<bool, Failure> {
        let base = item
            .base
            .clone()
            .ok_or_else(|| Failure::Skipped("It has no version to be based on.".into()))?;
        let target = SaveTarget::Existing {
            node_id: base.id.clone(),
            base_version: base.version.unwrap_or(1),
            base_hash: base.hash.map(|h| h.to_hex()),
        };
        let kept = self.icon_kept(item, Some(&base)).await?;
        let content = match &kept {
            Some(KeptIcon(file)) => SaveContent::File(file),
            None => content_of(&item.content),
        };
        let outcome = self
            .engine
            .save_file(target, &item.name, content)
            .await
            .map_err(failure_of)?;
        match outcome {
            SaveOutcome::Saved(node) => self.saved(item, Remote::from_node(&node), false),
            SaveOutcome::Unchanged => self.saved(item, base.clone(), false),
            SaveOutcome::Conflict { current } => {
                return Err(Failure::Conflict(match current {
                    Some(version) => format!("Someone saved version {version} during the run."),
                    None => "Someone saved it during the run.".into(),
                }));
            }
            SaveOutcome::Gone => {
                return Err(Failure::Conflict(
                    "It was moved or deleted during the run.".into(),
                ));
            }
            SaveOutcome::NameTaken => {
                return Err(Failure::Skipped("Its name is taken.".into()));
            }
        }
        if let Some(old) = &item.case_from {
            match self.engine.rename_node(&base.id, &item.name).await {
                Ok(node) => self.renamed(item, &node, old),
                Err(err) if err.is_offline() => return Err(Failure::Fatal(err.to_string())),
                Err(err) => {
                    return Err(Failure::Skipped(format!(
                        "Saved as {}, but not renamed: {err}",
                        join(parent_path(&item.path), old)
                    )));
                }
            }
        }
        Ok(kept.is_some())
    }

    /// Saves a new file into its folder. Ok(true): an icon line it brought was dropped.
    async fn save_created(
        &self,
        item: &Planned,
        stored_folders: &mut HashMap<String, String>,
    ) -> Result<bool, Failure> {
        let parent_id = self.folder_id(item.parent).await?;
        // Storage takes another spelling of a folder's name for the same folder: a new file in
        // `spring launch/` lands in `Spring launch/`. What that folder holds decides.
        let named = parent_path(&item.path).to_string();
        let stored = match stored_folders.get(&named) {
            Some(stored) => stored.clone(),
            None => {
                let stored = self
                    .engine
                    .node_at(&named)
                    .await
                    .map_err(failure_of)?
                    .map(|node| node.path)
                    .filter(|path| !path.is_empty())
                    .unwrap_or_else(|| named.clone());
                stored_folders.insert(named.clone(), stored.clone());
                stored
            }
        };
        if stored != named
            && let Some(why) = self.rules_in_stored_folder(item, &stored).await?
        {
            return Err(Failure::Skipped(why));
        }
        let target = SaveTarget::New {
            parent_id,
            name: item.name.clone(),
        };
        let kept = self.icon_kept(item, None).await?;
        let content = match &kept {
            Some(KeptIcon(file)) => SaveContent::File(file),
            None => content_of(&item.content),
        };
        let outcome = self
            .engine
            .save_file(target, &item.name, content)
            .await
            .map_err(failure_of)?;
        match outcome {
            SaveOutcome::Saved(node) => {
                self.saved(item, Remote::from_node(&node), true);
                Ok(kept.is_some())
            }
            SaveOutcome::NameTaken => {
                if self.taken_in_another_case(item) {
                    Err(Failure::Skipped(
                        "Another file has the same name in a different case, and the workspace treats them as one name.".into(),
                    ))
                } else {
                    Err(Failure::Conflict(
                        "Someone created a file with this name during the run.".into(),
                    ))
                }
            }
            SaveOutcome::Gone => Err(Failure::Conflict(
                "Its folder was moved or deleted during the run.".into(),
            )),
            SaveOutcome::Unchanged | SaveOutcome::Conflict { .. } => Err(Failure::Skipped(
                "Storage answered as if it were an existing file.".into(),
            )),
        }
    }

    /// The rules again for a new file that storage writes into `stored_folder`, a folder spelled
    /// otherwise than the one the run named: what that folder holds decides whether the file is
    /// what Otterflo remembers, or a project.md that would make a MEMORY.md a project's. The
    /// words name the file as the run did, as the rules' first look would have.
    async fn rules_in_stored_folder(
        &self,
        item: &Planned,
        stored_folder: &str,
    ) -> Result<Option<String>, Failure> {
        let stored = |name: &str| {
            let at = join(stored_folder, name);
            async move {
                self.engine
                    .node_at(&at)
                    .await
                    .map(|node| node.is_some_and(|node| node.kind == NodeKind::File))
                    .map_err(failure_of)
            }
        };
        let memory = is_memory_file_name(&item.name);
        // The run's own project.md beside it counts, as in the plan.
        let drafted = memory
            && Folders::new(&self.tree()).holds(parent_path(&item.path), "project.md", false);
        let project = memory && (drafted || stored("project.md").await?);
        if let Some(note) = kept_from_runs(&item.path, |_| project) {
            return Ok(Some(note));
        }
        if same_name(&item.name, "project.md") {
            return Ok(new_project_file_note(
                &item.path,
                stored("MEMORY.md").await?,
            ));
        }
        Ok(None)
    }

    /// Whether a planned change holds what its base version holds.
    async fn same_as_base(&self, item: &Planned) -> bool {
        let Some(base) = &item.base else {
            return false;
        };
        let Some(base_hash) = base.hash else {
            return false;
        };
        match &item.content {
            Content::Remote(remote) => remote.hash == Some(base_hash),
            Content::Draft { object, .. } => {
                item.size == base.size
                    && item.size <= self.config.limits.save.max_file_bytes
                    && tokio::fs::read(object)
                        .await
                        .is_ok_and(|bytes| Hash::of(&bytes) == base_hash)
            }
        }
    }

    /// A task file's or project.md's content with the `icon:` line of `previous` (None: a new
    /// file, which had none) put back, in a file of its own, when its line differs
    /// (`otterflo_save_rules::icon`). None: it is saved as it is.
    async fn icon_kept(
        &self,
        item: &Planned,
        previous: Option<&Remote>,
    ) -> Result<Option<KeptIcon>, Failure> {
        if !icon::holds_icon_line(&item.path) {
            return Ok(None);
        }
        let next = match &item.content {
            Content::Draft { object, .. } => tokio::fs::read(object).await.map_err(|err| {
                Failure::Skipped(format!("It could not be read in the draft: {err}"))
            })?,
            Content::Remote(remote) => self.stored(remote).await?,
        };
        let before = match previous {
            Some(remote) => Some(self.stored(remote).await?),
            None => None,
        };
        let Some(kept) = icon::keep_icon(before.as_deref(), &next) else {
            return Ok(None);
        };
        let file = KeptIcon(
            self.objects
                .join(format!("icon-{}", uuid::Uuid::new_v4().simple())),
        );
        tokio::fs::write(&file.0, kept)
            .await
            .map_err(|err| Failure::Skipped(format!("Its icon line could not be kept: {err}")))?;
        Ok(Some(file))
    }

    /// A version storage has, whole.
    async fn stored(&self, remote: &Remote) -> Result<Vec<u8>, Failure> {
        match self
            .reader
            .read(&remote.file_ref(), 0, remote.size as usize)
            .await
        {
            Ok(bytes) => Ok(bytes.to_vec()),
            Err(ViewError::Io(why)) => Err(Failure::Fatal(why)),
            Err(err) => Err(Failure::Skipped(err.to_string())),
        }
    }

    /// Whether another entry the view knows in the file's folder has its name in another case.
    fn taken_in_another_case(&self, item: &Planned) -> bool {
        let tree = self.tree();
        let Some(dir) = tree.inodes.get(&item.parent).and_then(|i| i.dir.as_ref()) else {
            return false;
        };
        let key = name_key(&item.name);
        dir.children
            .keys()
            .chain(dir.whiteouts.keys())
            .any(|name| *name != item.name && name_key(name) == key)
    }

    /// The storage folder for a file in `dir`, making the folders the draft made.
    async fn folder_id(&self, dir: Ino) -> Result<String, Failure> {
        let (mut parent_id, chain) = {
            let tree = self.tree();
            let mut chain = Vec::new();
            let mut at = dir;
            let found = loop {
                if at == ROOT_INO {
                    break None;
                }
                let Some(inode) = tree.inodes.get(&at) else {
                    return Err(Failure::Skipped("Its folder is gone.".into()));
                };
                if inode.parent == 0 {
                    return Err(Failure::Skipped("Its folder is gone.".into()));
                }
                match inode.origin {
                    Origin::Storage if inode.in_home() && inode.remote.is_some() => {
                        break inode.remote.as_ref().map(|r| r.id.clone());
                    }
                    Origin::New => chain.push((at, inode.parent, inode.name.clone())),
                    _ => return Err(Failure::Skipped("Its folder can't be saved.".into())),
                }
                at = inode.parent;
            };
            match found {
                Some(id) => (id, chain),
                // `placement_refusal` kept these out already.
                None if chain.is_empty() => {
                    return Err(Failure::Skipped(
                        otterflo_save_rules::FILES_GO_IN_A_TEAM.into(),
                    ));
                }
                None => {
                    return Err(Failure::Skipped(otterflo_save_rules::NO_NEW_TEAMS.into()));
                }
            }
        };
        for (ino, parent, name) in chain.into_iter().rev() {
            let node = match self.engine.ensure_folder(&parent_id, &name).await {
                Ok(node) => node,
                Err(SyncError::NameTaken { message }) => return Err(Failure::Skipped(message)),
                Err(err) => return Err(failure_of(err)),
            };
            let mut tree = self.tree();
            if let Some(inode) = tree.inodes.get_mut(&ino) {
                inode.origin = Origin::Storage;
                inode.remote = Some(Remote::from_node(&node));
                inode.home = Some((parent, name));
                inode.root = Some(node.root_id.clone());
            }
            tree.touched.remove(&ino);
            parent_id = node.id;
        }
        Ok(parent_id)
    }

    /// A file is in storage as `remote` now: the draft's copy is clean.
    fn saved(&self, item: &Planned, remote: Remote, created: bool) {
        let mut tree = self.tree();
        let replaced = {
            let Some(inode) = tree.inodes.get_mut(&item.ino) else {
                return;
            };
            let replaced = inode.replaces.take().is_some();
            inode.remote = Some(remote);
            inode.origin = Origin::Storage;
            if item.case_from.is_none() && (created || replaced || inode.in_home()) {
                inode.home = Some((item.parent, item.name.clone()));
            }
            if let (Some(draft), Content::Draft { generation, .. }) =
                (inode.draft.as_mut(), &item.content)
            {
                draft.saved = Some(*generation);
            }
            replaced
        };
        if replaced
            && let Some(dir) = tree
                .inodes
                .get_mut(&item.parent)
                .and_then(|i| i.dir.as_mut())
        {
            dir.whiteouts.remove(&item.name);
        }
        settle(&mut tree, item.ino);
    }

    fn renamed(&self, item: &Planned, node: &Node, old: &str) {
        let mut tree = self.tree();
        if let Some(inode) = tree.inodes.get_mut(&item.ino) {
            inode.home = Some((item.parent, node.name.clone()));
        }
        if let Some(dir) = tree
            .inodes
            .get_mut(&item.parent)
            .and_then(|i| i.dir.as_mut())
        {
            dir.whiteouts.remove(old);
        }
        settle(&mut tree, item.ino);
    }

    /// Drops drafts at these paths: the view shows storage's version again. A file the draft
    /// made goes; a file it deleted, or whose place another took, comes back.
    pub fn discard(&self, paths: &[String]) -> Vec<String> {
        let mut done = Vec::new();
        for path in paths {
            let Ok(path) = crate::config::normalize_path(path) else {
                continue;
            };
            let Some((folder, name)) = path.rsplit_once('/') else {
                continue;
            };
            let mut tree = self.tree();
            let Some(parent) = find(&tree, if folder.is_empty() { "/" } else { folder }) else {
                continue;
            };
            let mut changed = false;
            if let Some(ino) = tree
                .inodes
                .get(&parent)
                .and_then(|i| i.dir.as_ref())
                .and_then(|d| d.children.get(name).copied())
            {
                let (origin, kind) = match tree.inodes.get(&ino) {
                    Some(inode) => (inode.origin, inode.kind),
                    None => continue,
                };
                if kind == Kind::Dir || !matches!(origin, Origin::Storage | Origin::New) {
                    continue;
                }
                let at_home = tree.inodes.get(&ino).is_some_and(|i| i.in_home());
                if origin == Origin::New || !at_home {
                    let _ = View::detach(&mut tree, ino);
                    if let Some(inode) = tree.inodes.get_mut(&ino)
                        && inode.opens == 0
                    {
                        self.drop_draft(inode);
                    }
                    tree.touched.remove(&ino);
                } else if let Some(inode) = tree.inodes.get_mut(&ino) {
                    self.drop_draft(inode);
                    tree.touched.remove(&ino);
                }
                changed = true;
            }
            // What the draft deleted, or put something else in place of, comes back.
            let hidden = tree
                .inodes
                .get(&parent)
                .and_then(|i| i.dir.as_ref())
                .and_then(|d| d.whiteouts.get(name))
                .map(|w| w.ino);
            if let Some(original) = hidden
                && tree.inodes.contains_key(&original)
                && tree
                    .inodes
                    .get(&parent)
                    .and_then(|i| i.dir.as_ref())
                    .is_some_and(|d| !d.children.contains_key(name))
            {
                if let Some(dir) = tree.inodes.get_mut(&parent).and_then(|i| i.dir.as_mut()) {
                    dir.whiteouts.remove(name);
                    dir.children.insert(name.to_string(), original);
                }
                if let Some(inode) = tree.inodes.get_mut(&original) {
                    inode.parent = parent;
                    inode.name = name.to_string();
                }
                changed = true;
            }
            if changed {
                done.push(path);
            }
        }
        done
    }

    /// Every draft, as `discard` drops them: those a save-back would save, and those it would
    /// keep out.
    pub fn discard_all(&self) -> Vec<String> {
        let plan = self.plan();
        let paths: Vec<String> = plan
            .changed
            .into_iter()
            .chain(plan.created)
            .chain(plan.kept.into_iter().map(|(item, _)| item))
            .map(|item| item.path)
            .chain(plan.deleted.into_iter().map(|(path, _)| path))
            .chain(plan.skipped.into_iter().map(|(path, _)| path))
            .collect();
        self.discard(&paths)
    }
}

fn content_of(content: &Content) -> SaveContent<'_> {
    match content {
        Content::Draft { object, .. } => SaveContent::File(object),
        Content::Remote(remote) => SaveContent::Node {
            id: &remote.id,
            version: remote.version,
        },
    }
}

/// Leaves an inode out of `touched` once there is nothing left to save.
fn settle(tree: &mut Tree, ino: Ino) {
    let clean = tree.inodes.get(&ino).is_some_and(|inode| {
        inode.replaces.is_none()
            && inode.in_home()
            && inode
                .draft
                .as_ref()
                .is_none_or(|d| d.saved == Some(d.generation))
    });
    if clean {
        tree.touched.remove(&ino);
    }
}

/// What the rules ask of the view's folders, for one plan: each folder's entries by name key,
/// indexed the first time a check looks in it, and each answer kept. A save-back looks at every
/// changed file once, so a folder of 10,000 new files is indexed once, never per file.
struct Folders<'t> {
    tree: &'t Tree,
    entries: RefCell<HashMap<Ino, Rc<Entries>>>,
    /// By the folder path's key, the file name's key, and `in_storage`.
    answers: RefCell<HashMap<(String, String, bool), bool>>,
}

/// A folder's entries by name key: its children, and the kinds of what the draft took out of it.
#[derive(Default)]
struct Entries {
    children: HashMap<String, Vec<Ino>>,
    whiteouts: HashMap<String, Vec<Kind>>,
}

impl<'t> Folders<'t> {
    fn new(tree: &'t Tree) -> Self {
        Self {
            tree,
            entries: RefCell::default(),
            answers: RefCell::default(),
        }
    }

    fn entries(&self, dir: Ino) -> Rc<Entries> {
        if let Some(entries) = self.entries.borrow().get(&dir) {
            return entries.clone();
        }
        let mut entries = Entries::default();
        if let Some(listed) = self.tree.inodes.get(&dir).and_then(|i| i.dir.as_ref()) {
            for (name, ino) in &listed.children {
                entries
                    .children
                    .entry(name_key(name))
                    .or_default()
                    .push(*ino);
            }
            for (name, whiteout) in &listed.whiteouts {
                entries
                    .whiteouts
                    .entry(name_key(name))
                    .or_default()
                    .push(whiteout.kind);
            }
        }
        let entries = Rc::new(entries);
        self.entries.borrow_mut().insert(dir, entries.clone());
        entries
    }

    /// The folders the view knows at a view path, each name matched as storage compares names:
    /// the draft's `spring launch` beside storage's `Spring launch` is one folder to storage.
    fn at(&self, path: &str) -> Vec<Ino> {
        let mut at = vec![ROOT_INO];
        for name in path.split('/').filter(|s| !s.is_empty()) {
            let key = name_key(name);
            at = at
                .iter()
                .flat_map(|dir| {
                    self.entries(*dir)
                        .children
                        .get(&key)
                        .cloned()
                        .unwrap_or_default()
                })
                .collect();
        }
        at
    }

    /// Whether the folder at a view path, in any of its spellings, holds a file named `name`: in
    /// the draft or in storage, or with `in_storage`, in storage only (one the draft deleted,
    /// moved away or put something else in place of still counts).
    fn holds(&self, folder: &str, name: &str, in_storage: bool) -> bool {
        let asked = (name_key(folder), name_key(name), in_storage);
        if let Some(answer) = self.answers.borrow().get(&asked) {
            return *answer;
        }
        let key = &asked.1;
        let answer = self.at(folder).into_iter().any(|dir| {
            let entries = self.entries(dir);
            let stored = entries
                .whiteouts
                .get(key)
                .is_some_and(|kinds| kinds.contains(&Kind::File));
            stored
                || entries.children.get(key).is_some_and(|inos| {
                    inos.iter().any(|ino| {
                        self.tree.inodes.get(ino).is_some_and(|inode| {
                            inode.kind == Kind::File
                                && (!in_storage
                                    || inode.replaces.is_some()
                                    || (inode.origin == Origin::Storage && inode.in_home()))
                        })
                    })
                })
        });
        self.answers.borrow_mut().insert(asked, answer);
        answer
    }
}

/// Whether storage has the team folder a view path is in: its first folder.
fn team_in_storage(tree: &Tree, path: &str) -> bool {
    let Some(team) = path.split('/').find(|name| !name.is_empty()) else {
        return false;
    };
    find(tree, &format!("/{team}"))
        .and_then(|ino| tree.inodes.get(&ino))
        .is_some_and(|inode| inode.kind == Kind::Dir && inode.origin == Origin::Storage)
}

fn find(tree: &Tree, path: &str) -> Option<Ino> {
    let mut at = ROOT_INO;
    for name in path.split('/').filter(|s| !s.is_empty()) {
        at = *tree.inodes.get(&at)?.dir.as_ref()?.children.get(name)?;
    }
    Some(at)
}

/// The storage path of a folder: its home links, or `/` for the root.
fn home_or_root_path(tree: &Tree, dir: Ino) -> Option<String> {
    if dir == ROOT_INO {
        return Some("/".into());
    }
    tree.home_path_of(dir)
}

fn join(folder: &str, name: &str) -> String {
    if folder == "/" || folder.is_empty() {
        format!("/{name}")
    } else {
        format!("{folder}/{name}")
    }
}

fn parent_path(path: &str) -> &str {
    path.rsplit_once('/').map(|(f, _)| f).unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_names_onto_folders() {
        assert_eq!(join("/", "a"), "/a");
        assert_eq!(join("/A", "b"), "/A/b");
    }
}
