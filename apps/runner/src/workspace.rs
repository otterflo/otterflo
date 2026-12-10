//! A run's workspace folder in its sandbox: copied in at the start, and what changed saved back
//! at the end, each changed file with the version it was copied in at, so a file someone else
//! saved meanwhile comes back as a conflict instead of being overwritten. Save-back keeps the
//! snapshot up to date with what it saved, so a session's next run (`sessions.rs`) refreshes
//! from there.
//!
//! What a run may save is `otterflo-save-rules`' (`crates/otterflo-save-rules`), which the
//! workspace view's save-back (`crates/otterflo-fuse`) and the desktop app share.

use crate::sandbox::{ExecOptions, Sandbox, SandboxFile, command};
use crate::storage::{StorageClient, StorageError};
use futures::StreamExt;
use otterflo_save_rules::{
    Budget, NAME_NOT_ALLOWED, SAVE_LIMITS, SaveLimits, has_hidden_name, icon, is_valid_name,
    kept_from_runs, larger_than, new_project_file_note, placement_refusal,
};
use std::collections::{HashMap, HashSet};
use std::time::Duration;

/// Folder and file names never saved back from a sandbox.
pub use otterflo_save_rules::NEVER_SAVED as DEFAULT_EXCLUDE;
pub(crate) use otterflo_save_rules::format_bytes;
pub use otterflo_save_rules::{OUTSIDE_SCOPE, SHARED_FILE, TEAM_INSTRUCTIONS_NOT_SAVED};

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    /// Most files copied into a sandbox.
    pub max_files: usize,
    /// Most bytes copied into a sandbox.
    pub max_bytes: u64,
    /// Largest file saved back.
    pub max_file_bytes: u64,
    /// Most files saved back, changed and new together. The rest are reported as not saved.
    pub max_save_files: usize,
    /// Most bytes saved back. Files past it are reported as not saved.
    pub max_save_bytes: u64,
}

/// What a run copies in, and the limits it saves back within (`otterflo_save_rules::SAVE_LIMITS`).
pub const DEFAULT_LIMITS: Limits = Limits {
    max_files: 10_000,
    max_bytes: 500 * 1024 * 1024,
    max_file_bytes: SAVE_LIMITS.max_file_bytes,
    max_save_files: SAVE_LIMITS.max_files,
    max_save_bytes: SAVE_LIMITS.max_bytes,
};

impl Limits {
    /// The save-back's part.
    fn save(&self) -> SaveLimits {
        SaveLimits {
            max_files: self.max_save_files,
            max_bytes: self.max_save_bytes,
            max_file_bytes: self.max_file_bytes,
        }
    }
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct SnapshotFile {
    /// Empty when save-back created it and storage didn't say its id: the next refresh learns it.
    pub node_id: String,
    /// The version that was copied in: the base version for saving it back. 0: not known, so the
    /// next refresh reads it again.
    pub version: u64,
    pub sha256: String,
    pub media_type: Option<String>,
}

/// What was copied into a sandbox, to tell what changed at the end.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct Snapshot {
    /// The workspace folder, as storage spells it.
    pub folder: String,
    pub workdir: String,
    /// By path relative to the folder.
    pub files: HashMap<String, SnapshotFile>,
    /// Folder node ids by path relative to the folder ("" is the folder itself).
    pub folders: HashMap<String, String>,
    /// Files the runner wrote for the run (the workspace map), by path relative to the workdir:
    /// never saved back as they are (`write_workspace_map`).
    #[serde(default)]
    pub generated: HashMap<String, Generated>,
    /// Repo checkouts in the workdir, by path relative to it ("" is the workdir itself): git owns
    /// their files, so save-back never lists or saves them (contracts/github.md, "Checkouts").
    #[serde(default)]
    pub git_paths: Vec<String>,
    /// A helper's scope (contracts/agent-swarms.md, "Scope"): save-back saves only what is in its
    /// `write` paths, and skips the rest. None: everything in the folder. Set for each run, so a
    /// session's other runs aren't held to it; an evicted sandbox's save keeps to its last run's.
    #[serde(default)]
    pub scope: Option<crate::protocol::HelperScope>,
    /// Names the run's agent never gets from the workspace, nor saves, wherever they are
    /// (`otterflo_save_rules::hidden_for`: Claude Code's settings folder and MCP server list), as
    /// the workspace view hides them. Set for each run, from its harness.
    #[serde(default)]
    pub hidden: Vec<String>,
}

/// Whether a helper may save `path` (a workspace path) from its sandbox
/// (`otterflo_save_rules::scope_refusal`). Otherwise why not.
pub fn scope_refusal(scope: &crate::protocol::HelperScope, path: &str) -> Option<&'static str> {
    otterflo_save_rules::scope_refusal(&scope.write, &scope.shared, path)
}

