//! Repo work in a run on this Mac (contracts/github.md, "Repo work in every conversation", "On a
//! Mac"): each repo of the run's context that is cloned here gets a git worktree of its own for
//! the conversation, made with the person's own git. A worktree is on the conversation's branch
//! only once the conversation works on the code there: a chat that only reads a repo leaves no
//! branch behind. The person's own checkout (a drive's link and its clone, or a workspace folder's
//! repo folder) is never touched.
//!
//! - **Where.** A drive's: `~/Otterflo/.repos/.worktrees/<conversation>/<mount path>`. A workspace
//!   folder's: `<folder>/.otterflo/worktrees/<conversation>/<mount path>`, which never syncs (the
//!   folder's root syncs only its team folders, and `.otterflo` is the app's own). `<conversation>`
//!   is `task-<TASK-ID>` or `chat-<8 characters of the chat id>`.
//! - **Made or reused** at the run's start, fetched first. When the context says the branch is made
//!   (`branchMade`, true when missing), or it is here or on GitHub already: on the branch, as it is
//!   when it exists, else a new one from `origin/<baseBranch>`. Otherwise with no branch yet:
//!   detached at `origin/<baseBranch>`, or the conversation's detached worktree again, moved to the
//!   base branch's new tip when it holds no work. `worktrees.json` says it has no branch yet.
//! - **The branch is made** (`git switch -c`, which keeps every change) the first time the agent
//!   changes the repo, at most once per run: an edit inside the worktree (asked about, or reported
//!   done), or a command there that would commit or push, as the judge sees it, or else at the
//!   run's end when the worktree holds changes or commits of its own. The API is told
//!   (`POST …/github/branches`).
//! - **The agent is told** where each worktree is and which branch it is on or will be on
//!   (`RunRepos::instructions`); asks that would edit a repo's own folder, run a command in it, or
//!   make or switch branches in a worktree are refused (`RunRepos::judge`).
//! - **Pushes** (`git_push`): a command that pushes the conversation's branch from its worktree
//!   follows that rule; any other push is refused. What is committed and not pushed is pushed when
//!   the run ends, and each push is told to the API.
//! - **Private files** (`crate::private_files`): the files git skips that the person added are
//!   copied into the worktree at the run's start. Otterflo's own commits leave out new files whose
//!   names say they hold keys, and a push that would carry one, or a value out of one, is refused.
//! - **Moving keeps the code**: a move's stop commits what is uncommitted as "WIP: moved from
//!   <device>" and pushes what is ahead of GitHub, within the move's time (`run::save_for_move`);
//!   a reused worktree whose branch moved on elsewhere fast-forwards when it has no work of its own.
//!   The run's end and a move's stop do this only where the branch exists; a worktree with no
//!   branch and no changes has nothing to do.
//! - **Cleanup** (`WorktreeStore::sweep`): a worktree with nothing uncommitted goes once its pull
//!   request is merged or closed (as the API says, else as git can tell), or 14 days after its
//!   conversation's last run; one with no branch yet has no pull request, and goes by its age.
//!   `worktrees.json` in the app's data folder keeps the record.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use otterflo_policy::Mask;
use otterflo_policy::private_files::is_private_file;
use serde_json::{Value, json};

use super::git_push;
use super::rules::{Rule, Rules, ToolRef};
use crate::folders::git::{self, Git, LOCAL_TIMEOUT, REMOTE_TIMEOUT};
use crate::private_files::{self, copies::Given};

/// `worktrees.json` in the app's data folder.
pub const WORKTREES_FILE: &str = "worktrees.json";
/// A drive's worktrees: `~/Otterflo/.repos/.worktrees`.
pub const DRIVE_WORKTREES_DIR: &str = ".worktrees";
/// A workspace folder's worktrees: `<folder>/.otterflo/worktrees`.
pub const FOLDER_WORKTREES_DIR: &str = ".otterflo/worktrees";
/// A worktree with nothing uncommitted goes this long after its conversation's last run.
pub const KEEP_SECONDS: i64 = 14 * 24 * 60 * 60;
/// How long a push may take (the person's own hooks run).
const PUSH_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// What a branch was before a push that made it.
pub const NO_COMMIT: &str = "0000000000000000000000000000000000000000";
/// A task's leftover work is committed as this address when the context names none.
const AGENT_EMAIL: &str = "agents@otterflo.invalid";

// The context -------------------------------------------------------------------------------------

/// One repo of the run's context (`repos`). A Mac's run gets `gitProxyUrl` and `gitToken` null:
/// the app needs only these.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunRepo {
    pub mount_id: String,
    /// The mount's workspace path, `/Engineering/app`.
    pub path: String,
    /// `owner/name`.
    pub repo: String,
    pub base_branch: String,
    /// The conversation's branch, `otterflo/DEV-12-fix-the-login-page`: the name to use, whether
    /// it is made yet or not.
    pub branch: String,
    /// The conversation made its branch already (`branchMade`; missing: true, as an API from
    /// before it behaves). False: the worktree starts with no branch, until the agent changes it.
    pub branch_made: bool,
    /// `{ name, email }` for the commit of a task's leftovers, when the context says.
    pub author: Option<(String, String)>,
    /// `<TASK-ID> <task title>`, when the context says.
    pub commit_message: Option<String>,
}

impl RunRepo {
    /// The context's `repos`; entries missing what the app needs are left out.
    pub fn list(context: &Value) -> Vec<Self> {
        let Some(repos) = context.get("repos").and_then(Value::as_array) else { return Vec::new() };
        repos
            .iter()
            .filter_map(|repo| {
                let text = |key: &str| repo.get(key).and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty()).map(str::to_string);
                let author = repo.get("author").and_then(|author| {
                    let name = author.get("name").and_then(Value::as_str)?;
                    let email = author.get("email").and_then(Value::as_str)?;
                    Some((name.to_string(), email.to_string()))
                });
                Some(Self {
                    mount_id: text("mountId")?,
                    path: text("path")?,
                    repo: text("repo")?,
                    base_branch: text("baseBranch")?,
                    branch: text("branch")?,
                    branch_made: repo.get("branchMade").and_then(Value::as_bool).unwrap_or(true),
                    author,
                    commit_message: text("commitMessage"),
                })
            })
            .collect()
    }
}

/// The conversation's folder name: `task-<TASK-ID>` or `chat-<8 characters of the chat id>`.
/// A task's id comes from its commit message (`DEV-12 Fix the login page`) or its branch
/// (`otterflo/DEV-12-fix-the-login-page`), else the first 8 characters of the task's own id.
pub fn conversation(kind: &str, chat_id: Option<&str>, task_id: Option<&str>, repos: &[RunRepo]) -> Option<String> {
    let safe = |text: &str| text.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !text.is_empty();
    match kind {
        "chat" => {
            let short: String = chat_id?.chars().take(8).collect();
            safe(&short).then(|| format!("chat-{short}"))
        }
        "task" => {
            let from_message = repos.iter().filter_map(|repo| repo.commit_message.as_deref()).find_map(|message| task_key(message.split_whitespace().next()?));
            let from_branch = || repos.iter().find_map(|repo| task_key_in_branch(&repo.branch));
            let from_id = || task_id.map(|id| id.chars().take(8).collect::<String>()).filter(|short| safe(short));
            from_message.or_else(from_branch).or_else(from_id).map(|key| format!("task-{key}"))
        }
        _ => None,
    }
}

/// `DEV-12`: letters and digits starting with a letter, a dash, digits.
fn task_key(word: &str) -> Option<String> {
    let (prefix, number) = word.split_once('-')?;
    let good = prefix.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && prefix.chars().all(|c| c.is_ascii_alphanumeric())
        && !number.is_empty()
        && number.chars().all(|c| c.is_ascii_digit());
    good.then(|| word.to_string())
}

/// The task's id in `otterflo/<TASK-ID>-<slug>`.
fn task_key_in_branch(branch: &str) -> Option<String> {
    let rest = branch.strip_prefix("otterflo/")?;
    let (prefix, after) = rest.split_once('-')?;
    let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
    let next = after[digits.len()..].chars().next();
    if !matches!(next, None | Some('-')) {
        return None;
    }
    task_key(&format!("{prefix}-{digits}"))
}

// Where things are --------------------------------------------------------------------------------

/// Where a workspace's repos are on this Mac.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoHome {
    /// Where the repo folders are as the person sees them: a drive's `~/Otterflo/<name>` (each
    /// repo a link to its clone), or the workspace folder.
    pub root: PathBuf,
    /// Where the clones are: `~/Otterflo/.repos/<name>`, or the workspace folder.
    pub clones: PathBuf,
    /// Where the conversations' worktrees go.
    pub worktrees: PathBuf,
}

impl RepoHome {
    /// A drive's: `~/Otterflo/<name>` links to clones in `~/Otterflo/.repos/<name>`.
    pub fn for_drive(link: &Path, repos_root: &Path) -> Option<Self> {
        let name = link.file_name()?;
        Some(Self { root: link.to_path_buf(), clones: repos_root.join(name), worktrees: repos_root.join(DRIVE_WORKTREES_DIR) })
    }

    /// A workspace folder's: its repos at their paths in it.
    pub fn for_folder(folder: &Path) -> Self {
        Self { root: folder.to_path_buf(), clones: folder.to_path_buf(), worktrees: folder.join(FOLDER_WORKTREES_DIR) }
    }
}

/// `path` with `.` and `..` taken out, then resolved through symbolic links as far as it exists
/// (what is below that is kept as written). A relative path is read from `base`.
pub fn resolve(path: &Path, base: &Path) -> PathBuf {
    let joined = if path.is_absolute() { path.to_path_buf() } else { base.join(path) };
    let lexical = crate::hook_protocol::normalize(&joined);
    let mut existing = lexical.clone();
    let mut below = Vec::new();
    loop {
        if let Ok(real) = crate::platform::canonical(&existing) {
            let mut out = real;
            for part in below.iter().rev() {
                out.push(part);
            }
            return out;
        }
        match (existing.file_name().map(|name| name.to_os_string()), existing.parent().map(Path::to_path_buf)) {
            (Some(name), Some(parent)) => {
                below.push(name);
                existing = parent;
            }
            _ => return lexical,
        }
    }
}

/// Whether a path names git's own folder or file, `.git`, anywhere in it: in any letter case, and
/// without the characters macOS's older disks leave out of names, as git itself checks. What git
/// finds there runs as the person the next time git does (its config's commands, its hooks).
pub fn names_git(path: &Path) -> bool {
    path.components().any(|part| match part {
        Component::Normal(name) => {
            let name: String = name.to_string_lossy().chars().filter(|c| !matches!(*c as u32, 0x200c..=0x200f | 0x202a..=0x202e | 0x206a..=0x206f | 0xfeff)).collect();
            name.eq_ignore_ascii_case(".git")
        }
        _ => false,
    })
}

