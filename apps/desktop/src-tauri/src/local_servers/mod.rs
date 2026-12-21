//! The person's own MCP servers on this computer ("On this computer" on the Plugins page): a name,
//! a command, its arguments and its environment, kept by this app for one account's workspace and
//! never sent to Otterflo. Values marked secret go to the OS keychain (one item per server, its
//! secret values as one JSON object); everything else is in `local-mcp.json` in the app's data
//! folder (0600).
//!
//! Agents on this computer see a server through the pointer files the app writes at the
//! workspace's root (`agent_files::pointers`): each enabled server is one more entry there, which
//! starts the app's `otterflo-mcp` helper with `--local <serverId>`. The helper asks the app how
//! to start it (`AgentFiles::local_launch`), so no secret is ever written to a file, and a server
//! turned off, deleted or not allowed by the workspace (`allowLocal` on
//! `GET /v1/workspaces/:id/plugin-policy`) stops starting at once.
//!
//! - `probe`: the Test action: starts the server, lists its tools over stdio, stops it.

pub mod probe;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::accounts::keychain::{MemoryStore, SecretStore};

/// The keychain service of the servers' secret values.
pub const SECRET_SERVICE: &str = "com.otterflo.desktop.local-mcp";
/// The app's file of the servers, in its data folder.
pub const FILE: &str = "local-mcp.json";
/// The workspace's answer is read again after this long.
pub const POLICY_FOR: Duration = Duration::from_secs(60);

pub const MAX_NAME: usize = 60;
pub const MAX_ARGS: usize = 64;
pub const MAX_ARG: usize = 4096;
pub const MAX_ENV: usize = 50;
pub const MAX_VALUE: usize = 8 * 1024;
pub const MAX_SERVERS: usize = 50;

/// One server as the app keeps it. A secret value is never in here: only that there is one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServer {
    pub id: String,
    pub name: String,
    /// As the person typed it: `npx`, or a full path.
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: Vec<EnvVar>,
    #[serde(default = "yes")]
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    pub name: String,
    /// None for a secret: its value is in the keychain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    #[serde(default)]
    pub secret: bool,
}

/// What the form sends (`addLocalServer`, `updateLocalServer`, `testLocalServer`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ServerInput {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<EnvInput>,
    /// Left out: on for a new server, as it was for an edit.
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EnvInput {
    pub name: String,
    /// A secret's value left out (or null) keeps the one saved.
    pub value: Option<String>,
    pub secret: bool,
}

/// A server as the page shows it: a secret's value never leaves the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerView {
    pub id: String,
    pub name: String,
    /// The name agents see its tools under (`mcp__<entry>__<tool>` in Claude Code).
    pub entry: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<EnvView>,
    pub enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvView {
    pub name: String,
    /// Null for a secret.
    pub value: Option<String>,
    pub secret: bool,
}

/// `localServers(workspaceId)`: the workspace's servers on this computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServersView {
    pub workspace_id: String,
    /// The workspace allows MCP servers on people's computers (`allowLocal`, on unless an owner
    /// turned it off).
    pub allowed: bool,
    /// The workspace is on this computer as a drive or a folder: its agents' pointer files are
    /// where the servers are added. Without one, servers are kept but no agent here sees them yet.
    pub on_this_computer: bool,
    pub servers: Vec<ServerView>,
}

/// Why an input was refused: the form's field and a sentence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invalid {
    /// `name`, `command`, `args`, `env`, or `env.<index>`.
    pub field: String,
    pub message: String,
}

impl Invalid {
    fn new(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self { field: field.into(), message: message.into() }
    }
}

/// The servers' file: by `<userId>.<workspaceId>`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ServersFile {
    #[serde(default)]
    places: BTreeMap<String, Vec<LocalServer>>,
}

/// The name agents see a server's tools under: lowercase letters, digits and `-`, from its name.
pub fn entry_name(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').chars().take(40).collect::<String>().trim_end_matches('-').to_string()
}

