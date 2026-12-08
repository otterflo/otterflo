//! Workspace folders on the bridge (contracts/desktop.md, "Workspace folder" and "The bridge"):
//! D18a's plan and check, starting and stopping a folder, D18b's status, Pull and Try again,
//! leaving team folders out, and Open in Terminal.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;

use super::{AppState, BridgeError, BridgeResult, Change, ConflictView};
use crate::drive_host::{self, SyncState};
use crate::drives::repos::DriveKeeper;
use crate::folders::check::{self, Context, Place};
use crate::folders::tree::{MapAnswer, MapFolder};
use crate::folders::{FolderRecord, PlanRow, RowView, plan_rows};

/// `{ ok, code, message, clash }`: whether the folder can be this workspace's.
#[derive(Debug, Clone, Serialize)]
pub struct CheckView {
    pub ok: bool,
    pub code: Option<&'static str>,
    pub message: Option<String>,
    /// `folder_synced` by another app: D23b's picture of the clash.
    pub clash: Option<check::Clash>,
}

/// D23b's one-click fix: a folder that passes the check.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestionView {
    pub path: String,
    pub display_path: String,
}

/// D18a: `folderPlan()`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderPlanView {
    pub path: String,
    pub display_path: String,
    pub check: CheckView,
    /// The map's size at `/`: the documents the person can open.
    pub size: Option<u64>,
    pub tree: Vec<PlanRow>,
    /// The drive is on: "Use this folder" replaces it.
    pub drive: bool,
    /// When the folder given fails the check: the suggested folder, when that one passes
    /// ("Use ~/Code/acme instead").
    pub suggestion: Option<SuggestionView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepoCounts {
    pub total: usize,
    pub copying: usize,
}

/// D18b: `folderStatus()`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderStatusView {
    pub drive_id: String,
    pub path: String,
    pub display_path: String,
    pub state: SyncState,
    pub pending: u32,
    pub space_used: Option<u64>,
    pub conflicts: Vec<ConflictView>,
    pub repos: RepoCounts,
    pub rows: Vec<RowView>,
}

impl AppState {
    fn workspace_name(&self, user_id: &str, workspace_id: &str) -> String {
        self.accounts
            .lock()
            .unwrap()
            .get(user_id)
            .and_then(|account| account.workspaces.iter().find(|ws| ws.id == workspace_id).map(|ws| ws.name.clone()))
            .unwrap_or_else(|| "Workspace".into())
    }

    fn workspace_slug(&self, user_id: &str, workspace_id: &str) -> String {
        self.accounts
            .lock()
            .unwrap()
            .get(user_id)
            .and_then(|account| account.workspaces.iter().find(|ws| ws.id == workspace_id).map(|ws| ws.slug.clone()))
            .unwrap_or_else(|| "workspace".into())
    }

    /// Starts every folder of a signed-in account (the app just started).
    pub async fn start_folders(&self) {
        for record in self.folders.records() {
            let signed_in =
                self.accounts.lock().unwrap().get(&record.user_id).is_some_and(|account| account.workspaces.iter().any(|ws| ws.id == record.workspace_id));
            if !signed_in {
                continue;
            }
            let name = self.workspace_name(&record.user_id, &record.workspace_id);
            if let Err(error) = self.folders.start(&record, &name) {
                tracing::warn!("folder {}: {error}", record.id);
            }
        }
        self.write_roots().await;
    }

    /// A workspace folder's root, when the workspace has one.
    pub(super) fn folder_root(&self, id: &str) -> Option<PathBuf> {
        self.folders.record(id).map(|record| record.path)
    }

    /// `~/Code/acme` → the absolute path; an absolute path as it is.
    fn expand(&self, path: &str) -> BridgeResult<PathBuf> {
        let expanded = match path.strip_prefix("~/") {
            Some(rest) => self.config.home.join(rest),
            None if path == "~" => self.config.home.clone(),
            None => PathBuf::from(path),
        };
        if !expanded.is_absolute() {
            return Err(BridgeError::new("folder_refused", "Pick a folder in your home folder or on an external drive."));
        }
        Ok(expanded)
    }