/// Whether `path` is `folder` or inside it, in any letter case (a Mac's disks mostly ignore it).
pub fn inside(path: &Path, folder: &Path) -> bool {
    let parts = |path: &Path| -> Vec<String> {
        path.components().filter(|part| !matches!(part, Component::CurDir)).map(|part| part.as_os_str().to_string_lossy().to_lowercase()).collect()
    };
    let (path, folder) = (parts(path), parts(folder));
    !folder.is_empty() && path.len() >= folder.len() && path[..folder.len()] == folder[..]
}

// The record --------------------------------------------------------------------------------------

/// One worktree the app made, in `worktrees.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeRecord {
    pub path: PathBuf,
    /// The clone it belongs to.
    pub clone: PathBuf,
    /// The folder holding every worktree of its place (a drive's `.worktrees`, a folder's
    /// `.otterflo/worktrees`): empty folders between go with it.
    pub root: PathBuf,
    /// The drive or workspace folder it is for: `<userId>.<workspaceId>`.
    pub place_id: String,
    pub mount_id: String,
    pub repo: String,
    pub branch: String,
    pub base_branch: String,
    pub conversation: String,
    /// When its conversation's last run here started (seconds since 1970).
    pub last_run_at: i64,
    /// The branch was on GitHub once (pushed by a run here, or there already).
    #[serde(default)]
    pub pushed: bool,
    /// It held uncommitted work at the last look.
    #[serde(default)]
    pub changed: bool,
    /// The conversation's task or chat (`run.taskId`, `run.chatId`), to ask the API about its
    /// pull requests.
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub chat_id: Option<String>,
    /// It has no branch yet (detached, from the base branch): `branch` is the name it will get.
    /// Missing: a worktree from before, always on its branch.
    #[serde(default)]
    pub detached: bool,
}

impl WorktreeRecord {
    /// The account and workspace of its place (`<userId>.<workspaceId>`).
    pub fn account(&self) -> Option<(&str, &str)> {
        self.place_id.rsplit_once('.')
    }
}

/// A conversation's pull request for a branch, as the API knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullRequest {
    /// The branch has none.
    None,
    Open,
    Closed,
    Merged,
}

/// Where a sweep learns of pull requests: the API (`GET /v1/tasks/:taskId/pull-requests`,
/// `GET /v1/chats/:chatId/branches`). None: it couldn't tell, and git's guess stands.
#[async_trait]
pub trait PullRequests: Send + Sync {
    async fn state(&self, record: &WorktreeRecord) -> Option<PullRequest>;
}

/// No API to ask: git's guess alone.
pub struct GitOnly;

#[async_trait]
impl PullRequests for GitOnly {
    async fn state(&self, _record: &WorktreeRecord) -> Option<PullRequest> {
        None
    }
}

/// A branch's pull request in the API's answer for a task or a chat (`[{ mountId, branch,
/// pullRequest: { state } | null }]`), or None when the answer doesn't list the branch.
pub fn pull_request_in(branches: &Value, mount_id: &str, branch: &str) -> Option<PullRequest> {
    let row = branches.as_array()?.iter().find(|row| {
        row.get("mountId").and_then(Value::as_str) == Some(mount_id) && row.get("branch").and_then(Value::as_str) == Some(branch)
    })?;
    Some(match row.get("pullRequest").and_then(|pull| pull.get("state")).and_then(Value::as_str) {
        None => PullRequest::None,
        Some("merged") => PullRequest::Merged,
        Some("closed") => PullRequest::Closed,
        Some(_) => PullRequest::Open,
    })
}

/// What a sweep did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sweep {
    pub removed: Vec<PathBuf>,
    /// Worktrees kept because they hold uncommitted work.
    pub with_changes: Vec<PathBuf>,
}

/// `worktrees.json`: the worktrees the app made, and when their conversations last ran.
pub struct WorktreeStore {
    file: PathBuf,
    records: Mutex<Vec<WorktreeRecord>>,
    sweeping: tokio::sync::Mutex<()>,
}

impl WorktreeStore {
    pub fn load(file: &Path) -> Self {
        let records = std::fs::read(file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        Self { file: file.to_path_buf(), records: Mutex::new(records), sweeping: tokio::sync::Mutex::new(()) }
    }

    pub fn records(&self) -> Vec<WorktreeRecord> {
        self.records.lock().unwrap().clone()
    }

    /// Worktrees of a drive or workspace folder holding uncommitted work: "1 worktree with changes".
    pub fn with_changes(&self, place_id: &str) -> u32 {
        self.records.lock().unwrap().iter().filter(|record| record.place_id == place_id && record.changed).count() as u32
    }

    fn change(&self, change: impl FnOnce(&mut Vec<WorktreeRecord>)) {
        let mut records = self.records.lock().unwrap();
        change(&mut records);
        if let Ok(bytes) = serde_json::to_vec_pretty(&*records)
            && let Err(error) = crate::files::write_private(&self.file, &bytes)
        {
            tracing::warn!("The worktrees' record wasn't saved: {error}");
        }
    }

    /// A worktree used by a run now: kept by path.
    pub fn note(&self, record: WorktreeRecord) {
        self.change(|records| {
            match records.iter_mut().find(|known| known.path == record.path) {
                Some(known) => {
                    let pushed = known.pushed || record.pushed;
                    *known = WorktreeRecord { pushed, ..record };
                }
                None => records.push(record),
            }
        });
    }

    fn update(&self, path: &Path, change: impl FnOnce(&mut WorktreeRecord)) {
        self.change(|records| {
            if let Some(record) = records.iter_mut().find(|record| record.path == path) {
                change(record);
            }
        });
    }

    /// Removes each worktree with nothing uncommitted whose pull request is merged or closed (as
    /// `pulls` says, else as git can tell), or whose conversation last ran over 14 days before
    /// `now`; keeps those with uncommitted work. One with no branch yet has no pull request: only
    /// its age counts. The branch stays in the clone, with its commits.
    pub async fn sweep(&self, git: &Git, now: i64, pulls: &dyn PullRequests) -> Sweep {
        let _one = self.sweeping.lock().await;
        let mut sweep = Sweep::default();
        for record in self.records() {
            if std::fs::symlink_metadata(&record.path).is_err() {
                // Gone already (removed by hand): git forgets it, and so does the record.
                let _ = git.run(&record.clone, &["worktree", "prune"], LOCAL_TIMEOUT).await;
                self.change(|records| records.retain(|known| known.path != record.path));
                continue;
            }
            // Its own folder in the clone, as git keeps it there: never what its `.git` file says.
            let Some(git_dir) = admin_dir(git, &record.clone, &record.path).await else { continue };
            let at = git.at(&git_dir, &record.path);
            let Ok(status) = at.run(&record.path, &["status", "--porcelain"], LOCAL_TIMEOUT).await else { continue };
            let changed = !status.trim().is_empty();
            if changed != record.changed {
                self.update(&record.path, |known| known.changed = changed);
            }
            if changed {
                sweep.with_changes.push(record.path.clone());
                continue;
            }
            let old = now - record.last_run_at >= KEEP_SECONDS;
            let done = old
                || (!record.detached
                    && match pulls.state(&record).await {
                        Some(PullRequest::Merged | PullRequest::Closed) => true,
                        Some(PullRequest::Open | PullRequest::None) => false,
                        None => pull_request_done(git, &at, &record).await,
                    });
            if !done {
                continue;
            }
            let Some(path) = record.path.to_str() else { continue };
            // Without --force: git keeps a worktree that holds anything uncommitted.
            match git.run(&record.clone, &["worktree", "remove", path], LOCAL_TIMEOUT).await {
                Ok(_) => {
                    remove_empty_parents(&record.path, &record.root);
                    self.change(|records| records.retain(|known| known.path != record.path));
                    sweep.removed.push(record.path.clone());
                }
                Err(error) => tracing::info!("A worktree stays: {error}"),
            }
        }
        sweep
    }
}

/// Whether a worktree's pull request is merged or closed, as far as git can tell (when the API
/// can't say): its branch was on GitHub and is gone (GitHub deletes a merged or closed one when
/// the repo says so), or the branch's commits are all on the base branch. `at`: git held to the
/// worktree (`Git::at`).
async fn pull_request_done(git: &Git, at: &Git, record: &WorktreeRecord) -> bool {
    if !record.pushed {
        return false;
    }
    match ls_remote(at, &record.path, &record.branch).await {
        Ok(None) => true,
        Ok(Some(_)) => {
            let _ = git.run(&record.clone, &["fetch", "--quiet", "origin", &record.base_branch], REMOTE_TIMEOUT).await;
            let base = format!("refs/remotes/origin/{}", record.base_branch);
            let branch = format!("refs/heads/{}", record.branch);
            is_ancestor(git, &record.clone, &branch, &base).await == Some(true)
        }
        Err(_) => false,
    }
}

fn remove_empty_parents(path: &Path, root: &Path) {
    let mut at = path.parent();
    while let Some(folder) = at {
        if !folder.starts_with(root) || folder == root {
            break;
        }
        if std::fs::remove_dir(folder).is_err() {
            break;
        }
        at = folder.parent();
    }
}

// Git, for one worktree ---------------------------------------------------------------------------

/// The branch's commit on GitHub (`git ls-remote origin refs/heads/<branch>`): None when it isn't
/// there; an error when GitHub couldn't be asked.
pub async fn ls_remote(git: &Git, dir: &Path, branch: &str) -> Result<Option<String>, String> {
    let wanted = format!("refs/heads/{branch}");
    let text = git.run(dir, &["ls-remote", "origin", &wanted], REMOTE_TIMEOUT).await?;
    Ok(text.lines().find_map(|line| line.split_once('\t').filter(|(_, name)| *name == wanted).map(|(sha, _)| sha.trim().to_string())))
}

async fn rev_parse(git: &Git, dir: &Path, name: &str) -> Option<String> {
    git.run(dir, &["rev-parse", "--verify", "--quiet", &format!("{name}^{{commit}}")], LOCAL_TIMEOUT).await.ok().map(|sha| sha.trim().to_string()).filter(|sha| !sha.is_empty())
}

/// Whether `ancestor` is an ancestor of `of` (or the same). None when git can't tell (a commit
/// isn't here).
async fn is_ancestor(git: &Git, dir: &Path, ancestor: &str, of: &str) -> Option<bool> {
    let output = tokio::time::timeout(LOCAL_TIMEOUT, git_output(git, dir, &["merge-base", "--is-ancestor", ancestor, of])).await.ok()??;
    match output.status.code() {
        Some(0) => Some(true),
        Some(1) => Some(false),
        _ => None,
    }
}

/// Whether a commit's files hold `text`. The text goes to git on its input, so no list of running
/// programs shows it.
async fn in_tree(git: &Git, dir: &Path, commit: &str, text: &str) -> bool {
    use tokio::io::AsyncWriteExt;
    let look = async {
        let mut child = git.command_in(dir).args(["grep", "--quiet", "--fixed-strings", "-f", "-", commit]).stdin(std::process::Stdio::piped()).spawn().ok()?;
        child.stdin.take()?.write_all(text.as_bytes()).await.ok()?;
        child.wait().await.ok()
    };
    tokio::time::timeout(LOCAL_TIMEOUT, look).await.ok().flatten().is_some_and(|status| status.success())
}

async fn git_output(git: &Git, dir: &Path, args: &[&str]) -> Option<std::process::Output> {
    git.command_in(dir).args(args).output().await.ok()
}

async fn count(git: &Git, dir: &Path, range: &[&str]) -> u32 {
    let mut args = vec!["rev-list", "--count"];
    args.extend_from_slice(range);
    git.run(dir, &args, LOCAL_TIMEOUT).await.ok().and_then(|text| text.trim().parse().ok()).unwrap_or(0)
}

/// The same path, in any letter case.
fn same_path(a: &Path, b: &Path) -> bool {
    inside(a, b) && inside(b, a)
}

/// A worktree's own folder in its clone's git (`<clone>/.git/worktrees/<id>`): the one whose
/// `gitdir` file names `<worktree>/.git`, as git keeps them in the clone. Never read from the
/// worktree's own `.git` file, which whatever writes the worktree's files can change. None when
/// the clone keeps no worktree there.
pub async fn admin_dir(git: &Git, clone: &Path, worktree: &Path) -> Option<PathBuf> {
    let common = git.run(clone, &["rev-parse", "--git-common-dir"], LOCAL_TIMEOUT).await.ok()?;
    let common = resolve(Path::new(common.trim()), clone);
    let worktree = resolve(worktree, worktree);
    let mut admins: Vec<PathBuf> = std::fs::read_dir(common.join("worktrees")).ok()?.flatten().map(|entry| entry.path()).collect();
    admins.sort();
    admins.into_iter().find(|admin| {
        let Ok(named) = std::fs::read_to_string(admin.join("gitdir")) else { return false };
        let named = Path::new(named.trim());
        // `<worktree>/.git`, by its folder: the `.git` there may be anything now.
        named.file_name() == Some(".git".as_ref()) && named.parent().is_some_and(|parent| same_path(&resolve(parent, admin), &worktree))
    })
}

/// Points a worktree's `.git` file at its own folder in the clone (`git_dir`) when it says
/// anything else, as `git worktree repair` does once the clone moved: the agent's git and the
/// person's then work on the clone's repo again, not on a folder the file was pointed at. A `.git`
/// that is a folder now is no link of git's: an error.
fn relink(worktree: &Path, git_dir: &Path) -> Result<(), String> {
    let dot_git = worktree.join(".git");
    match std::fs::symlink_metadata(&dot_git) {
        Ok(meta) if meta.is_dir() => return Err(format!("{} is a folder, not git's link to the clone.", dot_git.display())),
        Ok(meta) if meta.is_file() => {
            let named = std::fs::read_to_string(&dot_git).ok().and_then(|text| text.trim().strip_prefix("gitdir:").map(|named| PathBuf::from(named.trim())));
            if named.is_some_and(|named| same_path(&resolve(&named, worktree), &resolve(git_dir, git_dir))) {
                return Ok(());
            }
            std::fs::remove_file(&dot_git).map_err(|error| format!("{} couldn't be replaced: {error}", dot_git.display()))?;
        }
        Ok(_) => std::fs::remove_file(&dot_git).map_err(|error| format!("{} couldn't be replaced: {error}", dot_git.display()))?,
        Err(_) => {}
    }
    std::fs::write(&dot_git, format!("gitdir: {}\n", git_dir.display())).map_err(|error| format!("{} couldn't be written: {error}", dot_git.display()))
}

/// What `make_worktree` found or made.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Made {
    /// The worktree was there already.
    pub reused: bool,
    /// It is on the conversation's branch. Else it has none yet: detached, from the base branch.
    pub on_branch: bool,
    /// Its own folder in the clone (`admin_dir`), where the app's git works for it.
    pub git_dir: PathBuf,
}