/// An environment variable's name: a letter or `_`, then letters, digits and `_`.
pub fn env_name_ok(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_') && chars.all(|c| c.is_ascii_alphanumeric() || c == '_') && name.len() <= 128
}

/// `~/…` against the home folder.
pub fn expand_home(command: &str, home: &Path) -> PathBuf {
    match command.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None => PathBuf::from(command),
    }
}

/// Where a command is: a full path (or `~/…`) that runs, or a name on `path_var`.
pub fn resolve_command(command: &str, path_var: Option<&str>, home: &Path, runs: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let command = command.trim();
    if command.is_empty() {
        return None;
    }
    let is_path = command.contains('/') || command.contains('\\') || command.starts_with('~');
    if is_path {
        let path = expand_home(command, home);
        return (path.is_absolute() && runs(&path)).then_some(path);
    }
    crate::platform::find_program(path_var, command, &[], runs)
}

/// The input checked against the place's other servers (`editing`: the one being changed, whose
/// saved secrets a value left out keeps). `resolve` says whether the command runs here.
pub fn validate(input: &ServerInput, others: &[LocalServer], editing: Option<&LocalServer>, resolve: impl Fn(&str) -> bool) -> Result<(), Invalid> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(Invalid::new("name", "Give it a name."));
    }
    if name.chars().count() > MAX_NAME {
        return Err(Invalid::new("name", format!("Keep the name to {MAX_NAME} characters.")));
    }
    let entry = entry_name(name);
    if entry.is_empty() {
        return Err(Invalid::new("name", "Use at least one letter or digit in the name."));
    }
    if entry == "otterflo" || entry.starts_with("otterflo-") {
        return Err(Invalid::new("name", "Otterflo's own tools use that name. Pick another."));
    }
    let editing_id = editing.map(|server| server.id.as_str());
    for other in others.iter().filter(|other| Some(other.id.as_str()) != editing_id) {
        if other.name.trim().to_lowercase() == name.to_lowercase() || entry_name(&other.name) == entry {
            return Err(Invalid::new("name", format!("{} is already on this computer. Pick another name.", other.name)));
        }
    }
    if editing.is_none() && others.len() >= MAX_SERVERS {
        return Err(Invalid::new("name", format!("This computer has {MAX_SERVERS} servers for this workspace already.")));
    }
    let command = input.command.trim();
    if command.is_empty() {
        return Err(Invalid::new("command", "Say which command starts the server."));
    }
    if command.chars().any(char::is_whitespace) && !Path::new(command).is_absolute() {
        return Err(Invalid::new("command", "Put only the program here, and its arguments below."));
    }
    if !resolve(command) {
        return Err(Invalid::new("command", format!("{command} isn't on this computer. Install it, or give its full path.")));
    }
    if input.args.len() > MAX_ARGS {
        return Err(Invalid::new("args", format!("Use at most {MAX_ARGS} arguments.")));
    }
    if input.args.iter().any(|arg| arg.len() > MAX_ARG || arg.contains('\0')) {
        return Err(Invalid::new("args", "One of the arguments is too long."));
    }
    if input.env.len() > MAX_ENV {
        return Err(Invalid::new("env", format!("Use at most {MAX_ENV} environment variables.")));
    }
    let mut seen: Vec<&str> = Vec::new();
    for (index, var) in input.env.iter().enumerate() {
        let field = format!("env.{index}");
        let var_name = var.name.trim();
        if !env_name_ok(var_name) {
            return Err(Invalid::new(field, "Names use letters, digits and _, and don't start with a digit."));
        }
        if seen.contains(&var_name) {
            return Err(Invalid::new(field, format!("{var_name} is set twice.")));
        }
        seen.push(var_name);
        match &var.value {
            Some(value) if value.len() > MAX_VALUE || value.contains('\0') => return Err(Invalid::new(field, format!("{var_name}'s value is too long."))),
            Some(_) => {}
            None if var.secret => {
                let kept = editing.is_some_and(|server| server.env.iter().any(|saved| saved.secret && saved.name == var_name));
                if !kept {
                    return Err(Invalid::new(field, format!("Give {var_name} a value.")));
                }
            }
            None => {}
        }
    }
    Ok(())
}

