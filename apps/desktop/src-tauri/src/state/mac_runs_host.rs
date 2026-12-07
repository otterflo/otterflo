//! What "Run my tasks on this Mac" (src/mac_runs) reads from the app's state: which signed-in
//! account has a workspace, its session, and where the workspace is on this Mac.

use std::path::PathBuf;

use super::AppState;
use crate::folders::git::Git;
use crate::mac_runs::repos::RepoHome;

impl AppState {
    /// The signed-in account with this workspace: the one named, else the active one first.
    pub(crate) fn owner_of(&self, workspace_id: &str, user_id: Option<&str>) -> Option<String> {
        self.spec_for(workspace_id, user_id).ok().map(|spec| spec.user_id)
    }

    /// An account's desktop session token, for the calls that make or turn off a Mac.
    pub(crate) fn session_token(&self, user_id: &str) -> Option<String> {
        self.token(user_id).ok()
    }

    /// The workspace on this Mac (`<userId>.<workspaceId>`): its drive's folder, else its
    /// workspace folder.
    pub(crate) async fn workspace_root(&self, id: &str) -> Option<PathBuf> {
        self.place(id).await.ok().flatten()
    }

    /// Where the workspace's repos are on this Mac (contracts/github.md, "On a Mac"): a drive's
    /// clones in `~/Otterflo/.repos/<name>`, else its workspace folder's repo folders.
    pub(crate) async fn repo_home(&self, id: &str) -> Option<RepoHome> {
        if let Some(domain) = self.domain(id).await.ok().flatten() {
            return RepoHome::for_drive(&domain.path, self.drive_repos.repos_root());
        }
        self.folder_root(id).map(|folder| RepoHome::for_folder(&folder))
    }

    /// The person's own git, as the repo folders use it.
    pub(crate) async fn person_git(&self) -> Option<Git> {
        self.folders.shared().git().await
    }
}