    /// Other workspaces' folders and drives on this computer.
    async fn other_places(&self, except: &str) -> Vec<Place> {
        let names = drive_host::display_names(&self.accounts.lock().unwrap().accounts);
        let name = |id: &str| names.get(id).cloned().unwrap_or_else(|| "another workspace".into());
        let mut places: Vec<Place> =
            self.folders.records().into_iter().filter(|record| record.id != except).map(|record| Place { name: name(&record.id), path: record.path }).collect();
        for domain in self.drives.domains().await.unwrap_or_default() {
            if domain.id != except {
                places.push(Place { name: name(&domain.id), path: domain.path });
            }
        }
        places
    }

    /// The workspace map as the person can open it, if it can be read now.
    async fn read_map(&self, token: &str, workspace_id: &str) -> Option<MapFolder> {
        let value = self.api.workspace_map(token, workspace_id, 10).await.ok()?;
        serde_json::from_value::<MapAnswer>(value).ok().map(|answer| answer.folder)
    }

    async fn check_folder(&self, path: &Path, user_id: &str, workspace_id: &str, map: Option<&MapFolder>) -> Result<check::Fit, check::Refusal> {
        self.check_folders(&[path.to_path_buf()], user_id, workspace_id, map).await.remove(0)
    }

    /// Checks folders against one look at the Mac (other places, iCloud's settings).
    async fn check_folders(&self, paths: &[PathBuf], user_id: &str, workspace_id: &str, map: Option<&MapFolder>) -> Vec<Result<check::Fit, check::Refusal>> {
        let teams: Vec<String> =
            map.and_then(|map| map.children.as_ref()).map(|children| children.iter().map(|child| child.name.clone()).collect()).unwrap_or_default();
        let others = self.other_places(&drive_host::domain_id(user_id, workspace_id)).await;
        let cx = Context {
            home: &self.config.home,
            user_id,
            workspace_id,
            team_folders: &teams,
            others: &others,
            icloud_desktop_documents: check::icloud_desktop_documents().await,
        };
        paths.iter().map(|path| check::check(path, &cx)).collect()
    }

    /// D18a: the folder to use (the one given, else a suggestion), whether it can be used, and
    /// the tree that will be there.
    pub async fn folder_plan(&self, workspace_id: &str, path: Option<&str>, user_id: Option<&str>) -> BridgeResult<FolderPlanView> {
        let spec = self.spec_for(workspace_id, user_id)?;
        let token = self.token(&spec.user_id)?;
        let map = self.read_map(&token, workspace_id).await;
        let mounts = self.api.repos(&token, workspace_id).await.unwrap_or_default();
        let (path, result) = match path {
            Some(path) => {
                let path = self.expand(path)?;
                let result = self.check_folder(&path, &spec.user_id, workspace_id, map.as_ref()).await;
                (path, result)
            }
            None => self.suggest(&spec.user_id, workspace_id, map.as_ref()).await,
        };
        let suggestion = match &result {
            Ok(_) => None,
            Err(_) => match self.suggest(&spec.user_id, workspace_id, map.as_ref()).await {
                (suggested, Ok(_)) if suggested != path => {
                    Some(SuggestionView { display_path: self.config.tilde(&suggested), path: suggested.display().to_string() })
                }
                _ => None,
            },
        };
        Ok(FolderPlanView {
            display_path: self.config.tilde(&path),
            path: path.display().to_string(),
            check: match result {
                Ok(_) => CheckView { ok: true, code: None, message: None, clash: None },
                Err(refusal) => CheckView { ok: false, code: Some(refusal.code), message: Some(refusal.message), clash: refusal.clash },
            },
            size: map.as_ref().and_then(|map| map.size),
            tree: map.as_ref().map(|map| plan_rows(map, &mounts)).unwrap_or_default(),
            drive: self.domain(&spec.id).await?.is_some(),
            suggestion,
        })
    }