/// How the app asks the workspace whether local servers are allowed: the API, or a fake in tests.
#[async_trait::async_trait]
pub trait PolicySource: Send + Sync {
    /// `Some(allowLocal)`; `None` when the workspace's policy isn't there (`404`: allowed).
    async fn allow_local(&self, session: &str, workspace_id: &str) -> Result<Option<bool>, crate::api::ApiError>;
}

/// Tests: `allowLocal` as told (`None`: the route isn't there), or an error.
#[cfg(test)]
#[derive(Default)]
pub struct MemoryPolicy {
    pub answer: Mutex<Option<Option<bool>>>,
    failing: std::sync::atomic::AtomicBool,
}

#[cfg(test)]
impl MemoryPolicy {
    pub fn set(&self, allowed: Option<bool>) {
        *self.answer.lock().unwrap() = Some(allowed);
    }

    pub fn fail(&self, failing: bool) {
        self.failing.store(failing, std::sync::atomic::Ordering::SeqCst);
    }
}

#[cfg(test)]
#[async_trait::async_trait]
impl PolicySource for MemoryPolicy {
    async fn allow_local(&self, _session: &str, _workspace_id: &str) -> Result<Option<bool>, crate::api::ApiError> {
        if self.failing.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(crate::api::ApiError::Network("offline".into()));
        }
        Ok(self.answer.lock().unwrap().flatten())
    }
}

/// The servers on this computer, by account and workspace, and their secret values.
pub struct LocalServers {
    file: PathBuf,
    servers: Mutex<ServersFile>,
    secrets: Mutex<Arc<dyn SecretStore>>,
    /// Each workspace's `allowLocal`, as last read, and when.
    allowed: Mutex<HashMap<String, (bool, Instant)>>,
}

/// `<userId>.<workspaceId>`, as a drive's or folder's id.
pub fn place_id(user_id: &str, workspace_id: &str) -> String {
    format!("{user_id}.{workspace_id}")
}

fn new_id() -> String {
    let mut bytes = [0u8; 12];
    crate::random::fill(&mut bytes);
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("lm_{hex}")
}

