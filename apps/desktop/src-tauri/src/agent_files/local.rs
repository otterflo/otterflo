//! The person's own MCP servers on this computer, in the roots' pointer files
//! (`crate::local_servers`): the bridge's calls ("On this computer" on the Plugins page), the
//! workspace's `allowLocal`, and the answer to `otterflo-mcp --local <serverId>`.
//!
//! A server is kept by account and workspace (`<userId>.<workspaceId>`, the root's id). Each
//! change writes that root's pointer files again at once, without asking the API; a server turned
//! off or deleted loses its entry, and while the workspace doesn't allow local servers no entry is
//! written and the helper is refused.

use std::path::Path;
use std::sync::Arc;

use otterflo_mcp::{TokenAnswer, TokenRequest};

use super::{AgentFiles, PlaceSpec, pointers};
use crate::local_servers::probe::{self, ProbeResult};
use crate::local_servers::{self, AddError, Invalid, LocalEntry, LocalServers, LocalServersView, ServerInput, ServerView};
#[cfg(test)]
use crate::local_servers::PolicySource;

/// The helper's refusal when the workspace doesn't allow local servers.
pub const NOT_ALLOWED: &str = "not_allowed";

fn runs(path: &Path) -> bool {
    crate::platform::is_executable(path)
}

impl AgentFiles {
    pub fn local_servers(&self) -> &Arc<LocalServers> {
        &self.local_servers
    }

    /// Tests: where `allowLocal` comes from.
    #[cfg(test)]
    pub fn set_policy_source(&self, source: Arc<dyn PolicySource>) {
        *self.policy_from.lock().unwrap() = source;
    }

    /// Tests: the login shell's `PATH`, so no test starts a shell.
    #[cfg(test)]
    pub fn set_shell_path(&self, path: &str) {
        *self.shell_path.lock().unwrap() = Some(path.to_string());
    }

    /// The root's local servers' entries for its pointer files.
    pub(super) fn local_entries(&self, spec: &PlaceSpec) -> Vec<LocalEntry> {
        self.local_servers.entries(&spec.id, &spec.workspace_id)
    }

    async fn shell_path(&self) -> String {
        if let Some(path) = self.shell_path.lock().unwrap().clone() {
            return path;
        }
        let path = crate::claude_code::detect::shell_path_or_default().await;
        *self.shell_path.lock().unwrap() = Some(path.clone());
        path
    }

    /// Reads `allowLocal` when the root has local servers and the last answer is a minute old,
    /// before its files are written (`rebuild`). An error keeps what was known.
    pub(super) async fn check_local_policy(&self, spec: &PlaceSpec, session: &str) {
        if self.local_servers.list(&spec.id).is_empty() || !self.local_servers.policy_stale(&spec.workspace_id) {
            return;
        }
        self.read_policy(session, &spec.workspace_id).await;
    }

    /// Asks the API; true when the answer changed what was known.
    async fn read_policy(&self, session: &str, workspace_id: &str) -> bool {
        let source = self.policy_from.lock().unwrap().clone();
        match source.allow_local(session, workspace_id).await {
            Ok(allowed) => self.local_servers.set_allowed(workspace_id, allowed.unwrap_or(true)),
            Err(error) => {
                tracing::debug!("plugin policy of {workspace_id}: {error}");
                false
            }
        }
    }

    /// Whether the workspace allows local servers: read again when `force` or a minute old, and
    /// its roots' files written again when that changed.
    pub async fn refresh_local_policy(&self, user_id: &str, workspace_id: &str, force: bool) -> bool {
        if (force || self.local_servers.policy_stale(workspace_id))
            && let Some(session) = self.secrets.get(user_id).ok().flatten()
            && self.read_policy(&session, workspace_id).await
        {
            self.rewrite_local(user_id, workspace_id).await;
        }
        self.local_servers.allowed_now(workspace_id)
    }

