//! Everything the bridge, the menu bar extra and the deep link act on: accounts, drives,
//! workspace folders, Claude Code and sync. Locks are never held across an `.await`.

mod agent_actions;
mod local_server_actions;
pub use local_server_actions::server_input;
pub mod folder_actions;
mod mac_runs_host;
mod private_file_actions;

pub use folder_actions::{FolderPlanView, FolderStatusView};

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tokio::sync::oneshot;

use crate::accounts::keychain::SecretStore;
use crate::accounts::sign_in::{self, Pending};
use crate::accounts::store::{self, Account, AccountList, Workspace};
use crate::api::{Api, ApiError};
use crate::claude_code::detect::{self, Installed};
use crate::claude_code::edits::{self, Log};
use crate::claude_code::open::OpenApp;
use crate::claude_code::{self, hooks};
use crate::config::Config;
use crate::drive_host::{self, DomainSpec, DomainState, DriveHost, SyncState};
use crate::drives::repos::DriveRepos;
use crate::folders::{Folders, RowView};
use crate::hook_protocol;

/// What changed, for the pages to read again (`otterflo-desktop` events, src/bridge.js).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "what", rename_all = "kebab-case")]
pub enum Change {
    Accounts { active: Option<String> },
    Drives,
    ClaudeCode,
    Sync,
    /// D19's card: Run my tasks on this Mac turned on or off, went online or offline, a run
    /// started or ended (`mac-runs`).
    MacRuns,
    /// A repo's private files: one added or taken out, or what may use it (`private-files`).
    PrivateFiles,
    /// The Agents card: a switch, a sign-in, a generated file put back or moved aside (`agents`).
    Agents,
    /// Show a page in the workbench window: `this-mac`, `drives`, `claude-code`, `conflict`.
    Navigate { page: String },
    /// Where updates are moved on: checking, a download, ready to install (`updates`, src/updates.rs).
    Updates,
    /// The person clicked the notification a page showed with `notify` (`notification`, with its
    /// id, src/notifications.rs): the page opens what it is about.
    Notification { id: String },
}

/// An error for the person, as the bridge rejects with it.
#[derive(Debug, Clone, Serialize)]
pub struct BridgeError {
    pub code: &'static str,
    pub message: String,
    /// The form's field an `invalid` is about (`name`, `command`, `env.0`), when there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
}

impl BridgeError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), field: None }
    }

    /// An `invalid` about one of the form's fields.
    pub fn invalid_field(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self { code: "invalid", message: message.into(), field: Some(field.into()) }
    }
}

impl From<anyhow::Error> for BridgeError {
    fn from(error: anyhow::Error) -> Self {
        if let Some(merge) = error.downcast_ref::<hooks::MergeError>() {
            return Self::new("claude_settings", merge.to_string());
        }
        Self::new("failed", error.to_string())
    }
}

impl From<ApiError> for BridgeError {
    fn from(error: ApiError) -> Self {
        match error {
            ApiError::Unauthorized => Self::new("signed_out", "This account is signed out. Sign in again."),
            ApiError::InvalidGrant => Self::new("invalid_grant", error.to_string()),
            ApiError::Network(_) => Self::new("network", error.to_string()),
            ApiError::Status { message, .. } => Self::new("failed", message),
        }
    }
}

pub type BridgeResult<T> = Result<T, BridgeError>;

/// How a sign-in in the browser ended: the account, or none when it was canceled or replaced.
pub type SignInResult = BridgeResult<Option<AccountView>>;