impl LocalServers {
    /// Reads the file in `data_dir`; secrets in memory until `set_secrets` gives the keychain.
    pub fn new(data_dir: &Path) -> Self {
        let file = data_dir.join(FILE);
        let servers = std::fs::read(&file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Self { file, servers: Mutex::new(servers), secrets: Mutex::new(Arc::new(MemoryStore::default())), allowed: Mutex::new(HashMap::new()) }
    }

    /// The OS keychain's service for the servers' secret values.
    pub fn set_secrets(&self, secrets: Arc<dyn SecretStore>) {
        *self.secrets.lock().unwrap() = secrets;
    }

    fn secrets(&self) -> Arc<dyn SecretStore> {
        self.secrets.lock().unwrap().clone()
    }

    fn save(&self, file: &ServersFile) -> anyhow::Result<()> {
        crate::files::write_private(&self.file, &serde_json::to_vec_pretty(file)?)
    }

    pub fn list(&self, place: &str) -> Vec<LocalServer> {
        self.servers.lock().unwrap().places.get(place).cloned().unwrap_or_default()
    }

    pub fn get(&self, place: &str, id: &str) -> Option<LocalServer> {
        self.list(place).into_iter().find(|server| server.id == id)
    }

    /// A server's secret values, from the keychain.
    pub fn secret_values(&self, id: &str) -> anyhow::Result<BTreeMap<String, String>> {
        match self.secrets().get(id)? {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(BTreeMap::new()),
        }
    }

    fn put_secrets(&self, server: &LocalServer, values: &BTreeMap<String, String>) -> anyhow::Result<()> {
        let secrets = self.secrets();
        if values.is_empty() {
            return secrets.delete(&server.id);
        }
        secrets.set(&server.id, &format!("Otterflo: {}", server.name), &serde_json::to_string(values)?)
    }

    /// The secret values to keep for `input`: each given one, else the one saved under that name.
    fn secrets_for(&self, input: &ServerInput, saved_id: Option<&str>) -> anyhow::Result<BTreeMap<String, String>> {
        let saved = match saved_id {
            Some(id) => self.secret_values(id)?,
            None => BTreeMap::new(),
        };
        let mut out = BTreeMap::new();
        for var in input.env.iter().filter(|var| var.secret) {
            let name = var.name.trim().to_string();
            match &var.value {
                Some(value) => {
                    out.insert(name, value.clone());
                }
                None => {
                    if let Some(value) = saved.get(&name) {
                        out.insert(name, value.clone());
                    }
                }
            }
        }
        Ok(out)
    }

    fn record_of(input: &ServerInput, id: String, enabled: bool, created_at: String, now: &str) -> LocalServer {
        LocalServer {
            id,
            name: input.name.trim().to_string(),
            command: input.command.trim().to_string(),
            args: input.args.clone(),
            env: input
                .env
                .iter()
                .map(|var| EnvVar { name: var.name.trim().to_string(), value: if var.secret { None } else { Some(var.value.clone().unwrap_or_default()) }, secret: var.secret })
                .collect(),
            enabled,
            created_at,
            updated_at: now.to_string(),
        }
    }

    /// Adds a server, checked (`resolve`: whether a command runs here).
    pub fn add(&self, place: &str, input: &ServerInput, resolve: impl Fn(&str) -> bool) -> Result<LocalServer, AddError> {
        validate(input, &self.list(place), None, resolve).map_err(AddError::Invalid)?;
        let now = crate::claude_code::now_rfc3339();
        let server = Self::record_of(input, new_id(), input.enabled.unwrap_or(true), now.clone(), &now);
        let secrets = self.secrets_for(input, None).map_err(AddError::Failed)?;
        self.put_secrets(&server, &secrets).map_err(AddError::Failed)?;
        let mut file = self.servers.lock().unwrap();
        file.places.entry(place.to_string()).or_default().push(server.clone());
        self.save(&file).map_err(AddError::Failed)?;
        Ok(server)
    }

    /// Changes a server, checked; a secret without a value keeps the one saved.
    pub fn update(&self, place: &str, id: &str, input: &ServerInput, resolve: impl Fn(&str) -> bool) -> Result<LocalServer, AddError> {
        let others = self.list(place);
        let current = others.iter().find(|server| server.id == id).cloned().ok_or(AddError::NotFound)?;
        validate(input, &others, Some(&current), resolve).map_err(AddError::Invalid)?;
        let now = crate::claude_code::now_rfc3339();
        let server = Self::record_of(input, current.id.clone(), input.enabled.unwrap_or(current.enabled), current.created_at.clone(), &now);
        let secrets = self.secrets_for(input, Some(id)).map_err(AddError::Failed)?;
        self.put_secrets(&server, &secrets).map_err(AddError::Failed)?;
        let mut file = self.servers.lock().unwrap();
        if let Some(slot) = file.places.get_mut(place).and_then(|servers| servers.iter_mut().find(|server| server.id == id)) {
            *slot = server.clone();
        }
        self.save(&file).map_err(AddError::Failed)?;
        Ok(server)
    }

    /// Turns a server on or off, nothing else.
    pub fn set_enabled(&self, place: &str, id: &str, enabled: bool) -> Result<LocalServer, AddError> {
        let mut file = self.servers.lock().unwrap();
        let slot = file.places.get_mut(place).and_then(|servers| servers.iter_mut().find(|server| server.id == id)).ok_or(AddError::NotFound)?;
        slot.enabled = enabled;
        slot.updated_at = crate::claude_code::now_rfc3339();
        let server = slot.clone();
        self.save(&file).map_err(AddError::Failed)?;
        Ok(server)
    }

    /// Removes a server and its secret values. True when it was there.
    pub fn remove(&self, place: &str, id: &str) -> anyhow::Result<bool> {
        let mut file = self.servers.lock().unwrap();
        let Some(servers) = file.places.get_mut(place) else { return Ok(false) };
        let before = servers.len();
        servers.retain(|server| server.id != id);
        if servers.len() == before {
            return Ok(false);
        }
        if servers.is_empty() {
            file.places.remove(place);
        }
        self.save(&file)?;
        drop(file);
        if let Err(error) = self.secrets().delete(id) {
            tracing::warn!("local server {id}'s secrets: {error}");
        }
        Ok(true)
    }

    /// The entries the place's pointer files get: its enabled servers, while the workspace allows them.
    pub fn entries(&self, place: &str, workspace_id: &str) -> Vec<LocalEntry> {
        if !self.allowed_now(workspace_id) {
            return Vec::new();
        }
        self.list(place).into_iter().filter(|server| server.enabled).map(|server| LocalEntry { name: entry_name(&server.name), server_id: server.id }).collect()
    }

    /// Whether the workspace allows local servers, as last read (allowed until read).
    pub fn allowed_now(&self, workspace_id: &str) -> bool {
        self.allowed.lock().unwrap().get(workspace_id).map(|(allowed, _)| *allowed).unwrap_or(true)
    }

    /// Whether the workspace's answer is older than `POLICY_FOR` (or not read yet).
    pub fn policy_stale(&self, workspace_id: &str) -> bool {
        self.allowed.lock().unwrap().get(workspace_id).is_none_or(|(_, at)| at.elapsed() >= POLICY_FOR)
    }

    /// Keeps the workspace's answer; true when it changed what was known.
    pub fn set_allowed(&self, workspace_id: &str, allowed: bool) -> bool {
        let before = self.allowed.lock().unwrap().insert(workspace_id.to_string(), (allowed, Instant::now()));
        before.map(|(was, _)| was) != Some(allowed) && !(before.is_none() && allowed)
    }

    /// The page's view of one server.
    pub fn view(server: &LocalServer) -> ServerView {
        ServerView {
            id: server.id.clone(),
            name: server.name.clone(),
            entry: entry_name(&server.name),
            command: server.command.clone(),
            args: server.args.clone(),
            env: server.env.iter().map(|var| EnvView { name: var.name.clone(), value: if var.secret { None } else { var.value.clone() }, secret: var.secret }).collect(),
            enabled: server.enabled,
            created_at: server.created_at.clone(),
            updated_at: server.updated_at.clone(),
        }
    }

    /// How to start a server: the program found on `path_var`, its arguments, and its environment
    /// (secrets from the keychain, and the login shell's `PATH` unless the person set one).
    pub fn launch_of(&self, server: &LocalServer, path_var: &str, home: &Path, runs: impl Fn(&Path) -> bool) -> Result<otterflo_mcp::Launch, String> {
        let program = resolve_command(&server.command, Some(path_var), home, runs)
            .ok_or_else(|| format!("{} isn't on this computer any more. Install it, or change {}'s command in Plugins › On this computer.", server.command, server.name))?;
        let secrets = self.secret_values(&server.id).map_err(|error| format!("{}'s secret values couldn't be read from the keychain: {error}", server.name))?;
        let env = env_of(server, &secrets, path_var)?;
        Ok(otterflo_mcp::Launch { command: program.display().to_string(), args: server.args.clone(), env })
    }

    /// How to start an input not saved yet (the form's Test): its secrets as given, else as saved.
    pub fn launch_of_input(&self, input: &ServerInput, saved_id: Option<&str>, path_var: &str, home: &Path, runs: impl Fn(&Path) -> bool) -> Result<otterflo_mcp::Launch, Invalid> {
        let command = input.command.trim();
        let program = resolve_command(command, Some(path_var), home, runs)
            .ok_or_else(|| Invalid::new("command", format!("{command} isn't on this computer. Install it, or give its full path.")))?;
        let secrets = self.secrets_for(input, saved_id).map_err(|error| Invalid::new("env", format!("The secret values couldn't be read from the keychain: {error}")))?;
        let record = Self::record_of(input, saved_id.unwrap_or("test").to_string(), true, String::new(), "");
        let env = env_of(&record, &secrets, path_var).map_err(|message| Invalid::new("env", message))?;
        Ok(otterflo_mcp::Launch { command: program.display().to_string(), args: input.args.clone(), env })
    }
}

/// A server's environment: its plain values, its secrets, and `PATH` unless it sets one.
fn env_of(server: &LocalServer, secrets: &BTreeMap<String, String>, path_var: &str) -> Result<BTreeMap<String, String>, String> {
    let mut env = BTreeMap::new();
    env.insert("PATH".to_string(), path_var.to_string());
    for var in &server.env {
        let value = if var.secret {
            secrets.get(&var.name).cloned().ok_or_else(|| format!("{}'s {} isn't saved on this computer any more. Add it again in Plugins › On this computer.", server.name, var.name))?
        } else {
            var.value.clone().unwrap_or_default()
        };
        env.insert(var.name.clone(), value);
    }
    Ok(env)
}

/// Why an add or a change didn't happen.
#[derive(Debug)]
pub enum AddError {
    Invalid(Invalid),
    NotFound,
    Failed(anyhow::Error),
}

/// One local server's entry in a pointer file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalEntry {
    /// The entry's name: `entry_name` of the server's name.
    pub name: String,
    pub server_id: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(name: &str, command: &str) -> ServerInput {
        ServerInput { name: name.into(), command: command.into(), ..Default::default() }
    }