    /// `~/Code/<slug>`, then `<slug> 2` …, the first that can be used; else the first.
    async fn suggest(&self, user_id: &str, workspace_id: &str, map: Option<&MapFolder>) -> (PathBuf, Result<check::Fit, check::Refusal>) {
        if let Some(record) = self.folders.record(&drive_host::domain_id(user_id, workspace_id)) {
            let result = self.check_folder(&record.path, user_id, workspace_id, map).await;
            return (record.path, result);
        }
        let base = drive_host::folder_name(&self.workspace_slug(user_id, workspace_id));
        let parent = suggested_parent(&self.config.home);
        let paths: Vec<PathBuf> = (1..10).map(|n| parent.join(if n == 1 { base.clone() } else { format!("{base} {n}") })).collect();
        let results = self.check_folders(&paths, user_id, workspace_id, map).await;
        let pick = results.iter().position(Result::is_ok).unwrap_or(0);
        (paths[pick].clone(), results[pick].clone())
    }

    /// Starts the workspace's folder at `path`, or stops it (`None`; the files stay).
    pub async fn set_folder(&self, workspace_id: &str, path: Option<&str>, user_id: Option<&str>, replace_drive: bool) -> BridgeResult<()> {
        let spec = self.spec_for(workspace_id, user_id)?;
        let existing = self.folders.record(&spec.id);
        let connected_in = self.claude.lock().unwrap().connections.get(&spec.id).map(|connection| connection.folder.clone());
        let Some(path) = path else {
            if let Some(record) = &existing
                && connected_in.as_ref() == Some(&record.path)
            {
                self.disconnect(workspace_id, Some(&spec.user_id)).await?;
            }
            self.folders.remove(&spec.id)?;
            self.write_roots().await;
            self.notify(Change::Drives);
            self.notify(Change::Sync);
            return Ok(());
        };
        let path = self.expand(path)?;
        let token = self.token(&spec.user_id)?;
        let map = self.read_map(&token, workspace_id).await;
        self.check_folder(&path, &spec.user_id, workspace_id, map.as_ref()).await.map_err(|refusal| BridgeError::new(refusal.code, refusal.message))?;
        if self.domain(&spec.id).await?.is_some() {
            if !replace_drive {
                return Err(BridgeError::new(
                    "mode_taken",
                    format!("{} is a drive in Finder on this computer. Use the folder instead of the drive, or keep the drive.", spec.display_name),
                ));
            }
            self.set_drive(workspace_id, false, Some(&spec.user_id)).await?;
        }
        if let Some(record) = &existing
            && record.path != path
            && connected_in.as_ref() == Some(&record.path)
        {
            self.disconnect(workspace_id, Some(&spec.user_id)).await?;
        }
        let same = existing.as_ref().filter(|record| record.path == path);
        let record = FolderRecord {
            id: spec.id.clone(),
            user_id: spec.user_id.clone(),
            workspace_id: workspace_id.to_string(),
            path,
            left_out: same.map(|record| record.left_out.clone()).unwrap_or_default(),
            leaving: same.map(|record| record.leaving.clone()).unwrap_or_default(),
            repos: same.map(|record| record.repos.clone()).unwrap_or_default(),
            added_at: crate::claude_code::now_rfc3339(),
        };
        std::fs::create_dir_all(&record.path)
            .map_err(|error| BridgeError::new("folder_refused", format!("Otterflo can't make {}: {error}", self.config.tilde(&record.path))))?;
        let name = self.workspace_name(&spec.user_id, workspace_id);
        self.folders.add(record, &name).map_err(|error| BridgeError::new("failed", error.to_string()))?;
        self.write_roots().await;
        self.notify(Change::Drives);
        self.notify(Change::Sync);
        Ok(())
    }

