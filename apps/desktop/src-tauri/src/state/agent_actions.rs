//! Agents on the bridge (contracts/agents-anywhere.md, "Connect, per agent"): the Agents card
//! (`agents`), each agent's Connect switch (`setAgentConnected`, with `connect` and `disconnect`
//! kept for Claude Code for one release), the person's moved root files, and upgrading the old
//! key-based Claude Code connections to the switch.

use std::collections::HashMap;
use std::path::Path;

use super::{AppState, BridgeError, BridgeResult, Change};
use crate::agent_files::{AgentsView, PlaceSpec, Target, upgrade};
use crate::api::ApiError;
use crate::claude_code::{detect, hooks};
use crate::drive_host::{self, DomainState};

impl AppState {
    fn owner_and_slug(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<(String, String)> {
        let accounts = self.accounts.lock().unwrap();
        let account = accounts.owner_of(workspace_id, user_id).ok_or_else(|| BridgeError::new("not_found", "No signed-in account has that workspace."))?;
        let slug = account.workspaces.iter().find(|ws| ws.id == workspace_id).map(|ws| ws.slug.clone()).unwrap_or_default();
        Ok((account.user_id.clone(), slug))
    }

    /// The Agents card: each agent with a pointer file, whether it is on this Mac, and its switch.
    /// Its look for the agents' CLIs turns on the switches of any found since.
    pub async fn agents(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<AgentsView> {
        let (owner, _) = self.owner_and_slug(workspace_id, user_id)?;
        let view = self.folders.shared().agent_files.agents(&owner, workspace_id).await;
        self.connect_by_default();
        Ok(view)
    }

    /// Every agent's Connect on by default in each workspace's drive or folder on this Mac
    /// (contracts/agents-anywhere.md, "Connect, per agent"; `AgentFiles::connect_by_default`), in
    /// the background, so a client that can't be made never holds up a place. Run whenever the
    /// places change, which every start does, and when the Agents card looks for the agents again.
    pub(super) fn connect_by_default(&self) {
        let agent_files = self.folders.shared().agent_files.clone();
        let slugs: HashMap<String, String> = {
            let accounts = self.accounts.lock().unwrap();
            agent_files
                .place_specs()
                .into_iter()
                .filter_map(|spec| {
                    let slug = accounts.get(&spec.user_id)?.workspaces.iter().find(|ws| ws.id == spec.workspace_id)?.slug.clone();
                    Some((spec.id, slug))
                })
                .collect()
        };
        if slugs.is_empty() {
            return;
        }
        let notifier = self.notifier.lock().unwrap().clone();
        tokio::spawn(async move {
            if agent_files.connect_by_default(&slugs).await
                && let Some(notifier) = notifier
            {
                // The drives' `claudeCode` and the Claude Code card's workspaces; the Agents card hears it from the files.
                notifier(&Change::Drives);
                notifier(&Change::ClaudeCode);
            }
        });
    }

    /// Turns an agent's Connect on or off for a workspace on this Mac.
    pub async fn set_agent_connected(&self, workspace_id: &str, agent: &str, on: bool, user_id: Option<&str>) -> BridgeResult<AgentsView> {
        let (owner, slug) = self.owner_and_slug(workspace_id, user_id)?;
        let agent_files = self.folders.shared().agent_files.clone();
        agent_files.set_agent(&owner, workspace_id, &slug, agent, on).await.map_err(agent_error)?;
        if agent == "claude-code" && !on && !self.any_claude_code() {
            hooks::uninstall(&hooks::settings_path(&self.config.home))?;
        }
        self.notify(Change::Agents);
        self.notify(Change::Drives);
        Ok(agent_files.agents(&owner, workspace_id).await)
    }

    /// Whether Claude Code's switch is on anywhere on this Mac (its edit-labeling hook stays while it is).
    fn any_claude_code(&self) -> bool {
        let agent_files = &self.folders.shared().agent_files;
        let accounts = self.accounts.lock().unwrap().clone();
        accounts.accounts.iter().any(|account| {
            account.workspaces.iter().any(|ws| agent_files.claude_code_since(&drive_host::domain_id(&account.user_id, &ws.id)).is_some())
        })
    }

    /// "Add to my instructions" on a moved AGENTS.md or CLAUDE.md.
    pub async fn add_moved_to_instructions(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<AgentsView> {
        let (owner, _) = self.owner_and_slug(workspace_id, user_id)?;
        let agent_files = self.folders.shared().agent_files.clone();
        agent_files.add_moved_to_instructions(&owner, workspace_id, path).await.map_err(agent_error)?;
        Ok(agent_files.agents(&owner, workspace_id).await)
    }

    /// "Not now" on a moved file.
    pub async fn dismiss_moved_file(&self, workspace_id: &str, path: &str, user_id: Option<&str>) -> BridgeResult<AgentsView> {
        let (owner, _) = self.owner_and_slug(workspace_id, user_id)?;
        let agent_files = self.folders.shared().agent_files.clone();
        agent_files.dismiss_moved(&drive_host::domain_id(&owner, workspace_id), path);
        Ok(agent_files.agents(&owner, workspace_id).await)
    }

    /// The drives' staging folders for their generated files, which the extension shows at the
    /// drive's top: `Drives/<domain id>/generated/` in the App Group container, beside the
    /// drive's other shared files (`SharedFiles.swift`), with `repos.json` next to it. Skills are
    /// copied from the drive's own folder, whose files download as they are read.
    pub(super) fn drive_places(&self, domains: &[DomainState]) -> Vec<PlaceSpec> {
        let container = match &self.config.app_group {
            Some(group) => self.config.home.join("Library/Group Containers").join(group).join("Drives"),
            None => self.config.data_dir.join("drives"),
        };
        domains
            .iter()
            .filter_map(|domain| {
                let (user_id, workspace_id) = domain.id.split_once('.')?;
                Some(PlaceSpec {
                    id: domain.id.clone(),
                    user_id: user_id.to_string(),
                    workspace_id: workspace_id.to_string(),
                    root: container.join(&domain.id).join("generated"),
                    target: Target::Drive,
                    source: (!domain.path.as_os_str().is_empty()).then(|| domain.path.clone()),
                })
            })
            .collect()
    }

    /// Upgrading a folder (contracts/agents-anywhere.md, "Upgrading a folder", 3): each key-based
    /// Claude Code connection of a workspace on this Mac is removed (`claude mcp remove`), its key
    /// deleted, and Claude Code's switch turned on with OAuth, saying so on the Agents card. One
    /// that can't be removed now stays, and is tried again at the next start.
    pub async fn upgrade_key_connections(&self) {
        let connections = self.claude.lock().unwrap().connections.clone();
        if connections.is_empty() {
            return;
        }
        let installed = self.claude_code(false).await;
        let path_var = detect::shell_path_or_default().await;
        for (id, connection) in connections {
            let agent_files = self.folders.shared().agent_files.clone();
            if agent_files.place_for(&connection.user_id, &connection.workspace_id).is_none() {
                continue;
            }
            if let (true, Some(claude)) = (installed.installed, installed.path.as_deref())
                && connection.folder.is_dir()
                && let Err(error) = upgrade::remove_key_connection(Path::new(claude), &connection.folder, &path_var, &connection.server).await
            {
                tracing::warn!("Claude Code's old connection for {id}: {error}");
                continue;
            }
            if let Ok(token) = self.token(&connection.user_id) {
                match self.api.delete_api_key(&token, &connection.workspace_id, &connection.key_id).await {
                    Ok(()) | Err(ApiError::Unauthorized) => {}
                    Err(error) => {
                        tracing::warn!("Claude Code's old key for {id}: {error}");
                        continue;
                    }
                }
            }
            {
                let mut store = self.claude.lock().unwrap();
                store.connections.remove(&id);
                let _ = store.save(&self.claude_file);
            }
            let slug = self.owner_and_slug(&connection.workspace_id, Some(&connection.user_id)).map(|(_, slug)| slug).unwrap_or_default();
            match agent_files.set_agent(&connection.user_id, &connection.workspace_id, &slug, "claude-code", true).await {
                Ok(()) => agent_files.set_notice(&id, Some(upgrade::UPGRADED)),
                Err(error) => tracing::warn!("Claude Code's switch for {id}: {error}"),
            }
        }
        self.notify(Change::ClaudeCode);
        self.notify(Change::Drives);
        self.notify(Change::Agents);
    }
}

/// An agent switch's failure, as the bridge rejects with it.
fn agent_error(error: ApiError) -> BridgeError {
    match error {
        ApiError::Status { code, message, .. } if code == "not_a_drive" => BridgeError::new("not_a_drive", message),
        ApiError::Status { code, message, .. } if code == "invalid" => BridgeError::new("invalid", message),
        other => other.into(),
    }
}