    fn secret(name: &str, value: Option<&str>) -> EnvInput {
        EnvInput { name: name.into(), value: value.map(str::to_string), secret: true }
    }

    fn plain(name: &str, value: &str) -> EnvInput {
        EnvInput { name: name.into(), value: Some(value.into()), secret: false }
    }

    fn runs(command: &str) -> bool {
        command == "npx" || command == "/opt/acme/bin/acme-mcp"
    }

    #[test]
    fn names_entries_for_agents() {
        assert_eq!(entry_name("Acme CRM"), "acme-crm");
        assert_eq!(entry_name("  GitHub (work) "), "github-work");
        assert_eq!(entry_name("Notes_v2!"), "notes-v2");
        assert_eq!(entry_name("—"), "");
        assert_eq!(entry_name(&"a".repeat(80)).len(), 40);
    }

    #[test]
    fn checks_names_commands_and_values() {
        let ok = ServerInput { args: vec!["-y".into(), "@acme/mcp".into()], env: vec![plain("ACME_REGION", "us"), secret("ACME_TOKEN", Some("sk-1"))], ..input("Acme CRM", "npx") };
        assert_eq!(validate(&ok, &[], None, runs), Ok(()));
        let field = |input: &ServerInput| validate(input, &[], None, runs).unwrap_err().field;
        assert_eq!(field(&input("", "npx")), "name");
        assert_eq!(field(&input(&"n".repeat(61), "npx")), "name");
        assert_eq!(field(&input("Otterflo", "npx")), "name");
        assert_eq!(field(&input("otterflo tools", "npx")), "name");
        assert_eq!(field(&input("!!!", "npx")), "name");
        assert_eq!(field(&input("Acme", "")), "command");
        assert_eq!(validate(&input("Acme", "acme-mcp"), &[], None, runs).unwrap_err().message, "acme-mcp isn't on this computer. Install it, or give its full path.");
        assert_eq!(field(&input("Acme", "npx -y acme")), "command");
        assert_eq!(validate(&input("Acme", "/opt/acme/bin/acme-mcp"), &[], None, runs), Ok(()));
        assert_eq!(field(&ServerInput { env: vec![plain("1BAD", "x")], ..input("Acme", "npx") }), "env.0");
        assert_eq!(field(&ServerInput { env: vec![plain("A", "x"), plain("A", "y")], ..input("Acme", "npx") }), "env.1");
        assert_eq!(field(&ServerInput { env: vec![secret("TOKEN", None)], ..input("Acme", "npx") }), "env.0");
        assert_eq!(field(&ServerInput { args: vec!["x".into(); 65], ..input("Acme", "npx") }), "args");
    }