/// Makes or reuses the conversation's worktree of `clone` at `worktree`, fetched first.
///
/// With `branch_made`, or when `branch` is here or on GitHub already, it is on that branch: the
/// worktree there already (put on the branch when it has none yet), else the branch as it is
/// (here, or on GitHub), else a new branch from `origin/<base>`. Otherwise it has no branch yet:
/// the worktree there already (moved to `origin/<base>` when it holds no work of its own), else a
/// new one detached at `origin/<base>`.
pub async fn make_worktree(git: &Git, clone: &Path, worktree: &Path, branch: &str, base: &str, branch_made: bool) -> Result<Made, String> {
    if git.run(clone, &["check-ref-format", "--branch", branch], LOCAL_TIMEOUT).await.is_err() || branch.starts_with('-') {
        return Err(format!("{branch} isn't a branch name git takes."));
    }
    // Fetching only moves origin's branches here: the person's own checkout stays as it is.
    let fetched = git.run(clone, &["fetch", "--quiet", "origin"], REMOTE_TIMEOUT).await;
    let local = rev_parse(git, clone, &format!("refs/heads/{branch}")).await.is_some();
    let remote_ref = format!("refs/remotes/origin/{branch}");
    let remote = rev_parse(git, clone, &remote_ref).await.is_some();
    let base_ref = format!("refs/remotes/origin/{base}");
    let wants_branch = branch_made || local || remote;
    if std::fs::symlink_metadata(worktree).is_ok() {
        let mut git_dir = admin_dir(git, clone, worktree).await;
        // The worktree moved with its clone (a workspace folder moved): git finds it again.
        if git_dir.is_none() && worktree.join(".git").is_file() {
            let path = worktree.to_str().ok_or("The worktree's path isn't UTF-8.")?;
            let _ = git.run(clone, &["worktree", "repair", path], LOCAL_TIMEOUT).await;
            git_dir = admin_dir(git, clone, worktree).await;
        }
        let Some(git_dir) = git_dir else { return Err(format!("{} isn't free.", worktree.display())) };
        // The clone moved (a drive renamed), or the file was changed: it points at the clone again.
        relink(worktree, &git_dir)?;
        let at = git.at(&git_dir, worktree);
        let head = at.run(worktree, &["symbolic-ref", "--quiet", "--short", "HEAD"], LOCAL_TIMEOUT).await.ok().map(|head| head.trim().to_string());
        let on_branch = match head {
            Some(head) if head == branch => true,
            // On a branch of its own: as it is, as before.
            Some(_) if wants_branch => true,
            None if wants_branch => {
                // The branch was made elsewhere since this worktree's last run.
                to_base_tip(&at, worktree, &base_ref).await;
                put_on_branch(&at, worktree, branch, local, remote).await?;
                true
            }
            _ => {
                to_base_tip(&at, worktree, &base_ref).await;
                false
            }
        };
        return Ok(Made { reused: true, on_branch, git_dir });
    }
    let _ = git.run(clone, &["worktree", "prune"], LOCAL_TIMEOUT).await;
    if let Some(parent) = worktree.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("{} couldn't be made: {error}", parent.display()))?;
    }
    let path = worktree.to_str().ok_or("The worktree's path isn't UTF-8.")?;
    let base_there = || async { rev_parse(git, clone, &base_ref).await.is_some() };
    let made = if wants_branch && local {
        git.run(clone, &["worktree", "add", "--quiet", path, branch], LOCAL_TIMEOUT).await
    } else if wants_branch && remote {
        git.run(clone, &["worktree", "add", "--quiet", "--track", "-b", branch, path, &remote_ref], LOCAL_TIMEOUT).await
    } else if wants_branch && base_there().await {
        git.run(clone, &["worktree", "add", "--quiet", "--no-track", "-b", branch, path, &base_ref], LOCAL_TIMEOUT).await
    } else if !wants_branch && base_there().await {
        git.run(clone, &["worktree", "add", "--quiet", "--detach", path, &base_ref], LOCAL_TIMEOUT).await
    } else {
        Err(match fetched {
            Err(error) => error,
            Ok(_) => format!("origin/{base} isn't in this computer's clone."),
        })
    };
    made?;
    let git_dir = admin_dir(git, clone, worktree).await.ok_or_else(|| format!("git keeps no record of {} in its clone.", worktree.display()))?;
    Ok(Made { reused: false, on_branch: wants_branch, git_dir })
}

/// A worktree with no branch, moved to the base branch's tip (`origin/<base>`, fetched already)
/// when it holds nothing uncommitted and its HEAD is still a commit of the base branch.
async fn to_base_tip(git: &Git, worktree: &Path, base_ref: &str) {
    let detached = git.run(worktree, &["symbolic-ref", "--quiet", "HEAD"], LOCAL_TIMEOUT).await.is_err();
    let (Some(head), Some(tip)) = (rev_parse(git, worktree, "HEAD").await, rev_parse(git, worktree, base_ref).await) else { return };
    if !detached || head == tip || is_ancestor(git, worktree, &head, &tip).await != Some(true) {
        return;
    }
    let clean = git.run(worktree, &["status", "--porcelain"], LOCAL_TIMEOUT).await.is_ok_and(|status| status.trim().is_empty());
    if clean && let Err(error) = git.run(worktree, &["switch", "--quiet", "--detach", base_ref], LOCAL_TIMEOUT).await {
        tracing::info!("A worktree stays where it was: {error}");
    }
}

/// Puts a worktree with no branch on `branch`, keeping its changes: the branch here, else the
/// branch on GitHub (or, when the changes are in the way, a new one from here, to bring the
/// GitHub one in later), else a new one from here.
async fn put_on_branch(git: &Git, worktree: &Path, branch: &str, local: bool, remote: bool) -> Result<(), String> {
    let remote_ref = format!("refs/remotes/origin/{branch}");
    let made = if local {
        git.run(worktree, &["switch", "--quiet", branch], LOCAL_TIMEOUT).await
    } else if remote {
        match git.run(worktree, &["switch", "--quiet", "--track", "-c", branch, &remote_ref], LOCAL_TIMEOUT).await {
            Ok(done) => Ok(done),
            Err(_) => git.run(worktree, &["switch", "--quiet", "-c", branch], LOCAL_TIMEOUT).await,
        }
    } else {
        git.run(worktree, &["switch", "--quiet", "-c", branch], LOCAL_TIMEOUT).await
    };
    made.map(|_| ())
}