    fn folder_of(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<FolderRecord> {
        let spec = self.spec_for(workspace_id, user_id)?;
        self.folders.record(&spec.id).ok_or_else(|| BridgeError::new("not_a_folder", "This workspace isn't a folder on this computer."))
    }

    /// D18b.
    pub async fn folder_status(&self, workspace_id: &str, user_id: Option<&str>, refresh: bool) -> BridgeResult<FolderStatusView> {
        let record = self.folder_of(workspace_id, user_id)?;
        let running = self.folders.running(&record.id);
        if refresh && let Some(folder) = &running {
            folder.refresh();
        }
        let (state, pending) = self.folders.sync_state(&record.id);
        let mut rows = self.folders.rows(&record.id);
        if self.folders.shared().git().await.is_none() {
            for row in rows.iter_mut().filter(|row| row.is_copying()) {
                row.state = "failed".into();
                row.message = Some(crate::folders::git::missing_message().into());
            }
        }
        let space_used = match &running {
            Some(folder) => folder.space_used().await,
            None => None,
        };
        Ok(FolderStatusView {
            drive_id: record.id.clone(),
            display_path: self.config.tilde(&record.path),
            path: record.path.display().to_string(),
            state,
            pending,
            space_used,
            conflicts: running.as_ref().map(|folder| conflict_views(&folder.conflicts())).unwrap_or_default(),
            repos: RepoCounts {
                total: rows.iter().filter(|row| row.kind == crate::folders::tree::RowKind::Repo).count(),
                copying: rows.iter().filter(|row| row.is_copying()).count(),
            },
            rows,
        })
    }

    fn repo_id(&self, record: &FolderRecord, path: &str) -> BridgeResult<String> {
        let running = self.folders.running(&record.id).ok_or_else(|| BridgeError::new("not_a_folder", "Syncing is paused for this folder."))?;
        running
            .repos()
            .into_iter()
            .find(|repo| repo.mount.path.eq_ignore_ascii_case(path))
            .map(|repo| repo.mount.id)
            .ok_or_else(|| BridgeError::new("invalid", "That isn't a repo folder in this workspace."))
    }

    /// A drive's repo keeper and the repo at `path`, for a workspace that is a drive here.
    fn drive_repo(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<Option<(Arc<DriveKeeper>, String)>> {
        let spec = self.spec_for(workspace_id, user_id)?;
        let Some(keeper) = self.drive_repos.keeper(&spec.id) else { return Ok(None) };
        let repo = keeper.repo_at(path).ok_or_else(|| BridgeError::new("invalid", "That isn't a repo folder in this workspace."))?;
        Ok(Some((keeper, repo.mount.id)))
    }

    /// D18b's Pull: `git pull --ff-only`, in a workspace folder's repo or a drive's clone.
    pub async fn pull_repo(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<()> {
        if self.folders.record(&self.spec_for(workspace_id, user_id)?.id).is_none()
            && let Some((keeper, id)) = self.drive_repo(workspace_id, path, user_id)?
        {
            keeper.pull(&id).await.map_err(|message| BridgeError::new("git_failed", message))?;
            self.notify(Change::Sync);
            return Ok(());
        }
        let record = self.folder_of(workspace_id, user_id)?;
        let id = self.repo_id(&record, path)?;
        let folder = self.folders.running(&record.id).ok_or_else(|| BridgeError::new("not_a_folder", "Syncing is paused for this folder."))?;
        folder.pull(&id).await.map_err(|message| BridgeError::new("git_failed", message))?;
        self.notify(Change::Sync);
        Ok(())
    }

    /// D18b's Try again: clone a repo that was blocked or failed.
    pub async fn clone_repo(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<()> {
        if self.folders.shared().git().await.is_none() {
            return Err(BridgeError::new("git_not_found", crate::folders::git::missing_message()));
        }
        if self.folders.record(&self.spec_for(workspace_id, user_id)?.id).is_none()
            && let Some((keeper, id)) = self.drive_repo(workspace_id, path, user_id)?
        {
            keeper.retry(&id);
            self.notify(Change::Sync);
            return Ok(());
        }
        let record = self.folder_of(workspace_id, user_id)?;
        let id = self.repo_id(&record, path)?;
        if let Some(folder) = self.folders.running(&record.id) {
            folder.retry(&id);
        }
        self.notify(Change::Sync);
        Ok(())
    }

    /// D26–D28: leaves a team folder out on this Mac, or adds it back (D18b's Add, D28's Undo).
    /// Its changes here upload first; then it stops syncing, and with `trash` its files here go
    /// to the Trash, which a team folder holding a repo never offers.
    pub async fn set_left_out(&self, workspace_id: &str, path: &str, left_out: bool, trash: bool, user_id: Option<&str>) -> BridgeResult<()> {
        let record = self.folder_of(workspace_id, user_id)?;
        let team = path.trim_end_matches('/');
        if team.is_empty() || team[1..].contains('/') || !team.starts_with('/') {
            return Err(BridgeError::new("invalid", "Only a team folder can be left out."));
        }
        if trash {
            if !left_out {
                return Err(BridgeError::new("invalid", "Only a team folder being left out can go to the Trash."));
            }
            let name = &team[1..];
            let mounts =
                self.folders.running(&record.id).map(|folder| folder.repos().into_iter().map(|repo| repo.mount).collect()).unwrap_or(record.repos.clone());
            let repo_inside = mounts.iter().any(|mount| crate::folders::tree::inside(&mount.path, team) || mount.path.eq_ignore_ascii_case(team));
            let checkout_inside = crate::folders::repos::local_path(&record.path, team).is_some_and(|dir| crate::folders::sync::holds_git(&dir));
            if repo_inside || checkout_inside {
                return Err(BridgeError::new("repo_inside", format!("{name} has a repo inside, so its files stay on this computer.")));
            }
        }
        self.folders.set_left_out(&record.id, team, left_out, trash).map_err(|error| BridgeError::new("failed", error.to_string()))?;
        self.notify(Change::Sync);
        Ok(())
    }

    /// Opens Terminal at a drive's or a folder's path (D18b's Open in Terminal). Nothing runs there.
    pub async fn open_terminal(&self, path: &str) -> BridgeResult<()> {
        let path = crate::hook_protocol::normalize(Path::new(path));
        self.place_of(&path).await?;
        let folder = if path.is_dir() { path.clone() } else { path.parent().map(Path::to_path_buf).unwrap_or(path.clone()) };
        if crate::platform::OS != crate::platform::Os::Macos {
            return crate::platform::open_terminal(&folder, None).map_err(|error| BridgeError::new("failed", error.to_string()));
        }
        let status = crate::platform::command("/usr/bin/open")
            .args(["-a", "Terminal", "--"])
            .arg(&folder)
            .stdin(std::process::Stdio::null())
            .status()
            .await
            .map_err(|error| BridgeError::new("failed", error.to_string()))?;
        if !status.success() {
            return Err(BridgeError::new("failed", "Couldn't open Terminal."));
        }
        Ok(())
    }

    /// Whether Claude Code's edit at `path` (inside the folder `id`) is one Otterflo syncs.
    pub(super) fn folder_syncs_path(&self, id: &str, path: &str) -> bool {
        self.folders.syncs(id, path)
    }
}

/// The engine's conflicts as the bridge shows them: paths inside the folder.
pub(super) fn conflict_views(conflicts: &[otterflo_sync::SyncConflict]) -> Vec<ConflictView> {
    conflicts
        .iter()
        .map(|conflict| ConflictView {
            path: conflict.item_path.clone(),
            copy: conflict.copy_path.clone(),
            at: (conflict.at_ms > 0).then(|| crate::claude_code::rfc3339((conflict.at_ms / 1000) as u64)),
        })
        .collect()
}

/// Where a new workspace folder is suggested: `~/Code` on a Mac (beside the person's other code);
/// `%USERPROFILE%\Otterflo` on Windows and `~/Otterflo` on Linux, where there are no drives to
/// share `~/Otterflo` with. Never in a synced folder: the check refuses those, and the suggestion is
/// checked like any folder.
pub fn suggested_parent(home: &Path) -> PathBuf {
    match crate::platform::OS {
        crate::platform::Os::Macos => home.join("Code"),
        _ => home.join("Otterflo"),
    }
}