    #[test]
    fn names_are_unique_per_workspace_and_an_edit_keeps_its_own() {
        let dir = tempfile::tempdir().unwrap();
        let servers = LocalServers::new(dir.path());
        let acme = servers.add("u1.w1", &input("Acme CRM", "npx"), runs).unwrap();
        let taken = servers.add("u1.w1", &input("acme crm", "npx"), runs).unwrap_err();
        assert!(matches!(taken, AddError::Invalid(Invalid { ref field, .. }) if field == "name"));
        // Same entry name, other spelling.
        assert!(matches!(servers.add("u1.w1", &input("Acme-CRM", "npx"), runs), Err(AddError::Invalid(_))));
        // Another workspace has its own.
        servers.add("u1.w2", &input("Acme CRM", "npx"), runs).unwrap();
        servers.update("u1.w1", &acme.id, &input("Acme CRM", "/opt/acme/bin/acme-mcp"), runs).unwrap();
        assert!(matches!(servers.update("u1.w1", "lm_gone", &input("X", "npx"), runs), Err(AddError::NotFound)));
    }

    #[test]
    fn keeps_secrets_out_of_its_file_and_in_the_keychain() {
        let dir = tempfile::tempdir().unwrap();
        let servers = LocalServers::new(dir.path());
        let keychain = Arc::new(MemoryStore::default());
        servers.set_secrets(keychain.clone());
        let with_secret = ServerInput { env: vec![plain("ACME_REGION", "us"), secret("ACME_TOKEN", Some("sk-very-secret"))], ..input("Acme CRM", "npx") };
        let server = servers.add("u1.w1", &with_secret, runs).unwrap();
        let file = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        assert!(!file.contains("sk-very-secret"), "{file}");
        assert!(file.contains("ACME_REGION") && file.contains("\"us\""));
        assert_eq!(keychain.get(&server.id).unwrap().unwrap(), r#"{"ACME_TOKEN":"sk-very-secret"}"#);
        let view = LocalServers::view(&server);
        assert_eq!(view.env[1], EnvView { name: "ACME_TOKEN".into(), value: None, secret: true });
        assert!(!serde_json::to_string(&view).unwrap().contains("sk-very-secret"));

        // An edit without the value keeps it; renaming the server keeps it too.
        let edit = ServerInput { env: vec![secret("ACME_TOKEN", None)], ..input("Acme", "npx") };
        servers.update("u1.w1", &server.id, &edit, runs).unwrap();
        assert_eq!(servers.secret_values(&server.id).unwrap()["ACME_TOKEN"], "sk-very-secret");
        // A secret made plain leaves the keychain.
        let plainly = ServerInput { env: vec![plain("ACME_TOKEN", "public")], ..input("Acme", "npx") };
        servers.update("u1.w1", &server.id, &plainly, runs).unwrap();
        assert_eq!(keychain.get(&server.id).unwrap(), None);

        // Read again from its file.
        let again = LocalServers::new(dir.path());
        assert_eq!(again.list("u1.w1")[0].name, "Acme");
        assert!(again.remove("u1.w1", &server.id).unwrap());
        assert!(!again.remove("u1.w1", &server.id).unwrap());
        assert!(again.list("u1.w1").is_empty());
    }

    #[test]
    fn deleting_a_server_deletes_its_secrets() {
        let dir = tempfile::tempdir().unwrap();
        let servers = LocalServers::new(dir.path());
        let keychain = Arc::new(MemoryStore::default());
        servers.set_secrets(keychain.clone());
        let server = servers.add("u1.w1", &ServerInput { env: vec![secret("T", Some("x"))], ..input("Acme", "npx") }, runs).unwrap();
        assert!(keychain.get(&server.id).unwrap().is_some());
        servers.remove("u1.w1", &server.id).unwrap();
        assert_eq!(keychain.get(&server.id).unwrap(), None);
    }

    #[test]
    fn only_enabled_servers_of_an_allowing_workspace_get_entries() {
        let dir = tempfile::tempdir().unwrap();
        let servers = LocalServers::new(dir.path());
        let acme = servers.add("u1.w1", &input("Acme CRM", "npx"), runs).unwrap();
        let notes = servers.add("u1.w1", &input("Notes", "npx"), runs).unwrap();
        servers.set_enabled("u1.w1", &notes.id, false).unwrap();
        assert_eq!(servers.entries("u1.w1", "w1"), [LocalEntry { name: "acme-crm".into(), server_id: acme.id.clone() }]);
        // Read once as allowed: nothing changed.
        assert!(!servers.set_allowed("w1", true));
        assert!(servers.set_allowed("w1", false));
        assert!(servers.entries("u1.w1", "w1").is_empty());
        assert!(!servers.policy_stale("w1"));
        assert!(servers.policy_stale("w2"));
        assert!(servers.set_allowed("w1", true));
        assert_eq!(servers.entries("u1.w1", "w1").len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn starts_with_the_secrets_and_the_shells_path() {
        let dir = tempfile::tempdir().unwrap();
        let servers = LocalServers::new(dir.path());
        let bin = dir.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let program = bin.join("acme-mcp");
        std::fs::write(&program, "#!/bin/sh\n").unwrap();
        crate::platform::set_mode(&program, 0o755).unwrap();
        let path_var = format!("{}:/usr/bin:/bin", bin.display());
        let real = |path: &Path| crate::platform::is_executable(path);
        let saved = servers
            .add("u1.w1", &ServerInput { args: vec!["--stdio".into()], env: vec![plain("REGION", "us"), secret("TOKEN", Some("sk-1"))], ..input("Acme", "acme-mcp") }, |command| {
                resolve_command(command, Some(&path_var), dir.path(), real).is_some()
            })
            .unwrap();
        let launch = servers.launch_of(&saved, &path_var, dir.path(), real).unwrap();
        assert_eq!(launch.command, program.display().to_string());
        assert_eq!(launch.args, ["--stdio"]);
        assert_eq!(launch.env["TOKEN"], "sk-1");
        assert_eq!(launch.env["REGION"], "us");
        assert_eq!(launch.env["PATH"], path_var);
        // Its own PATH wins.
        let own = ServerInput { env: vec![plain("PATH", "/opt/bin")], ..input("Acme", "acme-mcp") };
        assert_eq!(servers.launch_of_input(&own, None, &path_var, dir.path(), real).unwrap().env["PATH"], "/opt/bin");
        // A secret gone from the keychain says so.
        servers.set_secrets(Arc::new(MemoryStore::default()));
        assert!(servers.launch_of(&saved, &path_var, dir.path(), real).unwrap_err().contains("TOKEN isn't saved"));
        // A program gone says so.
        std::fs::remove_file(&program).unwrap();
        assert!(servers.launch_of(&saved, &path_var, dir.path(), real).unwrap_err().starts_with("acme-mcp isn't on this computer"));
        // `~/…` is the home folder.
        assert_eq!(expand_home("~/bin/x", Path::new("/Users/alex")), PathBuf::from("/Users/alex/bin/x"));
        assert!(resolve_command("./acme", Some(&path_var), dir.path(), real).is_none());
    }
}