    /// The workspace's root on this computer, its pointer files written again with its servers.
    async fn rewrite_local(&self, user_id: &str, workspace_id: &str) {
        let Some(spec) = self.place_for(user_id, workspace_id) else { return };
        if let Err(error) = self.write(&spec.id, &spec).await {
            tracing::warn!("agent files of {} after a local server changed: {error}", spec.id);
        }
    }

    /// `localServers`: the workspace's servers on this computer, and whether they can be used.
    pub async fn local_view(&self, user_id: &str, workspace_id: &str) -> LocalServersView {
        let allowed = self.refresh_local_policy(user_id, workspace_id, true).await;
        let place = local_servers::place_id(user_id, workspace_id);
        LocalServersView {
            workspace_id: workspace_id.to_string(),
            allowed,
            on_this_computer: self.place_for(user_id, workspace_id).is_some(),
            servers: self.local_servers.list(&place).iter().map(LocalServers::view).collect(),
        }
    }

    async fn resolver(&self) -> impl Fn(&str) -> bool + use<> {
        let path_var = self.shell_path().await;
        let home = self.home.clone();
        move |command: &str| local_servers::resolve_command(command, Some(&path_var), &home, runs).is_some()
    }

    pub async fn add_local(&self, user_id: &str, workspace_id: &str, input: &ServerInput) -> Result<ServerView, AddError> {
        let resolve = self.resolver().await;
        let server = self.local_servers.add(&local_servers::place_id(user_id, workspace_id), input, resolve)?;
        self.rewrite_local(user_id, workspace_id).await;
        self.changed();
        Ok(LocalServers::view(&server))
    }

    pub async fn update_local(&self, user_id: &str, workspace_id: &str, id: &str, input: &ServerInput) -> Result<ServerView, AddError> {
        let resolve = self.resolver().await;
        let server = self.local_servers.update(&local_servers::place_id(user_id, workspace_id), id, input, resolve)?;
        self.rewrite_local(user_id, workspace_id).await;
        self.changed();
        Ok(LocalServers::view(&server))
    }

    pub async fn set_local_enabled(&self, user_id: &str, workspace_id: &str, id: &str, enabled: bool) -> Result<ServerView, AddError> {
        let server = self.local_servers.set_enabled(&local_servers::place_id(user_id, workspace_id), id, enabled)?;
        self.rewrite_local(user_id, workspace_id).await;
        self.changed();
        Ok(LocalServers::view(&server))
    }

    /// Removes a server, its secrets and its entries. False when it wasn't there.
    pub async fn remove_local(&self, user_id: &str, workspace_id: &str, id: &str) -> anyhow::Result<bool> {
        let removed = self.local_servers.remove(&local_servers::place_id(user_id, workspace_id), id)?;
        if removed {
            self.rewrite_local(user_id, workspace_id).await;
            self.changed();
        }
        Ok(removed)
    }

    /// The form's Test: starts the input's server (a saved one's secrets fill the values left
    /// out), lists its tools and stops it.
    pub async fn test_local(&self, user_id: &str, workspace_id: &str, input: &ServerInput, saved_id: Option<&str>) -> Result<ProbeResult, Invalid> {
        let place = local_servers::place_id(user_id, workspace_id);
        let saved = saved_id.filter(|id| self.local_servers.get(&place, id).is_some());
        let path_var = self.shell_path().await;
        let launch = self.local_servers.launch_of_input(input, saved, &path_var, &self.home, runs)?;
        Ok(probe::probe(&launch, probe::TEST_FOR).await)
    }

    /// One ask on `mcp.sock` (src/mcp_socket.rs): a local server's launch, or an agent's token.
    pub async fn answer_ask(&self, request: &TokenRequest, workspace_name: Option<&str>) -> TokenAnswer {
        if request.local.is_some() { self.local_launch(request, workspace_name).await } else { self.mcp_token(request, workspace_name).await }
    }

