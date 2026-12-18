//! Mirror reads (contracts/github.md, "Reads", "Mirror reads"): the API asks the server runners,
//! over Redis, for a mounted repo's branches, one folder, one file or a compare, and a runner
//! answers from its mirror of the repo (`git_mirror.rs`), the bare repo its git proxy serves
//! fetches from. No GitHub call, and it works while GitHub is out of reach.
//!
//! - Requests and replies are sealed with the data sources' key (`sources::protocol::Sealer`),
//!   with `git-request:<id>` and `git-reply:<id>` as additional data: a request may carry the
//!   upstream's `Authorization` header, so the runner can fetch what is new first.
//! - A runner without a mirror ready says so (`no_mirror`), and starts one in the background when
//!   the request carries an upstream; the API reads GitHub's REST meanwhile.
//! - Every `git` runs with the mirror's clean environment, refs resolved to commit ids before use
//!   and paths as literal pathspecs, so a name is never read as an option or a pattern.

use crate::git_mirror::{GitOutput, Mirrors, Upstream, git};
use crate::sources::protocol::Sealer;
use redis::aio::{ConnectionManager, MultiplexedConnection};
use redis::streams::{StreamId, StreamReadReply};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

/// API → runners: `id` and `sealed`, read with the runners' consumer group.
pub const REQUESTS_STREAM: &str = "otterflo:git-requests";
/// The runners that serve mirror reads, scored by the time (ms) until which they do.
pub const READERS: &str = "otterflo:git-readers";
/// The runners' consumer group, as for runs and sources.
pub const GROUP: &str = "runner";
/// Reads a runner works on at once.
pub const CONCURRENCY: usize = 8;
/// How long a reply waits in Redis for the API.
pub const REPLY_TTL_SECONDS: u64 = 60;
/// A file's text: its first 1 MiB.
pub const FILE_BYTES: usize = 1024 * 1024;
/// A folder's last commits come from one walk of at most this many commits.
pub const LOG_COMMITS: usize = 2000;
/// A refresh the request asked for is waited for this long, then the mirror answers as it is.
pub const REFRESH_WAIT: Duration = Duration::from_secs(2);
/// Branches a `branches` read lists.
pub const MAX_BRANCHES: usize = 1000;
/// Heads a `compare` read takes.
pub const MAX_HEADS: usize = 100;
const BLOCK_MS: usize = 2_000;
/// The runner says it reads for this long, every `RENEW_EVERY`.
const READER_TTL_MS: i64 = 30_000;
const RENEW_EVERY: Duration = Duration::from_secs(10);

/// runner → API: the list the API waits on for request `id`.
pub fn reply_key(id: &str) -> String {
    format!("otterflo:git-replies:{id}")
}

pub fn request_aad(id: &str) -> String {
    format!("git-request:{id}")
}

pub fn reply_aad(id: &str) -> String {
    format!("git-reply:{id}")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Op {
    Branches,
    Tree,
    File,
    Compare,
    /// contracts/git-changes.md, "Mirror reads added": a diff with the turn report's caps.
    Diff,
    /// `base..head`'s commits, newest first.
    Log,
    /// Whether `head` merges into `base` cleanly.
    #[serde(rename = "merge_check")]
    MergeCheck,
}

#[derive(Clone, Deserialize)]
pub struct UpstreamSpec {
    pub url: String,
    /// Never logged.
    pub authorization: String,
}

/// A read, as the API sends it. No Debug: it may hold the upstream's header.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub id: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub op: Op,
    pub workspace_id: String,
    pub repo: String,
    pub default_branch: String,
    #[serde(default)]
    pub upstream: Option<UpstreamSpec>,
    #[serde(default, rename = "ref")]
    pub reference: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub offset: Option<usize>,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub base: Option<String>,
    #[serde(default)]
    pub heads: Option<Vec<String>>,
    /// `diff`, `log` and `merge_check`: what `base` is compared with.
    #[serde(default)]
    pub head: Option<String>,
    /// `diff`: from the merge base of `base` and `head` (true, the default) or from `base`.
    #[serde(default)]
    pub three_dot: Option<bool>,
    /// `diff`: files listed, at most `MAX_DIFF_FILES`.
    #[serde(default)]
    pub max_files: Option<usize>,
    /// `log`: commits listed, 1 to `MAX_LOG`.
    #[serde(default)]
    pub max: Option<usize>,
}

/// Files a `diff` read lists.
pub const MAX_DIFF_FILES: usize = 1000;
/// Commits a `log` read lists.
pub const MAX_LOG: usize = 250;
/// Paths a `merge_check` read names.
pub const MAX_CONFLICTS: usize = 50;

/// Why a read wasn't answered from the mirror.
#[derive(Debug, PartialEq, Eq)]
pub enum ReadError {
    /// No mirror ready here; `warming` when one is being made.
    NoMirror {
        warming: bool,
    },
    NotFound(String),
    Invalid(String),
    Failed(String),
}

impl ReadError {
    fn json(&self) -> Value {
        let (code, message, warming) = match self {
            ReadError::NoMirror { warming } => (
                "no_mirror",
                "This runner has no mirror of the repo ready.".to_string(),
                Some(*warming),
            ),
            ReadError::NotFound(message) => ("not_found", message.clone(), None),
            ReadError::Invalid(message) => ("invalid", message.clone(), None),
            ReadError::Failed(message) => ("failed", message.clone(), None),
        };
        let mut error = json!({ "code": code, "message": message });
        if let Some(warming) = warming {
            error["warming"] = json!(warming);
        }
        json!({ "ok": false, "error": error })
    }
}

impl From<String> for ReadError {
    fn from(message: String) -> Self {
        ReadError::Failed(message)
    }
}

// --- names -------------------------------------------------------------------------------------

/// A branch, tag or commit name as git allows it, at most 255 characters.
pub fn valid_ref(name: &str) -> bool {
    if name.is_empty() || name.len() > 255 || name == "@" {
        return false;
    }
    if name.starts_with('-')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name.ends_with(".lock")
        || name.contains("..")
        || name.contains("//")
        || name.contains("@{")
    {
        return false;
    }
    if name
        .chars()
        .any(|c| c.is_ascii_control() || " ~^:?*[\\".contains(c))
    {
        return false;
    }
    name.split('/').all(|part| !part.starts_with('.'))
}

/// A path inside the repo from its top, "" for the top; None when it isn't one.
pub fn valid_path(path: &str) -> Option<String> {
    let trimmed = path.trim().trim_matches('/');
    if trimmed.is_empty() {
        return Some(String::new());
    }
    if trimmed.len() > 4096 || trimmed.contains('\0') {
        return None;
    }
    let names: Vec<&str> = trimmed.split('/').collect();
    if names.iter().any(|name| {
        name.is_empty() || *name == "." || *name == ".." || name.eq_ignore_ascii_case(".git")
    }) {
        return None;
    }
    Some(names.join("/"))
}