// Views: what the bridge returns (contracts/desktop.md, "The bridge") ---------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountView {
    pub user_id: String,
    pub name: String,
    pub email: String,
    pub image: Option<String>,
    pub active: bool,
    pub needs_sign_in: bool,
    pub workspaces: Vec<Workspace>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionView {
    pub server: String,
    pub connected_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveView {
    /// `<userId>.<workspaceId>`.
    pub id: String,
    pub user_id: String,
    pub email: String,
    pub workspace: Workspace,
    /// The name in Finder.
    pub name: String,
    /// On this Mac, as a drive or a workspace folder.
    pub on: bool,
    /// `drive` or `folder`, when on (contracts/desktop.md, "Two modes, one per workspace").
    pub mode: Option<&'static str>,
    /// `/Users/alex/Otterflo/Acme Software` (or the workspace folder), when on.
    pub path: Option<String>,
    /// `~/Otterflo/Acme Software`, when on.
    pub display_path: Option<String>,
    pub keep_on_this_mac: bool,
    pub kept: Vec<String>,
    pub on_this_mac: Option<u64>,
    pub total: Option<u64>,
    pub claude_code: Option<ConnectionView>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeCodeView {
    pub installed: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    /// Our hook is in Claude Code's settings.
    pub labels_edits: bool,
    pub open_with: OpenApp,
    /// Drive ids connected to Claude Code.
    pub connected: Vec<String>,
    /// This Mac's name: keys are "Claude Code on <device>" (D13, D14, D16).
    pub device: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictView {
    /// Inside the drive: `/Sales/pricing-faq.md`.
    pub path: String,
    /// This Mac's version, saved beside it: `/Sales/pricing-faq (Alex's Mac).md`.
    pub copy: String,
    pub at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveSyncView {
    pub drive_id: String,
    pub state: SyncState,
    pub pending: u32,
    pub conflicts: Vec<ConflictView>,
    pub space_used: Option<u64>,
    /// Today's edits by Claude Code on this Mac (D14).
    pub claude_code_edits: Vec<edits::FileEdits>,
    /// A drive's repos, as D18b's repo rows (contracts/desktop.md, "Repo folders on a drive").
    /// Left out for a workspace folder, whose repos are `folderStatus()`'s.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repos: Option<Vec<RowView>>,
    /// Runs' worktrees of its repos that hold uncommitted work, kept until it is committed
    /// ("1 worktree with changes": contracts/github.md, "On a Mac", "Cleanup").
    #[serde(skip_serializing_if = "is_zero")]
    pub worktrees_with_changes: u32,
}

fn is_zero(count: &u32) -> bool {
    *count == 0
}

// The state ----------------------------------------------------------------------------------

type Notifier = Arc<dyn Fn(&Change) + Send + Sync>;

pub struct AppState {
    pub config: Config,
    api: Api,
    secrets: Arc<dyn SecretStore>,
    drives: Arc<dyn DriveHost>,
    /// Workspace folders (src/folders).
    folders: Arc<Folders>,
    /// Each drive's repos: cloned outside the drive, linked in (src/drives/repos.rs).
    drive_repos: Arc<DriveRepos>,
    accounts_file: PathBuf,
    accounts: Mutex<AccountList>,
    refreshed: Mutex<Option<Instant>>,
    sign_in: Mutex<Option<Pending>>,
    waiters: Mutex<Vec<oneshot::Sender<SignInResult>>>,
    claude_file: PathBuf,
    claude: Mutex<claude_code::Store>,
    installed: Mutex<Option<Installed>>,
    edits_file: PathBuf,
    labels_file: PathBuf,
    edits: Mutex<Log>,
    /// Drive id and folder, for the hook's edits (both the `~/Otterflo` path and its target).
    roots: Mutex<Vec<(String, PathBuf)>>,
    notifier: Mutex<Option<Notifier>>,
}

/// The `otterflo-hook` helper inside the installed app (`Contents/Helpers/otterflo-hook` on a
/// Mac, beside the app elsewhere: `platform::helpers`), or, running from a build folder, beside
/// the app's binary (`cargo build --workspace`).
pub fn helper_path() -> anyhow::Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let folder = exe.parent().ok_or_else(|| anyhow::anyhow!("the app has no folder"))?;
    let candidates = [crate::platform::helpers::path(crate::platform::helpers::HOOK), folder.join(crate::platform::helpers::file_name(crate::platform::helpers::HOOK))];
    let found = candidates
        .iter()
        .find(|path| path.is_file())
        .ok_or_else(|| anyhow::anyhow!("The hook helper isn't in this build of Otterflo."))?;
    let real = crate::platform::canonical(found)?;
    #[cfg(windows)]
    let real = crate::platform::windows::plain(&real);
    Ok(real)
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl AppState {
    pub fn new(config: Config, secrets: Arc<dyn SecretStore>, drives: Arc<dyn DriveHost>) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&config.data_dir)?;
        let api = Api::new(config.api_url.clone(), &config.user_agent())?;
        let accounts_file = store::file_for(&config.data_dir, &config.api_url);
        let claude_file = config.data_dir.join("claude-code.json");
        let edits_file = config.data_dir.join("claude-code-edits.json");
        // The sync engine runs in the sandboxed drive extension: it reads the labels from the App
        // Group container, which exists only in a signed build.
        let labels_file = match &config.app_group {
            Some(group) => config.home.join("Library/Group Containers").join(group),
            None => config.data_dir.clone(),
        }
        .join("agent-edits.json");
        let agent_files = crate::agent_files::AgentFiles::new(&config.api_url, &config.user_agent(), &config.device_name, &config.home, &config.data_dir, secrets.clone())?;
        // A drive's extension lists its generated files and repo folders again when they change.
        let signals = drives.clone();
        agent_files.set_drive_signal(move |id| {
            let (drives, id) = (signals.clone(), id.to_string());
            tokio::spawn(async move {
                if let Err(error) = drives.signal_working_set(&id).await {
                    tracing::debug!("drive {id}: {error}");
                }
            });
        });
        let folders = Arc::new(Folders::new(&config.data_dir, &config.home, api.clone(), config.api_url.as_str(), &config.device_name, secrets.clone(), agent_files));
        let drive_repos = Arc::new(DriveRepos::new(folders.shared().clone(), &config.home, folders.paused()));
        Ok(Self {
            folders,
            drive_repos,
            accounts: Mutex::new(store::load(&accounts_file)),
            claude: Mutex::new(claude_code::Store::load(&claude_file)),
            edits: Mutex::new(Log::load(&edits_file)),
            api,
            secrets,
            drives,
            accounts_file,
            refreshed: Mutex::new(None),
            sign_in: Mutex::new(None),
            waiters: Mutex::new(Vec::new()),
            claude_file,
            installed: Mutex::new(None),
            edits_file,
            labels_file,
            roots: Mutex::new(Vec::new()),
            notifier: Mutex::new(None),
            config,
        })
    }

    pub fn set_notifier(&self, notifier: impl Fn(&Change) + Send + Sync + 'static) {
        let notifier: Notifier = Arc::new(notifier);
        let folders = notifier.clone();
        self.folders.set_notifier(move || folders(&Change::Sync));
        let agents = notifier.clone();
        self.folders.shared().agent_files.set_notifier(move || agents(&Change::Agents));
        *self.notifier.lock().unwrap() = Some(notifier);
    }

    pub fn notify(&self, change: Change) {
        let notifier = self.notifier.lock().unwrap().clone();
        if let Some(notifier) = notifier {
            notifier(&change);
        }
    }

    pub fn folders(&self) -> &Arc<Folders> {
        &self.folders
    }

    fn save_accounts(&self, list: &AccountList) -> anyhow::Result<()> {
        store::save(&self.accounts_file, list)
    }

    fn token(&self, user_id: &str) -> BridgeResult<String> {
        self.secrets
            .get(user_id)
            .map_err(BridgeError::from)?
            .ok_or_else(|| BridgeError::new("signed_out", "This account is signed out. Sign in again."))
    }

    // Accounts ---------------------------------------------------------------------------------

    pub fn has_accounts(&self) -> bool {
        !self.accounts.lock().unwrap().accounts.is_empty()
    }

    pub fn accounts(&self) -> Vec<AccountView> {
        let list = self.accounts.lock().unwrap();
        let active = list.active().map(|account| account.user_id.clone());
        list.accounts
            .iter()
            .map(|account| AccountView {
                user_id: account.user_id.clone(),
                name: account.name.clone(),
                email: account.email.clone(),
                image: account.image.clone(),
                active: Some(&account.user_id) == active.as_ref(),
                needs_sign_in: account.needs_sign_in,
                workspaces: account.workspaces.clone(),
            })
            .collect()
    }

    pub fn active_account(&self) -> Option<AccountView> {
        self.accounts().into_iter().find(|account| account.active)
    }

    pub fn switch_account(&self, user_id: &str) -> BridgeResult<()> {
        let mut list = self.accounts.lock().unwrap();
        if !list.switch(user_id) {
            return Err(BridgeError::new("not_found", "That account isn't signed in on this computer."));
        }
        self.save_accounts(&list)?;
        drop(list);
        self.notify(Change::Accounts { active: Some(user_id.to_string()) });
        Ok(())
    }

    /// `Authorization: Bearer <token>` for the active account, or none when no one is signed in.
    pub fn auth_header(&self) -> BridgeResult<Option<String>> {
        let Some(active) = self.accounts.lock().unwrap().active().map(|account| account.user_id.clone()) else {
            return Ok(None);
        };
        Ok(self.secrets.get(&active)?.map(|token| format!("Bearer {token}")))
    }

    /// Starts a sign-in: the browser page to open. Any sign-in still waiting is replaced.
    pub fn start_sign_in(&self) -> (url::Url, oneshot::Receiver<SignInResult>) {
        let pending = Pending::new(crate::random::fill);
        let url = sign_in::browser_url(&self.config.web_url, &pending, &self.config.device_name);
        *self.sign_in.lock().unwrap() = Some(pending);
        let (send, receive) = oneshot::channel();
        // Earlier callers stop waiting: only the newest browser page can finish.
        for waiter in self.waiters.lock().unwrap().drain(..) {
            let _ = waiter.send(Err(BridgeError::new("replaced", "A newer sign-in started.")));
        }
        self.waiters.lock().unwrap().push(send);
        (url, receive)
    }

    fn resolve_waiters(&self, result: SignInResult) {
        for waiter in self.waiters.lock().unwrap().drain(..) {
            let _ = waiter.send(result.clone());
        }
    }

    /// The browser page said Cancel (`error=access_denied`): the sign-in waiting with that
    /// `state` ends quietly, as `null`, which isn't an error.
    pub fn sign_in_canceled(&self, state: &str) {
        let mut pending = self.sign_in.lock().unwrap();
        if pending.as_ref().is_some_and(|p| sign_in::state_matches(&p.state, state)) {
            *pending = None;
            drop(pending);
            self.resolve_waiters(Ok(None));
        }
    }

    /// The browser came back with a code: trade it for this Mac's session token.
    pub async fn finish_sign_in(&self, code: &str, state: &str) -> BridgeResult<AccountView> {
        let verifier = {
            let mut pending = self.sign_in.lock().unwrap();
            match pending.as_ref() {
                Some(p) if sign_in::state_matches(&p.state, state) && !p.expired() => pending.take().map(|p| p.verifier),
                _ => None,
            }
        };
        let Some(verifier) = verifier else {
            return Err(BridgeError::new("invalid_state", "That sign-in link isn't from this computer's latest sign-in. Try again."));
        };
        let result = self.add_signed_in(code, &verifier).await;
        self.resolve_waiters(result.clone().map(Some));
        result
    }

    async fn add_signed_in(&self, code: &str, verifier: &str) -> BridgeResult<AccountView> {
        let granted = self.api.desktop_token(code, verifier).await?;
        let me = self.api.me(&granted.token).await?;
        let label = format!("Otterflo: {}", granted.user.email);
        self.secrets.set(&granted.user.id, &label, &granted.token)?;
        let account = Account {
            user_id: granted.user.id.clone(),
            name: if me.user.name.is_empty() { granted.user.name.clone() } else { me.user.name.clone() },
            email: granted.user.email.clone(),
            image: me.user.image.clone(),
            expires_at: granted.expires_at.clone(),
            workspaces: me.workspaces,
            needs_sign_in: false,
        };
        {
            let mut list = self.accounts.lock().unwrap();
            list.upsert(account);
            self.save_accounts(&list)?;
        }
        *self.refreshed.lock().unwrap() = Some(Instant::now());
        // Names in Finder can change when another account shares a workspace name.
        self.rename_drives().await;
        self.notify(Change::Accounts { active: Some(granted.user.id.clone()) });
        self.notify(Change::Drives);
        Ok(self.accounts().into_iter().find(|view| view.user_id == granted.user.id).expect("just added"))
    }

    /// Reads every account's workspaces again (`GET /v1/me`), at most every 30 seconds unless forced.
    pub async fn refresh_accounts(&self, force: bool) {
        {
            let mut refreshed = self.refreshed.lock().unwrap();
            if !force && refreshed.is_some_and(|at| at.elapsed() < Duration::from_secs(30)) {
                return;
            }
            *refreshed = Some(Instant::now());
        }
        let ids: Vec<String> = self.accounts.lock().unwrap().accounts.iter().map(|a| a.user_id.clone()).collect();
        let mut changed = false;
        for id in ids {
            let Ok(Some(token)) = self.secrets.get(&id) else { continue };
            let result = self.api.me(&token).await;
            let mut list = self.accounts.lock().unwrap();
            let Some(account) = list.get_mut(&id) else { continue };
            let before = account.clone();
            match result {
                Ok(me) => {
                    account.workspaces = me.workspaces;
                    if !me.user.name.is_empty() {
                        account.name = me.user.name;
                    }
                    account.image = me.user.image;
                    account.needs_sign_in = false;
                }
                Err(ApiError::Unauthorized) => account.needs_sign_in = true,
                Err(_) => {}
            }
            changed |= *account != before;
        }
        if changed {
            let list = self.accounts.lock().unwrap().clone();
            let _ = self.save_accounts(&list);
            self.rename_drives().await;
            self.notify(Change::Accounts { active: None });
            self.notify(Change::Drives);
        }
    }

    /// Signs one account out of this Mac: its Claude Code connections, its drives, its session
    /// and its Keychain item. Other accounts stay signed in.
    pub async fn sign_out(&self, user_id: &str) -> BridgeResult<()> {
        if self.accounts.lock().unwrap().get(user_id).is_none() {
            return Ok(());
        }
        let connections = self.claude.lock().unwrap().of_user(user_id);
        for connection in connections {
            // Best effort: the key may already be gone, or the session ended.
            let _ = self.disconnect(&connection.workspace_id, Some(user_id)).await;
        }
        let ids: Vec<String> = self
            .drives
            .domains()
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|domain| domain.id)
            .filter(|id| id.starts_with(&format!("{user_id}.")))
            .collect();
        for id in ids {
            self.drive_repos.remove(&id);
            self.drives.remove_domain(&id).await?;
        }
        // Its workspace folders stop; their files stay on this Mac.
        self.folders.remove_user(user_id);
        if let Ok(Some(token)) = self.secrets.get(user_id) {
            // The session ends on the server too; offline, it simply expires.
            let _ = self.api.sign_out(&token).await;
        }
        self.secrets.delete(user_id)?;
        let active = {
            let mut list = self.accounts.lock().unwrap();
            list.remove(user_id);
            self.save_accounts(&list)?;
            list.active().map(|account| account.user_id.clone())
        };
        self.rename_drives().await;
        self.write_roots().await;
        self.notify(Change::Accounts { active });
        self.notify(Change::Drives);
        self.notify(Change::ClaudeCode);
        Ok(())
    }

    // Drives -----------------------------------------------------------------------------------

    fn specs(&self) -> Vec<DomainSpec> {
        let list = self.accounts.lock().unwrap();
        let names = drive_host::display_names(&list.accounts);
        list.accounts
            .iter()
            .flat_map(|account| {
                let names = &names;
                account.workspaces.iter().map(move |workspace| {
                    let id = drive_host::domain_id(&account.user_id, &workspace.id);
                    DomainSpec {
                        display_name: names.get(&id).cloned().unwrap_or_else(|| workspace.name.clone()),
                        id,
                        user_id: account.user_id.clone(),
                        workspace_id: workspace.id.clone(),
                    }
                })
            })
            .collect()
    }

    /// Re-registers the drives so their names follow the accounts' workspaces.
    async fn rename_drives(&self) {
        let domains = self.drives.domains().await.unwrap_or_default();
        for spec in self.specs() {
            if domains.iter().any(|domain| domain.id == spec.id) {
                let _ = self.drives.add_domain(&spec).await;
            }
        }
        // A drive's link may have a new name: its clones follow.
        if let Ok(domains) = self.drives.domains().await {
            self.drive_repos.sync(&domains);
        }
    }

    pub async fn drives(&self) -> BridgeResult<Vec<DriveView>> {
        let domains = self.drives.domains().await?;
        let folders = self.folders.records();
        let connections = self.claude.lock().unwrap().connections.clone();
        let list = self.accounts.lock().unwrap().clone();
        let names = drive_host::display_names(&list.accounts);
        let mut views = Vec::new();
        for account in &list.accounts {
            for workspace in &account.workspaces {
                let id = drive_host::domain_id(&account.user_id, &workspace.id);
                let domain = domains.iter().find(|domain| domain.id == id);
                let folder = folders.iter().find(|folder| folder.id == id).filter(|_| domain.is_none());
                let path = domain.map(|d| d.path.clone()).or_else(|| folder.map(|f| f.path.clone()));
                let folder_bytes = match (folder, self.folders.running(&id)) {
                    (Some(_), Some(running)) => running.space_used().await,
                    _ => None,
                };
                views.push(DriveView {
                    name: names.get(&id).cloned().unwrap_or_else(|| workspace.name.clone()),
                    user_id: account.user_id.clone(),
                    email: account.email.clone(),
                    workspace: workspace.clone(),
                    on: path.is_some(),
                    mode: if domain.is_some() { Some("drive") } else { folder.map(|_| "folder") },
                    display_path: path.as_ref().map(|p| self.config.tilde(p)),
                    path: path.map(|p| p.display().to_string()),
                    keep_on_this_mac: domain.is_some_and(|d| d.keep_on_this_mac),
                    kept: domain.map(|d| d.kept.iter().map(|p| p.display().to_string()).collect()).unwrap_or_default(),
                    on_this_mac: domain.and_then(|d| d.on_this_mac).or(folder_bytes),
                    total: domain.and_then(|d| d.total),
                    // Claude Code's switch (contracts/agents-anywhere.md), else a key-based connection not upgraded yet.
                    claude_code: self
                        .folders
                        .shared()
                        .agent_files
                        .claude_code_since(&id)
                        .map(|since| ConnectionView { server: "otterflo".into(), connected_at: since })
                        .or_else(|| connections.get(&id).map(|c| ConnectionView { server: c.server.clone(), connected_at: c.connected_at.clone() })),
                    id,
                });
            }
        }
        Ok(views)
    }

    fn spec_for(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<DomainSpec> {
        let owner = self
            .accounts
            .lock()
            .unwrap()
            .owner_of(workspace_id, user_id)
            .map(|account| account.user_id.clone())
            .ok_or_else(|| BridgeError::new("not_found", "No signed-in account has that workspace."))?;
        let id = drive_host::domain_id(&owner, workspace_id);
        self.specs().into_iter().find(|spec| spec.id == id).ok_or_else(|| BridgeError::new("not_found", "No such workspace."))
    }

    async fn domain(&self, id: &str) -> BridgeResult<Option<DomainState>> {
        Ok(self.drives.domains().await?.into_iter().find(|domain| domain.id == id))
    }

    pub async fn set_drive(&self, workspace_id: &str, on: bool, user_id: Option<&str>) -> BridgeResult<()> {
        let spec = self.spec_for(workspace_id, user_id)?;
        if on && !crate::platform::OS.drives() {
            return Err(BridgeError::new("not_a_drive", "Drives are for the Mac. Use a workspace folder on this computer."));
        }
        if on {
            if let Some(folder) = self.folder_root(&spec.id) {
                return Err(BridgeError::new(
                    "mode_taken",
                    format!("{} is a workspace folder on this computer ({}). Stop the folder to use a drive.", spec.display_name, self.config.tilde(&folder)),
                ));
            }
            self.drives.add_domain(&spec).await?;
        } else {
            if self.claude.lock().unwrap().connections.contains_key(&spec.id) {
                self.disconnect(workspace_id, Some(&spec.user_id)).await?;
            }
            // Its repos' links go first; their clones stay.
            self.drive_repos.remove(&spec.id);
            self.drives.remove_domain(&spec.id).await?;
        }
        self.write_roots().await;
        self.notify(Change::Drives);
        self.notify(Change::Sync);
        Ok(())
    }

    /// The drive a path is in, so the web can only point the app at drives' folders.
    async fn drive_of(&self, path: &Path) -> BridgeResult<DomainState> {
        let path = hook_protocol::normalize(path);
        self.drives
            .domains()
            .await?
            .into_iter()
            .find(|domain| path.starts_with(&domain.path))
            .ok_or_else(|| BridgeError::new("not_a_drive", "That isn't in an Otterflo drive."))
    }

    pub async fn keep_on_this_mac(&self, path: &str, on: bool) -> BridgeResult<()> {
        let path = PathBuf::from(path);
        self.drive_of(&path).await?;
        self.drives.keep_on_this_mac(&hook_protocol::normalize(&path), on).await?;
        self.notify(Change::Drives);
        Ok(())
    }

    /// The drive or workspace folder a path is in: its id and root.
    async fn place_of(&self, path: &Path) -> BridgeResult<(String, PathBuf)> {
        let path = hook_protocol::normalize(path);
        if let Ok(domain) = self.drive_of(&path).await {
            return Ok((domain.id, domain.path));
        }
        // A drive's clones, outside the drive (Show in Finder on a drive's repo).
        if let Some(found) = self.drive_repos.clones_holding(&path) {
            return Ok(found);
        }
        self.folders
            .records()
            .into_iter()
            .find(|record| path.starts_with(&record.path))
            .map(|record| (record.id, record.path))
            .ok_or_else(|| BridgeError::new("not_a_drive", "That isn't in an Otterflo drive or workspace folder."))
    }

    /// Where a workspace is on this Mac: its drive's folder, else its workspace folder.
    async fn place(&self, id: &str) -> BridgeResult<Option<PathBuf>> {
        if let Some(domain) = self.domain(id).await? {
            return Ok(Some(domain.path));
        }
        Ok(self.folder_root(id))
    }

    pub async fn reveal_in_finder(&self, path: &str) -> BridgeResult<()> {
        let path = hook_protocol::normalize(Path::new(path));
        self.place_of(&path).await?;
        self.drives.reveal_in_finder(&path).await?;
        Ok(())
    }

    /// `syncStatus()`. `refresh` names a drive whose repos are read and checked now (its page
    /// opened).
    pub async fn sync_status(&self, refresh: Option<&str>) -> BridgeResult<Vec<DriveSyncView>> {
        let domains = self.drives.domains().await?;
        if let Some(keeper) = refresh.and_then(|id| self.drive_repos.keeper(id)) {
            keeper.refresh();
        }
        let no_git = self.folders.shared().git().await.is_none();
        let statuses = self.drives.sync_status().await?;
        let since = now_secs() - now_secs() % 86_400;
        let edits = self.edits.lock().unwrap().clone();
        let worktrees = crate::mac_runs::repos::WorktreeStore::load(&self.config.data_dir.join(crate::mac_runs::repos::WORKTREES_FILE));
        let mut folders = Vec::new();
        for record in self.folders.records().into_iter().filter(|record| !domains.iter().any(|domain| domain.id == record.id)) {
            let (state, pending) = self.folders.sync_state(&record.id);
            let running = self.folders.running(&record.id);
            let space_used = match &running {
                Some(folder) => folder.space_used().await,
                None => None,
            };
            folders.push(DriveSyncView {
                repos: None,
                worktrees_with_changes: worktrees.with_changes(&record.id),
                claude_code_edits: edits.files(&record.id, since),
                space_used,
                conflicts: running.map(|folder| folder_actions::conflict_views(&folder.conflicts())).unwrap_or_default(),
                drive_id: record.id,
                state,
                pending,
            });
        }
        Ok(statuses
            .into_iter()
            .map(|status| {
                let domain = domains.iter().find(|d| d.id == status.id);
                let relative = |path: &Path| match domain.and_then(|d| path.strip_prefix(&d.path).ok()) {
                    Some(inside) => format!("/{}", inside.display()),
                    None => path.display().to_string(),
                };
                DriveSyncView {
                    repos: Some(self.drive_repo_rows(&status.id, no_git)),
                    worktrees_with_changes: worktrees.with_changes(&status.id),
                    claude_code_edits: edits.files(&status.id, since),
                    space_used: domain.and_then(|d| d.on_this_mac),
                    conflicts: status
                        .conflicts
                        .iter()
                        .map(|c| ConflictView { path: relative(&c.path), copy: relative(&c.copy), at: c.at.clone() })
                        .collect(),
                    drive_id: status.id,
                    state: status.state,
                    pending: status.pending,
                }
            })
            .chain(folders)
            .collect())
    }

    /// A drive's repos as D18b's repo rows; without git, those still to clone say so.
    fn drive_repo_rows(&self, id: &str, no_git: bool) -> Vec<RowView> {
        let mut rows = self.drive_repos.keeper(id).map(|keeper| keeper.rows()).unwrap_or_default();
        if no_git {
            for row in rows.iter_mut().filter(|row| row.is_copying()) {
                row.state = "failed".into();
                row.message = Some(crate::folders::git::missing_message().into());
            }
        }
        rows
    }

    pub async fn pause_sync(&self, on: bool) -> BridgeResult<()> {
        self.drives.pause_sync(on).await?;
        // A drive's repos pause with it.
        self.drive_repos.pause(on);
        let names = |record: &crate::folders::FolderRecord| {
            self.accounts
                .lock()
                .unwrap()
                .get(&record.user_id)
                .and_then(|account| account.workspaces.iter().find(|ws| ws.id == record.workspace_id).map(|ws| ws.name.clone()))
                .unwrap_or_default()
        };
        self.folders.pause(on, &names)?;
        if !on {
            // Folders paused since the start are kept again: their agents' switches on by default.
            self.connect_by_default();
        }
        self.notify(Change::Sync);
        Ok(())
    }

    /// The drives' folders for the hook helper: each `~/Otterflo` path and where it points.
    pub async fn write_roots(&self) {
        let domains = match self.drives.domains().await {
            Ok(domains) => {
                // Each drive's repos are kept while it is on this Mac (src/drives/repos.rs).
                self.drive_repos.sync(&domains);
                domains
            }
            Err(_) => Vec::new(),
        };
        // The drives' generated files are kept with the folders' (src/agent_files).
        self.folders.shared().agent_files.sync_drives(self.drive_places(&domains));
        let places = domains
            .into_iter()
            .map(|domain| (domain.id, domain.path))
            .chain(self.folders.records().into_iter().map(|record| (record.id, record.path)));
        let mut roots = Vec::new();
        for (id, path) in places {
            roots.push((id.clone(), path.clone()));
            if let Ok(real) = crate::platform::canonical(&path)
                && real != path
            {
                roots.push((id, real));
            }
        }
        let text: String = roots.iter().map(|(_, path)| format!("{}\n", path.display())).collect();
        if let Ok(dir) = self.hook_dir() {
            let _ = crate::files::write_private(&dir.join(hook_protocol::ROOTS_NAME), text.as_bytes());
        }
        *self.roots.lock().unwrap() = roots;
        // A place that came, and every place at a start: its agents' switches on by default.
        self.connect_by_default();
    }

    // Claude Code ------------------------------------------------------------------------------

    pub async fn claude_code(&self, check_again: bool) -> ClaudeCodeView {
        let cached = self.installed.lock().unwrap().clone();
        let installed = match cached {
            Some(installed) if !check_again => installed,
            _ => {
                let found = detect::detect(&self.config.home).await;
                *self.installed.lock().unwrap() = Some(found.clone());
                found
            }
        };
        let store = self.claude.lock().unwrap().clone();
        ClaudeCodeView {
            installed: installed.installed,
            version: installed.version,
            path: installed.path,
            labels_edits: hooks::installed(&hooks::settings_path(&self.config.home)),
            open_with: store.open_with,
            connected: {
                let agent_files = &self.folders.shared().agent_files;
                let mut ids: Vec<String> = store.connections.keys().cloned().collect();
                let accounts = self.accounts.lock().unwrap().clone();
                for account in &accounts.accounts {
                    for ws in &account.workspaces {
                        let id = drive_host::domain_id(&account.user_id, &ws.id);
                        if agent_files.claude_code_since(&id).is_some() && !ids.contains(&id) {
                            ids.push(id);
                        }
                    }
                }
                ids
            },
            device: self.config.device_name.clone(),
        }
    }

    /// A signed-in person's workspace's name, for the sentences `otterflo-mcp` shows.
    pub fn known_workspace_name(&self, user_id: &str, workspace_id: &str) -> Option<String> {
        let accounts = self.accounts.lock().unwrap();
        accounts.accounts.iter().filter(|account| account.user_id == user_id).flat_map(|account| account.workspaces.iter()).find(|ws| ws.id == workspace_id).map(|ws| ws.name.clone())
    }

    /// `~/Library/Application Support/Otterflo`: the hook's socket and the drives' folders, where
    /// the helper, signed with no entitlements, can reach them. Made 0700.
    pub fn hook_dir(&self) -> anyhow::Result<PathBuf> {
        let dir = hook_protocol::helper_dir(&self.config.home);
        std::fs::create_dir_all(&dir)?;
        crate::platform::set_mode(&dir, 0o700)?;
        Ok(dir)
    }

    /// Updates the hook's entry when the app moved since it was added, so it always runs the
    /// helper inside the installed app. Leaves Claude Code's settings alone otherwise.
    pub fn refresh_hook(&self) -> anyhow::Result<()> {
        let settings = hooks::settings_path(&self.config.home);
        if !hooks::installed(&settings) {
            return Ok(());
        }
        hooks::install(&settings, &helper_path()?)?;
        Ok(())
    }

    /// Connect for Claude Code (contracts/agents-anywhere.md, "Connect, per agent"; kept for one
    /// release beside `setAgentConnected`): its switch on, which writes the root's `.mcp.json` with
    /// the app's client and no key. With `label_edits`, also the hook that labels its edits.
    pub async fn connect(&self, workspace_id: &str, user_id: Option<&str>, label_edits: Option<bool>) -> BridgeResult<()> {
        let installed = self.claude_code(false).await;
        if !installed.installed {
            return Err(BridgeError::new("claude_not_found", "Claude Code isn't installed on this computer."));
        }
        self.set_agent_connected(workspace_id, "claude-code", true, user_id).await?;
        if label_edits.unwrap_or(false) {
            hooks::install(&hooks::settings_path(&self.config.home), &helper_path()?)?;
        }
        self.notify(Change::ClaudeCode);
        Ok(())
    }

    /// Claude Code's switch off: its pointer goes, then its client, which ends its sign-in. A
    /// key-based connection from before is removed as the upgrade does. The hook goes when no
    /// workspace has Claude Code on any more.
    pub async fn disconnect(&self, workspace_id: &str, user_id: Option<&str>) -> BridgeResult<()> {
        let spec = self.spec_for(workspace_id, user_id)?;
        let legacy = self.claude.lock().unwrap().connections.get(&spec.id).cloned();
        if let Some(connection) = legacy {
            let installed = self.claude_code(false).await;
            if let (true, Some(claude)) = (installed.installed, installed.path.as_deref())
                && connection.folder.is_dir()
            {
                let path_var = detect::shell_path_or_default().await;
                crate::agent_files::upgrade::remove_key_connection(Path::new(claude), &connection.folder, &path_var, &connection.server)
                    .await
                    .map_err(|error| BridgeError::new("claude_failed", error.to_string()))?;
            }
            if let Ok(token) = self.token(&spec.user_id) {
                match self.api.delete_api_key(&token, workspace_id, &connection.key_id).await {
                    Ok(()) | Err(ApiError::Unauthorized) => {}
                    Err(error) => return Err(error.into()),
                }
            }
            let mut store = self.claude.lock().unwrap();
            store.connections.remove(&spec.id);
            store.save(&self.claude_file)?;
        }
        if self.folders.shared().agent_files.place_for(&spec.user_id, workspace_id).is_some() {
            self.set_agent_connected(workspace_id, "claude-code", false, Some(&spec.user_id)).await?;
        } else if !self.any_claude_code_left() {
            hooks::uninstall(&hooks::settings_path(&self.config.home))?;
        }
        self.notify(Change::ClaudeCode);
        self.notify(Change::Drives);
        Ok(())
    }

    /// Whether a key-based connection or Claude Code's switch is left anywhere.
    fn any_claude_code_left(&self) -> bool {
        !self.claude.lock().unwrap().connections.is_empty() || !self.claude_code_connected_ids().is_empty()
    }

    fn claude_code_connected_ids(&self) -> Vec<String> {
        let agent_files = &self.folders.shared().agent_files;
        let accounts = self.accounts.lock().unwrap().clone();
        accounts
            .accounts
            .iter()
            .flat_map(|account| account.workspaces.iter().map(move |ws| drive_host::domain_id(&account.user_id, &ws.id)))
            .filter(|id| agent_files.claude_code_since(id).is_some())
            .collect()
    }

    pub async fn open_in(&self, workspace_id: &str, app: OpenApp, user_id: Option<&str>) -> BridgeResult<()> {
        let spec = self.spec_for(workspace_id, user_id)?;
        let folder = self
            .place(&spec.id)
            .await?
            .ok_or_else(|| BridgeError::new("not_a_drive", "Turn this workspace on as a drive or a folder first."))?;
        claude_code::open::open(app, &folder).await?;
        let changed = {
            let mut store = self.claude.lock().unwrap();
            let changed = store.open_with != app;
            store.open_with = app;
            store.save(&self.claude_file)?;
            changed
        };
        if changed {
            self.notify(Change::ClaudeCode);
        }
        Ok(())
    }

    /// Finder's "Open in Claude Code" (`otterflo://claude-code`): the person's chosen app in the
    /// drive's folder, or in the folder holding `node`. Acts only for a signed-in account's drive
    /// that is on; the folder comes from the drive itself and must stay inside it once symbolic
    /// links are resolved. Returns false, doing nothing, for anything else.
    pub async fn open_from_link(&self, user_id: &str, workspace_id: &str, node: Option<&str>) -> bool {
        let signed_in = self
            .accounts
            .lock()
            .unwrap()
            .get(user_id)
            .is_some_and(|account| !account.needs_sign_in && account.workspaces.iter().any(|ws| ws.id == workspace_id));
        if !signed_in {
            return false;
        }
        let id = drive_host::domain_id(user_id, workspace_id);
        // A workspace folder opens at its root.
        let Ok(Some(place)) = self.place(&id).await else { return false };
        let Ok(root) = crate::platform::canonical(&place) else { return false };
        let mut folder = root.clone();
        if let Some(node) = node
            && let Ok(Some(item)) = self.drives.item_path(&id, node).await
            && let Ok(item) = crate::platform::canonical(&item)
        {
            let holder = if item.is_dir() { item } else { item.parent().map(Path::to_path_buf).unwrap_or_default() };
            if holder.starts_with(&root) {
                folder = holder;
            }
        }
        if !folder.starts_with(&root) || !folder.is_dir() {
            return false;
        }
        claude_code::open::open(self.open_with(), &folder).await.is_ok()
    }

    /// The account a page link (`otterflo://open?path=/w/<slug>/…`) opens as: a signed-in account
    /// with a workspace at that address; the named one when the link names `user` (and `ws`, which
    /// must be that workspace), else the active account first.
    pub fn account_for_link(&self, slug: &str, user: Option<&str>, workspace: Option<&str>) -> Option<String> {
        let list = self.accounts.lock().unwrap();
        let has = |account: &Account| {
            !account.needs_sign_in && account.workspaces.iter().any(|ws| ws.slug == slug && workspace.is_none_or(|id| ws.id == id))
        };
        let found = match user {
            Some(user) => list.get(user).filter(|account| has(account)),
            None => list.active().filter(|account| has(account)).or_else(|| list.accounts.iter().find(|account| has(account))),
        };
        found.map(|account| account.user_id.clone())
    }

    /// The app "Open in Claude Code" uses when none is named (the menu bar extra).
    pub fn open_with(&self) -> OpenApp {
        self.claude.lock().unwrap().open_with
    }

    /// The hook told us Claude Code changed a file, or a run on this Mac reported its agent's edit.
    pub fn record_edit(&self, edit: hook_protocol::Edit) {
        let agent = edits::label_agent(edit.agent.as_deref());
        let roots = self.roots.lock().unwrap().clone();
        let Some((drive_id, path)) = edits::locate(Path::new(&edit.path), &roots) else { return };
        // In a drive's repo (through its link), the edit is the repo's, not Otterflo's.
        if self.drive_repos.keeper(&drive_id).is_some_and(|keeper| keeper.in_repo(&path)) {
            return;
        }
        if let Some(folder) = self.folder_root(&drive_id) {
            // In a repo folder, or anywhere that never syncs, it isn't Otterflo's change.
            if !self.folder_syncs_path(&drive_id, &path) {
                return;
            }
            // The folder's engine reads its own labels file (contracts/desktop.md, "Syncing both ways").
            let _ = otterflo_sync::record_agent_edit(&otterflo_sync::Mirror::state_dir_for(&folder), &path, agent);
        }
        let now = now_secs();
        let labels = {
            let mut log = self.edits.lock().unwrap();
            log.record(edits::Entry { drive_id, path, tool: edit.tool, session: edit.session, agent: agent.to_string(), at: now });
            let _ = log.save(&self.edits_file);
            log.labels(now)
        };
        if let Ok(bytes) = serde_json::to_vec_pretty(&labels) {
            let _ = crate::files::write_private(&self.labels_file, &bytes);
        }
        self.notify(Change::Sync);
    }
}