    /// The answer to `otterflo-mcp --local <serverId>`: how to start the server, only for a root
    /// of that person and workspace on this computer whose file's agent is connected (as
    /// `mcp_token`), while the server is on and the workspace allows local servers.
    pub async fn local_launch(&self, request: &TokenRequest, workspace_name: Option<&str>) -> TokenAnswer {
        let Some(server_id) = request.local.as_deref() else { return TokenAnswer::refused(otterflo_mcp::FAILED, "No local server was asked for.") };
        let agent_name = pointers::AGENTS.iter().find(|entry| entry.client_agent == request.agent).map(|entry| entry.name).unwrap_or(request.agent.as_str());
        let not_connected = || TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, otterflo_mcp::not_connected_message(agent_name, workspace_name));
        if request.v != otterflo_mcp::VERSION {
            return TokenAnswer::refused(otterflo_mcp::FAILED, "This Otterflo helper and the app don't match. Update Otterflo.");
        }
        if self.secrets.get(&request.user_id).ok().flatten().is_none() {
            return TokenAnswer::refused(otterflo_mcp::SIGNED_OUT, otterflo_mcp::SIGNED_OUT_MESSAGE);
        }
        let Some(spec) = self.place_for(&request.user_id, &request.workspace_id) else { return not_connected() };
        let switches = self.switches_of(&spec.id);
        if !switches.agents.keys().filter_map(|agent| pointers::find(agent)).any(|entry| entry.client_agent == request.agent) {
            return not_connected();
        }
        let workspace = workspace_name.map(str::trim).filter(|name| !name.is_empty()).unwrap_or("This workspace");
        let Some(server) = self.local_servers.get(&spec.id, server_id) else {
            return TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, "This server isn't on this computer any more.");
        };
        if !server.enabled {
            return TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, format!("{} is turned off on this computer. Turn it on in Plugins › On this computer.", server.name));
        }
        if !self.refresh_local_policy(&request.user_id, &request.workspace_id, false).await {
            return TokenAnswer::refused(NOT_ALLOWED, format!("{workspace} doesn't allow MCP servers on people's computers. An owner or admin can allow them in Plugins › Workspace policy."));
        }
        let path_var = self.shell_path().await;
        match self.local_servers.launch_of(&server, &path_var, &self.home, runs) {
            Ok(launch) => TokenAnswer::launch(launch),
            Err(message) => TokenAnswer::refused(otterflo_mcp::FAILED, message),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::Value;

    use super::super::client::ApiFile;
    use super::super::{ClientRef, Place, Target};
    use super::*;
    use crate::accounts::keychain::{MemoryStore, SecretStore};
    use crate::local_servers::{EnvInput, MemoryPolicy};

    const HELPER: &str = "/Applications/Otterflo.app/Contents/Helpers/otterflo-mcp";

    /// A folder root for Alex (u1) in Acme (w1) with Claude Code and Cursor on, its API files read,
    /// against a fake policy, with `bin/acme-mcp` as the one program on `PATH`.
    fn place(dir: &Path) -> (Arc<AgentFiles>, PathBuf, Arc<MemoryPolicy>) {
        let secrets = Arc::new(MemoryStore::default());
        secrets.set("u1", "Alex Morgan", "session-1").unwrap();
        let api = url::Url::parse("http://127.0.0.1:9").unwrap();
        let files = AgentFiles::new(&api, "test", "Alex’s Mac", dir, &dir.join("data"), secrets).unwrap();
        files.set_mcp_helper(PathBuf::from(HELPER));
        let policy = Arc::new(MemoryPolicy::default());
        files.set_policy_source(policy.clone());
        let bin = dir.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let program = bin.join(if cfg!(windows) { "acme-mcp.exe" } else { "acme-mcp" });
        std::fs::write(&program, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        crate::platform::set_mode(&program, 0o755).unwrap();
        files.set_shell_path(&std::env::join_paths([&bin]).unwrap().to_string_lossy());
        let root = dir.join("Otterflo Acme");
        std::fs::create_dir_all(&root).unwrap();
        let spec = PlaceSpec { id: "u1.w1".into(), user_id: "u1".into(), workspace_id: "w1".into(), root: root.clone(), target: Target::Folder, source: None };
        let api_files = vec![ApiFile { path: "AGENTS.md".into(), content: format!("{}\n# Acme\n", super::super::generated::MARKER) }];
        files.places.lock().unwrap().insert("u1.w1".into(), Place { spec: Some(spec), files: api_files, ..Place::default() });
        files
            .update_switches("u1.w1", |switches| {
                switches.slug = "acme".into();
                for (agent, file) in [("claude-code", ".mcp.json"), ("cursor", ".cursor/mcp.json")] {
                    switches.agents.insert(agent.into(), "2026-12-20T10:00:00Z".into());
                    switches.clients.insert(file.into(), ClientRef { client_id: format!("c-{agent}"), callback_port: None, state: None, last_used: None });
                }
            })
            .unwrap();
        (files, root, policy)
    }

    fn servers_in(root: &Path, file: &str) -> Vec<String> {
        let value: Value = serde_json::from_str(&std::fs::read_to_string(root.join(file)).unwrap()).unwrap();
        value["mcpServers"].as_object().unwrap().keys().cloned().collect()
    }

    fn acme(token: Option<&str>) -> ServerInput {
        ServerInput {
            name: "Acme CRM".into(),
            command: "acme-mcp".into(),
            args: vec!["--stdio".into()],
            env: vec![EnvInput { name: "ACME_TOKEN".into(), value: token.map(str::to_string), secret: true }],
            enabled: None,
        }
    }

    fn ask(local: &str) -> TokenRequest {
        TokenRequest { v: 1, user_id: "u1".into(), workspace_id: "w1".into(), agent: "claude-code".into(), cwd: String::new(), refresh: false, local: Some(local.into()) }
    }

    #[tokio::test]
    async fn adds_turns_off_and_removes_a_servers_entry_in_every_pointer_file() {
        let dir = tempfile::tempdir().unwrap();
        let (files, root, _) = place(dir.path());
        let added = files.add_local("u1", "w1", &acme(Some("sk-secret"))).await.unwrap();
        assert_eq!(added.entry, "acme-crm");
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo", "acme-crm"]);
        assert_eq!(servers_in(&root, ".cursor/mcp.json"), ["otterflo", "acme-crm"]);
        let text = std::fs::read_to_string(root.join(".mcp.json")).unwrap();
        assert!(text.contains("--local") && text.contains(&added.id));
        // Nothing of the server's own is in the file: no command, no secret.
        assert!(!text.contains("sk-secret") && !text.contains("acme-mcp") && !text.contains("ACME_TOKEN"), "{text}");

        files.set_local_enabled("u1", "w1", &added.id, false).await.unwrap();
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo"]);
        files.set_local_enabled("u1", "w1", &added.id, true).await.unwrap();
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo", "acme-crm"]);

        // Renamed: the entry follows.
        files.update_local("u1", "w1", &added.id, &ServerInput { name: "Acme".into(), ..acme(None) }).await.unwrap();
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo", "acme"]);

        assert!(files.remove_local("u1", "w1", &added.id).await.unwrap());
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo"]);
        assert!(!files.remove_local("u1", "w1", &added.id).await.unwrap());
    }

    #[tokio::test]
    async fn refuses_a_command_not_on_this_computer_and_a_taken_name() {
        let dir = tempfile::tempdir().unwrap();
        let (files, root, _) = place(dir.path());
        let missing = files.add_local("u1", "w1", &ServerInput { command: "nope-mcp".into(), ..acme(Some("x")) }).await.unwrap_err();
        assert!(matches!(missing, AddError::Invalid(Invalid { ref field, .. }) if field == "command"));
        files.add_local("u1", "w1", &acme(Some("x"))).await.unwrap();
        let taken = files.add_local("u1", "w1", &acme(Some("x"))).await.unwrap_err();
        assert!(matches!(taken, AddError::Invalid(Invalid { ref field, .. }) if field == "name"));
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo", "acme-crm"]);
    }

    #[tokio::test]
    async fn a_workspace_that_doesnt_allow_them_gets_no_entries_and_no_launch() {
        let dir = tempfile::tempdir().unwrap();
        let (files, root, policy) = place(dir.path());
        let added = files.add_local("u1", "w1", &acme(Some("sk-secret"))).await.unwrap();
        // Allowed (an API without the route answers None): it starts with its secrets.
        let launch = files.local_launch(&ask(&added.id), Some("Acme")).await.into_launch().unwrap();
        assert!(launch.command.ends_with("acme-mcp") || launch.command.ends_with("acme-mcp.exe"));
        assert_eq!(launch.args, ["--stdio"]);
        assert_eq!(launch.env["ACME_TOKEN"], "sk-secret");

        policy.set(Some(false));
        let view = files.local_view("u1", "w1").await;
        assert!(!view.allowed && view.on_this_computer);
        assert_eq!(view.servers.len(), 1);
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo"]);
        let refused = files.local_launch(&ask(&added.id), Some("Acme")).await;
        assert_eq!(refused.code.as_deref(), Some(NOT_ALLOWED));
        assert_eq!(refused.message.as_deref(), Some("Acme doesn't allow MCP servers on people's computers. An owner or admin can allow them in Plugins › Workspace policy."));

        policy.set(Some(true));
        assert!(files.local_view("u1", "w1").await.allowed);
        assert_eq!(servers_in(&root, ".mcp.json"), ["otterflo", "acme-crm"]);

        // An error keeps what was known.
        policy.fail(true);
        assert!(files.local_view("u1", "w1").await.allowed);
    }

    #[tokio::test]
    async fn launches_only_an_enabled_server_for_a_connected_agent_of_that_place() {
        let dir = tempfile::tempdir().unwrap();
        let (files, _, _) = place(dir.path());
        let added = files.add_local("u1", "w1", &acme(Some("sk-1"))).await.unwrap();
        let code = |answer: TokenAnswer| answer.code;
        assert_eq!(code(files.local_launch(&TokenRequest { agent: "codex".into(), ..ask(&added.id) }, None).await).as_deref(), Some("not_connected"));
        assert_eq!(code(files.local_launch(&TokenRequest { workspace_id: "w2".into(), ..ask(&added.id) }, None).await).as_deref(), Some("not_connected"));
        assert_eq!(code(files.local_launch(&TokenRequest { user_id: "u2".into(), ..ask(&added.id) }, None).await).as_deref(), Some("signed_out"));
        assert_eq!(code(files.local_launch(&ask("lm_gone"), None).await).as_deref(), Some("not_connected"));
        files.set_local_enabled("u1", "w1", &added.id, false).await.unwrap();
        let off = files.local_launch(&ask(&added.id), None).await;
        assert_eq!(off.message.as_deref(), Some("Acme CRM is turned off on this computer. Turn it on in Plugins › On this computer."));
        files.set_local_enabled("u1", "w1", &added.id, true).await.unwrap();
        // Cursor's file names its own agent.
        assert!(files.local_launch(&TokenRequest { agent: "cursor".into(), ..ask(&added.id) }, None).await.ok);
    }

    #[tokio::test]
    async fn the_socket_hands_a_local_ask_to_the_launch() {
        let dir = tempfile::tempdir().unwrap();
        let (files, _, _) = place(dir.path());
        let added = files.add_local("u1", "w1", &acme(Some("sk-1"))).await.unwrap();
        let answer = files.answer_ask(&ask(&added.id), Some("Acme")).await;
        assert!(answer.launch.is_some());
        let token_ask = TokenRequest { local: None, ..ask(&added.id) };
        // A token ask still goes to `mcp_token` (no client token here: refused, never a launch).
        assert!(files.answer_ask(&token_ask, Some("Acme")).await.launch.is_none());
    }

}
