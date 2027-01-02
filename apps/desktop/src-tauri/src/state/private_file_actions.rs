//! A repo's private files on the bridge (contracts/desktop.md, "Private files"): what is in the
//! repo's folder on this computer, which of it agents may use, and showing a file where it is.
//! Every answer names files and keys, never a value.

use std::path::{Path, PathBuf};

use super::{AppState, BridgeError, BridgeResult, Change};
use crate::api::RepoMount;
use crate::folders::git::{self, Git};
use crate::private_files::{self, Added, Refused, Store, View};

/// A repo of a workspace, as it is on this computer.
struct Here {
    place_id: String,
    repo: String,
    git: Option<Git>,
    /// The person's own copy, when it is cloned.
    clone: Option<PathBuf>,
}

fn refused(refused: Refused) -> BridgeError {
    BridgeError::new("invalid", refused.0)
}

impl AppState {
    fn private_store(&self) -> Store {
        Store::at(&self.config.data_dir)
    }

    fn repo_mount(&self, place_id: &str, path: &str) -> Option<RepoMount> {
        if let Some(keeper) = self.drive_repos.keeper(place_id) {
            return keeper.repo_at(path).map(|repo| repo.mount);
        }
        self.folders.running(place_id)?.repos().into_iter().map(|repo| repo.mount).find(|mount| mount.path.eq_ignore_ascii_case(path))
    }

    async fn repo_here(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<Option<Here>> {
        let place_id = self.spec_for(workspace_id, user_id)?.id;
        let Some(mount) = self.repo_mount(&place_id, path) else { return Ok(None) };
        let git = self.person_git().await;
        let clone = match (&git, self.repo_home(&place_id).await) {
            (Some(git), Some(home)) => match crate::folders::repos::local_path(&home.clones, &mount.path) {
                // The repo itself, not another one that is in its place.
                Some(clone) if clone.join(".git").exists() && git.origin(&clone).await.is_some_and(|origin| git::same_repo(&origin, &mount.repo)) => Some(clone),
                _ => None,
            },
            _ => None,
        };
        Ok(Some(Here { place_id, repo: mount.repo, git, clone }))
    }

    async fn cloned_repo(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<(Here, Git, PathBuf)> {
        let here = self.repo_here(workspace_id, path, user_id).await?;
        let not_here = || BridgeError::new("not_cloned", "This repo isn't on this computer yet.");
        let here = here.ok_or_else(not_here)?;
        let (git, clone) = (here.git.clone().ok_or_else(not_here)?, here.clone.clone().ok_or_else(not_here)?);
        Ok((here, git, clone))
    }

    /// `privateFiles()`. A repo that isn't on this computer has none.
    pub async fn private_files(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<View> {
        let Some(here) = self.repo_here(workspace_id, path, user_id).await? else { return Ok(View::default()) };
        Ok(private_files::view(here.git.as_ref(), here.clone.as_deref(), &self.private_store(), &here.place_id, &here.repo).await)
    }

    /// `addPrivateFiles()`: adds files, or changes which runs may use them.
    pub async fn add_private_files(&self, workspace_id: &str, path: &str, files: &[String], tasks: bool, chats: bool, user_id: Option<&str>) -> BridgeResult<View> {
        let (here, git, clone) = self.cloned_repo(workspace_id, path, user_id).await?;
        let files = files.iter().map(|path| Added { path: path.clone(), tasks, chats }).collect();
        private_files::add(&git, &clone, &self.private_store(), &here.place_id, &here.repo, files).await.map_err(refused)?;
        self.notify(Change::PrivateFiles);
        self.private_files(workspace_id, path, user_id).await
    }

    /// `removePrivateFile()`: agents no longer get it. The file stays where it is.
    pub async fn remove_private_file(&self, workspace_id: &str, path: &str, file: &str, user_id: Option<&str>) -> BridgeResult<View> {
        if let Some(here) = self.repo_here(workspace_id, path, user_id).await? {
            self.private_store().remove(&here.place_id, &here.repo, file);
            self.notify(Change::PrivateFiles);
        }
        self.private_files(workspace_id, path, user_id).await
    }

    /// `notNowPrivateFiles()`: a chat doesn't ask for these again.
    pub async fn not_now_private_files(&self, workspace_id: &str, path: &str, files: &[String], user_id: Option<&str>) -> BridgeResult<View> {
        if let Some(here) = self.repo_here(workspace_id, path, user_id).await? {
            let files: Vec<String> = files.iter().filter_map(|file| private_files::relative(file)).collect();
            self.private_store().not_now(&here.place_id, &here.repo, &files);
            self.notify(Change::PrivateFiles);
        }
        self.private_files(workspace_id, path, user_id).await
    }

    /// Where `choosePrivateFile()`'s picker starts: the repo's folder as the person knows it.
    pub async fn private_files_folder(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<PathBuf> {
        self.cloned_repo(workspace_id, path, user_id).await.map(|(_, _, clone)| clone)
    }

    /// The path in the repo of a file the person picked, when it can be one of its private files.
    pub async fn picked_private_file(&self, workspace_id: &str, path: &str, picked: &Path, user_id: Option<&str>) -> BridgeResult<String> {
        let (_, git, clone) = self.cloned_repo(workspace_id, path, user_id).await?;
        let real = |path: &Path| crate::platform::canonical(path).unwrap_or_else(|_| path.to_path_buf());
        let inside = real(picked).strip_prefix(real(&clone)).ok().map(|inside| inside.components().map(|part| part.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"));
        let file = inside
            .and_then(|inside| private_files::relative(&inside))
            .ok_or_else(|| BridgeError::new("invalid", "Pick a file inside this repo's folder. Put it there first if it is somewhere else."))?;
        private_files::own_file(&clone, &file).map_err(refused)?;
        if !private_files::git_skips(&git, &clone, &file).await {
            return Err(refused(private_files::not_skipped(&file)));
        }
        Ok(file)
    }

    /// `showPrivateFile()`: the file in Finder, where the person changes it with their own editor.
    pub async fn show_private_file(&self, workspace_id: &str, path: &str, file: &str, user_id: Option<&str>) -> BridgeResult<()> {
        let (_, _, clone) = self.cloned_repo(workspace_id, path, user_id).await?;
        let file = private_files::own_file(&clone, file).map_err(refused)?;
        crate::platform::reveal(&file).await?;
        Ok(())
    }
}