/// What a reused worktree's branch did on GitHub since its last run here.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaughtUp {
    /// Nothing new on GitHub (or the worktree is ahead).
    Same,
    /// GitHub had new commits and the worktree had no work of its own: fast-forwarded.
    FastForwarded,
    /// GitHub had new commits and the worktree has work of its own: kept as it is.
    Kept,
}

/// Brings a reused worktree up to its branch on GitHub (fetched already): fast-forwarded when it
/// has nothing uncommitted and no commits GitHub lacks, else kept.
pub async fn catch_up(git: &Git, worktree: &Path, branch: &str) -> CaughtUp {
    let remote_ref = format!("refs/remotes/origin/{branch}");
    let (Some(remote), Some(local)) = (rev_parse(git, worktree, &remote_ref).await, rev_parse(git, worktree, &format!("refs/heads/{branch}")).await) else {
        return CaughtUp::Same;
    };
    if remote == local || is_ancestor(git, worktree, &remote, &local).await == Some(true) {
        return CaughtUp::Same;
    }
    let clean = git.run(worktree, &["status", "--porcelain"], LOCAL_TIMEOUT).await.is_ok_and(|status| status.trim().is_empty());
    let on_branch = git.run(worktree, &["symbolic-ref", "--quiet", "--short", "HEAD"], LOCAL_TIMEOUT).await.is_ok_and(|head| head.trim() == branch);
    let behind_only = is_ancestor(git, worktree, &local, &remote).await == Some(true);
    if clean && on_branch && behind_only && git.run(worktree, &["merge", "--ff-only", "--quiet", &remote_ref], LOCAL_TIMEOUT).await.is_ok() {
        return CaughtUp::FastForwarded;
    }
    CaughtUp::Kept
}

// A run's repos -----------------------------------------------------------------------------------

/// What `prepare` needs: the person's git, where the workspace's repos are, and the record.
pub struct RepoSetup {
    pub git: Option<Git>,
    pub home: RepoHome,
    pub store: Arc<WorktreeStore>,
    /// The drive or workspace folder: `<userId>.<workspaceId>`.
    pub place_id: String,
    /// The run's task or chat, kept with each worktree for its cleanup.
    pub task_id: Option<String>,
    pub chat_id: Option<String>,
    /// The repos' private files on this computer, and the kind of run that asks for them.
    pub private: Option<(private_files::Store, private_files::Kind)>,
}

/// One repo of the run with its worktree, on the conversation's branch or with none yet
/// (`RunRepos::on_branch`).
#[derive(Debug, Clone)]
pub struct Worktree {
    pub repo: RunRepo,
    /// The worktree, resolved.
    pub path: PathBuf,
    /// The clone, resolved.
    pub clone: PathBuf,
    /// The repo's own folder as the person sees it (a drive's link, a workspace folder's repo folder).
    pub own: PathBuf,
    /// The branch on GitHub when the run started.
    pub start: Option<String>,
    /// What its branch did on GitHub since its last run here.
    pub caught_up: CaughtUp,
    /// Its own folder in the clone's git (`admin_dir`).
    pub git_dir: PathBuf,
    /// What it got of the repo's private files.
    pub private: Given,
}

impl Worktree {
    /// git for this worktree: its own folder in the clone, never what its `.git` file says.
    pub fn git(&self, git: &Git) -> Git {
        git.at(&self.git_dir, &self.path)
    }
}

/// A repo of the run that has no worktree, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Skipped {
    pub repo: RunRepo,
    pub why: String,
}

/// The run's repos: their worktrees, and those left out.
pub struct RunRepos {
    git: Option<Git>,
    pub conversation: String,
    pub worktrees: Vec<Worktree>,
    pub skipped: Vec<Skipped>,
    store: Arc<WorktreeStore>,
    /// The branch on GitHub as last told to the API, by mount id.
    told: Mutex<HashMap<String, Option<String>>>,
    /// Which worktrees are on the conversation's branch, and the branches the API hasn't heard of.
    branches: Mutex<Branches>,
    /// One branch is made at a time.
    making: tokio::sync::Mutex<()>,
    /// The values in the repos' private files.
    mask: Mask,
}

#[derive(Debug, Default)]
struct Branches {
    /// The mount ids whose worktree is on the conversation's branch: from the start, or made in
    /// this run.
    on: HashSet<String>,
    /// Made in this run, not yet handed out to tell the API: `{ mountId, branch }`.
    untold: Vec<Value>,
}

/// What a permission ask is, as far as the repos go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// Nothing to do with the repos' own folders, nor a push: the run's rules as usual.
    Usual,
    /// Refused, with the sentence the agent hears.
    Refuse(String),
    /// A push of the conversation's branch from its worktree: the rule `git_push`, or for one that
    /// rewrites the branch (`forced`) the stricter of it and `git_force_push` (`push_rule`).
    Push { mount_id: String, branch: String, forced: bool },
}

/// A push the run's end would make.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub mount_id: String,
    pub repo: String,
    pub branch: String,
    pub base_branch: String,
    pub commits: u32,
    pub forced: bool,
    /// The branch here, what the push sends.
    pub local: String,
    /// The branch on GitHub now, when it is there.
    remote: Option<String>,
}

/// The rule `git_push` as a step's tool, for cards and Always allow.
pub fn git_push_tool() -> ToolRef {
    ToolRef { rule_key: "git_push".into(), name: "git_push".into(), server: "sandbox".into() }
}

/// "Work in <worktree>: Otterflo keeps <repo folder> as you left it."
pub fn work_in(worktree: &Path, own: &Path) -> String {
    format!("Work in {}: Otterflo keeps {} as you left it.", worktree.display(), own.display())
}

/// "Otterflo keeps git's own files (.git) in <worktree> as git left them: change the repo with git
/// commands there."
pub fn gits_own(worktree: &Path) -> String {
    format!("Otterflo keeps git's own files (.git) in {} as git left them: change the repo with git commands there.", worktree.display())
}

/// "Push <branch> only."
pub fn push_only(branch: &str) -> String {
    format!("Push {branch} only.")
}

/// "Use <branch> only: Otterflo makes it the first time you change a file here, so don't make or
/// switch branches."
pub fn branch_only(branch: &str) -> String {
    format!("Use {branch} only: Otterflo makes it the first time you change a file here, so don't make or switch branches.")
}

/// Makes or reuses the worktree of each repo of the run that is cloned here: on the conversation's
/// branch when the conversation made it (or it is here or on GitHub), else with none yet. `now`:
/// seconds since 1970, the conversation's last run.
pub async fn prepare(setup: RepoSetup, conversation: &str, repos: &[RunRepo], now: i64) -> RunRepos {
    let mut worktrees = Vec::new();
    let mut skipped = Vec::new();
    let mut on_branch = HashSet::new();
    for repo in repos {
        let skip = |why: &str| Skipped { repo: repo.clone(), why: why.to_string() };
        let (Some(own), Some(clone), Some(worktree)) = (
            crate::folders::repos::local_path(&setup.home.root, &repo.path),
            crate::folders::repos::local_path(&setup.home.clones, &repo.path),
            crate::folders::repos::local_path(&setup.home.worktrees.join(conversation), &repo.path),
        ) else {
            skipped.push(skip("its path can't be used here"));
            continue;
        };
        let Some(git) = &setup.git else {
            skipped.push(skip("git isn't installed on this computer"));
            continue;
        };
        let cloned = clone.join(".git").exists() && git.origin(&clone).await.is_some_and(|origin| git::same_repo(&origin, &repo.repo));
        if !cloned {
            skipped.push(skip("it isn't cloned on this computer yet"));
            continue;
        }
        let made = match make_worktree(git, &clone, &worktree, &repo.branch, &repo.base_branch, repo.branch_made).await {
            Ok(made) => made,
            Err(error) => {
                tracing::warn!("No worktree for {}: {error}", repo.path);
                skipped.push(skip(&format!("its worktree couldn't be made ({error})")));
                continue;
            }
        };
        let (path, clone) = (resolve(&worktree, &worktree), resolve(&clone, &clone));
        let at = git.at(&made.git_dir, &path);
        // Its branch may have moved on elsewhere (a move, another place's run) since.
        let caught_up = if made.reused && made.on_branch { catch_up(&at, &path, &repo.branch).await } else { CaughtUp::Same };
        // With no branch here, GitHub has none either (the fetch said so).
        let start = if made.on_branch { ls_remote(&at, &path, &repo.branch).await.ok().flatten() } else { None };
        if made.on_branch {
            on_branch.insert(repo.mount_id.clone());
        }
        setup.store.note(WorktreeRecord {
            path: path.clone(),
            clone: clone.clone(),
            root: resolve(&setup.home.worktrees, &setup.home.worktrees),
            place_id: setup.place_id.clone(),
            mount_id: repo.mount_id.clone(),
            repo: repo.repo.clone(),
            branch: repo.branch.clone(),
            base_branch: repo.base_branch.clone(),
            conversation: conversation.to_string(),
            last_run_at: now,
            pushed: start.is_some(),
            changed: false,
            task_id: setup.task_id.clone(),
            chat_id: setup.chat_id.clone(),
            detached: !made.on_branch,
        });
        let private = match &setup.private {
            Some((store, kind)) => private_files::copies::give(git, &at, &clone, &path, store, &store.repo(&setup.place_id, &repo.repo), *kind).await,
            None => Given::default(),
        };
        worktrees.push(Worktree { repo: repo.clone(), path, clone, own, start, caught_up, git_dir: made.git_dir, private });
    }
    let values: Vec<(String, String)> = worktrees.iter().flat_map(|worktree| worktree.private.values.iter().cloned()).collect();
    let told = worktrees.iter().map(|worktree| (worktree.repo.mount_id.clone(), worktree.start.clone())).collect();
    RunRepos {
        git: setup.git,
        conversation: conversation.to_string(),
        worktrees,
        skipped,
        store: setup.store,
        told: Mutex::new(told),
        branches: Mutex::new(Branches { on: on_branch, untold: Vec::new() }),
        making: tokio::sync::Mutex::new(()),
        mask: Given::mask(&values),
    }
}