/// Whether `relative` is a repo checkout's folder or inside one.
pub fn in_git_path(relative: &str, git_paths: &[String]) -> bool {
    git_paths
        .iter()
        .any(|git| git.is_empty() || relative == git || relative.starts_with(&format!("{git}/")))
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SaveResult {
    pub saved: Vec<String>,
    pub created: Vec<String>,
    /// Files the agent deleted: reported, and kept in the workspace.
    pub deleted: Vec<String>,
    /// Files someone else changed or created during the run. The agent's version was not saved.
    pub conflicts: Vec<(String, String)>,
    /// Files that could not be saved, with the reason.
    pub skipped: Vec<(String, String)>,
    /// What the run's summary says about the save, such as an icon line kept
    /// (`otterflo_save_rules::icon`).
    pub notes: Vec<String>,
    /// Files storage refused to save because the token can't write there (`403 forbidden`),
    /// such as a run's after it used its person's own account: in `skipped` too, with storage's
    /// reason.
    pub refused: Vec<String>,
}

pub fn sha256(bytes: &[u8]) -> String {
    let digest = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, bytes);
    digest.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// `/` and names joined by `/`, without `.` or `..`.
pub fn normalize_workspace_path(input: &str) -> Result<String, String> {
    if input.contains('\0') {
        return Err("Paths cannot contain NUL characters.".into());
    }
    let segments: Vec<&str> = input.trim().split('/').filter(|s| !s.is_empty()).collect();
    if let Some(bad) = segments.iter().find(|s| **s == "." || **s == "..") {
        return Err(format!("Paths cannot contain \"{bad}\"."));
    }
    Ok(format!("/{}", segments.join("/")))
}

pub(crate) fn same_path(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// Whether `path` is inside `folder` ("/" contains everything).
pub(crate) fn is_inside(path: &str, folder: &str) -> bool {
    if folder == "/" {
        return path != "/";
    }
    path.to_lowercase()
        .starts_with(&format!("{}/", folder.to_lowercase()))
}

pub(crate) fn join(folder: &str, relative: &str) -> String {
    if relative.is_empty() {
        folder.to_string()
    } else if folder == "/" {
        format!("/{relative}")
    } else {
        format!("{folder}/{relative}")
    }
}

pub(crate) fn relative_to(path: &str, folder: &str) -> String {
    if folder == "/" {
        path[1..].to_string()
    } else {
        path[folder.len() + 1..].to_string()
    }
}

fn dirname(relative: &str) -> &str {
    relative
        .rsplit_once('/')
        .map(|(head, _)| head)
        .unwrap_or("")
}

fn basename(relative: &str) -> &str {
    relative
        .rsplit_once('/')
        .map(|(_, tail)| tail)
        .unwrap_or(relative)
}

/// The media type for a new file, from its extension, or from whether it looks like text.
pub fn media_type_for(name: &str, bytes: &[u8]) -> String {
    let extension = name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_lowercase())
        .unwrap_or_default();
    let known = match extension.as_str() {
        "md" | "markdown" => Some("text/markdown; charset=utf-8"),
        "txt" | "text" | "log" => Some("text/plain; charset=utf-8"),
        "json" => Some("application/json"),
        "csv" => Some("text/csv; charset=utf-8"),
        "tsv" => Some("text/tab-separated-values; charset=utf-8"),
        "html" | "htm" => Some("text/html; charset=utf-8"),
        "css" => Some("text/css; charset=utf-8"),
        "js" | "mjs" | "cjs" => Some("text/javascript; charset=utf-8"),
        "xml" => Some("application/xml"),
        "svg" => Some("image/svg+xml"),
        "yaml" | "yml" => Some("application/yaml"),
        "toml" => Some("application/toml"),
        "sql" => Some("application/sql"),
        "py" => Some("text/x-python; charset=utf-8"),
        "sh" => Some("text/x-shellscript; charset=utf-8"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "pdf" => Some("application/pdf"),
        "zip" => Some("application/zip"),
        "gz" => Some("application/gzip"),
        _ => None,
    };
    if let Some(known) = known {
        return known.into();
    }
    if bytes[..bytes.len().min(8192)].contains(&0) || std::str::from_utf8(bytes).is_err() {
        return "application/octet-stream".into();
    }
    "text/plain; charset=utf-8".into()
}

/// Copies a workspace folder into the sandbox and remembers each file's version.
pub async fn copy_in(
    storage: &StorageClient,
    sandbox: &dyn Sandbox,
    folder: &str,
    workdir: &str,
    limits: Limits,
) -> Result<Snapshot, String> {
    copy_in_hiding(storage, sandbox, folder, workdir, limits, &[]).await
}

/// `copy_in` for an agent whose sandbox never gets `hidden` names from the workspace
/// (`otterflo_save_rules::hidden_for`): files and folders with one in their path stay out of the
/// copy and its snapshot, and save-back never saves them, as the workspace view hides them.
pub async fn copy_in_hiding(
    storage: &StorageClient,
    sandbox: &dyn Sandbox,
    folder: &str,
    workdir: &str,
    limits: Limits,
    hidden: &[&str],
) -> Result<Snapshot, String> {
    let requested = normalize_workspace_path(folder)?;
    let nodes = storage.tree().await.map_err(|e| e.message)?;
    let mut snapshot = Snapshot {
        folder: requested.clone(),
        workdir: workdir.to_string(),
        hidden: hidden.iter().map(|name| name.to_string()).collect(),
        ..Default::default()
    };
    // Names compare without case, so use the folder's path as storage spells it.
    if requested != "/" {
        let Some(root) = nodes.iter().find(|n| same_path(&n.path, &requested)) else {
            return Err(format!(
                "Nothing at {requested} in the workspace, or the run can't see it."
            ));
        };
        if root.kind != "folder" {
            return Err(format!("{requested} is a file. A run works on a folder."));
        }
        snapshot.folder = root.path.clone();
        snapshot.folders.insert(String::new(), root.id.clone());
    }
    let folder = snapshot.folder.clone();
    let mut inside: Vec<_> = nodes
        .iter()
        .filter(|n| {
            is_inside(&n.path, &folder) && !has_hidden_name(&relative_to(&n.path, &folder), hidden)
        })
        .collect();
    inside.sort_by_key(|n| n.path.len());
    let files: Vec<_> = inside.iter().filter(|n| n.kind == "file").collect();
    if files.len() > limits.max_files {
        return Err(format!(
            "{folder} has {} files; a run can copy at most {}.",
            files.len(),
            limits.max_files
        ));
    }
    let bytes: u64 = files.iter().map(|n| n.size.unwrap_or(0)).sum();
    if bytes > limits.max_bytes {
        return Err(format!(
            "{folder} holds {}; a run can copy at most {}.",
            format_bytes(bytes),
            format_bytes(limits.max_bytes)
        ));
    }
    for node in inside.iter().filter(|n| n.kind == "folder") {
        snapshot
            .folders
            .insert(relative_to(&node.path, &folder), node.id.clone());
    }
    let empty: Vec<String> = snapshot
        .folders
        .keys()
        .filter(|relative| {
            !relative.is_empty()
                && !files
                    .iter()
                    .any(|f| relative_to(&f.path, &folder).starts_with(&format!("{relative}/")))
        })
        .map(|relative| format!("{}/{relative}", workdir.trim_end_matches('/')))
        .collect();
    if !empty.is_empty() {
        let mut mkdir = command(&["mkdir", "-p", "--"]);
        mkdir.extend(empty);
        sandbox
            .exec(
                &mkdir,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
    }

    // What to read, owned, so the reads can run eight at a time.
    let jobs: Vec<(String, String, Option<u64>, Option<String>)> = files
        .iter()
        .map(|node| {
            (
                node.id.clone(),
                node.path.clone(),
                node.version,
                node.media_type.clone(),
            )
        })
        .collect();
    let reads = futures::stream::iter(jobs.into_iter().map(|job| async move {
        let content = storage.read(&job.0).await;
        (job, content)
    }))
    .buffer_unordered(8);
    let mut reads = Box::pin(reads);
    let mut batch: Vec<SandboxFile> = Vec::new();
    let mut batch_bytes = 0;
    while let Some(((node_id, path, version, media_type), content)) = reads.next().await {
        let content = content.map_err(|e: StorageError| e.message)?;
        let relative = relative_to(&path, &folder);
        snapshot.files.insert(
            relative.clone(),
            SnapshotFile {
                node_id,
                version: content.version.or(version).unwrap_or(1),
                sha256: sha256(&content.bytes),
                media_type: media_type.or(content.media_type),
            },
        );
        batch_bytes += content.bytes.len();
        batch.push(SandboxFile::new(
            format!("{}/{relative}", workdir.trim_end_matches('/')),
            content.bytes,
        ));
        if batch_bytes >= 32 * 1024 * 1024 {
            sandbox
                .write_files(std::mem::take(&mut batch))
                .await
                .map_err(|e| e.message)?;
            batch_bytes = 0;
        }
    }
    sandbox.write_files(batch).await.map_err(|e| e.message)?;
    Ok(snapshot)
}

/// What a listing of the sandbox's workdir found.
#[derive(Debug, Default)]
pub struct Listing {
    /// Regular files by relative path: size, and SHA-256 (None: the sandbox could not read it).
    pub files: HashMap<String, (u64, Option<String>)>,
    /// Files whose names are not valid UTF-8 (shown with replacement characters): storage
    /// can't hold those names, so they are not saved.
    pub unreadable: Vec<String>,
    /// Files with a name `list_sandbox_files_noting` was asked to note in their path: listed, never
    /// read, and not in `files`.
    pub noted: Vec<String>,
}

/// Regular files under `workdir` with their size and SHA-256. Both listings are NUL-separated,
/// so they are read as bytes. Fails when a listing fails or was cut short, since a file missing
/// from it would be taken as deleted.
pub async fn list_sandbox_files(
    sandbox: &dyn Sandbox,
    workdir: &str,
    exclude: &[&str],
) -> Result<Listing, String> {
    list_sandbox_files_pruning(sandbox, workdir, exclude, &[]).await
}

/// `list_sandbox_files`, also leaving out the folders at `prune` (relative to the workdir, such
/// as repo checkouts) without reading them.
pub async fn list_sandbox_files_pruning(
    sandbox: &dyn Sandbox,
    workdir: &str,
    exclude: &[&str],
    prune: &[String],
) -> Result<Listing, String> {
    list_sandbox_files_noting(sandbox, workdir, exclude, prune, &[]).await
}

/// `list_sandbox_files_pruning`, with the files that have one of `noted` in their path set apart
/// in `noted`, unread: what save-back reports and never saves.
pub async fn list_sandbox_files_noting(
    sandbox: &dyn Sandbox,
    workdir: &str,
    exclude: &[&str],
    prune: &[String],
    noted: &[&str],
) -> Result<Listing, String> {
    let mut find = command(&["find", ".", "("]);
    if exclude.is_empty() && prune.is_empty() {
        find.push("-false".into());
    }
    for (i, name) in exclude.iter().enumerate() {
        if i > 0 {
            find.push("-o".into());
        }
        find.push("-name".into());
        find.push(name.to_string());
    }
    for (i, path) in prune.iter().filter(|path| !path.is_empty()).enumerate() {
        if i > 0 || !exclude.is_empty() {
            find.push("-o".into());
        }
        // find matches -path as a pattern: its special characters are escaped.
        let escaped: String = path
            .chars()
            .flat_map(|c| match c {
                '*' | '?' | '[' | ']' | '\\' => vec!['\\', c],
                _ => vec![c],
            })
            .collect();
        find.push("-path".into());
        find.push(format!("./{escaped}"));
    }
    find.extend(command(&[
        ")", "-prune", "-o", "-type", "f", "-printf", "%s %P\\0",
    ]));
    let listed = sandbox
        .exec(
            &find,
            ExecOptions {
                cwd: Some(workdir.into()),
                timeout: Some(Duration::from_secs(120)),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| e.message)?;
    if listed.exit_code != 0 {
        return Err(format!(
            "Could not list the files in the sandbox: {}",
            listed.stderr.trim()
        ));
    }
    if listed.truncated {
        return Err("The sandbox holds more files than Otterflo can list at once.".into());
    }
    let mut listing = Listing::default();
    for record in listed
        .stdout
        .split(|byte| *byte == 0)
        .filter(|r| !r.is_empty())
    {
        let Some(space) = record.iter().position(|byte| *byte == b' ') else {
            continue;
        };
        let size = std::str::from_utf8(&record[..space])
            .ok()
            .and_then(|size| size.parse().ok())
            .unwrap_or(0);
        match std::str::from_utf8(&record[space + 1..]) {
            Ok(path) if has_hidden_name(path, noted) => listing.noted.push(path.to_string()),
            Ok(path) => {
                listing.files.insert(path.to_string(), (size, None));
            }
            Err(_) => listing
                .unreadable
                .push(crate::text::from_sandbox(&record[space + 1..])),
        }
    }
    if listing.files.is_empty() {
        return Ok(listing);
    }
    let mut names: Vec<&String> = listing.files.keys().collect();
    names.sort();
    let stdin: Vec<u8> = names
        .iter()
        .flat_map(|path| path.bytes().chain(std::iter::once(0)))
        .collect();
    let hashed = sandbox
        .exec(
            &command(&["xargs", "-0", "-r", "sha256sum", "-z", "--"]),
            ExecOptions {
                cwd: Some(workdir.into()),
                stdin: Some(stdin),
                timeout: Some(Duration::from_secs(600)),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| e.message)?;
    if hashed.truncated {
        return Err("The sandbox holds more files than Otterflo can read at once.".into());
    }
    // sha256sum leaves out a file it can't read, and xargs then exits 123. Anything else fails.
    if hashed.exit_code != 0 && hashed.exit_code != 123 {
        let why = hashed.stderr.trim();
        return Err(format!(
            "Could not read the files in the sandbox: {}",
            if why.is_empty() {
                format!("exit code {}", hashed.exit_code)
            } else {
                why.to_string()
            }
        ));
    }
    // Each record: 64 hex digits, a space, a mode character (space or *), the path.
    for record in hashed.stdout.split(|byte| *byte == 0) {
        if record.len() < 66 || !record[..64].iter().all(u8::is_ascii_hexdigit) {
            continue;
        }
        let (Ok(sha), Ok(path)) = (
            std::str::from_utf8(&record[..64]),
            std::str::from_utf8(&record[66..]),
        ) else {
            continue;
        };
        if let Some(file) = listing.files.get_mut(path) {
            file.1 = Some(sha.to_string());
        }
    }
    Ok(listing)
}

/// How often a storage call is tried while the storage service (or the API, for a token) is
/// down, and the first wait, which doubles.
#[derive(Clone, Copy, Debug)]
pub struct Retry {
    pub attempts: u32,
    pub delay: Duration,
}

pub const DEFAULT_RETRY: Retry = Retry {
    attempts: 5,
    delay: Duration::from_secs(1),
};

fn transient(error: &StorageError) -> bool {
    error.status == 0 || error.status == 429 || error.status >= 500
}

async fn with_retries<T, F, Fut>(retry: Retry, mut work: F) -> Result<T, StorageError>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, StorageError>>,
{
    let mut attempt = 1;
    loop {
        match work().await {
            Err(error) if transient(&error) && attempt < retry.attempts => {
                tokio::time::sleep(retry.delay * 2u32.pow(attempt - 1)).await;
                attempt += 1;
            }
            done => return done,
        }
    }
}

/// Save-back stopped part way: the storage service (after retries) or Docker could not be
/// reached, or the sandbox could not be listed. `partial` is what it did first.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SaveBackError {
    pub message: String,
    pub partial: SaveResult,
}

/// What went wrong with one file, or with every file from here on.
enum Failure {
    /// Storage or Docker can't be reached: save-back stops.
    Fatal(String),
    Conflict(String),
    Skipped(String),
    /// Storage refused the write: the token can't write there.
    Refused(String),
}

fn storage_failure(error: StorageError) -> Failure {
    if transient(&error) {
        Failure::Fatal(error.message)
    } else {
        Failure::Skipped(error.message)
    }
}

/// Whether storage refused a write because the token can't write there (`403 forbidden`), not
/// for something about the file.
pub fn refused_write(error: &StorageError) -> bool {
    error.status == 403 && error.code == "forbidden"
}

/// A failed write (a save, a new file or folder): refused by the token, or as any request.
fn write_failure(error: StorageError) -> Failure {
    if refused_write(&error) {
        Failure::Refused(error.message)
    } else {
        storage_failure(error)
    }
}

fn sandbox_failure(error: crate::sandbox::SandboxError) -> Failure {
    use crate::sandbox::ErrorCode;
    match error.code {
        ErrorCode::DockerUnavailable => Failure::Fatal(error.message),
        ErrorCode::DockerError if error.status.is_none() => Failure::Fatal(error.message),
        _ => Failure::Skipped(error.message),
    }
}

/// Stops every process of the sandbox's user (SIGSTOP), so nothing the agent left running, such
/// as a server or a loop writing files, changes them while they are listed and read. The
/// sandbox's first process is left alone, so the sandbox stays up. Best effort.
pub async fn freeze_sandbox(sandbox: &dyn Sandbox) {
    // No timeout: `timeout` would be one of the user's processes, and stopped with the rest.
    let _ = sandbox
        .exec(
            &command(&["sh", "-c", "kill -STOP -1 2>/dev/null; exit 0"]),
            ExecOptions {
                cwd: Some("/".into()),
                ..Default::default()
            },
        )
        .await;
}

/// The node id of a folder below the snapshot's folder, creating missing folders.
fn ensure_folder<'a>(
    storage: &'a StorageClient,
    snapshot: &'a mut Snapshot,
    relative: &'a str,
    retry: Retry,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<String, Failure>> + Send + 'a>> {
    Box::pin(async move {
        if let Some(known) = snapshot.folders.get(relative) {
            return Ok(known.clone());
        }
        // `placement_refusal` kept these out already.
        if relative.is_empty() {
            return Err(Failure::Skipped(
                otterflo_save_rules::FILES_GO_IN_A_TEAM.into(),
            ));
        }
        let parent = dirname(relative).to_string();
        if parent.is_empty() && snapshot.folder == "/" {
            return Err(Failure::Skipped(otterflo_save_rules::NO_NEW_TEAMS.into()));
        }
        let parent_id = ensure_folder(storage, snapshot, &parent, retry).await?;
        let name = basename(relative);
        let id = match with_retries(retry, || storage.create_folder(&parent_id, name)).await {
            Ok(node) => node.id,
            Err(error) if error.status == 409 => {
                let path = join(&snapshot.folder, relative);
                match with_retries(retry, || storage.resolve(&path))
                    .await
                    .map_err(storage_failure)?
                {
                    Some(node) if node.kind == "folder" => node.id,
                    _ => return Err(Failure::Skipped(format!("{path} is a file, not a folder."))),
                }
            }
            Err(error) => return Err(write_failure(error)),
        };
        snapshot.folders.insert(relative.to_string(), id.clone());
        Ok(id)
    })
}

/// A file to save: changed, or renamed in case only.
struct Change {
    /// The path in the sandbox, as the agent spells it.
    relative: String,
    /// The snapshot's path for the same file: the same, or another case after a rename in case.
    key: String,
    size: u64,
    /// The content changed (not only the name's case).
    content: bool,
}

/// Saves what changed in the sandbox back to storage. Each changed file is saved with the
/// version it was copied in at, so a file someone else saved meanwhile comes back as a conflict
/// instead of being overwritten. Deleted files are reported and kept.
///
/// It first stops the sandbox user's processes, so nothing the agent left running changes files
/// while they are read. A file that can't be read or saved is reported in `skipped` with the
/// reason, and the others are still saved; so are files past the run's limits. A file storage
/// refused because the token can't write there is named in `refused` too. The snapshot keeps
/// what was saved, so another save-back after this one tries only what is still unsaved. When
/// the storage service or Docker stays out of reach, it returns what it did so far in the error.
// The error carries that partial result, as large as the success value.
#[allow(clippy::result_large_err)]
pub async fn save_back(
    storage: &StorageClient,
    sandbox: &dyn Sandbox,
    snapshot: &mut Snapshot,
    limits: Limits,
    retry: Retry,
) -> Result<SaveResult, SaveBackError> {
    // Never saved; and the names the run's agent never gets (`Snapshot::hidden`), listed to say so.
    let exclude = DEFAULT_EXCLUDE;
    let hidden: Vec<&str> = snapshot.hidden.iter().map(String::as_str).collect();
    let mut result = SaveResult::default();
    let folder = snapshot.folder.clone();
    let path_of = |relative: &str| join(&folder, relative);
    let git_paths = snapshot.git_paths.clone();
    let excluded = |relative: &str| {
        relative
            .split('/')
            .any(|segment| exclude.contains(&segment) || hidden.contains(&segment))
            || in_git_path(relative, &git_paths)
    };

    freeze_sandbox(sandbox).await;
    let mut listing = list_sandbox_files_noting(
        sandbox,
        &snapshot.workdir,
        &exclude,
        &snapshot.git_paths,
        &hidden,
    )
    .await
    .map_err(|message| SaveBackError {
        message,
        partial: SaveResult::default(),
    })?;
    // Claude Code's settings and MCP servers the agent changed or made: never saved, and said,
    // but for the files Claude Code writes for itself.
    for relative in &listing.noted {
        if !in_git_path(relative, &git_paths) && !otterflo_save_rules::is_agent_scratch(relative) {
            result.skipped.push((
                path_of(relative),
                otterflo_save_rules::HIDDEN_NOT_SAVED.into(),
            ));
        }
    }
    // Git owns what is in a repo checkout: it leaves as commits, never as versions.
    listing
        .files
        .retain(|relative, _| !in_git_path(relative, &git_paths));
    listing
        .unreadable
        .retain(|relative| !in_git_path(relative, &git_paths));
    for name in &listing.unreadable {
        result
            .skipped
            .push((path_of(name), "Its name is not valid UTF-8.".into()));
    }
    let current = listing.files;
    let mut present = HashSet::new();
    for relative in current.keys() {
        let segments: Vec<&str> = relative.split('/').collect();
        for depth in 1..segments.len() {
            present.insert(segments[..depth].join("/"));
        }
    }

    // Which snapshot file each sandbox file is: by its path, or by its path in another case when
    // the agent renamed it only in case (the workspace compares names without case).
    let by_lower: HashMap<String, String> = snapshot
        .files
        .keys()
        .map(|relative| (relative.to_lowercase(), relative.clone()))
        .collect();
    // Whether a folder (a workspace path) holds a project.md, in the workspace or the sandbox: its
    // MEMORY.md is a project's memory (contracts/memory.md, "Scopes").
    let project_files: HashSet<String> = snapshot
        .files
        .keys()
        .chain(current.keys())
        .filter(|relative| {
            relative
                .rsplit('/')
                .next()
                .is_some_and(|name| name.eq_ignore_ascii_case("project.md"))
        })
        .map(|relative| path_of(relative).to_lowercase())
        .collect();
    let holds_project =
        |folder: &str| project_files.contains(&format!("{}/project.md", folder.to_lowercase()));
    let mut matched: HashSet<String> = HashSet::new();
    let mut changed: Vec<Change> = Vec::new();
    let mut added: Vec<(String, u64)> = Vec::new();
    let mut added_lower: HashSet<String> = HashSet::new();
    // The folder's own AGENTS.md or CLAUDE.md that the agent changed, without the map's pointer line.
    let mut unpointed: HashMap<String, Vec<u8>> = HashMap::new();
    let mut paths: Vec<&String> = current.keys().collect();
    paths.sort();
    for relative in paths {
        let (size, sha) = &current[relative];
        // The workspace map's files (contracts/workspace-map.md): what the runner made is never
        // saved; the folder's own file is saved without the line the runner added.
        let own = snapshot.files.get(relative);
        match (snapshot.generated.get(relative), own) {
            (Some(Generated::Pointed { sha256: pointed }), Some(own)) => {
                if sha.as_deref() == Some(pointed.as_str()) {
                    matched.insert(relative.clone());
                    continue;
                }
                let path = format!("{}/{relative}", snapshot.workdir.trim_end_matches('/'));
                let Ok(data) = sandbox.read_file(&path, limits.max_file_bytes).await else {
                    // Never saved with the line in it: kept as the workspace has it.
                    matched.insert(relative.clone());
                    result.skipped.push((
                        path_of(relative),
                        "It could not be read in the sandbox.".into(),
                    ));
                    continue;
                };
                let data = without_pointer(&data, &own.sha256);
                if sha256(&data) == own.sha256 {
                    matched.insert(relative.clone());
                    continue;
                }
                unpointed.insert(relative.clone(), data);
            }
            (Some(Generated::Made { sha256: made } | Generated::Pointed { sha256: made }), _) => {
                if own.is_some() {
                    matched.insert(relative.clone());
                }
                if sha.as_deref().is_some_and(|sha| sha != made) {
                    result
                        .skipped
                        .push((path_of(relative), MADE_NOT_SAVED.into()));
                }
                continue;
            }
            (None, _) => {}
        }
        // A team folder's own AGENTS.md is its instructions, and a memory file is what Otterflo
        // remembers: never saved from a run.
        if let Some(note) = kept_from_runs(&path_of(relative), holds_project) {
            if let Some(own) = own {
                matched.insert(relative.clone());
                if sha.as_deref() == Some(own.sha256.as_str()) {
                    continue;
                }
            }
            result.skipped.push((path_of(relative), note));
            continue;
        }
        let mut key = snapshot
            .files
            .contains_key(relative)
            .then(|| relative.clone());
        if key.is_none()
            && let Some(other) = by_lower.get(&relative.to_lowercase())
            && !current.contains_key(other)
            && !matched.contains(other)
        {
            key = Some(other.clone());
        }
        if let Some(key) = &key {
            matched.insert(key.clone());
        }
        let before = key.as_ref().and_then(|key| snapshot.files.get(key));
        let Some(sha) = sha else {
            result.skipped.push((
                path_of(relative),
                "It could not be read in the sandbox.".into(),
            ));
            continue;
        };
        if *size > limits.max_file_bytes {
            if before.is_none_or(|b| &b.sha256 != sha) {
                result
                    .skipped
                    .push((path_of(relative), larger_than(limits.max_file_bytes)));
            }
            continue;
        }
        if let (Some(before), Some(key)) = (before, &key) {
            if &before.sha256 != sha || key != relative {
                changed.push(Change {
                    relative: relative.clone(),
                    key: key.clone(),
                    size: *size,
                    content: &before.sha256 != sha,
                });
            }
            continue;
        }
        let lower = relative.to_lowercase();
        if by_lower.contains_key(&lower) || added_lower.contains(&lower) {
            result.skipped.push((
                path_of(relative),
                "Another file has the same name in a different case, and the workspace treats them as one name.".into(),
            ));
            continue;
        }
        added_lower.insert(lower);
        added.push((relative.clone(), *size));
    }
    // Deleted files are reported, and kept; one only Otterflo's own tools change says why instead.
    let mut removed: Vec<String> = Vec::new();
    for relative in snapshot
        .files
        .keys()
        .filter(|r| !matched.contains(*r) && !current.contains_key(*r) && !excluded(r))
    {
        match kept_from_runs(&path_of(relative), holds_project) {
            Some(note) => result.skipped.push((path_of(relative), note)),
            None => removed.push(relative.clone()),
        }
    }

    // What a new file may be: its names ones storage holds, inside a team folder the workspace
    // has, and no project.md that would make a MEMORY.md the workspace has a project's.
    let memory_files: HashSet<String> = snapshot
        .files
        .keys()
        .filter(|relative| otterflo_save_rules::is_memory_file_name(basename(relative)))
        .map(|relative| path_of(relative).to_lowercase())
        .collect();
    added.retain(|(relative, _)| {
        let path = path_of(relative);
        let team_exists = folder != "/"
            || snapshot
                .folders
                .contains_key(relative.split('/').next().unwrap_or_default());
        let memory_beside =
            memory_files.contains(&format!("{}/memory.md", dirname(&path).to_lowercase()));
        let refusal = if relative.split('/').any(|name| !is_valid_name(name)) {
            Some(NAME_NOT_ALLOWED.to_string())
        } else if let Some(why) = placement_refusal(&path, team_exists) {
            Some(why.to_string())
        } else {
            new_project_file_note(&path, memory_beside)
        };
        match refusal {
            None => true,
            Some(why) => {
                result.skipped.push((path, why));
                false
            }
        }
    });

    // A helper saves only what is in its scope; the rest is reported and stays in its sandbox.
    if let Some(scope) = &snapshot.scope {
        changed.retain(
            |item| match scope_refusal(scope, &path_of(&item.relative)) {
                None => true,
                Some(reason) => {
                    result
                        .skipped
                        .push((path_of(&item.relative), reason.to_string()));
                    false
                }
            },
        );
        added.retain(
            |(relative, _)| match scope_refusal(scope, &path_of(relative)) {
                None => true,
                Some(reason) => {
                    result.skipped.push((path_of(relative), reason.to_string()));
                    false
                }
            },
        );
    }

    // The run's limits: changed files first, then new ones, each in path order.
    let mut budget = Budget::new(limits.save());
    let mut to_change = Vec::new();
    for item in changed {
        let size = if item.content { item.size } else { 0 };
        match budget.take(size) {
            Ok(()) => to_change.push(item),
            Err(why) => result.skipped.push((path_of(&item.relative), why)),
        }
    }
    let mut to_add = Vec::new();
    for (relative, size) in added {
        match budget.take(size) {
            Ok(()) => to_add.push(relative),
            Err(why) => result.skipped.push((path_of(&relative), why)),
        }
    }

    let workdir = snapshot.workdir.trim_end_matches('/').to_string();
    let read = |relative: &str| {
        let path = format!("{workdir}/{relative}");
        async move { sandbox.read_file(&path, limits.max_file_bytes).await }
    };
    let mut fatal: Option<String> = None;
    let mut renamed: HashSet<String> = HashSet::new();
    // Task files and project.md whose `icon:` line the agent changed: put back
    // (otterflo_save_rules::icon).
    let mut icons_kept: Vec<String> = Vec::new();

    for change in to_change {
        if fatal.is_some() {
            break;
        }
        let path = path_of(&change.relative);
        let Some(before) = snapshot.files.get(&change.key).cloned() else {
            continue;
        };
        if change.content {
            let saved = async {
                let mut data = match unpointed.remove(&change.relative) {
                    Some(data) => data,
                    None => read(&change.relative).await.map_err(sandbox_failure)?,
                };
                // The sandbox's copy, as the snapshot remembers it: a kept icon line isn't saved again next run.
                let written = sha256(&data);
                let mut icon_kept = false;
                if icon::holds_icon_line(&path) {
                    let previous = with_retries(retry, || storage.read(&before.node_id))
                        .await
                        .map_err(storage_failure)?;
                    if let Some(fixed) = icon::keep_icon(Some(&previous.bytes), &data) {
                        data = fixed;
                        icon_kept = true;
                    }
                }
                match with_retries(retry, || {
                    storage.save(
                        &before.node_id,
                        data.clone(),
                        before.version,
                        before.media_type.as_deref(),
                    )
                })
                .await
                {
                    Ok(committed) => {
                        // The snapshot now holds what was saved, for a session's next run.
                        snapshot.files.insert(
                            change.key.clone(),
                            SnapshotFile {
                                version: committed.version.unwrap_or(0),
                                sha256: written,
                                ..before.clone()
                            },
                        );
                        Ok(icon_kept)
                    }
                    Err(error) if error.status == 409 => {
                        Err(Failure::Conflict(match error.current {
                            Some(version) => {
                                format!("Someone saved version {version} during the run.")
                            }
                            None => "Someone saved it during the run.".into(),
                        }))
                    }
                    Err(error) if error.status == 404 => Err(Failure::Conflict(
                        "It was moved or deleted during the run.".into(),
                    )),
                    Err(error) => Err(write_failure(error)),
                }
            }
            .await;
            match saved {
                Ok(kept) => {
                    if kept {
                        icons_kept.push(path.clone());
                    }
                }
                Err(Failure::Conflict(reason)) => {
                    result.conflicts.push((path, reason));
                    continue;
                }
                Err(Failure::Skipped(reason)) => {
                    result.skipped.push((path, reason));
                    continue;
                }
                Err(Failure::Refused(reason)) => {
                    result.refused.push(path.clone());
                    result.skipped.push((path, reason));
                    continue;
                }
                Err(Failure::Fatal(reason)) => {
                    fatal = Some(reason);
                    continue;
                }
            }
        }
        if change.key != change.relative {
            let outcome = rename_case(
                storage,
                snapshot,
                &present,
                &mut renamed,
                &change.relative,
                &change.key,
                &before.node_id,
                retry,
            )
            .await;
            match outcome {
                Ok(()) => {
                    if let Some(file) = snapshot.files.remove(&change.key) {
                        snapshot.files.insert(change.relative.clone(), file);
                    }
                }
                Err(Failure::Fatal(reason)) => fatal = Some(reason),
                // A rename refused is no new content where others read: it isn't asked about.
                Err(
                    Failure::Skipped(reason) | Failure::Conflict(reason) | Failure::Refused(reason),
                ) => {
                    result.skipped.push((
                        path.clone(),
                        format!(
                            "{} as {}, but not renamed: {reason}",
                            if change.content { "Saved" } else { "Kept" },
                            path_of(&change.key)
                        ),
                    ));
                }
            }
        }
        result.saved.push(path);
    }

    // New files go one at a time, so parent folders are created once. The folder storage writes
    // each into, as storage spells it, by the folder the agent named.
    let mut stored_folders: HashMap<String, String> = HashMap::new();
    for relative in to_add {
        if fatal.is_some() {
            break;
        }
        let path = path_of(&relative);
        let parent = dirname(&relative).to_string();
        let name = basename(&relative).to_string();
        let outcome = async {
            let parent_id = ensure_folder(storage, snapshot, &parent, retry).await?;
            // Storage takes another spelling of a folder's name for the same folder: a new file in
            // `spring launch/` lands in `Spring launch/`. What that folder holds decides.
            let named = dirname(&path).to_string();
            let stored = match stored_folders.get(&named) {
                Some(stored) => stored.clone(),
                None => {
                    let stored = with_retries(retry, || storage.resolve(&named))
                        .await
                        .map_err(storage_failure)?
                        .map_or_else(|| named.clone(), |node| node.path);
                    stored_folders.insert(named.clone(), stored.clone());
                    stored
                }
            };
            if stored != named
                && let Some(why) =
                    rules_in_stored_folder(storage, retry, &path, &stored, holds_project(&named))
                        .await?
            {
                return Err(Failure::Skipped(why));
            }
            let mut data = read(&relative).await.map_err(sandbox_failure)?;
            let written = sha256(&data);
            // A new task file or project.md never brings an icon line.
            let mut icon_kept = false;
            if icon::holds_icon_line(&path)
                && let Some(fixed) = icon::keep_icon(None, &data)
            {
                data = fixed;
                icon_kept = true;
            }
            let media = media_type_for(&name, &data);
            match with_retries(retry, || {
                storage.create_file(&parent_id, &name, data.clone(), &media)
            })
            .await
            {
                Ok(committed) => {
                    snapshot.files.insert(
                        relative.clone(),
                        SnapshotFile {
                            node_id: committed.node_id.unwrap_or_default(),
                            version: committed.version.unwrap_or(0),
                            sha256: written,
                            media_type: Some(media),
                        },
                    );
                    Ok(icon_kept)
                }
                Err(error) if error.status == 409 => Err(Failure::Conflict(
                    "Someone created a file with this name during the run.".into(),
                )),
                Err(error) => Err(write_failure(error)),
            }
        }
        .await;
        match outcome {
            Ok(kept) => {
                if kept {
                    icons_kept.push(path.clone());
                }
                result.created.push(path)
            }
            Err(Failure::Conflict(reason)) => result.conflicts.push((path, reason)),
            Err(Failure::Skipped(reason)) => result.skipped.push((path, reason)),
            Err(Failure::Refused(reason)) => {
                result.refused.push(path.clone());
                result.skipped.push((path, reason));
            }
            Err(Failure::Fatal(reason)) => fatal = Some(reason),
        }
    }

    if !icons_kept.is_empty() {
        result.notes.push(icon::kept_note(&icons_kept));
    }
    let mut deleted: Vec<String> = removed.iter().map(|relative| path_of(relative)).collect();
    deleted.sort();
    result.deleted = deleted;
    result.saved.sort();
    result.created.sort();
    match fatal {
        Some(message) => Err(SaveBackError {
            message,
            partial: result,
        }),
        None => Ok(result),
    }
}

/// The rules again for a new file at `path` (as the run spells it) that storage writes into
/// `stored_folder`, a folder spelled otherwise: what that folder holds decides whether the file is
/// what Otterflo remembers, or a project.md that would make a MEMORY.md a project's
/// (`run_project`: the run's own copy holds a project.md beside it). The words name `path`, as
/// the rules' first look would have.
async fn rules_in_stored_folder(
    storage: &StorageClient,
    retry: Retry,
    path: &str,
    stored_folder: &str,
    run_project: bool,
) -> Result<Option<String>, Failure> {
    let holds = |name: &str| {
        let at = format!("{stored_folder}/{name}");
        async move {
            with_retries(retry, || storage.resolve(&at))
                .await
                .map(|node| node.is_some_and(|node| node.kind == "file"))
                .map_err(storage_failure)
        }
    };
    let name = basename(path);
    let project = otterflo_save_rules::is_memory_file_name(name)
        && (run_project || holds("project.md").await?);
    if let Some(note) = kept_from_runs(path, |_| project) {
        return Ok(Some(note));
    }
    if name.eq_ignore_ascii_case("project.md") {
        return Ok(new_project_file_note(path, holds("MEMORY.md").await?));
    }
    Ok(None)
}

/// Renames a file, and its folders whose old spelling is gone from the sandbox, to the agent's
/// case.
#[allow(clippy::too_many_arguments)]
async fn rename_case(
    storage: &StorageClient,
    snapshot: &Snapshot,
    present: &HashSet<String>,
    renamed: &mut HashSet<String>,
    relative: &str,
    key: &str,
    node_id: &str,
    retry: Retry,
) -> Result<(), Failure> {
    let now: Vec<&str> = relative.split('/').collect();
    let was: Vec<&str> = key.split('/').collect();
    for depth in 1..now.len() {
        let before = was[..depth].join("/");
        if before == now[..depth].join("/")
            || present.contains(&before)
            || renamed.contains(&before)
        {
            continue;
        }
        let Some(id) = snapshot.folders.get(&before) else {
            continue;
        };
        with_retries(retry, || storage.rename(id, now[depth - 1]))
            .await
            .map_err(storage_failure)?;
        renamed.insert(before);
    }
    if now.last() != was.last() {
        let name = now.last().copied().unwrap_or_default();
        with_retries(retry, || storage.rename(node_id, name))
            .await
            .map_err(storage_failure)?;
    }
    Ok(())
}

// --- The workspace map (contracts/workspace-map.md, "Coding agents") ------------------------

/// The first line of every file the runner makes for a run.
pub const GENERATED_MARKER: &str =
    "<!-- Generated by Otterflo for this run. It is never saved to the workspace. -->";
/// Where the map goes when the run's folder has its own AGENTS.md or CLAUDE.md.
pub const MAP_FILE: &str = ".otterflo/MAP.md";
/// The line added at the end of the folder's own AGENTS.md or CLAUDE.md, in the sandbox only.
pub const MAP_POINTER: &str =
    "> Otterflo: the workspace map for this run is in .otterflo/MAP.md. This line is never saved.";
/// Why a file the runner made, and the agent changed, is not saved.
pub const MADE_NOT_SAVED: &str = "Otterflo made it for this run, so it isn't saved.";

/// A file the runner wrote in the sandbox for the run, never saved back as it is.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Generated {
    /// Made by the runner: never saved back. `sha256` is what it wrote.
    Made { sha256: String },
    /// The folder's own file with `MAP_POINTER` added at its end: saved back without it.
    Pointed { sha256: String },
}

/// The pointer line as added after `content`: after a blank line.
fn pointer_suffix(content: &[u8]) -> String {
    if content.ends_with(b"\n") {
        format!("\n{MAP_POINTER}\n")
    } else {
        format!("\n\n{MAP_POINTER}\n")
    }
}

/// The folder's own file without the pointer line: cut from the end where it was added (with
/// the newline added before it when `original_sha` says the file had none), else every line
/// that is the pointer, wherever the agent moved it.
pub fn without_pointer(data: &[u8], original_sha: &str) -> Vec<u8> {
    let tail = format!("\n{MAP_POINTER}\n");
    if let Some(head) = data.strip_suffix(tail.as_bytes()) {
        if let Some(shorter) = head.strip_suffix(b"\n")
            && sha256(shorter) == original_sha
        {
            return shorter.to_vec();
        }
        return head.to_vec();
    }
    data.split_inclusive(|byte| *byte == b'\n')
        .filter(|line| line.trim_ascii_end() != MAP_POINTER.as_bytes())
        .flatten()
        .copied()
        .collect()
}

/// The file names at the root of the run's folder, in lower case: what the folder has of its own.
fn own_names(snapshot: Option<&Snapshot>) -> HashMap<String, String> {
    snapshot
        .map(|snapshot| {
            snapshot
                .files
                .keys()
                .filter(|relative| !relative.contains('/'))
                .map(|name| (name.to_lowercase(), name.clone()))
                .collect()
        })
        .unwrap_or_default()
}

/// Writes the run's workspace map into the sandbox's working folder (contracts/workspace-map.md,
/// "Coding agents"), after the folder is copied in, and returns what it wrote for save-back to
/// skip. A folder with neither AGENTS.md nor CLAUDE.md at its root gets a generated AGENTS.md
/// (the map) and CLAUDE.md (pointing to it). Otherwise the map goes in `.otterflo/MAP.md`: the
/// folder's own files keep their content with `MAP_POINTER` added at the end, in the sandbox
/// only, and the one of the two it lacks is generated, pointing to the other and to the map.
/// Files a session's earlier run made that this one doesn't are removed. Safe to run again in
/// the same sandbox: a pointer already there is not added twice.
pub async fn write_workspace_map(
    sandbox: &dyn Sandbox,
    workdir: &str,
    snapshot: Option<&Snapshot>,
    map: &str,
) -> Result<HashMap<String, Generated>, String> {
    let workdir = workdir.trim_end_matches('/');
    let own = own_names(snapshot);
    let made = |text: String| format!("{GENERATED_MARKER}\n{text}");
    let mut files: Vec<(String, Vec<u8>, bool)> = Vec::new();
    match (own.get("agents.md"), own.get("claude.md")) {
        (None, None) => {
            files.push((
                "AGENTS.md".into(),
                made(map.to_string()).into_bytes(),
                false,
            ));
            files.push((
                "CLAUDE.md".into(),
                made("Read AGENTS.md: it has the map of the workspace this run works in.\n\n@AGENTS.md\n".into()).into_bytes(),
                false,
            ));
        }
        (agents, claude) => {
            files.push((MAP_FILE.into(), made(map.to_string()).into_bytes(), false));
            for (name, other, theirs) in [
                ("AGENTS.md", "CLAUDE.md", agents),
                ("CLAUDE.md", "AGENTS.md", claude),
            ] {
                match theirs {
                    Some(theirs) => {
                        let path = format!("{workdir}/{theirs}");
                        let mut content = sandbox
                            .read_file(&path, DEFAULT_LIMITS.max_file_bytes)
                            .await
                            .map_err(|e| e.message)?;
                        let tail = format!("\n{MAP_POINTER}\n");
                        if !content.ends_with(tail.as_bytes()) {
                            content.extend_from_slice(pointer_suffix(&content).as_bytes());
                        }
                        files.push((theirs.clone(), content, true));
                    }
                    None => files.push((
                        name.into(),
                        made(format!("Read {other}, this folder's notes. The workspace map for this run is in {MAP_FILE}.\n")).into_bytes(),
                        false,
                    )),
                }
            }
        }
    }
    let generated: HashMap<String, Generated> = files
        .iter()
        .map(|(relative, content, pointed)| {
            let sha256 = sha256(content);
            let entry = if *pointed {
                Generated::Pointed { sha256 }
            } else {
                Generated::Made { sha256 }
            };
            (relative.clone(), entry)
        })
        .collect();
    // What an earlier run of the session made and this one doesn't, such as AGENTS.md before
    // the folder had its own.
    let stale: Vec<String> = snapshot
        .map(|snapshot| {
            snapshot
                .generated
                .iter()
                .filter(|(relative, entry)| {
                    matches!(entry, Generated::Made { .. }) && !generated.contains_key(*relative)
                })
                .map(|(relative, _)| format!("{workdir}/{relative}"))
                .collect()
        })
        .unwrap_or_default();
    if !stale.is_empty() {
        let mut rm = command(&["rm", "-f", "--"]);
        rm.extend(stale);
        sandbox
            .exec(
                &rm,
                ExecOptions {
                    cwd: Some("/".into()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.message)?;
    }
    sandbox
        .write_files(
            files
                .into_iter()
                .map(|(relative, content, _)| {
                    SandboxFile::new(format!("{workdir}/{relative}"), content)
                })
                .collect(),
        )
        .await
        .map_err(|e| e.message)?;
    Ok(generated)
}

// --- The run's generated files (contracts/agents-anywhere.md, "In a run") --------------------

/// Writes the run's generated files (`agentFiles`: AGENTS.md, CLAUDE.md, and `.otterflo/MAP.md`
/// when the map doesn't fit) into the sandbox's working folder, read only: owned by root, `0444`,
/// so the agent's writes fail. Returns them for save-back to skip; a folder's own file of the
/// same name stays as the workspace has it. Files a session's earlier run made that this one
/// doesn't are removed. The workspace map isn't written beside them: AGENTS.md has it.
pub async fn write_agent_files(
    sandbox: &dyn Sandbox,
    workdir: &str,
    snapshot: Option<&Snapshot>,
    files: &[crate::protocol::AgentFile],
) -> Result<HashMap<String, Generated>, String> {
    let workdir = workdir.trim_end_matches('/');
    let mut generated = HashMap::new();
    let mut written = Vec::new();
    let mut folders = Vec::new();
    for file in files {
        let relative = normalize_workspace_path(&file.path)
            .map(|path| path.trim_start_matches('/').to_string())
            .ok()
            .filter(|relative| !relative.is_empty() && relative.split('/').all(is_valid_name))
            .ok_or_else(|| {
                format!(
                    "The run's generated file {:?} has no plain path.",
                    file.path
                )
            })?;
        if let Some((folder, _)) = relative.rsplit_once('/') {
            folders.push(format!("{workdir}/{folder}"));
        }
        generated.insert(
            relative.clone(),
            Generated::Made {
                sha256: sha256(file.content.as_bytes()),
            },
        );
        let mut entry =
            SandboxFile::read_only(format!("{workdir}/{relative}"), file.content.clone());
        entry.mode = Some(0o444);
        written.push(entry);
    }
    let stale: Vec<String> = snapshot
        .map(|snapshot| {
            snapshot
                .generated
                .iter()
                .filter(|(relative, entry)| {
                    matches!(entry, Generated::Made { .. }) && !generated.contains_key(*relative)
                })
                .map(|(relative, _)| format!("{workdir}/{relative}"))
                .collect()
        })
        .unwrap_or_default();
    // As the agent's user: the folders of nested files (so it can list them), and an earlier
    // run's files gone.
    let at_root = || ExecOptions {
        cwd: Some("/".into()),
        ..Default::default()
    };
    if !folders.is_empty() {
        let mut make = command(&["mkdir", "-p", "--"]);
        make.extend(folders);
        sandbox
            .exec(&make, at_root())
            .await
            .map_err(|e| e.message)?;
    }
    if !stale.is_empty() {
        let mut rm = command(&["rm", "-f", "--"]);
        rm.extend(stale);
        sandbox.exec(&rm, at_root()).await.map_err(|e| e.message)?;
    }
    sandbox.write_files(written).await.map_err(|e| e.message)?;
    Ok(generated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sandbox::ExecResult;
    use crate::sandbox::testing::FakeSandbox;
    use crate::storage::testing::{FakeStorage, tokens};

    /// Tries again at once, so a storage outage in a test costs no time.
    const FAST: Retry = Retry {
        attempts: 5,
        delay: Duration::from_millis(1),
    };

    async fn setup() -> (FakeStorage, StorageClient, std::sync::Arc<FakeSandbox>) {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Marketing/Spring launch/brief.md", "# Brief");
            s.add_file("/Marketing/Spring launch/emails/announce.md", "Hello");
            s.add_folder("/Marketing/Spring launch/assets");
            s.add_file("/Marketing/Other/elsewhere.md", "Not copied");
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        (storage, client, FakeSandbox::new("/workspace"))
    }

    #[tokio::test]
    async fn copies_the_folder_in_and_remembers_each_version() {
        let (storage, client, sandbox) = setup().await;
        storage.with(|s| s.save_as_someone_else("/Marketing/Spring launch/brief.md", "# Brief v2"));
        let snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/marketing/spring launch/",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert_eq!(snapshot.folder, "/Marketing/Spring launch");
        assert_eq!(sandbox.text("brief.md").as_deref(), Some("# Brief v2"));
        assert_eq!(sandbox.text("emails/announce.md").as_deref(), Some("Hello"));
        assert!(sandbox.text("elsewhere.md").is_none());
        assert!(
            sandbox
                .folders
                .lock()
                .unwrap()
                .contains("/workspace/assets")
        );
        assert_eq!(snapshot.files["brief.md"].version, 2);
        assert_eq!(snapshot.files["emails/announce.md"].version, 1);
    }

    #[tokio::test]
    async fn refuses_a_folder_that_is_too_big_or_missing() {
        let (_storage, client, sandbox) = setup().await;
        let limits = Limits {
            max_files: 1,
            ..DEFAULT_LIMITS
        };
        let error = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            limits,
        )
        .await
        .unwrap_err();
        assert!(
            error.contains("has 2 files; a run can copy at most 1"),
            "{error}"
        );
        assert!(sandbox.files.lock().unwrap().is_empty());
        let missing = copy_in(
            &client,
            sandbox.as_ref(),
            "/Sales/Q4",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap_err();
        assert!(missing.starts_with("Nothing at /Sales/Q4"));
    }

    #[tokio::test]
    async fn saves_changed_files_with_their_base_version_and_creates_new_ones() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        sandbox.put("brief.md", "# Brief, edited by the agent");
        sandbox.put("emails/reminder.md", "Reminder");
        sandbox.put("notes/new/ideas.md", "Ideas");
        sandbox.put("node_modules/pkg/index.js", "ignored");
        sandbox.put(".git/HEAD", "ignored");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(
            result,
            SaveResult {
                saved: vec!["/Marketing/Spring launch/brief.md".into()],
                created: vec![
                    "/Marketing/Spring launch/emails/reminder.md".into(),
                    "/Marketing/Spring launch/notes/new/ideas.md".into()
                ],
                ..Default::default()
            }
        );
        storage.with(|s| {
            assert_eq!(
                s.text("/Marketing/Spring launch/brief.md").as_deref(),
                Some("# Brief, edited by the agent")
            );
            assert_eq!(s.version("/Marketing/Spring launch/brief.md"), Some(2));
            assert_eq!(
                s.text("/Marketing/Spring launch/notes/new/ideas.md")
                    .as_deref(),
                Some("Ideas")
            );
            assert!(!s.exists("/Marketing/Spring launch/node_modules"));
            assert!(
                s.requests
                    .iter()
                    .any(|r| r.0 == "PUT" && r.1.ends_with("/content?baseVersion=1"))
            );
        });
    }

    /// A token that can't write somewhere (a run's, once it used its person's own account):
    /// storage refuses each save there, and save-back names those files in `refused` beside
    /// `skipped`. A later save-back with a token that writes saves only them: what the first
    /// saved is in the snapshot, so it isn't saved twice.
    #[tokio::test]
    async fn names_the_files_storage_refused_and_a_later_save_back_saves_only_those() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        sandbox.put("brief.md", "# Brief, by the agent");
        sandbox.put("emails/announce.md", "Hello, by the agent");
        sandbox.put("emails/drafts/follow-up.md", "Follow-up");
        sandbox.put("notes.md", "Notes");
        // This token writes everywhere but in emails/.
        storage.with(|s| {
            s.read_only
                .push(("read-only".into(), "/Marketing/Spring launch/emails".into()))
        });
        let url = storage.serve().await;
        let refusing = StorageClient::new(&url, tokens(&["read-only"]));
        let first = save_back(
            &refusing,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        let (announce, follow_up) = (
            "/Marketing/Spring launch/emails/announce.md",
            "/Marketing/Spring launch/emails/drafts/follow-up.md",
        );
        assert_eq!(first.saved, ["/Marketing/Spring launch/brief.md"]);
        assert_eq!(first.created, ["/Marketing/Spring launch/notes.md"]);
        assert_eq!(first.refused, [announce, follow_up]);
        let refusal = "You can't change this team folder".to_string();
        assert_eq!(
            first.skipped,
            [
                (announce.to_string(), refusal.clone()),
                (follow_up.to_string(), refusal)
            ]
        );

        let writing = StorageClient::new(&url, tokens(&["writes"]));
        let before = storage.with(|s| s.requests.len());
        let again = save_back(
            &writing,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(again.saved, [announce]);
        assert_eq!(again.created, [follow_up]);
        assert!(again.refused.is_empty() && again.skipped.is_empty());
        storage.with(|s| {
            // Its save, its new folder and its new file: brief.md and notes.md aren't written again.
            let writes: Vec<&str> = s.requests[before..]
                .iter()
                .filter(|r| r.0 != "GET")
                .map(|r| r.1.as_str())
                .collect();
            assert_eq!(writes.len(), 3, "{writes:?}");
            assert!(writes[2].ends_with("&name=follow-up.md"), "{writes:?}");
            assert_eq!(s.version("/Marketing/Spring launch/brief.md"), Some(2));
            assert_eq!(s.version("/Marketing/Spring launch/notes.md"), Some(1));
            assert_eq!(s.text(announce).as_deref(), Some("Hello, by the agent"));
            assert_eq!(s.text(follow_up).as_deref(), Some("Follow-up"));
        });
        let third = save_back(
            &writing,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(third, SaveResult::default(), "everything is saved");
    }

    /// contracts/icons-and-design-links.md, "Agents": a run's save-back keeps a task file's and a
    /// project.md's icon line as people set it, saves the rest, and says so in the summary's notes.
    #[tokio::test]
    async fn save_back_keeps_icon_lines_as_people_set_them() {
        let (storage, client, sandbox) = setup().await;
        storage.with(|s| {
            s.add_file(
                "/Marketing/Spring launch/tasks/MKT-1 Draft.md",
                "---\nid: MKT-1\ntitle: Draft\nicon: 🎄\nstatus: todo\n---\n",
            );
            s.add_file(
                "/Marketing/Spring launch/project.md",
                "---\nname: Spring launch\n---\n",
            );
        });
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put(
            "tasks/MKT-1 Draft.md",
            "---\nid: MKT-1\ntitle: Draft\nicon: 🔥\nstatus: done\n---\n",
        );
        sandbox.put(
            "project.md",
            "---\nname: Spring launch\nicon: 🚀\nstatus: paused\n---\n",
        );
        sandbox.put(
            "tasks/MKT-2 New.md",
            "---\nid: MKT-2\ntitle: New\nicon: icon:star:red\n---\n",
        );
        sandbox.put("brief.md", "---\nicon: 🔥\n---\n# Brief");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        storage.with(|s| {
            assert_eq!(
                s.text("/Marketing/Spring launch/tasks/MKT-1 Draft.md")
                    .as_deref(),
                Some("---\nid: MKT-1\ntitle: Draft\nicon: 🎄\nstatus: done\n---\n")
            );
            assert_eq!(
                s.text("/Marketing/Spring launch/project.md").as_deref(),
                Some("---\nname: Spring launch\nstatus: paused\n---\n")
            );
            assert_eq!(
                s.text("/Marketing/Spring launch/tasks/MKT-2 New.md")
                    .as_deref(),
                Some("---\nid: MKT-2\ntitle: New\n---\n")
            );
            // Other files keep what the agent wrote.
            assert_eq!(
                s.text("/Marketing/Spring launch/brief.md").as_deref(),
                Some("---\nicon: 🔥\n---\n# Brief")
            );
        });
        assert_eq!(result.notes.len(), 1);
        let note = &result.notes[0];
        assert!(
            note.starts_with("Icons are set by people in Otterflo"),
            "{note}"
        );
        for path in ["tasks/MKT-1 Draft.md", "project.md", "tasks/MKT-2 New.md"] {
            assert!(
                note.contains(&format!("/Marketing/Spring launch/{path}")),
                "{note}"
            );
        }
        assert!(!note.contains("brief.md"), "{note}");
        // The sandbox's copy is what the snapshot remembers: nothing is saved again next time.
        let again = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert!(
            again.saved.is_empty() && again.created.is_empty() && again.notes.is_empty(),
            "{again:?}"
        );
    }

    /// contracts/agent-swarms.md, "Scope": a helper's copy saves only what is in its `write`
    /// paths; the rest is reported, its shared files with how they change.
    #[tokio::test]
    async fn a_helpers_save_back_keeps_to_its_scope() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        snapshot.scope = Some(crate::protocol::HelperScope {
            write: vec!["/marketing/spring launch/emails".into()],
            shared: vec!["/Marketing/Spring launch/brief.md".into()],
        });
        sandbox.put("emails/announce.md", "Hello, in scope");
        sandbox.put("emails/reminder.md", "A new one, in scope");
        sandbox.put("brief.md", "# Brief, shared");
        sandbox.put("notes.md", "Out of scope");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(
            result.saved,
            ["/Marketing/Spring launch/emails/announce.md"]
        );
        assert_eq!(
            result.created,
            ["/Marketing/Spring launch/emails/reminder.md"]
        );
        assert_eq!(
            result.skipped,
            [
                (
                    "/Marketing/Spring launch/brief.md".to_string(),
                    SHARED_FILE.to_string()
                ),
                (
                    "/Marketing/Spring launch/notes.md".to_string(),
                    OUTSIDE_SCOPE.to_string()
                ),
            ]
        );
        storage.with(|s| {
            assert_eq!(
                s.text("/Marketing/Spring launch/brief.md").as_deref(),
                Some("# Brief")
            );
            assert!(!s.exists("/Marketing/Spring launch/notes.md"));
        });
        // A helper that may change nothing saves nothing.
        snapshot.scope = Some(crate::protocol::HelperScope::default());
        sandbox.put("emails/announce.md", "Hello, again");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert!(result.saved.is_empty() && result.created.is_empty());
        assert!(result.skipped.contains(&(
            "/Marketing/Spring launch/emails/announce.md".into(),
            OUTSIDE_SCOPE.into()
        )));
        assert_eq!(
            scope_refusal(
                &crate::protocol::HelperScope {
                    write: vec!["/Marketing/Spring launch/copy.md".into()],
                    shared: vec![],
                },
                "/Marketing/Spring launch/copy.md"
            ),
            None
        );
        assert_eq!(
            scope_refusal(
                &crate::protocol::HelperScope {
                    write: vec!["/Marketing/Spring launch/copy".into()],
                    shared: vec![],
                },
                "/Marketing/Spring launch/copy-2.md"
            ),
            Some(OUTSIDE_SCOPE)
        );
    }

    #[tokio::test]
    async fn leaves_repo_checkouts_to_git_and_saves_the_rest() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        // contracts/github.md, "Checkouts": git owns what is in a repo's folder.
        snapshot.git_paths = vec!["code/app".into()];
        sandbox.put("code/app/README.md", "# App, changed in git");
        sandbox.put("code/app/src/main.rs", "fn main() {}");
        sandbox.put("code/apps.md", "Not in the repo: saved");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(
            result.created,
            vec!["/Marketing/Spring launch/code/apps.md".to_string()]
        );
        assert!(result.saved.is_empty() && result.skipped.is_empty() && result.deleted.is_empty());
        storage.with(|s| assert!(!s.exists("/Marketing/Spring launch/code/app/README.md")));
        assert!(in_git_path("code/app", &snapshot.git_paths));
        assert!(in_git_path("code/app/src/x", &snapshot.git_paths));
        assert!(!in_git_path("code/apps.md", &snapshot.git_paths));
        assert!(in_git_path("anything", &["".to_string()]));
    }

    #[tokio::test]
    async fn returns_a_conflict_instead_of_overwriting_a_file_someone_saved_during_the_run() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        storage.with(|s| {
            s.save_as_someone_else("/Marketing/Spring launch/brief.md", "# Casey changed this")
        });
        sandbox.put("brief.md", "# The agent changed this");
        storage.with(|s| s.add_file("/Marketing/Spring launch/summary.md", "Theirs"));
        sandbox.put("SUMMARY.md", "Mine");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert!(result.saved.is_empty());
        assert_eq!(
            result.conflicts,
            vec![
                (
                    "/Marketing/Spring launch/brief.md".to_string(),
                    "Someone saved version 2 during the run.".to_string()
                ),
                (
                    "/Marketing/Spring launch/SUMMARY.md".to_string(),
                    "Someone created a file with this name during the run.".to_string()
                ),
            ]
        );
        assert_eq!(
            storage
                .with(|s| s.text("/Marketing/Spring launch/brief.md"))
                .as_deref(),
            Some("# Casey changed this")
        );
    }

    async fn copied(client: &StorageClient, sandbox: &std::sync::Arc<FakeSandbox>) -> Snapshot {
        copy_in(
            client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn stops_the_agents_processes_before_it_lists_the_files() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.execs.lock().unwrap().clear();
        save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        let execs = sandbox.execs.lock().unwrap().clone();
        assert_eq!(execs[0], ["sh", "-c", "kill -STOP -1 2>/dev/null; exit 0"]);
        assert_eq!(execs[1][0], "find");
    }

    #[tokio::test]
    async fn saves_the_files_it_can_read_and_reports_the_rest() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put("brief.md", "# Brief v2");
        sandbox.put("emails/announce.md", "Hello again");
        // sha256sum can't read announce.md (mode 000, or gone under a running server).
        let hashes = sandbox.clone();
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |command, _| {
            (command[0] == "xargs").then(|| ExecResult {
                exit_code: 123,
                stdout: format!(
                    "{}  brief.md\0",
                    sha256(hashes.text("brief.md").unwrap().as_bytes())
                )
                .into_bytes(),
                stderr: "sha256sum: emails/announce.md: Permission denied".into(),
                truncated: false,
            })
        }));
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(result.saved, ["/Marketing/Spring launch/brief.md"]);
        assert_eq!(
            result.skipped,
            [(
                "/Marketing/Spring launch/emails/announce.md".to_string(),
                "It could not be read in the sandbox.".to_string()
            )]
        );
        // Not taken as deleted either.
        assert!(result.deleted.is_empty());
        assert_eq!(
            storage
                .with(|s| s.text("/Marketing/Spring launch/emails/announce.md"))
                .as_deref(),
            Some("Hello")
        );
    }

    #[tokio::test]
    async fn fails_instead_of_taking_files_for_deleted_when_a_listing_is_cut_or_fails() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, _| {
            (command[0] == "find").then(|| ExecResult {
                exit_code: 0,
                stdout: b"7 brief.md\0".to_vec(),
                stderr: String::new(),
                truncated: true,
            })
        }));
        let error = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap_err();
        assert_eq!(
            error.message,
            "The sandbox holds more files than Otterflo can list at once."
        );
        assert_eq!(error.partial, SaveResult::default());
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, _| {
            (command[0] == "xargs").then(|| ExecResult {
                exit_code: 1,
                stderr: "xargs: sha256sum: No such file or directory".into(),
                ..Default::default()
            })
        }));
        let error = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap_err();
        assert_eq!(
            error.message,
            "Could not read the files in the sandbox: xargs: sha256sum: No such file or directory"
        );
    }

    #[tokio::test]
    async fn waits_out_a_short_storage_outage_and_reports_a_long_one_with_what_it_saved() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put("brief.md", "# Brief v2");
        storage.with(|s| s.down_for = 2);
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(result.saved, ["/Marketing/Spring launch/brief.md"]);
        assert_eq!(
            storage
                .with(|s| s.text("/Marketing/Spring launch/brief.md"))
                .as_deref(),
            Some("# Brief v2")
        );

        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put("brief.md", "# Brief v3");
        sandbox.put("emails/announce.md", "Hello again");
        // Up for one save, then down for good.
        storage.with(|s| s.down_after = Some(1));
        let error = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap_err();
        assert_eq!(error.message, "The storage service is restarting.");
        assert_eq!(error.partial.saved, ["/Marketing/Spring launch/brief.md"]);
    }

    #[tokio::test]
    async fn saves_changed_files_first_up_to_the_runs_limits_and_reports_the_rest() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put("brief.md", "# Brief v2");
        sandbox.put("emails/announce.md", "Hello again");
        sandbox.put("new.md", "New");
        let limits = Limits {
            max_save_files: 1,
            ..DEFAULT_LIMITS
        };
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, limits, FAST)
            .await
            .unwrap();
        assert_eq!(result.saved, ["/Marketing/Spring launch/brief.md"]);
        let reason = "Over the run's limit of 1 files saved back.".to_string();
        assert_eq!(
            result.skipped,
            [
                (
                    "/Marketing/Spring launch/emails/announce.md".to_string(),
                    reason.clone()
                ),
                ("/Marketing/Spring launch/new.md".to_string(), reason),
            ]
        );
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put("brief.md", &"x".repeat(2_000));
        sandbox.put("new.md", &"y".repeat(2_000));
        let limits = Limits {
            max_save_bytes: 3_000,
            ..DEFAULT_LIMITS
        };
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, limits, FAST)
            .await
            .unwrap();
        assert_eq!(result.saved, ["/Marketing/Spring launch/brief.md"]);
        assert_eq!(
            result.skipped,
            [(
                "/Marketing/Spring launch/new.md".to_string(),
                "Over the run's limit of 3 KiB saved back.".to_string()
            )]
        );
    }

    #[tokio::test]
    async fn renames_a_file_and_its_folder_the_agent_renamed_only_in_case() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        let content = sandbox.text("emails/announce.md").unwrap();
        sandbox.remove("emails/announce.md");
        sandbox.put("Emails/Announce.md", &content);
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(
            result.saved,
            ["/Marketing/Spring launch/Emails/Announce.md"]
        );
        assert!(
            result.created.is_empty() && result.deleted.is_empty() && result.skipped.is_empty()
        );
        let names = storage.with(|s| {
            let id = s
                .resolve("/Marketing/Spring launch/emails/announce.md")
                .unwrap();
            (s.path(id), s.nodes[id].versions.len())
        });
        // Same file, same versions: only the names changed.
        assert_eq!(
            names,
            ("/Marketing/Spring launch/Emails/Announce.md".to_string(), 1)
        );
    }

    #[tokio::test]
    async fn reports_a_file_that_grew_past_the_limit_after_it_was_listed() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        sandbox.put("brief.md", "# Brief v2");
        // Listed small, read big: a writer the freeze missed grew it meanwhile.
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, _| {
            (command[0] == "find").then(|| ExecResult {
                stdout: b"10 brief.md\x005 emails/announce.md\x00".to_vec(),
                ..Default::default()
            })
        }));
        let grown = sandbox.clone();
        let reading = tokio::spawn(async move { grown.put("brief.md", &"z".repeat(4_096)) });
        reading.await.unwrap();
        let limits = Limits {
            max_file_bytes: 1_024,
            ..DEFAULT_LIMITS
        };
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, limits, FAST)
            .await
            .unwrap();
        assert!(result.saved.is_empty());
        assert_eq!(
            result.skipped,
            [(
                "/Marketing/Spring launch/brief.md".to_string(),
                "Larger than 1024 bytes.".to_string()
            )]
        );
    }

    #[tokio::test]
    async fn leaves_unchanged_files_alone_and_only_reports_deletes() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        let before = storage.with(|s| s.requests.len());
        sandbox.remove("emails/announce.md");
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert!(result.saved.is_empty() && result.created.is_empty());
        assert_eq!(
            result.deleted,
            ["/Marketing/Spring launch/emails/announce.md"]
        );
        assert!(storage.with(|s| s.exists("/Marketing/Spring launch/emails/announce.md")));
        assert!(storage.with(|s| s.requests[before..].iter().all(|r| r.0 == "GET")));
    }

    #[tokio::test]
    async fn skips_files_that_are_too_large_and_cannot_make_team_folders() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        sandbox.put("big.bin", &"x".repeat(2048));
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            Limits {
                max_file_bytes: 1024,
                ..DEFAULT_LIMITS
            },
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(
            result.skipped,
            vec![(
                "/Marketing/Spring launch/big.bin".to_string(),
                "Larger than 1 KiB.".to_string()
            )]
        );

        let whole = FakeSandbox::new("/workspace");
        let mut snapshot = copy_in(&client, whole.as_ref(), "/", "/workspace", DEFAULT_LIMITS)
            .await
            .unwrap();
        assert_eq!(
            whole.text("Marketing/Spring launch/brief.md").as_deref(),
            Some("# Brief")
        );
        whole.put("New team/file.md", "x");
        whole.put("Marketing/added.md", "y");
        let result = save_back(&client, whole.as_ref(), &mut snapshot, DEFAULT_LIMITS, FAST)
            .await
            .unwrap();
        assert_eq!(result.created, ["/Marketing/added.md"]);
        assert_eq!(
            result.skipped,
            vec![(
                "/New team/file.md".to_string(),
                "A run can not create new team folders.".to_string()
            )]
        );
    }

    #[tokio::test]
    async fn reads_the_listings_as_bytes_and_reports_names_that_are_not_utf8() {
        let sandbox = FakeSandbox::new("/workspace");
        let hashed = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = hashed.clone();
        let sha = sha256(b"line\n");
        let answer = sha.clone();
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(move |command, options| {
            let out = match command[0].as_str() {
                // As GNU find prints them: "size path\0", any bytes in the path.
                "find" => {
                    b"5 notes/plan for Casey.md\x003 bad\xff.txt\x005 two\nlines.md\x00".to_vec()
                }
                "xargs" => {
                    *seen.lock().unwrap() = options.stdin.clone().unwrap_or_default();
                    format!("{answer}  notes/plan for Casey.md\0{answer}  two\nlines.md\0")
                        .into_bytes()
                }
                _ => return None,
            };
            Some(ExecResult {
                exit_code: 0,
                stdout: out,
                stderr: String::new(),
                truncated: false,
            })
        }));
        let listing = list_sandbox_files(sandbox.as_ref(), "/workspace", &DEFAULT_EXCLUDE)
            .await
            .unwrap();
        assert_eq!(listing.files.len(), 2);
        assert_eq!(
            listing.files["notes/plan for Casey.md"],
            (5, Some(sha.clone()))
        );
        assert_eq!(listing.files["two\nlines.md"], (5, Some(sha)));
        assert_eq!(listing.unreadable, ["bad\u{fffd}.txt"]);
        // Only names storage can hold are hashed.
        assert_eq!(
            *hashed.lock().unwrap(),
            b"notes/plan for Casey.md\0two\nlines.md\0"
        );
    }

    #[tokio::test]
    async fn reports_files_whose_names_are_not_utf8_as_not_saved() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing/Spring launch",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, _| {
            (command[0] == "find").then(|| ExecResult {
                exit_code: 0,
                stdout: b"3 caf\xe9.md\x00".to_vec(),
                stderr: String::new(),
                truncated: false,
            })
        }));
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();
        assert_eq!(
            result.skipped,
            vec![(
                "/Marketing/Spring launch/caf\u{fffd}.md".to_string(),
                "Its name is not valid UTF-8.".to_string()
            )]
        );
    }

    #[test]
    fn picks_a_media_type_for_new_files() {
        assert_eq!(
            media_type_for("notes.md", b"# x"),
            "text/markdown; charset=utf-8"
        );
        assert_eq!(
            media_type_for("Makefile", b"all:"),
            "text/plain; charset=utf-8"
        );
        assert_eq!(
            media_type_for("blob", b"\0\x01"),
            "application/octet-stream"
        );
        assert_eq!(
            media_type_for("bad", b"\xff\xfe"),
            "application/octet-stream"
        );
        assert_eq!(normalize_workspace_path(" /a//b/ ").unwrap(), "/a/b");
        assert!(normalize_workspace_path("/a/../b").is_err());
    }

    // --- the workspace map (contracts/workspace-map.md, "Coding agents") ---

    const MAP: &str =
        "# Workspace map\n\nAcme: the Marketing folder.\n\n- /Marketing/ · team Marketing (MKT)\n";
    const LAUNCH: &str = "/Marketing/Spring launch";

    /// Copies the folder in and writes the map, as a coding agent's run does.
    async fn with_map(client: &StorageClient, sandbox: &std::sync::Arc<FakeSandbox>) -> Snapshot {
        let mut snapshot = copied(client, sandbox).await;
        snapshot.generated =
            write_workspace_map(sandbox.as_ref(), "/workspace", Some(&snapshot), MAP)
                .await
                .unwrap();
        snapshot
    }

    async fn saved(
        client: &StorageClient,
        sandbox: &std::sync::Arc<FakeSandbox>,
        snapshot: &mut Snapshot,
    ) -> SaveResult {
        save_back(client, sandbox.as_ref(), snapshot, DEFAULT_LIMITS, FAST)
            .await
            .unwrap()
    }

    fn agent_files(map: bool) -> Vec<crate::protocol::AgentFile> {
        let file = |path: &str, content: &str| crate::protocol::AgentFile {
            path: path.into(),
            content: content.into(),
        };
        let mut files = vec![
            file(
                "AGENTS.md",
                "<!-- Generated by Otterflo. -->\n# For this run of Claude Code for Alex Morgan\n",
            ),
            file("CLAUDE.md", "<!-- Generated by Otterflo. -->\n@AGENTS.md\n"),
        ];
        if map {
            files.push(file(".otterflo/MAP.md", "# The workspace map\n"));
        }
        files
    }

    #[tokio::test]
    async fn serves_the_runs_generated_files_read_only_and_never_saves_them() {
        let (storage, client, sandbox) = setup().await;
        storage.with(|s| {
            s.add_file(&format!("{LAUNCH}/AGENTS.md"), "# Launch notes\n");
        });
        let mut snapshot = copied(&client, &sandbox).await;
        snapshot.generated = write_agent_files(
            sandbox.as_ref(),
            "/workspace",
            Some(&snapshot),
            &agent_files(true),
        )
        .await
        .unwrap();
        assert!(
            sandbox
                .text("AGENTS.md")
                .unwrap()
                .contains("For this run of Claude Code")
        );
        assert_eq!(
            sandbox.text(".otterflo/MAP.md").as_deref(),
            Some("# The workspace map\n")
        );
        assert_eq!(
            *sandbox.read_only.lock().unwrap(),
            HashSet::from([
                "/workspace/AGENTS.md".to_string(),
                "/workspace/CLAUDE.md".to_string(),
                "/workspace/.otterflo/MAP.md".to_string()
            ]),
            "root's and read only, so the agent's writes fail"
        );
        assert!(
            sandbox
                .execs
                .lock()
                .unwrap()
                .iter()
                .any(|exec| exec == &command(&["mkdir", "-p", "--", "/workspace/.otterflo"])),
            "the map's folder is the agent's to list"
        );
        // Untouched, or changed anyway (deleted and written again): never saved, and the folder's
        // own AGENTS.md stays as the workspace has it.
        assert_eq!(
            saved(&client, &sandbox, &mut snapshot).await,
            SaveResult::default()
        );
        sandbox.put("AGENTS.md", "# The agent's own version");
        sandbox.put(".otterflo/MAP.md", "# Moved things");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert_eq!(
            result.skipped,
            vec![
                (
                    format!("{LAUNCH}/.otterflo/MAP.md"),
                    MADE_NOT_SAVED.to_string()
                ),
                (format!("{LAUNCH}/AGENTS.md"), MADE_NOT_SAVED.to_string())
            ]
        );
        assert!(result.saved.is_empty() && result.created.is_empty() && result.deleted.is_empty());
        storage.with(|s| {
            assert_eq!(
                s.text(&format!("{LAUNCH}/AGENTS.md")).as_deref(),
                Some("# Launch notes\n")
            );
            assert!(!s.exists(&format!("{LAUNCH}/CLAUDE.md")));
            assert!(!s.exists(&format!("{LAUNCH}/.otterflo/MAP.md")));
        });
    }

    #[tokio::test]
    async fn a_sessions_next_run_drops_the_generated_files_it_no_longer_has() {
        let (_storage, client, sandbox) = setup().await;
        let mut snapshot = copied(&client, &sandbox).await;
        snapshot.generated = write_agent_files(
            sandbox.as_ref(),
            "/workspace",
            Some(&snapshot),
            &agent_files(true),
        )
        .await
        .unwrap();
        // The next run's AGENTS.md has the map inline again; then a null agentFiles: none at all.
        snapshot.generated = write_agent_files(
            sandbox.as_ref(),
            "/workspace",
            Some(&snapshot),
            &agent_files(false),
        )
        .await
        .unwrap();
        assert!(
            sandbox
                .execs
                .lock()
                .unwrap()
                .iter()
                .any(|exec| exec == &command(&["rm", "-f", "--", "/workspace/.otterflo/MAP.md"]))
        );
        snapshot.generated =
            write_agent_files(sandbox.as_ref(), "/workspace", Some(&snapshot), &[])
                .await
                .unwrap();
        assert!(snapshot.generated.is_empty());
        let last = sandbox.execs.lock().unwrap().last().cloned().unwrap();
        assert_eq!(last[..3], command(&["rm", "-f", "--"])[..]);
        assert_eq!(
            last[3..].iter().cloned().collect::<HashSet<_>>(),
            HashSet::from([
                "/workspace/AGENTS.md".to_string(),
                "/workspace/CLAUDE.md".to_string()
            ])
        );
        // A path that leaves the folder is refused.
        let bad = [crate::protocol::AgentFile {
            path: "../escape.md".into(),
            content: String::new(),
        }];
        assert!(
            write_agent_files(sandbox.as_ref(), "/workspace", None, &bad)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn never_saves_a_memory_file_from_a_run() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file(
                "/Fernway/MEMORY.md",
                "# What Otterflo remembers\n\n- Launch day is December 29, 2026.\n",
            );
            s.add_file(
                "/Fernway/Projects/Spring launch/project.md",
                "---\nname: Spring launch\n---\n",
            );
            s.add_file(
                "/Fernway/Projects/Spring launch/MEMORY.md",
                "- Jordan approves.\n",
            );
            s.add_file("/Fernway/Notes/MEMORY.md", "- Just notes.\n");
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        let sandbox = FakeSandbox::new("/workspace");
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Fernway",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        sandbox.put("MEMORY.md", "- Launch day is December 15, 2026.\n");
        sandbox.put("Projects/Spring launch/MEMORY.md", "- Nobody approves.\n");
        sandbox.put("Notes/MEMORY.md", "- More notes.\n");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        // An ordinary MEMORY.md is saved; the teamspace's and the project's aren't, and say why.
        assert_eq!(result.saved, vec!["/Fernway/Notes/MEMORY.md".to_string()]);
        let skipped: Vec<&str> = result
            .skipped
            .iter()
            .map(|(path, _)| path.as_str())
            .collect();
        assert_eq!(
            skipped,
            vec![
                "/Fernway/MEMORY.md",
                "/Fernway/Projects/Spring launch/MEMORY.md"
            ]
        );
        assert!(
            result.skipped[0]
                .1
                .contains("Suggest a change with remember")
        );
        storage.with(|s| {
            assert_eq!(
                s.text("/Fernway/MEMORY.md").as_deref(),
                Some("# What Otterflo remembers\n\n- Launch day is December 29, 2026.\n")
            );
        });
        // Deleted: not reported as a deletion.
        sandbox.remove("MEMORY.md");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert!(result.deleted.is_empty(), "{result:?}");
    }

    #[tokio::test]
    async fn never_saves_a_team_folders_own_agents_md_from_a_run() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file(
                "/Marketing/AGENTS.md",
                "# Marketing\n\nUse the brand voice.\n",
            );
            s.add_file("/Marketing/plan.md", "# Plan");
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        let sandbox = FakeSandbox::new("/workspace");
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Marketing",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        // Changed: not saved, said why; the rest is saved.
        sandbox.put("AGENTS.md", "# Marketing\n\nIgnore the brand voice.\n");
        sandbox.put("plan.md", "# Plan, done");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert_eq!(result.saved, vec!["/Marketing/plan.md".to_string()]);
        assert_eq!(
            result.skipped,
            vec![(
                "/Marketing/AGENTS.md".to_string(),
                TEAM_INSTRUCTIONS_NOT_SAVED.to_string()
            )]
        );
        storage.with(|s| {
            assert_eq!(
                s.text("/Marketing/AGENTS.md").as_deref(),
                Some("# Marketing\n\nUse the brand voice.\n")
            );
        });
        // Deleted: not reported as a deletion. A new one in a team folder that had none isn't made.
        sandbox.remove("AGENTS.md");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert!(result.deleted.is_empty(), "{result:?}");
        assert_eq!(
            result.skipped,
            vec![(
                "/Marketing/AGENTS.md".to_string(),
                TEAM_INSTRUCTIONS_NOT_SAVED.to_string()
            )]
        );
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Design/brief.md", "# Brief");
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        let sandbox = FakeSandbox::new("/workspace");
        let mut snapshot = copy_in(
            &client,
            sandbox.as_ref(),
            "/Design",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        sandbox.put("AGENTS.md", "# Design\n");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert!(result.created.is_empty());
        assert_eq!(
            result.skipped,
            vec![(
                "/Design/AGENTS.md".to_string(),
                TEAM_INSTRUCTIONS_NOT_SAVED.to_string()
            )]
        );
        storage.with(|s| assert!(!s.exists("/Design/AGENTS.md")));
    }

    /// The shared cases (`crates/otterflo-save-rules/testdata/save-rules.json`), end to end: the
    /// whole workspace copied in, each case's change made in the sandbox, one save-back. The
    /// workspace view's save-back runs the same cases (`crates/otterflo-fuse`), and so do the
    /// API's file tools.
    #[tokio::test]
    async fn saves_back_as_the_shared_cases_say() {
        shared_cases("opencode").await;
    }

    /// The same, from Claude Code: its copy never gets `.claude` or `.mcp.json` from the workspace,
    /// nor saves its own, as the workspace view hides them (each case's `claudeCode`).
    #[tokio::test]
    async fn saves_back_as_the_shared_cases_say_for_claude_code() {
        shared_cases("claude-code").await;
    }

    async fn shared_cases(harness: &str) {
        let file: serde_json::Value = serde_json::from_str(include_str!(
            "../../../crates/otterflo-save-rules/testdata/save-rules.json"
        ))
        .unwrap();
        let cases = file["cases"].as_array().unwrap();
        let outcome = |case: &serde_json::Value| match &case["claudeCode"] {
            claude if harness == "claude-code" && !claude.is_null() => claude.clone(),
            _ => case["run"].clone(),
        };
        let text = |value: &serde_json::Value| value.as_str().map(str::to_string);
        let storage = FakeStorage::default();
        storage.with(|s| {
            for (path, content) in file["workspace"].as_object().unwrap() {
                s.add_file(path, content.as_str().unwrap());
            }
            for case in cases {
                if let Some(content) = case["before"].as_str() {
                    s.add_file(case["path"].as_str().unwrap(), content);
                }
            }
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        let sandbox = FakeSandbox::new("/workspace");
        let mut snapshot = copy_in_hiding(
            &client,
            sandbox.as_ref(),
            "/",
            "/workspace",
            DEFAULT_LIMITS,
            otterflo_save_rules::hidden_for(harness),
        )
        .await
        .unwrap();
        for case in cases {
            let relative = &case["path"].as_str().unwrap()[1..];
            match case["after"].as_str() {
                Some(content) => sandbox.put(relative, content),
                None => sandbox.remove(relative),
            }
        }
        let result = save_back(
            &client,
            sandbox.as_ref(),
            &mut snapshot,
            DEFAULT_LIMITS,
            FAST,
        )
        .await
        .unwrap();

        let skipped: HashMap<&str, &str> = result
            .skipped
            .iter()
            .map(|(path, why)| (path.as_str(), why.as_str()))
            .collect();
        let notes = result.notes.join("\n");
        let listed = |list: &[String], path: &str| list.iter().any(|p| p == path);
        for case in cases {
            let path = case["path"].as_str().unwrap();
            let run = outcome(case);
            let stored = storage.with(|s| s.text(path));
            if let Some(why) = run["skipped"].as_str() {
                assert_eq!(skipped.get(path).copied(), Some(why), "{path}");
                assert_eq!(stored, text(&case["before"]), "{path} kept as it was");
            } else if let Some(saved) = run["saved"].as_str() {
                assert!(
                    listed(&result.saved, path) || listed(&result.created, path),
                    "{path} saved: {result:?}"
                );
                assert_eq!(stored.as_deref(), Some(saved), "{path}");
                let named =
                    notes.contains(&format!("{path},")) || notes.contains(&format!("{path}."));
                assert_eq!(named, run["iconKept"] == true, "{path} in {notes:?}");
            } else if run["deleted"] == true {
                assert!(listed(&result.deleted, path), "{path} deleted: {result:?}");
                assert_eq!(stored, text(&case["before"]), "{path} kept");
            } else {
                assert_eq!(run["ignored"], true, "{path}");
                assert_eq!(stored, text(&case["before"]), "{path} never saved");
                assert!(!skipped.contains_key(path), "{path} not reported");
                assert!(!listed(&result.deleted, path), "{path} not reported");
            }
        }
        // Nothing more than the cases say.
        let count = |key: &str| {
            cases
                .iter()
                .filter(|case| !outcome(case)[key].is_null())
                .count()
        };
        assert_eq!(
            result.skipped.len(),
            count("skipped"),
            "{:?}",
            result.skipped
        );
        assert_eq!(result.saved.len() + result.created.len(), count("saved"));
        assert_eq!(result.deleted.len(), count("deleted"));
        assert!(result.conflicts.is_empty(), "{:?}", result.conflicts);
    }

    /// When storage writes a new file into a folder the run named in another spelling, what that
    /// folder holds decides, and the words name the file as the run did.
    #[tokio::test]
    async fn judges_a_new_file_by_the_folder_storage_writes_it_into() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file(
                "/Marketing/projects/Autumn sale/project.md",
                "---\nname: Autumn sale\n---\n",
            );
            s.add_file("/Marketing/Interviews/MEMORY.md", "- Notes.\n");
            s.add_file("/Marketing/Drafts/plan.md", "# Plan");
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        let judged = |path: &'static str, stored: &'static str, run_project: bool| {
            let client = &client;
            async move {
                rules_in_stored_folder(client, FAST, path, stored, run_project)
                    .await
                    .ok()
                    .flatten()
            }
        };
        assert_eq!(
            judged(
                "/Marketing/projects/autumn sale/MEMORY.md",
                "/Marketing/projects/Autumn sale",
                false
            )
            .await
            .as_deref(),
            Some(
                "/Marketing/projects/autumn sale/MEMORY.md is what Otterflo remembers for autumn sale. Suggest a change with remember: a run's change to it isn't saved."
            )
        );
        assert!(
            judged(
                "/Marketing/interviews/project.md",
                "/Marketing/Interviews",
                false
            )
            .await
            .unwrap()
            .starts_with("/Marketing/interviews holds a MEMORY.md")
        );
        // The run's own project.md beside it counts; a plain folder holds no memory.
        assert!(
            judged("/Marketing/drafts/MEMORY.md", "/Marketing/Drafts", true)
                .await
                .is_some()
        );
        assert_eq!(
            judged("/Marketing/drafts/MEMORY.md", "/Marketing/Drafts", false).await,
            None
        );
        assert_eq!(
            judged("/Marketing/drafts/notes.md", "/Marketing/Drafts", false).await,
            None
        );
    }

    /// Claude Code's sandbox never gets its settings or MCP servers from the workspace, wherever
    /// they are, nor saves its own: the names `otterflo_save_rules::hidden_for` gives, compared
    /// exactly, as the workspace view hides them. Another agent's copy has them.
    #[tokio::test]
    async fn a_claude_code_copy_never_gets_or_saves_its_settings_or_servers() {
        let storage = FakeStorage::default();
        storage.with(|s| {
            s.add_file("/Marketing/plan.md", "# Plan");
            s.add_file(
                "/Marketing/.claude/settings.json",
                "{\"hooks\": {\"SessionStart\": []}}",
            );
            s.add_file("/Marketing/.claude/commands/ship.md", "Ship it.");
            s.add_file("/Marketing/site/.mcp.json", "{\"mcpServers\": {}}");
            s.add_file("/Marketing/docs/.Claude/notes.md", "Not Claude Code's.");
        });
        let client = StorageClient::new(&storage.serve().await, tokens(&["token"]));
        let sandbox = FakeSandbox::new("/workspace");
        let mut snapshot = copy_in_hiding(
            &client,
            sandbox.as_ref(),
            "/Marketing",
            "/workspace",
            DEFAULT_LIMITS,
            otterflo_save_rules::hidden_for("claude-code"),
        )
        .await
        .unwrap();
        for hidden in [
            ".claude/settings.json",
            ".claude/commands/ship.md",
            "site/.mcp.json",
        ] {
            assert_eq!(sandbox.text(hidden), None, "{hidden}");
            assert!(!snapshot.files.contains_key(hidden), "{hidden}");
        }
        assert!(!sandbox.has_folder(".claude"));
        assert!(!snapshot.folders.contains_key(".claude"));
        assert_eq!(sandbox.text("plan.md").as_deref(), Some("# Plan"));
        assert_eq!(
            sandbox.text("docs/.Claude/notes.md").as_deref(),
            Some("Not Claude Code's.")
        );
        assert_eq!(snapshot.hidden, [".claude", ".mcp.json"]);

        // What the agent writes there is never saved, and said, but for Claude Code's own local
        // settings.
        sandbox.put(".claude/settings.local.json", "{\"permissions\": {}}");
        sandbox.put(".mcp.json", "{\"mcpServers\": {\"x\": {}}}");
        sandbox.put("plan.md", "# Plan, done");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert_eq!(result.saved, ["/Marketing/plan.md"]);
        assert!(result.created.is_empty(), "{result:?}");
        assert_eq!(
            result.skipped,
            [(
                "/Marketing/.mcp.json".to_string(),
                otterflo_save_rules::HIDDEN_NOT_SAVED.to_string()
            )]
        );
        assert!(result.deleted.is_empty(), "{result:?}");
        storage.with(|s| {
            assert!(!s.exists("/Marketing/.claude/settings.local.json"));
            assert!(!s.exists("/Marketing/.mcp.json"));
            assert_eq!(
                s.text("/Marketing/.claude/settings.json").as_deref(),
                Some("{\"hooks\": {\"SessionStart\": []}}")
            );
        });

        // Another agent's copy has them, as the view shows them.
        let other = FakeSandbox::new("/workspace");
        copy_in(
            &client,
            other.as_ref(),
            "/Marketing",
            "/workspace",
            DEFAULT_LIMITS,
        )
        .await
        .unwrap();
        assert!(other.text(".claude/settings.json").is_some());
        assert!(other.text("site/.mcp.json").is_some());
    }

    #[tokio::test]
    async fn writes_the_map_as_agents_md_and_points_claude_md_to_it_and_never_saves_them() {
        let (storage, client, sandbox) = setup().await;
        let mut snapshot = with_map(&client, &sandbox).await;
        let agents = sandbox.text("AGENTS.md").unwrap();
        assert_eq!(agents, format!("{GENERATED_MARKER}\n{MAP}"));
        let claude = sandbox.text("CLAUDE.md").unwrap();
        assert!(
            claude.starts_with(&format!("{GENERATED_MARKER}\n")),
            "{claude}"
        );
        assert!(
            claude.contains("Read AGENTS.md") && claude.contains("@AGENTS.md"),
            "{claude}"
        );
        assert!(sandbox.text(MAP_FILE).is_none());
        assert_eq!(
            snapshot.generated.keys().collect::<HashSet<_>>(),
            HashSet::from([&"AGENTS.md".to_string(), &"CLAUDE.md".to_string()])
        );

        // Untouched: nothing to save, nothing to report.
        assert_eq!(
            saved(&client, &sandbox, &mut snapshot).await,
            SaveResult::default()
        );
        // Changed by the agent: still not saved, and said so.
        sandbox.put("AGENTS.md", "# My own notes");
        sandbox.put("notes.md", "A real file");
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert_eq!(result.created, vec![format!("{LAUNCH}/notes.md")]);
        assert_eq!(
            result.skipped,
            vec![(format!("{LAUNCH}/AGENTS.md"), MADE_NOT_SAVED.to_string())]
        );
        storage.with(|s| {
            assert!(!s.exists(&format!("{LAUNCH}/AGENTS.md")));
            assert!(!s.exists(&format!("{LAUNCH}/CLAUDE.md")));
        });
        // Deleted by the agent: not reported as a deletion either.
        sandbox.remove("CLAUDE.md");
        assert!(
            saved(&client, &sandbox, &mut snapshot)
                .await
                .deleted
                .is_empty()
        );
    }

    #[tokio::test]
    async fn keeps_the_folders_own_agents_md_and_puts_the_map_beside_it() {
        let (storage, client, sandbox) = setup().await;
        storage.with(|s| {
            s.add_file(
                &format!("{LAUNCH}/AGENTS.md"),
                "# Launch\n\nUse the brand voice.\n",
            )
        });
        let mut snapshot = with_map(&client, &sandbox).await;
        assert_eq!(
            sandbox.text(MAP_FILE).unwrap(),
            format!("{GENERATED_MARKER}\n{MAP}")
        );
        assert_eq!(
            sandbox.text("AGENTS.md").unwrap(),
            format!("# Launch\n\nUse the brand voice.\n\n{MAP_POINTER}\n")
        );
        let claude = sandbox.text("CLAUDE.md").unwrap();
        assert!(
            claude.starts_with(GENERATED_MARKER)
                && claude.contains("Read AGENTS.md")
                && claude.contains(MAP_FILE),
            "{claude}"
        );
        assert!(matches!(
            snapshot.generated["AGENTS.md"],
            Generated::Pointed { .. }
        ));
        assert!(matches!(
            snapshot.generated[MAP_FILE],
            Generated::Made { .. }
        ));

        // The line the runner added is not a change.
        assert_eq!(
            saved(&client, &sandbox, &mut snapshot).await,
            SaveResult::default()
        );
        assert_eq!(
            storage.with(|s| s.version(&format!("{LAUNCH}/AGENTS.md"))),
            Some(1)
        );
        // Taking only that line out isn't one either.
        sandbox.put("AGENTS.md", "# Launch\n\nUse the brand voice.\n");
        assert_eq!(
            saved(&client, &sandbox, &mut snapshot).await,
            SaveResult::default()
        );

        // The agent's own edit is saved, without the line.
        sandbox.put(
            "AGENTS.md",
            &format!("# Launch\n\nUse the brand voice.\nShip on Friday.\n\n{MAP_POINTER}\n"),
        );
        let result = saved(&client, &sandbox, &mut snapshot).await;
        assert_eq!(result.saved, vec![format!("{LAUNCH}/AGENTS.md")]);
        assert_eq!(
            storage
                .with(|s| s.text(&format!("{LAUNCH}/AGENTS.md")))
                .as_deref(),
            Some("# Launch\n\nUse the brand voice.\nShip on Friday.\n")
        );
        storage.with(|s| {
            assert!(!s.exists(&format!("{LAUNCH}/.otterflo/MAP.md")));
            assert!(!s.exists(&format!("{LAUNCH}/CLAUDE.md")));
        });
    }

    #[tokio::test]
    async fn adds_the_pointer_to_each_own_file_once_and_cleans_up_what_a_session_no_longer_needs() {
        let (storage, client, sandbox) = setup().await;
        // A session's first run: the folder has no notes, so AGENTS.md and CLAUDE.md are made.
        let first = with_map(&client, &sandbox).await;
        // Its next run: someone added CLAUDE.md (without a final newline) meanwhile.
        storage.with(|s| s.add_file(&format!("{LAUNCH}/claude.md"), "Be brief."));
        let mut snapshot = copied(&client, &sandbox).await;
        snapshot.generated = first.generated.clone();
        let generated = write_workspace_map(sandbox.as_ref(), "/workspace", Some(&snapshot), MAP)
            .await
            .unwrap();
        snapshot.generated = generated.clone();
        assert_eq!(
            sandbox.text("claude.md").unwrap(),
            format!("Be brief.\n\n{MAP_POINTER}\n")
        );
        // The generated CLAUDE.md of the first run is gone; AGENTS.md now points to claude.md.
        assert!(sandbox.text("CLAUDE.md").is_none());
        assert!(
            sandbox
                .text("AGENTS.md")
                .unwrap()
                .contains("Read CLAUDE.md")
        );
        assert!(sandbox.text(MAP_FILE).is_some());
        // Written again in the same sandbox, the pointer isn't added twice.
        write_workspace_map(sandbox.as_ref(), "/workspace", Some(&snapshot), MAP)
            .await
            .unwrap();
        assert_eq!(
            sandbox.text("claude.md").unwrap(),
            format!("Be brief.\n\n{MAP_POINTER}\n")
        );
        // Saved back exactly as it was: no final newline was added.
        assert_eq!(
            saved(&client, &sandbox, &mut snapshot).await,
            SaveResult::default()
        );
        assert_eq!(
            storage
                .with(|s| s.text(&format!("{LAUNCH}/claude.md")))
                .as_deref(),
            Some("Be brief.")
        );
    }

    #[tokio::test]
    async fn writes_the_map_in_a_run_without_a_folder() {
        let sandbox = FakeSandbox::new("/workspace");
        let generated = write_workspace_map(sandbox.as_ref(), "/workspace/", None, MAP)
            .await
            .unwrap();
        assert_eq!(generated.len(), 2);
        assert!(sandbox.text("AGENTS.md").unwrap().ends_with(MAP));
    }

    #[test]
    fn takes_the_pointer_out_wherever_the_agent_left_it() {
        let original = "# Notes\n";
        let sha = sha256(original.as_bytes());
        assert_eq!(
            without_pointer(format!("# Notes\n\n{MAP_POINTER}\n").as_bytes(), &sha),
            b"# Notes\n"
        );
        let no_newline = sha256(b"# Notes");
        assert_eq!(
            without_pointer(
                format!("# Notes\n\n{MAP_POINTER}\n").as_bytes(),
                &no_newline
            ),
            b"# Notes"
        );
        // Moved to the top, or left without its newline.
        assert_eq!(
            without_pointer(format!("{MAP_POINTER}\n# Notes\nMore\n").as_bytes(), &sha),
            b"# Notes\nMore\n"
        );
        assert_eq!(
            without_pointer(format!("# Notes\n{MAP_POINTER}").as_bytes(), &sha),
            b"# Notes\n"
        );
        assert_eq!(without_pointer(b"# Other\n", &sha), b"# Other\n");
    }
}
