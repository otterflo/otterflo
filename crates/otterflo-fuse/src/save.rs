//! Save-back: the draft becomes versions, with the runs' conflict rule
//! (`contracts/workspace-view.md`, "Save-back"; `contracts/agent-runs.md`, step 5). Only what
//! the draft holds is looked at: nothing is listed or read from storage to find changes.
//!
//! - A changed file is committed against the version it was based on. Someone else's newer
//!   version is a conflict: the agent's isn't saved, and its draft stays.
//! - A new file is committed into its folder, made if the draft made it. A name someone took
//!   meanwhile is a conflict.
//! - Deleted files are reported, at every save-back, and kept.

use std::collections::HashSet;
use std::path::PathBuf;

use otterflo_sync::{Node, SaveContent, SaveOutcome, SaveTarget, SyncError};
use serde::Serialize;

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
        path.split('/').any(|segment| {
            self.config.never_saved.iter().any(|n| n == segment)
                || self.config.hidden.iter().any(|n| n == segment)
        })
    }

    fn plan(&self) -> Plan {
        let tree = self.tree();
        let mut plan = Plan {
            changed: Vec::new(),
            created: Vec::new(),
            deleted: Vec::new(),
            skipped: Vec::new(),
        };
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
            if self.excluded(&path) {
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
            if let Some(base) = &inode.replaces {
                item.base = Some((**base).clone());
                plan.changed.push(item);
            } else if inode.origin == Origin::Storage && inode.in_home() {
                if clean {
                    continue;
                }
                item.base = inode.remote.clone();
                plan.changed.push(item);
            } else if inode.origin == Origin::Storage
                && let Some((home_parent, home_name)) = home
                && home_parent == inode.parent
                && home_name.to_lowercase() == inode.name.to_lowercase()
            {
                item.base = inode.remote.clone();
                item.case_from = Some(home_name);
                if clean {
                    item.size = 0;
                }
                renamed_in_case.insert(ino);
                plan.changed.push(item);
            } else {
                plan.created.push(item);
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
                if !self.excluded(&path) {
                    plan.deleted.push((path, whiteout.remote.id.clone()));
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
        let (mut count, mut bytes) = (0usize, 0u64);
        let mut fits = |item: &Planned, skipped: &mut Vec<(String, String)>| {
            if item.size > limits.max_file_bytes {
                skipped.push((
                    item.path.clone(),
                    format!("Larger than {}.", format_bytes(limits.max_file_bytes)),
                ));
                return false;
            }
            if count >= limits.max_files {
                skipped.push((
                    item.path.clone(),
                    format!(
                        "Over the run's limit of {} files saved back.",
                        thousands(limits.max_files)
                    ),
                ));
                return false;
            }
            if bytes + item.size > limits.max_bytes {
                skipped.push((
                    item.path.clone(),
                    format!(
                        "Over the run's limit of {} saved back.",
                        format_bytes(limits.max_bytes)
                    ),
                ));
                return false;
            }
            count += 1;
            bytes += item.size;
            true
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

        for item in &to_change {
            match self.save_changed(item).await {
                Ok(()) => result.saved.push(item.path.clone()),
                Err(Failure::Conflict(why)) => result.conflicts.push((item.path.clone(), why)),
                Err(Failure::Skipped(why)) => result.skipped.push((item.path.clone(), why)),
                Err(Failure::Fatal(why)) => {
                    result.error = Some(why);
                    break;
                }
            }
        }
        if result.error.is_none() {
            for item in &to_create {
                match self.save_created(item).await {
                    Ok(()) => result.created.push(item.path.clone()),
                    Err(Failure::Conflict(why)) => result.conflicts.push((item.path.clone(), why)),
                    Err(Failure::Skipped(why)) => result.skipped.push((item.path.clone(), why)),
                    Err(Failure::Fatal(why)) => {
                        result.error = Some(why);
                        break;
                    }
                }
            }
        }
        // Storage keeps deleted files, and every save-back reports them again, as a session's
        // runs do (`contracts/agent-runs.md`, "Sessions").
        result.deleted = plan.deleted.into_iter().map(|(path, _)| path).collect();
        result.saved.sort();
        result.created.sort();
        result
    }

    async fn save_changed(&self, item: &Planned) -> Result<(), Failure> {
        let base = item
            .base
            .clone()
            .ok_or_else(|| Failure::Skipped("It has no version to be based on.".into()))?;
        let target = SaveTarget::Existing {
            node_id: base.id.clone(),
            base_version: base.version.unwrap_or(1),
            base_hash: base.hash.map(|h| h.to_hex()),
        };
        let outcome = self
            .engine
            .save_file(target, &item.name, content_of(&item.content))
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
        Ok(())
    }

    async fn save_created(&self, item: &Planned) -> Result<(), Failure> {
        let parent_id = self.folder_id(item.parent).await?;
        let target = SaveTarget::New {
            parent_id,
            name: item.name.clone(),
        };
        let outcome = self
            .engine
            .save_file(target, &item.name, content_of(&item.content))
            .await
            .map_err(failure_of)?;
        match outcome {
            SaveOutcome::Saved(node) => {
                self.saved(item, Remote::from_node(&node), true);
                Ok(())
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

    /// Whether another entry the view knows in the file's folder has its name in another case.
    fn taken_in_another_case(&self, item: &Planned) -> bool {
        let tree = self.tree();
        let Some(dir) = tree.inodes.get(&item.parent).and_then(|i| i.dir.as_ref()) else {
            return false;
        };
        let lower = item.name.to_lowercase();
        dir.children
            .keys()
            .chain(dir.whiteouts.keys())
            .any(|name| *name != item.name && name.to_lowercase() == lower)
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
                None if chain.is_empty() => {
                    return Err(Failure::Skipped("Files go inside a team folder.".into()));
                }
                None => {
                    return Err(Failure::Skipped(
                        "A run can not create new team folders.".into(),
                    ));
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

    /// Every draft, as `discard` drops them.
    pub fn discard_all(&self) -> Vec<String> {
        let paths: Vec<String> = self.changes().into_iter().map(|c| c.path).collect();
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

fn format_bytes(bytes: u64) -> String {
    if bytes >= 1024 * 1024 * 1024 {
        format!("{:.1} GiB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
    } else if bytes >= 1024 * 1024 {
        format!("{} MiB", (bytes as f64 / 1024.0 / 1024.0).round())
    } else {
        format!("{} KiB", (bytes as f64 / 1024.0).round())
    }
}

/// 10000 as "10,000".
fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, digit) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_and_counts_read_as_the_runner_writes_them() {
        assert_eq!(format_bytes(100 * 1024 * 1024), "100 MiB");
        assert_eq!(format_bytes(500 * 1024 * 1024), "500 MiB");
        assert_eq!(thousands(10_000), "10,000");
        assert_eq!(join("/", "a"), "/a");
        assert_eq!(join("/A", "b"), "/A/b");
    }
}