impl RunRepos {
    /// What the agent is told about the repos, or None when the run has none.
    pub fn instructions(&self) -> Option<String> {
        if self.worktrees.is_empty() && self.skipped.is_empty() {
            return None;
        }
        let mut lines = Vec::new();
        if !self.worktrees.is_empty() {
            lines.push(
                "Repos on this computer: each one has a git worktree of its own for this conversation. Make every edit and run every command for a repo in its worktree, never in the repo's own folder: Otterflo keeps that folder as the person left it. Don't make or switch branches in a worktree: Otterflo does that.".to_string(),
            );
            for worktree in &self.worktrees {
                let branch = &worktree.repo.branch;
                let on = if self.on_branch(&worktree.repo.mount_id) {
                    format!("work in {}, on the branch {branch}.", worktree.path.display())
                } else {
                    format!(
                        "work in {}. It starts on {}, and Otterflo puts it on the conversation's branch, {branch}, the first time you change something there.",
                        worktree.path.display(),
                        worktree.repo.base_branch,
                    )
                };
                lines.push(format!(
                    "- {} ({}): {on} Its own folder, {}, is off limits. Commit there, and push with `git -C {} push origin {branch}`: that branch only.",
                    worktree.repo.path,
                    worktree.repo.repo,
                    worktree.own.display(),
                    shell_word(&worktree.path.display().to_string()),
                ));
            }
            lines.push("What is committed and not pushed when you finish is pushed for you.".into());
            for worktree in self.worktrees.iter().filter(|worktree| worktree.caught_up == CaughtUp::Kept) {
                let branch = &worktree.repo.branch;
                lines.push(format!(
                    "- {branch} moved on GitHub since this worktree's last run, and the work here was kept as it was: bring in origin/{branch} (merge or rebase) before you push.",
                ));
            }
        }
        lines.extend(self.private_lines());
        for skipped in &self.skipped {
            lines.push(format!("- {} ({}) is left out: {}.", skipped.repo.path, skipped.repo.repo, skipped.why));
        }
        Some(lines.join("\n"))
    }

    /// What the agent is told of the repos' private files: which it has, how to treat them, and
    /// which it can ask for. No values.
    fn private_lines(&self) -> Vec<String> {
        let mut lines = Vec::new();
        let list = |paths: &[String]| paths.iter().take(PRIVATE_NAMED).cloned().collect::<Vec<_>>().join(", ");
        for worktree in self.worktrees.iter().filter(|worktree| !worktree.private.files.is_empty()) {
            lines.push(format!("- Private files in {}, for this work: {}.", worktree.path.display(), list(&worktree.private.files)));
        }
        if !lines.is_empty() {
            lines.push(
                "Private files hold the person's keys. The code reads them by itself: open one only when the work can't go on without it, and say a key's name, never its value. Don't commit them, copy them or write what is in them into another file, a message or a tool.".into(),
            );
        }
        for worktree in &self.worktrees {
            for (path, why) in &worktree.private.left_out {
                lines.push(format!("- {path} is a private file of {} that you don't have: {why}", worktree.repo.path));
            }
            if !worktree.private.others.is_empty() {
                lines.push(format!(
                    "- {} also has private files you weren't given: {}. Don't read them where they are. When the work needs one, say so in your answer with its name, such as {}, and the person can add it.",
                    worktree.repo.path,
                    list(&worktree.private.others),
                    worktree.private.others[0],
                ));
            }
        }
        lines
    }

    /// The values in the repos' private files, hidden in everything the run sends.
    pub fn mask(&self) -> &Mask {
        &self.mask
    }

    /// The worktree holding `path` (resolved).
    pub fn worktree_holding(&self, path: &Path) -> Option<&Worktree> {
        self.worktrees.iter().find(|worktree| inside(path, &worktree.path))
    }

    /// The worktree whose repo's own folder holds `path` (resolved): through a drive's link, the
    /// clone; a workspace folder's repo folder.
    pub fn own_folder_holding(&self, path: &Path) -> Option<&Worktree> {
        self.worktrees.iter().find(|worktree| inside(path, &worktree.clone) || inside(path, &resolve(&worktree.own, &worktree.own)) || inside(path, &worktree.own))
    }

    /// A task run's folder inside a repo (`/Engineering/app/src`): the same folder in its
    /// worktree, so the agent starts there.
    pub fn folder_in_worktree(&self, folder: &str) -> Option<PathBuf> {
        let folder = folder.trim_end_matches('/');
        self.worktrees.iter().find_map(|worktree| {
            let mount = worktree.repo.path.trim_end_matches('/');
            let rest = if folder.eq_ignore_ascii_case(mount) {
                ""
            } else if folder.len() > mount.len() && folder[..mount.len()].eq_ignore_ascii_case(mount) && folder.as_bytes()[mount.len()] == b'/' {
                &folder[mount.len() + 1..]
            } else {
                return None;
            };
            let inner = if rest.is_empty() { worktree.path.clone() } else { crate::folders::repos::local_path(&worktree.path, rest)? };
            inner.is_dir().then_some(inner)
        })
    }

    /// Whether a repo's worktree is on the conversation's branch: from the run's start, or made in
    /// this run.
    pub fn on_branch(&self, mount_id: &str) -> bool {
        self.branches.lock().unwrap().on.contains(mount_id)
    }

    /// Puts a worktree with no branch yet on the conversation's branch, made where it is
    /// (`git switch -c`, which keeps every change), and keeps it for the API
    /// (`branches_to_tell`). At most once per repo and run; one that couldn't be made is tried
    /// again next time. Returns whether the worktree is on the branch.
    pub async fn make_branch(&self, worktree: &Worktree) -> bool {
        let mount_id = &worktree.repo.mount_id;
        let _one = self.making.lock().await;
        if self.on_branch(mount_id) {
            return true;
        }
        let Some(git) = &self.git else { return false };
        let branch = &worktree.repo.branch;
        if let Err(error) = worktree.git(git).run(&worktree.path, &["switch", "--quiet", "-c", branch], LOCAL_TIMEOUT).await {
            tracing::warn!("{}: {branch} wasn't made: {error}", worktree.repo.path);
            return false;
        }
        tracing::info!("{}: the conversation's branch {branch} was made.", worktree.repo.path);
        {
            let mut branches = self.branches.lock().unwrap();
            branches.on.insert(mount_id.clone());
            branches.untold.push(json!({ "mountId": mount_id, "branch": branch }));
        }
        self.store.update(&worktree.path, |record| record.detached = false);
        true
    }

    /// The branches made in this run that the API hasn't heard of yet (`POST …/github/branches`
    /// with `{ mountId, branch }`): each handed out once.
    pub fn branches_to_tell(&self) -> Vec<Value> {
        std::mem::take(&mut self.branches.lock().unwrap().untold)
    }

    /// The agent changes these files (resolved): each worktree holding one gets its branch.
    pub async fn changing(&self, paths: &[PathBuf]) {
        for worktree in &self.worktrees {
            if !self.on_branch(&worktree.repo.mount_id) && paths.iter().any(|path| inside(path, &worktree.path)) {
                self.make_branch(worktree).await;
            }
        }
    }

    /// The run's end: each worktree still with no branch that holds changes, or commits of its
    /// own (its HEAD off the base branch), gets it now.
    pub async fn branch_where_changed(&self) {
        let Some(git) = &self.git else { return };
        for worktree in &self.worktrees {
            if self.on_branch(&worktree.repo.mount_id) {
                continue;
            }
            let at = worktree.git(git);
            let changed = at.run(&worktree.path, &["status", "--porcelain"], LOCAL_TIMEOUT).await.is_ok_and(|status| !status.trim().is_empty());
            let base = format!("refs/remotes/origin/{}", worktree.repo.base_branch);
            if changed || is_ancestor(&at, &worktree.path, "HEAD", &base).await == Some(false) {
                self.make_branch(worktree).await;
            }
        }
    }

    /// What a permission ask is, for the repos: an edit inside a repo's own folder, or a command
    /// whose folder is one, is refused; so is a git command that makes or switches branches in a
    /// worktree. An edit inside a worktree, or a git command there that would commit or push,
    /// first puts the worktree on the conversation's branch when it has none yet. A `git push` is
    /// the conversation's branch from its worktree (the rule `git_push`), or refused.
    pub async fn judge(&self, tool: &ToolRef, call: &Value, folder: &Path) -> Verdict {
        if self.worktrees.is_empty() {
            return Verdict::Usual;
        }
        let input = call.get("rawInput").cloned().unwrap_or(Value::Null);
        // A tool outside this computer never gets a value from a private file.
        let leaves = tool.server != "sandbox" || matches!(tool.rule_key.as_str(), "webfetch" | "websearch");
        if leaves && let Some(name) = self.mask.named_in(&input) {
            return Verdict::Refuse(holds_value(&name));
        }
        if tool.server != "sandbox" {
            return Verdict::Usual;
        }
        if tool.rule_key == "edit" {
            let named = edited_paths(call);
            let paths: Vec<PathBuf> = named.iter().map(|named| resolve(Path::new(named), folder)).collect();
            if let Some(worktree) = paths.iter().find_map(|path| self.own_folder_holding(path)) {
                return Verdict::Refuse(work_in(&worktree.path, &worktree.own));
            }
            // git's own files in a worktree (its `.git` file, a `.git` inside it) are git's: what
            // they say would run as the person the next time git does.
            let lexical = |named: &str| crate::hook_protocol::normalize(&folder.join(named));
            if let Some(worktree) = named.iter().zip(&paths).find_map(|(named, path)| {
                let lexical = lexical(named);
                (names_git(Path::new(named)) || names_git(path)).then(|| self.worktree_holding(path).or_else(|| self.worktree_holding(&lexical))).flatten()
            }) {
                return Verdict::Refuse(gits_own(&worktree.path));
            }
            self.changing(&paths).await;
            return Verdict::Usual;
        }
        if tool.rule_key != "shell" {
            return Verdict::Usual;
        }
        let cwd = ["cwd", "Cwd", "workdir", "working_directory"]
            .iter()
            .find_map(|key| input.get(*key).and_then(Value::as_str))
            .filter(|cwd| !cwd.trim().is_empty())
            .map(|cwd| resolve(Path::new(cwd), folder));
        if let Some(cwd) = &cwd
            && let Some(worktree) = self.own_folder_holding(cwd)
        {
            return Verdict::Refuse(work_in(&worktree.path, &worktree.own));
        }
        let Some(command) = command_of(&input) else { return Verdict::Usual };
        // Its git commands in a worktree (in the run's folder when the ask doesn't say where).
        let in_worktrees: Vec<(git_push::GitCall, &Worktree)> = git_push::git_calls(&command, Some(cwd.as_deref().unwrap_or(folder)))
            .into_iter()
            .filter_map(|call| {
                let worktree = self.worktree_holding(&resolve(call.dir.as_deref()?, folder))?;
                Some((call, worktree))
            })
            .collect();
        if let Some((_, worktree)) = in_worktrees.iter().find(|(call, _)| call.makes_branches()) {
            return Verdict::Refuse(branch_only(&worktree.repo.branch));
        }
        for (_, worktree) in in_worktrees.iter().filter(|(call, _)| call.commits()) {
            self.make_branch(worktree).await;
        }
        let push = git_push::parse(&command, cwd.as_deref());
        if git_push::may_push(&command)
            && let Some(why) = self.private_in_any_push(&command, push.as_ref(), folder).await
        {
            return Verdict::Refuse(why);
        }
        let Some(push) = push else { return Verdict::Usual };
        let any_branch = self.worktrees[0].repo.branch.clone();
        let dir = push.dir.as_deref().map(|dir| resolve(dir, folder));
        let worktree = dir.as_deref().and_then(|dir| self.worktree_holding(dir));
        let branch = worktree.map_or(any_branch, |worktree| worktree.repo.branch.clone());
        if push.beyond_branches {
            return Verdict::Refuse(push_only(&branch));
        }
        // Where it runs, what it pushes, or to where: not said. The shell rule, as any command.
        let (Some(dir), Some(remote)) = (dir, push.remote.as_deref()) else { return Verdict::Usual };
        if push.refspecs.is_empty() {
            return Verdict::Usual;
        }
        let Some(worktree) = worktree else { return Verdict::Refuse(push_only(&branch)) };
        if remote != "origin" {
            return Verdict::Refuse(push_only(&branch));
        }
        let current = match &self.git {
            Some(git) => worktree.git(git).run(&dir, &["symbolic-ref", "--quiet", "--short", "HEAD"], LOCAL_TIMEOUT).await.ok().map(|name| name.trim().to_string()),
            None => None,
        };
        let own_branch = push.refspecs.iter().all(|refspec| {
            git_push::branches_of(refspec, current.as_deref()).is_some_and(|(source, destination)| source == branch && destination == branch)
        });
        if !own_branch {
            return Verdict::Refuse(push_only(&branch));
        }
        // Its folder after `cd x; …` isn't sure (a failed `cd` leaves it where it was): the shell
        // rule, never let go here.
        if !push.folder_sure {
            return Verdict::Usual;
        }
        let forced = push.forces && self.would_rewrite(worktree, &push.refspecs, current.as_deref()).await;
        Verdict::Push { mount_id: worktree.repo.mount_id.clone(), branch, forced }
    }