fn is_sha(name: &str) -> bool {
    name.len() == 40
        && name
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// A literal pathspec: no globs, no magic.
fn literal(path: &str) -> String {
    format!(":(literal){path}")
}

/// UTF-8 text of `bytes`, without a character the cut split in two at the end.
fn text_of(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(error) if error.error_len().is_none() => {
            String::from_utf8_lossy(&bytes[..error.valid_up_to()]).into_owned()
        }
        Err(_) => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// The line numbers a unified diff adds or changes on its new side.
pub fn added_lines(diff: &str) -> Vec<u64> {
    let mut added = Vec::new();
    let mut line = 0u64;
    let mut in_hunk = false;
    for text in diff.lines() {
        if let Some(rest) = text.strip_prefix("@@ ") {
            // @@ -a[,b] +c[,d] @@
            let start = rest
                .split_whitespace()
                .find(|part| part.starts_with('+'))
                .and_then(|part| part[1..].split(',').next())
                .and_then(|n| n.parse().ok());
            if let Some(start) = start {
                line = start;
                in_hunk = true;
            }
            continue;
        }
        if !in_hunk {
            continue;
        }
        if text.starts_with('+') {
            added.push(line);
            line += 1;
        } else if text.starts_with(' ') {
            line += 1;
        }
    }
    added
}

// --- the reads -----------------------------------------------------------------------------------

/// Serves reads from the runner's mirrors. Shared by the Redis worker and the tests.
pub struct Reader {
    mirrors: Arc<Mirrors>,
    /// Mirrors being made, so a second request doesn't start another.
    warming: Arc<Mutex<HashSet<PathBuf>>>,
    /// Mirrors a read is fetching into: one fetch at a time, so reads while GitHub hangs don't
    /// queue fetches behind each other.
    refreshing: Arc<Mutex<HashSet<PathBuf>>>,
}

impl Reader {
    pub fn new(mirrors: Arc<Mirrors>) -> Reader {
        Reader {
            mirrors,
            warming: Arc::default(),
            refreshing: Arc::default(),
        }
    }

    fn home(&self) -> &Path {
        self.mirrors.root()
    }

    async fn run(&self, dir: &Path, args: &[&str]) -> Result<GitOutput, ReadError> {
        git(self.home(), dir, args, None, None)
            .await
            .map_err(ReadError::Failed)
    }

    /// One read: the reply's JSON, `{ ok, result, fetchedAt }` or `{ ok: false, error }`.
    pub async fn serve(&self, request: &Request) -> Value {
        match self.answer(request).await {
            Ok((result, fetched_at)) => {
                json!({ "ok": true, "result": result, "fetchedAt": fetched_at })
            }
            Err(error) => error.json(),
        }
    }

    async fn answer(&self, request: &Request) -> Result<(Value, Option<String>), ReadError> {
        if !valid_ref(&request.default_branch) {
            return Err(ReadError::Invalid(
                "The default branch isn't a branch name.".into(),
            ));
        }
        let mirror = self.mirrors.path(&request.workspace_id, &request.repo);
        let upstream = request.upstream.as_ref().map(|spec| Upstream {
            url: spec.url.clone(),
            authorization: spec.authorization.clone(),
        });
        let default_tip = self.mirrors.tip(&mirror, &request.default_branch).await;
        let Some(default_tip) = default_tip else {
            return Err(ReadError::NoMirror {
                warming: self.warm(&mirror, &request.default_branch, upstream),
            });
        };
        let fetch = upstream.filter(|_| self.refreshing.lock().unwrap().insert(mirror.clone()));
        if let Some(upstream) = fetch {
            // What is new upstream first, for a moment; then the mirror answers as it is.
            let (mirrors, refreshing, path) = (
                self.mirrors.clone(),
                self.refreshing.clone(),
                mirror.clone(),
            );
            let refresh = tokio::spawn(async move {
                if let Err(message) = mirrors.refresh(&path, &upstream, false).await {
                    tracing::debug!("A mirror read couldn't refresh its mirror: {message}");
                }
                refreshing.lock().unwrap().remove(&path);
            });
            let _ = tokio::time::timeout(REFRESH_WAIT, refresh).await;
        }
        // The default branch may have moved with the refresh.
        let default_tip = self
            .mirrors
            .tip(&mirror, &request.default_branch)
            .await
            .unwrap_or(default_tip);
        let result = match request.op {
            Op::Branches => self.branches(&mirror, &request.default_branch).await?,
            Op::Tree => self.tree(&mirror, request, &default_tip).await?,
            Op::File => self.file(&mirror, request, &default_tip).await?,
            Op::Compare => self.compare(&mirror, request).await?,
            Op::Diff => self.diff(&mirror, request).await?,
            Op::Log => self.log(&mirror, request).await?,
            Op::MergeCheck => self.merge_check(&mirror, request).await?,
        };
        Ok((result, fetched_at(&mirror)))
    }

    /// Starts making a mirror, when the request carries an upstream and none is being made.
    /// Whether one is being made now.
    fn warm(&self, mirror: &Path, default_branch: &str, upstream: Option<Upstream>) -> bool {
        let Some(upstream) = upstream else {
            return self.warming.lock().unwrap().contains(mirror);
        };
        if !self.warming.lock().unwrap().insert(mirror.to_path_buf()) {
            return true;
        }
        let (mirrors, warming, path, branch) = (
            self.mirrors.clone(),
            self.warming.clone(),
            mirror.to_path_buf(),
            default_branch.to_string(),
        );
        tokio::spawn(async move {
            let started = Instant::now();
            let made = async {
                mirrors.ensure(&path, &branch).await?;
                mirrors.refresh(&path, &upstream, true).await
            }
            .await;
            match made {
                Ok(()) => tracing::info!(
                    "Made a mirror for reads in {} ms",
                    started.elapsed().as_millis()
                ),
                Err(message) => tracing::warn!("A mirror for reads couldn't be made: {message}"),
            }
            warming.lock().unwrap().remove(&path);
        });
        true
    }

    /// The commit a branch, tag or commit is at.
    async fn resolve(&self, mirror: &Path, repo: &str, name: &str) -> Result<String, ReadError> {
        if !valid_ref(name) {
            return Err(ReadError::Invalid(
                "Name a branch, a tag or a commit of the repo.".into(),
            ));
        }
        let candidates: Vec<String> = if is_sha(name) {
            vec![format!("{name}^{{commit}}")]
        } else {
            vec![
                format!("refs/heads/{name}^{{commit}}"),
                format!("refs/tags/{name}^{{commit}}"),
            ]
        };
        for candidate in candidates {
            let out = self
                .run(
                    mirror,
                    &[
                        "rev-parse",
                        "--verify",
                        "--quiet",
                        "--end-of-options",
                        &candidate,
                    ],
                )
                .await?;
            let sha = out.text();
            if out.ok() && is_sha(&sha) {
                return Ok(sha);
            }
        }
        Err(ReadError::NotFound(format!(
            "{repo} has no branch, tag or commit {name}."
        )))
    }

    async fn branches(&self, mirror: &Path, default_branch: &str) -> Result<Value, ReadError> {
        let format = format!(
            "%(refname:strip=2)%00%(objectname)%00%(committerdate:iso-strict)%00%(authorname)%00%(ahead-behind:refs/heads/{default_branch})"
        );
        let count = format!("--count={MAX_BRANCHES}");
        let out = self
            .run(
                mirror,
                &[
                    "for-each-ref",
                    &count,
                    "--sort=-committerdate",
                    &format!("--format={format}"),
                    "refs/heads/",
                ],
            )
            .await?;
        if !out.ok() {
            return Err(ReadError::Failed(out.stderr));
        }
        let listed: Vec<Value> = String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| {
                let fields: Vec<&str> = line.split('\0').collect();
                let [name, sha, date, author, counts] = fields[..] else {
                    return None;
                };
                let mut counts = counts.split_whitespace().map(|n| n.parse::<u64>().ok());
                let (ahead, behind) = (counts.next().flatten(), counts.next().flatten());
                Some(json!({
                    "name": name,
                    "sha": sha,
                    "date": (!date.is_empty()).then_some(date),
                    "author": (!author.is_empty()).then_some(author),
                    "ahead": ahead,
                    "behind": behind,
                }))
            })
            .collect();
        Ok(Value::Array(listed))
    }

    async fn tree(
        &self,
        mirror: &Path,
        request: &Request,
        default_tip: &str,
    ) -> Result<Value, ReadError> {
        let name = request
            .reference
            .as_deref()
            .unwrap_or(&request.default_branch);
        let sha = self.resolve(mirror, &request.repo, name).await?;
        let path = valid_path(request.path.as_deref().unwrap_or(""))
            .ok_or_else(|| ReadError::Invalid("Name a folder of the repo from its top.".into()))?;
        // `<commit>:<path>`, and `<commit>:` for the top: the folder's tree.
        let spec = format!("{sha}:{path}");
        let kind = self.run(mirror, &["cat-file", "-t", &spec]).await?;
        match (kind.ok(), kind.text().as_str()) {
            (true, "tree") => {}
            (true, _) => {
                return Err(ReadError::NotFound(format!(
                    "{path} is a file, not a folder."
                )));
            }
            _ => {
                return Err(ReadError::NotFound(format!(
                    "{path} isn't in {} at {name}.",
                    request.repo
                )));
            }
        }
        let listed = self.run(mirror, &["ls-tree", "-l", "-z", &spec]).await?;
        if !listed.ok() {
            return Err(ReadError::Failed(listed.stderr));
        }
        let mut entries: Vec<Entry> = listed
            .stdout
            .split(|b| *b == 0)
            .filter_map(|record| parse_ls_tree(record, &path))
            .collect();
        entries.sort_by(|a, b| {
            (a.kind != "folder")
                .cmp(&(b.kind != "folder"))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                .then_with(|| a.name.cmp(&b.name))
        });
        let total = entries.len();
        let offset = request.offset.unwrap_or(0).min(total);
        let limit = request.limit.unwrap_or(200).clamp(1, 1000);
        let page: Vec<Entry> = entries.into_iter().skip(offset).take(limit).collect();

        let (folder_commit, commits) = self.last_commits(mirror, &sha, &path, &page).await?;
        let changes = if sha == default_tip {
            HashMap::new()
        } else {
            self.changes(mirror, default_tip, &sha, &path).await
        };
        let entries: Vec<Value> = page
            .iter()
            .map(|entry| {
                let change = if entry.kind == "file" {
                    changes.get(&entry.path).copied()
                } else {
                    None
                };
                json!({
                    "name": entry.name,
                    "path": entry.path,
                    "kind": entry.kind,
                    "size": entry.size,
                    "lastCommit": commits.get(&entry.name),
                    "change": change,
                })
            })
            .collect();
        Ok(json!({ "sha": sha, "lastCommit": folder_commit, "entries": entries, "total": total }))
    }

    /// The folder's newest commit, and each entry's, from one walk of at most `LOG_COMMITS`
    /// commits that touched the folder.
    async fn last_commits(
        &self,
        mirror: &Path,
        sha: &str,
        path: &str,
        page: &[Entry],
    ) -> Result<(Value, HashMap<String, Value>), ReadError> {
        let wanted: HashSet<&str> = page.iter().map(|entry| entry.name.as_str()).collect();
        let count = format!("-n{}", if wanted.is_empty() { 1 } else { LOG_COMMITS });
        let mut args = vec![
            "-c",
            "core.quotePath=false",
            "log",
            "--no-renames",
            "--format=%x1e%H%x1f%aI%x1f%an%x1f%s",
            "--name-only",
            count.as_str(),
            sha,
            "--",
        ];
        let pathspec = literal(path);
        if !path.is_empty() {
            args.push(&pathspec);
        }
        let out = self.run(mirror, &args).await?;
        if !out.ok() {
            return Ok((Value::Null, HashMap::new()));
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let prefix = if path.is_empty() {
            String::new()
        } else {
            format!("{path}/")
        };
        let mut folder = Value::Null;
        let mut found: HashMap<String, Value> = HashMap::new();
        for record in text
            .split('\u{1e}')
            .filter(|record| !record.trim().is_empty())
        {
            let mut lines = record.lines();
            let header: Vec<&str> = lines.next().unwrap_or("").split('\u{1f}').collect();
            let [commit, date, author, subject] = header[..] else {
                continue;
            };
            if folder.is_null() {
                folder =
                    json!({ "sha": commit, "message": subject, "author": author, "date": date });
            }
            for file in lines.filter(|line| !line.is_empty()) {
                let Some(inside) = file.strip_prefix(prefix.as_str()) else {
                    continue;
                };
                let name = inside.split('/').next().unwrap_or(inside);
                if wanted.contains(name) && !found.contains_key(name) {
                    found.insert(
                        name.to_string(),
                        json!({ "sha": commit, "message": subject, "date": date }),
                    );
                }
            }
            if found.len() == wanted.len() && !folder.is_null() {
                break;
            }
        }
        Ok((folder, found))
    }

    /// What `sha` changed since it left the default branch, under `path`: "added" or "modified".
    async fn changes(
        &self,
        mirror: &Path,
        default_tip: &str,
        sha: &str,
        path: &str,
    ) -> HashMap<String, &'static str> {
        let range = format!("{default_tip}...{sha}");
        let pathspec = literal(path);
        let mut args = vec![
            "diff",
            "--name-status",
            "--no-renames",
            "-z",
            range.as_str(),
            "--",
        ];
        if !path.is_empty() {
            args.push(&pathspec);
        }
        let Ok(out) = self.run(mirror, &args).await else {
            return HashMap::new();
        };
        if !out.ok() {
            return HashMap::new();
        }
        let mut changes = HashMap::new();
        let mut fields = out.stdout.split(|b| *b == 0);
        while let (Some(status), Some(file)) = (fields.next(), fields.next()) {
            let change = match status.first() {
                Some(b'A') => "added",
                Some(b'M') | Some(b'T') => "modified",
                _ => continue,
            };
            changes.insert(String::from_utf8_lossy(file).into_owned(), change);
        }
        changes
    }

    async fn file(
        &self,
        mirror: &Path,
        request: &Request,
        default_tip: &str,
    ) -> Result<Value, ReadError> {
        let name = request
            .reference
            .as_deref()
            .unwrap_or(&request.default_branch);
        let sha = self.resolve(mirror, &request.repo, name).await?;
        let path = valid_path(request.path.as_deref().unwrap_or(""))
            .filter(|path| !path.is_empty())
            .ok_or_else(|| ReadError::Invalid("Name a file of the repo from its top.".into()))?;
        let spec = format!("{sha}:{path}");
        let Some(object) = cat_file(self.home(), mirror, &spec, FILE_BYTES).await? else {
            return Err(ReadError::NotFound(format!(
                "{path} isn't in {} at {name}.",
                request.repo
            )));
        };
        if object.kind == "tree" {
            return Err(ReadError::NotFound(format!(
                "{path} is a folder, not a file."
            )));
        }
        let truncated = object.size > object.bytes.len() as u64;
        let binary = object.bytes.iter().take(8000).any(|b| *b == 0);
        let (change, lines) = if sha == default_tip {
            (None, Vec::new())
        } else {
            self.file_changes(mirror, default_tip, &sha, &path).await
        };
        Ok(json!({
            "sha": sha,
            "size": object.size,
            "binary": binary,
            "text": (!binary).then(|| text_of(&object.bytes)),
            "truncated": truncated,
            "change": change,
            "addedLines": if binary { Vec::new() } else { lines },
        }))
    }

    /// Whether the branch added or changed a file since it left the default branch, and the lines.
    async fn file_changes(
        &self,
        mirror: &Path,
        default_tip: &str,
        sha: &str,
        path: &str,
    ) -> (Option<&'static str>, Vec<u64>) {
        let range = format!("{default_tip}...{sha}");
        let pathspec = literal(path);
        let args = [
            "diff",
            "-U0",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            range.as_str(),
            "--",
            pathspec.as_str(),
        ];
        let Ok(out) = self.run(mirror, &args).await else {
            return (None, Vec::new());
        };
        let diff = String::from_utf8_lossy(&out.stdout);
        if !out.ok() || diff.trim().is_empty() {
            return (None, Vec::new());
        }
        let head = diff.split("\n@@").next().unwrap_or("");
        let change = if head.lines().any(|line| line.starts_with("new file mode")) {
            "added"
        } else if head
            .lines()
            .any(|line| line.starts_with("deleted file mode"))
        {
            return (None, Vec::new());
        } else {
            "modified"
        };
        (Some(change), added_lines(&diff))
    }

    async fn compare(&self, mirror: &Path, request: &Request) -> Result<Value, ReadError> {
        let base = request.base.as_deref().unwrap_or(&request.default_branch);
        let base_sha = self.resolve(mirror, &request.repo, base).await?;
        let mut compared = serde_json::Map::new();
        for head in request.heads.iter().flatten().take(MAX_HEADS) {
            if !valid_ref(head) {
                continue;
            }
            let Some(head_sha) = self.mirrors.tip(mirror, head).await else {
                continue;
            };
            let range = format!("{base_sha}...{head_sha}");
            let out = self
                .run(mirror, &["rev-list", "--left-right", "--count", &range])
                .await?;
            let counts: Vec<u64> = out
                .text()
                .split_whitespace()
                .filter_map(|n| n.parse().ok())
                .collect();
            if let [behind, ahead] = counts[..] {
                compared.insert(
                    head.clone(),
                    json!({ "sha": head_sha, "ahead": ahead, "behind": behind }),
                );
            }
        }
        Ok(Value::Object(compared))
    }
}

impl Reader {
    /// `base` and `head` of a `diff`, `log` or `merge_check`, resolved to commits.
    async fn base_and_head(
        &self,
        mirror: &Path,
        request: &Request,
    ) -> Result<(String, String), ReadError> {
        let base = request.base.as_deref().unwrap_or(&request.default_branch);
        let Some(head) = request.head.as_deref() else {
            return Err(ReadError::Invalid("Name the head to compare.".into()));
        };
        let base = self.resolve(mirror, &request.repo, base).await?;
        let head = self.resolve(mirror, &request.repo, head).await?;
        Ok((base, head))
    }

    /// contracts/git-changes.md, "Mirror reads added": `base...head` (from their merge base) or
    /// `base..head`, with the turn report's caps, or one file whole (`path`).
    async fn diff(&self, mirror: &Path, request: &Request) -> Result<Value, ReadError> {
        let (base, head) = self.base_and_head(mirror, request).await?;
        let merge_base = self
            .run(mirror, &["merge-base", "--end-of-options", &base, &head])
            .await?;
        let merge_base = merge_base
            .ok()
            .then(|| merge_base.text())
            .filter(|sha| is_sha(sha));
        let from = if request.three_dot.unwrap_or(true) {
            merge_base
                .clone()
                .ok_or_else(|| ReadError::NotFound("The two have no commit in common.".into()))?
        } else {
            base.clone()
        };
        let path = match request.path.as_deref() {
            Some(path) => Some(
                valid_path(path)
                    .filter(|path| !path.is_empty())
                    .ok_or_else(|| ReadError::Invalid("That isn't a path in the repo.".into()))?,
            ),
            None => None,
        };
        let options = crate::git_changes::DiffOptions {
            max_files: request
                .max_files
                .unwrap_or(MAX_DIFF_FILES)
                .clamp(1, MAX_DIFF_FILES),
            caps: path.is_none(),
            path,
            attr_source: Some(head.clone()),
        };
        let shell = crate::git_changes::HostShell {
            home: self.home().to_path_buf(),
        };
        let set = crate::git_changes::diff_set(
            &shell,
            &mirror.display().to_string(),
            &from,
            &head,
            &options,
        )
        .await
        .map_err(ReadError::Failed)?;
        Ok(json!({
            "baseSha": base,
            "headSha": head,
            "mergeBase": merge_base,
            "files": set.files,
            "moreFiles": set.more_files,
            "additions": set.additions,
            "deletions": set.deletions,
        }))
    }

    /// `base..head`'s commits, newest first, at most `max`, and how many there are.
    async fn log(&self, mirror: &Path, request: &Request) -> Result<Value, ReadError> {
        let (base, head) = self.base_and_head(mirror, request).await?;
        let max = request.max.unwrap_or(MAX_LOG).clamp(1, MAX_LOG).to_string();
        let range = format!("{base}..{head}");
        let total = self
            .run(mirror, &["rev-list", "--count", &range, "--"])
            .await?;
        let total: u64 = total.text().parse().unwrap_or(0);
        let out = self
            .run(
                mirror,
                &[
                    "log",
                    "-z",
                    "-n",
                    &max,
                    "--format=%H%x1f%s%x1f%an%x1f%aI%x1f%P",
                    &range,
                    "--",
                ],
            )
            .await?;
        if !out.ok() {
            return Err(ReadError::Failed(out.stderr));
        }
        let commits: Vec<Value> = out
            .stdout
            .split(|b| *b == 0)
            .filter(|record| !record.is_empty())
            .filter_map(|record| {
                let text = String::from_utf8_lossy(record).into_owned();
                let parts: Vec<&str> = text.trim_start_matches('\n').split('\x1f').collect();
                let [sha, subject, author, date, parents] = parts[..] else {
                    return None;
                };
                Some(json!({
                    "sha": sha,
                    "subject": subject,
                    "author": author,
                    "date": date,
                    "parents": parents.split_whitespace().collect::<Vec<_>>(),
                }))
            })
            .collect();
        Ok(json!({ "commits": commits, "total": total }))
    }

    /// Whether `head` merges into `base` without conflicts, and the first paths that conflict
    /// (`git merge-tree --write-tree`, which writes nothing a ref points at).
    async fn merge_check(&self, mirror: &Path, request: &Request) -> Result<Value, ReadError> {
        let (base, head) = self.base_and_head(mirror, request).await?;
        let out = self
            .run(
                mirror,
                &[
                    "merge-tree",
                    "--write-tree",
                    "--name-only",
                    "--no-messages",
                    "-z",
                    &base,
                    &head,
                ],
            )
            .await?;
        match out.status {
            0 => Ok(json!({ "clean": true, "conflicts": [], "more": 0 })),
            1 => {
                // <tree>\0<path>\0…
                let mut names: Vec<String> = out
                    .stdout
                    .split(|b| *b == 0)
                    .skip(1)
                    .filter(|name| !name.is_empty())
                    .map(|name| String::from_utf8_lossy(name).into_owned())
                    .collect();
                names.dedup();
                let more = names.len().saturating_sub(MAX_CONFLICTS);
                names.truncate(MAX_CONFLICTS);
                Ok(json!({ "clean": false, "conflicts": names, "more": more }))
            }
            _ => Err(ReadError::Failed(out.stderr)),
        }
    }
}

/// When the mirror last fetched (FETCH_HEAD's time), ISO 8601.
fn fetched_at(mirror: &Path) -> Option<String> {
    let modified = std::fs::metadata(mirror.join("FETCH_HEAD"))
        .and_then(|meta| meta.modified())
        .ok()?;
    let at: chrono::DateTime<chrono::Utc> = modified.into();
    Some(at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

struct Entry {
    name: String,
    path: String,
    kind: &'static str,
    size: Option<u64>,
}

/// One `ls-tree -l -z` record: `<mode> SP <type> SP <object> SP+ <size> TAB <name>`.
fn parse_ls_tree(record: &[u8], folder: &str) -> Option<Entry> {
    if record.is_empty() {
        return None;
    }
    let tab = record.iter().position(|b| *b == b'\t')?;
    let meta = String::from_utf8_lossy(&record[..tab]);
    let name = String::from_utf8_lossy(&record[tab + 1..]).into_owned();
    let mut fields = meta.split_whitespace();
    let (_mode, kind, _object, size) = (
        fields.next()?,
        fields.next()?,
        fields.next()?,
        fields.next()?,
    );
    let kind = match kind {
        "tree" => "folder",
        _ => "file",
    };
    Some(Entry {
        path: if folder.is_empty() {
            name.clone()
        } else {
            format!("{folder}/{name}")
        },
        name,
        kind,
        size: if kind == "folder" {
            None
        } else {
            size.parse().ok()
        },
    })
}

/// An object as `git cat-file --batch` gives it: its type, its size and its first `max` bytes.
struct Object {
    kind: String,
    size: u64,
    bytes: Vec<u8>,
}

/// Reads one object's first `max` bytes, and no more: a big file is never read whole. None when
/// it isn't there.
async fn cat_file(
    home: &Path,
    repo: &Path,
    spec: &str,
    max: usize,
) -> Result<Option<Object>, ReadError> {
    let mut child = tokio::process::Command::new("git")
        .args(["cat-file", "--batch"])
        .current_dir(repo)
        .env_clear()
        .env(
            "PATH",
            std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into()),
        )
        .envs(crate::git_mirror::git_env(home, None))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| ReadError::Failed(format!("git can't run on this runner ({error}).")))?;
    let mut stdin = child.stdin.take().expect("piped");
    let stdout = child.stdout.take().expect("piped");
    let request = format!("{spec}\n");
    let read = async move {
        stdin
            .write_all(request.as_bytes())
            .await
            .map_err(|error| error.to_string())?;
        drop(stdin);
        let mut reader = BufReader::new(stdout);
        let mut header = String::new();
        reader
            .read_line(&mut header)
            .await
            .map_err(|error| error.to_string())?;
        // `<object> <type> <size>`, or `<spec> missing` / `ambiguous`.
        let fields: Vec<&str> = header.trim_end().rsplitn(3, ' ').collect();
        let [size, kind, _object] = fields[..] else {
            return Ok(None);
        };
        let Ok(size) = size.parse::<u64>() else {
            return Ok(None);
        };
        let take = (size as usize).min(max);
        let mut bytes = vec![0u8; take];
        reader
            .read_exact(&mut bytes)
            .await
            .map_err(|error| error.to_string())?;
        Ok::<_, String>(Some(Object {
            kind: kind.to_string(),
            size,
            bytes,
        }))
    };
    let object = tokio::time::timeout(Duration::from_secs(60), read)
        .await
        .map_err(|_| ReadError::Failed("git cat-file took too long.".into()))?
        .map_err(ReadError::Failed)?;
    let _ = child.kill().await;
    Ok(object)
}

// --- the worker ------------------------------------------------------------------------------------

/// Serves mirror reads from Redis until it is stopped. No Debug: it holds the service token's key.
pub struct GitReadWorker {
    consumer: String,
    sealer: Sealer,
    reader: Reader,
    /// Git jobs (contracts/git-changes.md, "Git jobs"): the runners that serve reads serve them.
    jobs: Arc<crate::git_jobs::GitJobWorker>,
    client: redis::Client,
    redis: ConnectionManager,
    permits: Arc<Semaphore>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
}

impl GitReadWorker {
    pub async fn connect(
        redis_url: &str,
        service_token: &str,
        consumer: &str,
        mirrors: Arc<Mirrors>,
    ) -> anyhow::Result<Arc<GitReadWorker>> {
        let client = redis::Client::open(redis_url)?;
        let manager = redis::aio::ConnectionManagerConfig::new()
            .set_response_timeout(Some(Duration::from_secs(10)));
        let redis = client.get_connection_manager_with_config(manager).await?;
        let jobs = crate::git_jobs::GitJobWorker::connect(
            redis_url,
            service_token,
            consumer,
            mirrors.clone(),
        )
        .await?;
        Ok(Arc::new(GitReadWorker {
            consumer: consumer.to_string(),
            sealer: Sealer::new(service_token),
            reader: Reader::new(mirrors),
            jobs,
            client,
            redis,
            permits: Arc::new(Semaphore::new(CONCURRENCY)),
            shutdown: CancellationToken::new(),
            tasks: TaskTracker::new(),
        }))
    }

    /// Starts reading requests, and saying so in `otterflo:git-readers`.
    pub async fn start(self: &Arc<Self>) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        // Requests from before the group existed have expired: a new group starts at the end.
        let created: redis::RedisResult<String> = redis::cmd("XGROUP")
            .arg("CREATE")
            .arg(REQUESTS_STREAM)
            .arg(GROUP)
            .arg("$")
            .arg("MKSTREAM")
            .query_async(&mut redis)
            .await;
        match created {
            Ok(_) => {}
            Err(error) if error.to_string().contains("BUSYGROUP") => {}
            Err(error) => return Err(error.into()),
        }
        self.announce().await;
        let me = self.clone();
        self.tasks.spawn(async move { me.read_loop().await });
        let me = self.clone();
        self.tasks.spawn(async move {
            loop {
                tokio::select! {
                    _ = tokio::time::sleep(RENEW_EVERY) => me.announce().await,
                    _ = me.shutdown.cancelled() => return,
                }
            }
        });
        tracing::info!(
            "Mirror reads: serving {REQUESTS_STREAM} as {} ({CONCURRENCY} at once)",
            self.consumer
        );
        self.jobs.start().await?;
        Ok(())
    }

    /// Stops reading, says so, and waits a little for the reads in progress.
    pub async fn stop(&self) {
        self.jobs.stop().await;
        self.shutdown.cancel();
        let mut redis = self.redis.clone();
        let _: redis::RedisResult<i64> = redis::cmd("ZREM")
            .arg(READERS)
            .arg(&self.consumer)
            .query_async(&mut redis)
            .await;
        self.tasks.close();
        let _ = tokio::time::timeout(Duration::from_secs(5), self.tasks.wait()).await;
    }

    async fn announce(&self) {
        let now = chrono::Utc::now().timestamp_millis();
        let mut pipe = redis::pipe();
        pipe.cmd("ZADD")
            .arg(READERS)
            .arg(now + READER_TTL_MS)
            .arg(&self.consumer)
            .ignore()
            .cmd("ZREMRANGEBYSCORE")
            .arg(READERS)
            .arg("-inf")
            .arg(now)
            .ignore();
        let mut redis = self.redis.clone();
        let sent: redis::RedisResult<()> = pipe.query_async(&mut redis).await;
        if let Err(error) = sent {
            tracing::warn!("Mirror reads: could not say this runner serves them: {error}");
        }
    }

    async fn reader(&self) -> redis::RedisResult<MultiplexedConnection> {
        let config = redis::AsyncConnectionConfig::new()
            .set_response_timeout(Some(Duration::from_millis(BLOCK_MS as u64 + 10_000)));
        self.client
            .get_multiplexed_async_connection_with_config(&config)
            .await
    }

    async fn read_loop(self: Arc<Self>) {
        // This consumer's own entries first (after a restart), then new ones.
        let mut from = "0";
        let mut connection: Option<MultiplexedConnection> = None;
        while !self.shutdown.is_cancelled() {
            let free = self.permits.available_permits();
            if free == 0 {
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
            if connection.is_none() {
                match self.reader().await {
                    Ok(reader) => connection = Some(reader),
                    Err(error) => {
                        tracing::warn!("Reading {REQUESTS_STREAM}: {error}; retrying");
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                }
            }
            let reader = connection.as_mut().expect("a connection");
            let mut command = redis::cmd("XREADGROUP");
            command
                .arg("GROUP")
                .arg(GROUP)
                .arg(&self.consumer)
                .arg("COUNT")
                .arg(free);
            if from == ">" {
                command.arg("BLOCK").arg(BLOCK_MS);
            }
            command.arg("STREAMS").arg(REQUESTS_STREAM).arg(from);
            let reply: redis::RedisResult<Option<StreamReadReply>> = tokio::select! {
                reply = command.query_async(reader) => reply,
                _ = self.shutdown.cancelled() => break,
            };
            let entries: Vec<StreamId> = match reply {
                Ok(reply) => reply
                    .map(|r| r.keys.into_iter().flat_map(|key| key.ids).collect())
                    .unwrap_or_default(),
                Err(error) => {
                    tracing::warn!("Reading {REQUESTS_STREAM}: {error}; retrying");
                    connection = None;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            if from == "0" && entries.is_empty() {
                from = ">";
                continue;
            }
            for entry in entries {
                // At most once: a read lost with a runner that stopped times out at the API,
                // which reads GitHub's REST instead.
                self.ack(&entry.id).await;
                let field = |name: &str| {
                    entry
                        .map
                        .get(name)
                        .and_then(|value| redis::from_redis_value_ref::<String>(value).ok())
                };
                let (Some(id), Some(sealed)) = (field("id"), field("sealed")) else {
                    continue;
                };
                let Ok(permit) = self.permits.clone().acquire_owned().await else {
                    return;
                };
                let me = self.clone();
                self.tasks.spawn(async move {
                    me.serve(&id, &sealed).await;
                    drop(permit);
                });
            }
        }
    }

    async fn ack(&self, entry: &str) {
        let mut redis = self.redis.clone();
        let acked: redis::RedisResult<i64> = redis::cmd("XACK")
            .arg(REQUESTS_STREAM)
            .arg(GROUP)
            .arg(entry)
            .query_async(&mut redis)
            .await;
        if let Err(error) = acked {
            tracing::warn!("Could not acknowledge mirror read {entry}: {error}");
        }
    }

    /// Opens a read, answers it and replies. Never logs its upstream, path or contents.
    async fn serve(&self, id: &str, sealed: &str) {
        let Some(request) = self
            .sealer
            .open(&request_aad(id), sealed)
            .and_then(|plain| serde_json::from_slice::<Request>(&plain).ok())
            .filter(|request| request.id == id)
        else {
            tracing::warn!(
                "Mirror read {id}: it can't be opened with this runner's AGENTS_SERVICE_TOKEN, so it was dropped"
            );
            return;
        };
        if request.expires_at <= chrono::Utc::now() {
            tracing::debug!("Mirror read {id}: it expired before it could run");
            return;
        }
        let started = Instant::now();
        let reply = self.reader.serve(&request).await;
        tracing::debug!(
            "Mirror read {:?} of {} for workspace {}: {} in {} ms",
            request.op,
            request.repo,
            request.workspace_id,
            reply["error"]["code"].as_str().unwrap_or("ok"),
            started.elapsed().as_millis()
        );
        let reply = self
            .sealer
            .seal(&reply_aad(id), reply.to_string().as_bytes());
        let key = reply_key(id);
        let mut pipe = redis::pipe();
        pipe.cmd("RPUSH")
            .arg(&key)
            .arg(reply)
            .ignore()
            .cmd("EXPIRE")
            .arg(&key)
            .arg(REPLY_TTL_SECONDS)
            .ignore();
        let mut redis = self.redis.clone();
        let sent: redis::RedisResult<()> = pipe.query_async(&mut redis).await;
        if let Err(error) = sent {
            tracing::warn!("Mirror read {id}: could not send the reply: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git_mirror::DEFAULT_FRESH;
    use crate::git_mirror::tests::{TempDir, file_upstream, sh, upstream_repo};

    fn request(op: Op, upstream: Option<&Path>) -> Request {
        Request {
            id: "r1".into(),
            expires_at: chrono::Utc::now() + chrono::Duration::seconds(30),
            op,
            workspace_id: "ws".into(),
            repo: "acme/app".into(),
            default_branch: "main".into(),
            upstream: upstream.map(|bare| {
                let up = file_upstream(bare);
                UpstreamSpec {
                    url: up.url,
                    authorization: up.authorization,
                }
            }),
            reference: None,
            path: None,
            offset: None,
            limit: None,
            base: None,
            heads: None,
            head: None,
            three_dot: None,
            max_files: None,
            max: None,
        }
    }

    /// A mirror of a repo with `main` and a task's branch that adds a file, edits one and adds a
    /// binary one; `more` runs in the seed checkout on `main` before the mirror fetches.
    async fn mirrored_with(more: &str) -> (TempDir, PathBuf, Reader) {
        let dir = TempDir::new("reads");
        let bare = upstream_repo(&dir.0).await;
        sh(&dir.0, "cd seed && mkdir -p src/export && printf 'one\\ntwo\\nthree\\n' > src/export/orders.ts && git add -A && git commit -qm 'Add orders' && git push -q ../upstream.git main").await;
        if !more.is_empty() {
            sh(&dir.0, &format!("cd seed && {more} && git add -A && git commit -qm 'More' && git push -q ../upstream.git main")).await;
        }
        sh(&dir.0, "cd seed && git checkout -qb otterflo/DEV-1-csv && printf 'export const csv = 1;\\n' > src/export/csv.ts && printf 'one\\nTWO\\nthree\\nfour\\n' > src/export/orders.ts && printf 'a\\0b' > src/export/logo.bin && git add -A && git commit -qm 'Add CSV export' && git push -q ../upstream.git otterflo/DEV-1-csv").await;
        let mirrors = Arc::new(Mirrors::new(dir.0.join("mirrors"), DEFAULT_FRESH));
        let mirror = mirrors.path("ws", "acme/app");
        mirrors.ensure(&mirror, "main").await.unwrap();
        mirrors
            .refresh(&mirror, &file_upstream(&bare), true)
            .await
            .unwrap();
        (dir, bare, Reader::new(mirrors))
    }

    async fn mirrored() -> (TempDir, PathBuf, Reader) {
        mirrored_with("").await
    }

    #[test]
    fn checks_names_and_paths_and_reads_diffs() {
        assert!(valid_ref("main") && valid_ref("otterflo/DEV-1-csv") && valid_ref("v1.2.0"));
        for bad in [
            "", "-x", "a..b", "a b", "a:b", "@{1}", "a/", "/a", ".hidden", "a.lock", "a\\b", "x~1",
            "x^",
        ] {
            assert!(!valid_ref(bad), "{bad}");
        }
        assert_eq!(valid_path("/src/export/").as_deref(), Some("src/export"));
        assert_eq!(valid_path("").as_deref(), Some(""));
        for bad in ["../x", "a/../b", ".git/config", "a//b", "a/./b"] {
            assert_eq!(valid_path(bad), None, "{bad}");
        }
        assert_eq!(
            added_lines("diff --git a/x b/x\n@@ -2 +2 @@\n-two\n+TWO\n@@ -3,0 +4 @@\n+four\n"),
            vec![2, 4]
        );
        assert_eq!(
            added_lines("@@ -1,3 +1,4 @@\n one\n-two\n+TWO\n three\n+four\n"),
            vec![2, 4]
        );
        // A cut in the middle of "é" leaves it out.
        assert_eq!(text_of(&"café".as_bytes()[..4]), "caf");
    }

    #[tokio::test]
    async fn without_a_mirror_says_so_and_starts_one_from_the_upstream() {
        let dir = TempDir::new("reads-warm");
        let bare = upstream_repo(&dir.0).await;
        let mirrors = Arc::new(Mirrors::new(dir.0.join("mirrors"), DEFAULT_FRESH));
        let reader = Reader::new(mirrors.clone());
        let none = reader.serve(&request(Op::Branches, None)).await;
        assert_eq!(none["error"]["code"], "no_mirror");
        assert_eq!(none["error"]["warming"], false);
        let warming = reader.serve(&request(Op::Branches, Some(&bare))).await;
        assert_eq!(warming["error"]["code"], "no_mirror");
        assert_eq!(warming["error"]["warming"], true);
        // The mirror is made in the background; then reads are served from it.
        let mirror = mirrors.path("ws", "acme/app");
        for _ in 0..100 {
            if mirrors.tip(&mirror, "main").await.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let ready = reader.serve(&request(Op::Branches, None)).await;
        assert_eq!(ready["ok"], true, "{ready}");
        assert_eq!(ready["result"][0]["name"], "main");
        assert!(ready["fetchedAt"].is_string());
    }

    #[tokio::test]
    async fn lists_branches_with_how_far_each_is_from_the_default_branch() {
        let (_dir, _bare, reader) = mirrored().await;
        let reply = reader.serve(&request(Op::Branches, None)).await;
        let branches = reply["result"].as_array().unwrap();
        let task = branches
            .iter()
            .find(|b| b["name"] == "otterflo/DEV-1-csv")
            .unwrap();
        assert_eq!(
            (task["ahead"].as_u64(), task["behind"].as_u64()),
            (Some(1), Some(0))
        );
        assert_eq!(task["author"], "Alex Morgan");
        assert_eq!(task["sha"].as_str().unwrap().len(), 40);
        let main = branches.iter().find(|b| b["name"] == "main").unwrap();
        assert_eq!(main["ahead"], 0);
    }

    #[tokio::test]
    async fn reads_a_folder_a_page_at_a_time_with_sizes_last_commits_and_changes() {
        let (_dir, _bare, reader) = mirrored().await;
        let top = reader.serve(&request(Op::Tree, None)).await;
        assert_eq!(top["ok"], true, "{top}");
        let names: Vec<&str> = top["result"]["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["src", "README.md"]);
        assert_eq!(top["result"]["entries"][1]["size"], 6);
        assert_eq!(top["result"]["entries"][0]["size"], Value::Null);
        assert_eq!(
            top["result"]["entries"][0]["lastCommit"]["message"],
            "Add orders"
        );
        assert_eq!(
            top["result"]["entries"][1]["lastCommit"]["message"],
            "First commit"
        );
        assert_eq!(top["result"]["lastCommit"]["author"], "Alex Morgan");

        let mut on_branch = request(Op::Tree, None);
        on_branch.reference = Some("otterflo/DEV-1-csv".into());
        on_branch.path = Some("src/export".into());
        on_branch.limit = Some(2);
        let page = reader.serve(&on_branch).await;
        let result = &page["result"];
        assert_eq!(result["total"], 3);
        let entries = result["entries"].as_array().unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0]["name"], "csv.ts");
        assert_eq!(entries[0]["path"], "src/export/csv.ts");
        assert_eq!(entries[0]["change"], "added");
        assert_eq!(entries[0]["lastCommit"]["message"], "Add CSV export");
        assert_eq!(entries[1]["name"], "logo.bin");
        on_branch.offset = Some(2);
        let rest = reader.serve(&on_branch).await;
        assert_eq!(rest["result"]["entries"][0]["name"], "orders.ts");
        assert_eq!(rest["result"]["entries"][0]["change"], "modified");

        // Not there, a file, or a name that isn't one.
        let mut missing = request(Op::Tree, None);
        missing.path = Some("nope".into());
        assert_eq!(reader.serve(&missing).await["error"]["code"], "not_found");
        missing.path = Some("README.md".into());
        let file = reader.serve(&missing).await;
        assert!(
            file["error"]["message"]
                .as_str()
                .unwrap()
                .contains("is a file")
        );
        missing.path = Some("../etc".into());
        assert_eq!(reader.serve(&missing).await["error"]["code"], "invalid");
        missing.path = None;
        missing.reference = Some("nope".into());
        assert_eq!(
            reader.serve(&missing).await["error"]["message"],
            "acme/app has no branch, tag or commit nope."
        );
        missing.reference = Some("--upload-pack=x".into());
        assert_eq!(reader.serve(&missing).await["error"]["code"], "invalid");
    }

    #[tokio::test]
    async fn reads_a_file_with_the_lines_its_branch_added_and_flags_binary_ones() {
        let (_dir, _bare, reader) = mirrored().await;
        let mut read = request(Op::File, None);
        read.reference = Some("otterflo/DEV-1-csv".into());
        read.path = Some("src/export/orders.ts".into());
        let file = reader.serve(&read).await;
        let result = &file["result"];
        assert_eq!(result["text"], "one\nTWO\nthree\nfour\n", "{file}");
        assert_eq!(result["size"], 19);
        assert_eq!(result["change"], "modified");
        assert_eq!(result["addedLines"], json!([2, 4]));
        assert_eq!(result["binary"], false);
        assert_eq!(result["truncated"], false);

        read.path = Some("src/export/csv.ts".into());
        let added = reader.serve(&read).await;
        assert_eq!(added["result"]["change"], "added");
        assert_eq!(added["result"]["addedLines"], json!([1]));

        read.path = Some("src/export/logo.bin".into());
        let binary = reader.serve(&read).await;
        assert_eq!(binary["result"]["binary"], true);
        assert_eq!(binary["result"]["text"], Value::Null);

        // On the default branch nothing is a change; a folder isn't a file.
        let mut main = request(Op::File, None);
        main.path = Some("src/export/orders.ts".into());
        let plain = reader.serve(&main).await;
        assert_eq!(plain["result"]["change"], Value::Null);
        assert_eq!(plain["result"]["addedLines"], json!([]));
        main.path = Some("src".into());
        let folder = reader.serve(&main).await;
        assert!(
            folder["error"]["message"]
                .as_str()
                .unwrap()
                .contains("is a folder")
        );
        main.path = Some("gone.txt".into());
        assert_eq!(reader.serve(&main).await["error"]["code"], "not_found");
    }

    #[tokio::test]
    async fn reads_only_the_first_mebibyte_of_a_big_file() {
        let (_dir, _bare, reader) =
            mirrored_with("head -c 1500000 /dev/zero | tr '\\0' 'a' > big.txt").await;
        let mut read = request(Op::File, None);
        read.path = Some("big.txt".into());
        let big = reader.serve(&read).await;
        assert_eq!(big["result"]["size"], 1_500_000, "{}", big["error"]);
        assert_eq!(big["result"]["truncated"], true);
        assert_eq!(big["result"]["text"].as_str().unwrap().len(), FILE_BYTES);
    }

    #[tokio::test]
    async fn compares_branches_with_a_base() {
        let (_dir, _bare, reader) = mirrored().await;
        let mut compare = request(Op::Compare, None);
        compare.heads = Some(vec!["otterflo/DEV-1-csv".into(), "not-there".into()]);
        let reply = reader.serve(&compare).await;
        assert_eq!(reply["result"]["otterflo/DEV-1-csv"]["ahead"], 1, "{reply}");
        assert_eq!(reply["result"]["otterflo/DEV-1-csv"]["behind"], 0);
        assert!(reply["result"].get("not-there").is_none());
    }

    fn between(op: Op, head: &str) -> Request {
        let mut read = request(op, None);
        read.head = Some(head.into());
        read
    }

    /// contracts/git-changes.md, "Mirror reads added": a branch against the default branch from
    /// their merge base, files as a turn's report has them; one file whole; its commits; and
    /// whether it merges cleanly.
    #[tokio::test]
    async fn diffs_logs_and_merge_checks_a_branch() {
        let (dir, bare, reader) = mirrored().await;
        let reply = reader.serve(&between(Op::Diff, "otterflo/DEV-1-csv")).await;
        let result = &reply["result"];
        assert_eq!(result["mergeBase"], result["baseSha"], "{reply}");
        assert_eq!(result["headSha"].as_str().unwrap().len(), 40);
        let files = result["files"].as_array().unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f["path"].as_str().unwrap()).collect();
        assert_eq!(
            paths,
            [
                "src/export/csv.ts",
                "src/export/logo.bin",
                "src/export/orders.ts"
            ]
        );
        assert_eq!(files[1]["omitted"], "binary");
        assert_eq!(files[2]["additions"], 2);
        assert!(
            files[2]["patch"]
                .as_str()
                .unwrap()
                .starts_with("diff --git a/src/export/orders.ts b/src/export/orders.ts\n")
        );
        assert_eq!(
            (result["additions"].as_u64(), result["deletions"].as_u64()),
            (Some(3), Some(1))
        );
        // One file, whole.
        let mut one = between(Op::Diff, "otterflo/DEV-1-csv");
        one.path = Some("src/export/csv.ts".into());
        let reply = reader.serve(&one).await;
        let files = reply["result"]["files"].as_array().unwrap();
        assert_eq!(files.len(), 1, "{reply}");
        assert_eq!(files[0]["status"], "added");
        let mut outside = one.clone();
        outside.path = Some("../etc".into());
        assert_eq!(reader.serve(&outside).await["error"]["code"], "invalid");
        // Its commits, newest first.
        let reply = reader.serve(&between(Op::Log, "otterflo/DEV-1-csv")).await;
        assert_eq!(reply["result"]["total"], 1, "{reply}");
        let commit = &reply["result"]["commits"][0];
        assert_eq!(commit["subject"], "Add CSV export");
        assert_eq!(commit["author"], "Alex Morgan");
        assert_eq!(commit["parents"].as_array().unwrap().len(), 1);
        // Clean, then a change on main to the same line conflicts.
        let reply = reader
            .serve(&between(Op::MergeCheck, "otterflo/DEV-1-csv"))
            .await;
        assert_eq!(
            reply["result"],
            json!({ "clean": true, "conflicts": [], "more": 0 }),
            "{reply}"
        );
        sh(&dir.0, "cd seed && git checkout -q main && printf 'one\\nDOS\\nthree\\n' > src/export/orders.ts && git commit -qam 'Two in Spanish' && git push -q ../upstream.git main").await;
        reader
            .mirrors
            .refresh(
                &reader.mirrors.path("ws", "acme/app"),
                &file_upstream(&bare),
                true,
            )
            .await
            .unwrap();
        let reply = reader
            .serve(&between(Op::MergeCheck, "otterflo/DEV-1-csv"))
            .await;
        assert_eq!(
            reply["result"],
            json!({ "clean": false, "conflicts": ["src/export/orders.ts"], "more": 0 }),
            "{reply}"
        );
        // A head that isn't there.
        assert_eq!(
            reader.serve(&between(Op::Log, "nope")).await["error"]["code"],
            "not_found"
        );
    }

    #[test]
    fn keeps_reads_apart_from_source_requests() {
        let sealer = Sealer::new("local-only-agents-service-token");
        let sealed = sealer.seal(&request_aad("r1"), b"{}");
        assert!(sealer.open(&request_aad("r1"), &sealed).is_some());
        assert!(
            sealer
                .open(&crate::sources::protocol::request_aad("r1"), &sealed)
                .is_none()
        );
        assert!(sealer.open(&reply_aad("r1"), &sealed).is_none());
    }
}