    /// Why a command that may push is refused, for what is private. Claude Code's shell stays where
    /// the last `cd` left it, so a push that doesn't name its folder may run in any worktree: then
    /// all of them are looked at, and only the one it names when it does.
    async fn private_in_any_push(&self, command: &str, push: Option<&git_push::PushCommand>, folder: &Path) -> Option<String> {
        // More than a push alone: what it would push isn't there to look at yet.
        if push.is_none() && !self.mask.is_empty() && git_push::git_calls(command, Some(folder)).iter().any(|call| call.subcommand == "push") {
            return Some(PUSH_ALONE.into());
        }
        let named = push.filter(|push| push.folder_sure).and_then(|push| push.dir.as_deref()).and_then(|dir| self.worktree_holding(&resolve(dir, folder)));
        let looked: Vec<&Worktree> = named.map_or_else(|| self.worktrees.iter().collect(), |worktree| vec![worktree]);
        for worktree in looked {
            if let Some(why) = self.private_in_push(worktree, "HEAD").await {
                return Some(why);
            }
        }
        None
    }

    /// Why a push of `source` from this worktree is refused: a commit GitHub doesn't have adds a
    /// file that holds keys, or a value out of a private file that isn't in the repo already.
    async fn private_in_push(&self, worktree: &Worktree, source: &str) -> Option<String> {
        let at = worktree.git(self.git.as_ref()?);
        let dir = &worktree.path;
        let not_there = [source, "--not", "--remotes=origin"];
        let undo = format!("Take it out of the commits, such as with `git reset --soft origin/{}` and a new commit, then push again.", worktree.repo.base_branch);
        let mut names = vec!["log", "-c", "--format=", "--name-only", "--no-renames", "--diff-filter=A", "-z"];
        names.extend(not_there);
        match at.run(dir, &names, LOCAL_TIMEOUT).await {
            Ok(added) => {
                if let Some(path) = added.split(['\0', '\n']).find(|path| !path.is_empty() && is_private(path, worktree)) {
                    return Some(format!("It would put {path} on GitHub, a file that holds keys. {undo}"));
                }
            }
            Err(error) => return Some(format!("What it would push couldn't be checked for private files: {error}")),
        }
        if self.mask.is_empty() {
            return None;
        }
        let mut changes = vec!["log", "-c", "--format=", "-p", "-U0", "--no-color", "--no-ext-diff", "--no-textconv"];
        changes.extend(not_there);
        let hits = tokio::time::timeout(PUSH_TIMEOUT, self.values_in(&at, dir, &changes)).await.unwrap_or_default();
        for (name, value) in hits {
            // An example's value that the repo has already tells nobody anything new.
            let base = format!("refs/remotes/origin/{}", worktree.repo.base_branch);
            if !in_tree(&at, dir, &base, &value).await {
                return Some(format!("It would put the value of {name}, from a private file, on GitHub. {undo}"));
            }
        }
        None
    }

    /// The values that lines added in a diff hold, each once, as (name, value).
    async fn values_in(&self, git: &Git, dir: &Path, args: &[&str]) -> Vec<(String, String)> {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let mut found: Vec<(String, String)> = Vec::new();
        let Ok(mut child) = git.command_in(dir).args(args).stderr(std::process::Stdio::null()).spawn() else { return found };
        let Some(out) = child.stdout.take() else { return found };
        let mut out = BufReader::new(out);
        let (mut line, mut read) = (Vec::new(), 0);
        while read < MAX_READ_OF_PUSH {
            line.clear();
            match out.read_until(b'\n', &mut line).await {
                Ok(0) | Err(_) => break,
                Ok(count) => read += count,
            }
            // `+` in a commit's own changes, `++` or ` +` in a merge's.
            if line.first() != Some(&b'+') && !line.starts_with(b" +") {
                continue;
            }
            let text = String::from_utf8_lossy(&line);
            for (name, value) in self.mask.all_in(&text) {
                if !found.iter().any(|(_, known)| known == value) {
                    found.push((name.to_string(), value.to_string()));
                }
            }
        }
        let _ = child.kill().await;
        found
    }

    /// Whether a forcing push of the conversation's branch would rewrite it on GitHub: the branch
    /// is there, and what the push sends doesn't hold it. When git can't tell (GitHub can't be
    /// asked, a commit isn't here), it would: the push asks as a rewrite.
    async fn would_rewrite(&self, worktree: &Worktree, refspecs: &[String], current: Option<&str>) -> bool {
        let Some(git) = &self.git else { return true };
        let branch = &worktree.repo.branch;
        let remote = match ls_remote(&worktree.git(git), &worktree.path, branch).await {
            Ok(Some(remote)) => remote,
            // Not on GitHub yet: nothing there to rewrite.
            Ok(None) => return false,
            Err(_) => return true,
        };
        if rev_parse(git, &worktree.clone, &remote).await.is_none() {
            let _ = git.run(&worktree.clone, &["fetch", "--quiet", "origin", branch], REMOTE_TIMEOUT).await;
        }
        for refspec in refspecs {
            let source = refspec.strip_prefix('+').unwrap_or(refspec);
            let source = source.split_once(':').map_or(source, |(source, _)| source);
            let source = match source {
                "HEAD" | "@" => current.map_or_else(|| "HEAD".to_string(), |current| format!("refs/heads/{current}")),
                other if other.starts_with("refs/") => other.to_string(),
                other => format!("refs/heads/{other}"),
            };
            let Some(sent) = rev_parse(&worktree.git(git), &worktree.path, &source).await else { return true };
            if is_ancestor(git, &worktree.clone, &remote, &sent).await != Some(true) {
                return true;
            }
        }
        false
    }

    /// A task's leftovers, committed in each worktree when the agent finished (`git add -A`),
    /// as the context's author with its commit message (contracts/github.md, "Checkouts", step
    /// 4). `author` and `message` stand in when the context names none.
    pub async fn commit_leftovers(&self, author: &str, message: &str) {
        for worktree in &self.worktrees {
            if let Err(error) = self.commit(worktree, author, message, true).await {
                tracing::warn!("{}: the leftovers weren't committed: {error}", worktree.repo.path);
            }
        }
    }

    /// Commits everything uncommitted in one worktree (`git add -A`, `--no-verify`), as the
    /// context's author, else `author` for the person at the agents' address. The message is the
    /// context's commit message when `context_message` says so and it has one, else `message`.
    /// Returns whether there was anything to commit; an error when there is, and the worktree
    /// isn't on the conversation's branch.
    pub async fn commit(&self, worktree: &Worktree, author: &str, message: &str, context_message: bool) -> Result<bool, String> {
        let git = self.git.as_ref().ok_or(crate::folders::git::missing_message())?;
        let at = worktree.git(git);
        let status = at.run(&worktree.path, &["status", "--porcelain"], LOCAL_TIMEOUT).await?;
        if status.trim().is_empty() {
            return Ok(false);
        }
        if !self.on_branch(&worktree.repo.mount_id) {
            return Err(format!("The worktree isn't on {} yet.", worktree.repo.branch));
        }
        let (name, email) = worktree.repo.author.clone().unwrap_or_else(|| (author.to_string(), AGENT_EMAIL.to_string()));
        let message = worktree.repo.commit_message.clone().filter(|_| context_message).unwrap_or_else(|| message.to_string());
        at.run(&worktree.path, &["add", "-A"], LOCAL_TIMEOUT).await?;
        let held_back = new_private_files(&at, &worktree.path, worktree).await?;
        for path in &held_back {
            at.run(&worktree.path, &["rm", "--cached", "--quiet", "--", &format!(":(literal){path}")], LOCAL_TIMEOUT).await?;
        }
        if !held_back.is_empty() {
            tracing::info!("{}: left out of the commit, as files that hold keys: {}", worktree.repo.path, held_back.join(", "));
            if at.run(&worktree.path, &["diff", "--cached", "--quiet"], LOCAL_TIMEOUT).await.is_ok() {
                return Ok(false);
            }
        }
        let (user, mail) = (format!("user.name={name}"), format!("user.email={email}"));
        let args = ["-c", &user, "-c", &mail, "-c", "commit.gpgsign=false", "commit", "--quiet", "--no-verify", "-m", &message];
        at.run(&worktree.path, &args, LOCAL_TIMEOUT).await.map(|_| true)
    }

    /// What each worktree has committed and not on GitHub: the pushes the run's end makes.
    pub async fn pending(&self) -> Vec<Pending> {
        let mut pending = Vec::new();
        for worktree in &self.worktrees {
            if let Ok(Some(one)) = self.pending_in(worktree).await {
                pending.push(one);
            }
        }
        pending
    }

    /// What one worktree has committed and not on GitHub: None when GitHub has it all already, or
    /// the worktree has no branch. An error when GitHub couldn't be asked.
    pub async fn pending_in(&self, worktree: &Worktree) -> Result<Option<Pending>, String> {
        let git = self.git.as_ref().ok_or(crate::folders::git::missing_message())?;
        if !self.on_branch(&worktree.repo.mount_id) {
            return Ok(None);
        }
        let branch = &worktree.repo.branch;
        let Some(local) = rev_parse(git, &worktree.clone, &format!("refs/heads/{branch}")).await else { return Ok(None) };
        let remote = ls_remote(&worktree.git(git), &worktree.path, branch).await?;
        if remote.as_deref() == Some(local.as_str()) {
            return Ok(None);
        }
        let base = format!("refs/remotes/origin/{}", worktree.repo.base_branch);
        let (commits, forced) = match &remote {
            None => (count(git, &worktree.clone, &[&local, &format!("^{base}")]).await, false),
            Some(remote) => {
                if rev_parse(git, &worktree.clone, remote).await.is_none() {
                    let _ = git.run(&worktree.clone, &["fetch", "--quiet", "origin", branch], REMOTE_TIMEOUT).await;
                }
                // Behind GitHub, with nothing of its own: nothing to push.
                if is_ancestor(git, &worktree.clone, &local, remote).await == Some(true) {
                    return Ok(None);
                }
                let forced = is_ancestor(git, &worktree.clone, remote, &local).await != Some(true);
                (count(git, &worktree.clone, &[&local, &format!("^{remote}")]).await, forced)
            }
        };
        // A new branch with no commits of its own isn't worth one on GitHub.
        if remote.is_none() && commits == 0 {
            return Ok(None);
        }
        Ok(Some(Pending {
            mount_id: worktree.repo.mount_id.clone(),
            repo: worktree.repo.repo.clone(),
            branch: branch.clone(),
            base_branch: worktree.repo.base_branch.clone(),
            commits,
            forced,
            local,
            remote,
        }))
    }

    /// Pushes one pending branch with the person's git: `git push origin <branch>`, with a lease on
    /// what GitHub had when it rewrites the branch.
    pub async fn push(&self, pending: &Pending) -> Result<(), String> {
        let git = self.git.as_ref().ok_or(crate::folders::git::missing_message())?;
        let worktree = self.worktrees.iter().find(|worktree| worktree.repo.mount_id == pending.mount_id).ok_or("That repo has no worktree.")?;
        if let Some(why) = self.private_in_push(worktree, &format!("refs/heads/{}", pending.branch)).await {
            return Err(why);
        }
        let refspec = format!("refs/heads/{0}:refs/heads/{0}", pending.branch);
        let lease = pending.remote.as_ref().map(|remote| format!("--force-with-lease=refs/heads/{}:{remote}", pending.branch));
        let mut args = vec!["push", "--quiet"];
        if pending.forced
            && let Some(lease) = &lease
        {
            args.push(lease);
        }
        args.extend(["origin", &refspec]);
        worktree.git(git).run(&worktree.path, &args, PUSH_TIMEOUT).await.map(|_| ())
    }

    /// What the API hears of a repo's branch since it last heard (`POST …/github/pushes`):
    /// `{ mountId, branch, before, after, commits, forced }`, or None when GitHub has nothing new
    /// (or the worktree has no branch).
    pub async fn news(&self, mount_id: &str) -> Option<Value> {
        let git = self.git.as_ref()?;
        if !self.on_branch(mount_id) {
            return None;
        }
        let worktree = self.worktrees.iter().find(|worktree| worktree.repo.mount_id == mount_id)?;
        let branch = &worktree.repo.branch;
        let now = ls_remote(&worktree.git(git), &worktree.path, branch).await.ok()??;
        let before = self.told.lock().unwrap().get(mount_id).cloned().flatten();
        if before.as_deref() == Some(now.as_str()) {
            return None;
        }
        if rev_parse(git, &worktree.clone, &now).await.is_none() {
            let _ = git.run(&worktree.clone, &["fetch", "--quiet", "origin", branch], REMOTE_TIMEOUT).await;
        }
        let base = format!("refs/remotes/origin/{}", worktree.repo.base_branch);
        let (commits, forced) = match &before {
            None => (count(git, &worktree.clone, &[&now, &format!("^{base}")]).await, false),
            Some(before) => {
                let forced = is_ancestor(git, &worktree.clone, before, &now).await != Some(true);
                (count(git, &worktree.clone, &[&now, &format!("^{before}")]).await, forced)
            }
        };
        self.told.lock().unwrap().insert(mount_id.to_string(), Some(now.clone()));
        self.store.update(&worktree.path, |record| record.pushed = true);
        Some(json!({
            "mountId": mount_id,
            "branch": branch,
            "before": before.unwrap_or_else(|| NO_COMMIT.to_string()),
            "after": now,
            "commits": commits,
            "forced": forced,
        }))
    }

    /// Notes each worktree's uncommitted work for the folder's page, at the run's end.
    pub async fn note_changes(&self) {
        let Some(git) = &self.git else { return };
        for worktree in &self.worktrees {
            if let Ok(status) = worktree.git(git).run(&worktree.path, &["status", "--porcelain"], LOCAL_TIMEOUT).await {
                let changed = !status.trim().is_empty();
                self.store.update(&worktree.path, |record| record.changed = changed);
            }
        }
    }
}

/// The most private files the agent is told by name, per repo.
const PRIVATE_NAMED: usize = 20;
/// How much of a push's changes is read for values; past it the names of its files still count.
const MAX_READ_OF_PUSH: usize = 64 * 1024 * 1024;

/// Why a push together with other commands is refused when the repos have private files.
pub const PUSH_ALONE: &str = "Push in a command of its own, after the commit: Otterflo first checks that nothing from a private file goes out.";

/// Why something that would leave this computer is refused.
fn holds_value(name: &str) -> String {
    format!("It holds the value of {name}, from a private file. That stays on this computer: say the key's name instead.")
}

/// New files in the index whose names say they hold keys, and the run's own private files.
async fn new_private_files(git: &Git, dir: &Path, worktree: &Worktree) -> Result<Vec<String>, String> {
    let added = git.run(dir, &["diff", "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z"], LOCAL_TIMEOUT).await?;
    Ok(added.split('\0').filter(|path| !path.is_empty() && is_private(path, worktree)).map(str::to_string).collect())
}

/// Whether a file new to the repo is one that never goes into a commit.
fn is_private(path: &str, worktree: &Worktree) -> bool {
    is_private_file(path) || worktree.private.files.iter().any(|private| private == path)
}

/// The files an edit names: its locations, its diffs and its input's path fields.
pub fn edited_paths(call: &Value) -> Vec<String> {
    let mut paths: Vec<String> = Vec::new();
    if let Some(locations) = call.get("locations").and_then(Value::as_array) {
        paths.extend(locations.iter().filter_map(|location| location.get("path").and_then(Value::as_str)).map(str::to_string));
    }
    if let Some(content) = call.get("content").and_then(Value::as_array) {
        paths.extend(
            content
                .iter()
                .filter(|item| item.get("type").and_then(Value::as_str) == Some("diff"))
                .filter_map(|item| item.get("path").and_then(Value::as_str))
                .map(str::to_string),
        );
    }
    if let Some(input) = call.get("rawInput") {
        for key in ["file_path", "path", "filePath", "notebook_path", "source", "destination", "new_path", "old_path"] {
            if let Some(path) = input.get(key).and_then(Value::as_str).filter(|path| !path.trim().is_empty()) {
                paths.push(path.to_string());
            }
        }
    }
    paths
}

/// A command ask's words: Claude Code's and Codex's `command` (a string, or Codex's argument list,
/// `["bash", "-lc", "<command>"]`), Antigravity's `CommandLine`.
/// A shell's name from its path: `C:\Windows\System32\cmd.exe` is `cmd`, `/bin/bash` is `bash`.
fn shell_name(shell: &str) -> String {
    let name = shell.rsplit(['/', '\\']).next().unwrap_or(shell).to_ascii_lowercase();
    name.strip_suffix(".exe").map(str::to_string).unwrap_or(name)
}

fn command_of(input: &Value) -> Option<String> {
    for key in ["command", "cmd", "CommandLine"] {
        match input.get(key) {
            Some(Value::String(command)) => return Some(command.clone()),
            Some(Value::Array(parts)) => {
                let parts: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
                return match parts.as_slice() {
                    [shell, flag, command] if shell_name(shell).ends_with("sh") && matches!(*flag, "-c" | "-lc") => Some(command.to_string()),
                    // Windows: PowerShell's and cmd's own forms.
                    [shell, flag, command]
                        if matches!(shell_name(shell).as_str(), "powershell" | "pwsh") && matches!(flag.to_ascii_lowercase().as_str(), "-command" | "-c") =>
                    {
                        Some(command.to_string())
                    }
                    [shell, flag, command] if shell_name(shell) == "cmd" && flag.eq_ignore_ascii_case("/c") => Some(command.to_string()),
                    // Words that hold spaces can't be read back as one command line.
                    parts if parts.iter().all(|part| !part.contains(char::is_whitespace)) => Some(parts.join(" ")),
                    _ => None,
                };
            }
            _ => {}
        }
    }
    None
}

/// A path as one shell word, quoted when it needs it.
fn shell_word(text: &str) -> String {
    if text.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+@".contains(c)) { text.to_string() } else { format!("'{}'", text.replace('\'', "'\\''")) }
}

/// The rule a push follows (contracts/agent-runs.md, "Rule keys"): `git_push`, the run's own rule
/// for it when there is one; with none, `*`; with neither, the API's default, Allowed (decided
/// 2026-12-03), as the runner's git proxy has it. A push that rewrites the branch (`forced`)
/// follows the stricter of `git_push` and `git_force_push`, which asks when nothing is set.
pub fn push_rule(rules: &Rules, forced: bool) -> Rule {
    if forced { rules.git_push().stricter(rules.git_force_push()) } else { rules.git_push() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(branch: &str, message: Option<&str>) -> RunRepo {
        RunRepo {
            mount_id: "m1".into(),
            path: "/Engineering/app".into(),
            repo: "acme/app".into(),
            base_branch: "main".into(),
            branch: branch.into(),
            branch_made: true,
            author: None,
            commit_message: message.map(str::to_string),
        }
    }

    #[test]
    fn reads_the_contexts_repos() {
        let context = json!({ "repos": [
            { "mountId": "m1", "path": "/Engineering/app", "repo": "acme/app", "baseBranch": "main", "branch": "otterflo/DEV-12-fix", "gitProxyUrl": null, "gitToken": null,
              "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" }, "commitMessage": "DEV-12 Fix the login page" },
            { "mountId": "m2", "path": "/Engineering/api", "repo": "acme/api", "baseBranch": "main" },
            { "mountId": "m3", "path": "/Engineering/web", "repo": "acme/web", "baseBranch": "main", "branch": "otterflo/chat-3f2a9c41-web", "branchMade": false },
        ] });
        let repos = RunRepo::list(&context);
        assert_eq!(repos.len(), 2, "one without a branch name is left out");
        assert_eq!(repos[0].author, Some(("Claude Code for Alex Morgan".into(), "agents@otterflo.invalid".into())));
        assert!(repos[0].branch_made, "missing: made, as an API from before says");
        assert!(!repos[1].branch_made);
        assert_eq!(repos[1].branch, "otterflo/chat-3f2a9c41-web");
        assert!(RunRepo::list(&json!({})).is_empty());
    }

    #[test]
    fn names_the_conversation() {
        let chat = "3f2a9c41-7d1e-4b6a-9c0d-1e2f3a4b5c6d";
        assert_eq!(conversation("chat", Some(chat), None, &[]).as_deref(), Some("chat-3f2a9c41"));
        assert_eq!(conversation("task", None, Some(chat), &[repo("otterflo/DEV-12-fix", Some("DEV-12 Fix the login page"))]).as_deref(), Some("task-DEV-12"));
        assert_eq!(conversation("task", None, Some(chat), &[repo("otterflo/ENG2-7-fix-it", None)]).as_deref(), Some("task-ENG2-7"));
        assert_eq!(conversation("task", None, Some(chat), &[repo("otterflo/DEV-12", None)]).as_deref(), Some("task-DEV-12"));
        assert_eq!(conversation("task", None, Some(chat), &[repo("alex/rate-limits", None)]).as_deref(), Some("task-3f2a9c41"));
        assert_eq!(conversation("task", None, None, &[]), None);
        assert_eq!(conversation("chat", Some("../../x"), None, &[]), None);
        assert_eq!(conversation("routine", None, None, &[]), None);
    }

    #[test]
    fn places_worktrees_by_drive_or_folder() {
        let drive = RepoHome::for_drive(Path::new("/Users/alex/Otterflo/Acme Software"), Path::new("/Users/alex/Otterflo/.repos")).unwrap();
        assert_eq!(drive.clones, Path::new("/Users/alex/Otterflo/.repos/Acme Software"));
        assert_eq!(drive.worktrees, Path::new("/Users/alex/Otterflo/.repos/.worktrees"));
        let folder = RepoHome::for_folder(Path::new("/Users/alex/Code/acme"));
        assert_eq!((folder.clones.as_path(), folder.worktrees.as_path()), (Path::new("/Users/alex/Code/acme"), Path::new("/Users/alex/Code/acme/.otterflo/worktrees")));
    }

    #[cfg(unix)]
    #[test]
    fn resolves_paths_through_links_as_far_as_they_go() {
        let dir = tempfile::tempdir().unwrap();
        let real = crate::platform::canonical(dir.path()).unwrap();
        std::fs::create_dir_all(real.join("clone/src")).unwrap();
        std::os::unix::fs::symlink(real.join("clone"), real.join("link")).unwrap();
        assert_eq!(resolve(Path::new("link/src/new/file.ts"), &real), real.join("clone/src/new/file.ts"));
        assert_eq!(resolve(Path::new("/x/../y"), Path::new("/")), Path::new("/y"));
        assert!(inside(Path::new("/A/Clone/src"), Path::new("/a/clone")));
        assert!(!inside(Path::new("/a/clones"), Path::new("/a/clone")));
        assert!(!inside(Path::new("/a"), Path::new("/a/clone")));
    }

    #[test]
    fn knows_gits_own_files_in_any_letter_case() {
        for path in [".git", "/w/.git", "/w/sub/.git/config", "/w/.GIT/hooks/pre-push", "/w/.g\u{200d}it/config", "/w/.git\u{feff}/HEAD", "a/../.git"] {
            assert!(names_git(Path::new(path)), "{path}");
        }
        for path in ["/w/.gitignore", "/w/.github/workflows/ci.yml", "/w/.gitmodules", "/w/app.git/config", "/w/git/config", "/w/x.git"] {
            assert!(!names_git(Path::new(path)), "{path}");
        }
        assert_eq!(gits_own(Path::new("/w")), "Otterflo keeps git's own files (.git) in /w as git left them: change the repo with git commands there.");
    }

    #[test]
    fn reads_each_agents_command() {
        assert_eq!(command_of(&json!({ "command": "git push origin b" })).as_deref(), Some("git push origin b"));
        assert_eq!(command_of(&json!({ "command": ["bash", "-lc", "git push origin b"] })).as_deref(), Some("git push origin b"));
        assert_eq!(command_of(&json!({ "command": ["git", "push", "origin", "b"] })).as_deref(), Some("git push origin b"));
        assert_eq!(command_of(&json!({ "command": ["git", "commit", "-m", "two words"] })), None);
        assert_eq!(command_of(&json!({ "CommandLine": "git status", "Cwd": "/x" })).as_deref(), Some("git status"));
        assert_eq!(shell_word("/Users/alex/Otterflo/.repos/.worktrees/task-DEV-12/app"), "/Users/alex/Otterflo/.repos/.worktrees/task-DEV-12/app");
        assert_eq!(shell_word("/Users/alex/Acme Software/app"), "'/Users/alex/Acme Software/app'");
    }

    #[test]
    fn reads_a_branchs_pull_request_from_the_apis_answer() {
        let answer = json!([
            { "mountId": "m1", "branch": "otterflo/DEV-12-fix", "pullRequest": { "number": 14, "state": "merged" } },
            { "mountId": "m2", "branch": "otterflo/DEV-12-fix", "pullRequest": null },
            { "mountId": "m3", "branch": "otterflo/DEV-12-fix", "pullRequest": { "number": 15, "state": "open" } },
            { "mountId": "m4", "branch": "otterflo/DEV-12-fix", "pullRequest": { "number": 16, "state": "closed" } },
        ]);
        assert_eq!(pull_request_in(&answer, "m1", "otterflo/DEV-12-fix"), Some(PullRequest::Merged));
        assert_eq!(pull_request_in(&answer, "m2", "otterflo/DEV-12-fix"), Some(PullRequest::None));
        assert_eq!(pull_request_in(&answer, "m3", "otterflo/DEV-12-fix"), Some(PullRequest::Open));
        assert_eq!(pull_request_in(&answer, "m4", "otterflo/DEV-12-fix"), Some(PullRequest::Closed));
        assert_eq!(pull_request_in(&answer, "m1", "otterflo/DEV-13-other"), None, "another branch: unknown");
        assert_eq!(pull_request_in(&json!({ "error": {} }), "m1", "otterflo/DEV-12-fix"), None);
        let record = |place: &str| WorktreeRecord {
            path: "/w".into(),
            clone: "/c".into(),
            root: "/".into(),
            place_id: place.into(),
            mount_id: "m1".into(),
            repo: "acme/app".into(),
            branch: "b".into(),
            base_branch: "main".into(),
            conversation: "task-DEV-12".into(),
            last_run_at: 0,
            pushed: false,
            changed: false,
            task_id: None,
            chat_id: None,
            detached: false,
        };
        assert_eq!(record("u1.w1").account(), Some(("u1", "w1")));
        assert_eq!(record("nothing").account(), None);
        // A record from before `detached`: on its branch.
        let old: WorktreeRecord = serde_json::from_value(json!({ "path": "/w", "clone": "/c", "root": "/", "placeId": "u1.w1", "mountId": "m1", "repo": "acme/app",
            "branch": "b", "baseBranch": "main", "conversation": "task-DEV-12", "lastRunAt": 0 }))
        .unwrap();
        assert!(!old.detached);
        assert_eq!(serde_json::to_value(record("u1.w1")).unwrap()["detached"], false);
    }

    #[test]
    fn pushes_are_allowed_unless_a_rule_says_otherwise() {
        let rules = |value: Value| Rules::from_context(&value);
        assert_eq!(push_rule(&rules(json!({})), false), Rule::Allowed);
        assert_eq!(push_rule(&rules(json!({ "shell": "ask" })), false), Rule::Allowed);
        // A `*` decides for a push with no rule of its own, as it does on the runner (the API writes
        // `git_push` out for every run, so this only holds for a run that came without it).
        assert_eq!(push_rule(&rules(json!({ "*": "ask", "shell": "ask" })), false), Rule::Ask);
        assert_eq!(push_rule(&rules(json!({ "*": "allowed" })), false), Rule::Allowed);
        assert_eq!(push_rule(&rules(json!({ "git_push": "ask" })), false), Rule::Ask);
        assert_eq!(push_rule(&rules(json!({ "git_push": "off" })), false), Rule::Off);
        assert_eq!(push_rule(&rules(json!({ "*": "off" })), false), Rule::Off);
        assert_eq!(push_rule(&rules(json!({ "*": "off", "git_push": "allowed" })), false), Rule::Allowed);
    }

    #[test]
    fn a_push_that_rewrites_the_branch_follows_the_stricter_rule_and_asks_by_default() {
        let rules = |value: Value| Rules::from_context(&value);
        assert_eq!(push_rule(&rules(json!({})), true), Rule::Ask);
        assert_eq!(push_rule(&rules(json!({ "git_force_push": "allowed" })), true), Rule::Allowed);
        assert_eq!(push_rule(&rules(json!({ "git_push": "ask", "git_force_push": "allowed" })), true), Rule::Ask);
        assert_eq!(push_rule(&rules(json!({ "git_push": "allowed", "git_force_push": "off" })), true), Rule::Off);
        assert_eq!(push_rule(&rules(json!({ "*": "allowed" })), true), Rule::Allowed);
        // Its rule never touches an ordinary push.
        assert_eq!(push_rule(&rules(json!({ "git_force_push": "off" })), false), Rule::Allowed);
    }
}
