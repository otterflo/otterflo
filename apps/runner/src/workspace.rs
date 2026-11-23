//! A run's workspace folder in its sandbox: copied in at the start, and what changed saved back
//! at the end, each changed file with the version it was copied in at, so a file someone else
//! saved meanwhile comes back as a conflict instead of being overwritten. Ported from
//! packages/sandbox (`workspace/sync.ts` and `paths.ts`).

use crate::sandbox::{ExecOptions, Sandbox, SandboxFile, command};
use crate::storage::{StorageClient, StorageError};
use futures::StreamExt;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

/// Folder and file names never saved back from a sandbox.
pub const DEFAULT_EXCLUDE: [&str; 5] =
    [".git", "node_modules", ".venv", "__pycache__", ".DS_Store"];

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

pub const DEFAULT_LIMITS: Limits = Limits {
    max_files: 10_000,
    max_bytes: 500 * 1024 * 1024,
    max_file_bytes: 100 * 1024 * 1024,
    max_save_files: 10_000,
    max_save_bytes: 500 * 1024 * 1024,
};

#[derive(Clone, Debug)]
pub struct SnapshotFile {
    pub node_id: String,
    /// The version that was copied in: the base version for saving it back.
    pub version: u64,
    pub sha256: String,
    pub media_type: Option<String>,
}

/// What was copied into a sandbox, to tell what changed at the end.
#[derive(Clone, Debug, Default)]
pub struct Snapshot {
    /// The workspace folder, as storage spells it.
    pub folder: String,
    pub workdir: String,
    /// By path relative to the folder.
    pub files: HashMap<String, SnapshotFile>,
    /// Folder node ids by path relative to the folder ("" is the folder itself).
    pub folders: HashMap<String, String>,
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

fn same_path(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// Whether `path` is inside `folder` ("/" contains everything).
fn is_inside(path: &str, folder: &str) -> bool {
    if folder == "/" {
        return path != "/";
    }
    path.to_lowercase()
        .starts_with(&format!("{}/", folder.to_lowercase()))
}

fn join(folder: &str, relative: &str) -> String {
    if relative.is_empty() {
        folder.to_string()
    } else if folder == "/" {
        format!("/{relative}")
    } else {
        format!("{folder}/{relative}")
    }
}

fn relative_to(path: &str, folder: &str) -> String {
    if folder == "/" {
        path[1..].to_string()
    } else {
        path[folder.len() + 1..].to_string()
    }
}

/// 1 to 255 bytes, without `/` or NUL, and not `.` or `..`.
fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\0')
        && name.len() <= 255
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

fn format_bytes(bytes: u64) -> String {
    if bytes >= 1024 * 1024 * 1024 {
        format!("{:.1} GiB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
    } else if bytes >= 1024 * 1024 {
        format!("{} MiB", (bytes as f64 / 1024.0 / 1024.0).round())
    } else {
        format!("{} KiB", (bytes as f64 / 1024.0).round())
    }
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
    let requested = normalize_workspace_path(folder)?;
    let nodes = storage.tree().await.map_err(|e| e.message)?;
    let mut snapshot = Snapshot {
        folder: requested.clone(),
        workdir: workdir.to_string(),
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
        .filter(|n| is_inside(&n.path, &folder))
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
}

/// Regular files under `workdir` with their size and SHA-256. Both listings are NUL-separated,
/// so they are read as bytes. Fails when a listing fails or was cut short, since a file missing
/// from it would be taken as deleted.
pub async fn list_sandbox_files(
    sandbox: &dyn Sandbox,
    workdir: &str,
    exclude: &[&str],
) -> Result<Listing, String> {
    let mut find = command(&["find", ".", "("]);
    if exclude.is_empty() {
        find.push("-false".into());
    }
    for (i, name) in exclude.iter().enumerate() {
        if i > 0 {
            find.push("-o".into());
        }
        find.push("-name".into());
        find.push(name.to_string());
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
}

fn storage_failure(error: StorageError) -> Failure {
    if transient(&error) {
        Failure::Fatal(error.message)
    } else {
        Failure::Skipped(error.message)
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
        if relative.is_empty() {
            return Err(Failure::Skipped("Files go inside a team folder.".into()));
        }
        let parent = dirname(relative).to_string();
        if parent.is_empty() && snapshot.folder == "/" {
            return Err(Failure::Skipped(
                "A run can not create new team folders.".into(),
            ));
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
            Err(error) => return Err(storage_failure(error)),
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
/// reason, and the others are still saved; so are files past the run's limits. When the
/// storage service or Docker stays out of reach, it returns what it did so far in the error.
/// Ported from packages/sandbox (`workspace/sync.ts`, `saveBack`).
pub async fn save_back(
    storage: &StorageClient,
    sandbox: &dyn Sandbox,
    snapshot: &mut Snapshot,
    limits: Limits,
    retry: Retry,
) -> Result<SaveResult, SaveBackError> {
    let exclude = DEFAULT_EXCLUDE;
    let mut result = SaveResult::default();
    let folder = snapshot.folder.clone();
    let path_of = |relative: &str| join(&folder, relative);
    let excluded = |relative: &str| {
        relative
            .split('/')
            .any(|segment| exclude.contains(&segment))
    };

    freeze_sandbox(sandbox).await;
    let listing = list_sandbox_files(sandbox, &snapshot.workdir, &exclude)
        .await
        .map_err(|message| SaveBackError {
            message,
            partial: SaveResult::default(),
        })?;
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
    let mut matched: HashSet<String> = HashSet::new();
    let mut changed: Vec<Change> = Vec::new();
    let mut added: Vec<(String, u64)> = Vec::new();
    let mut added_lower: HashSet<String> = HashSet::new();
    let mut paths: Vec<&String> = current.keys().collect();
    paths.sort();
    for relative in paths {
        let (size, sha) = &current[relative];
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
                result.skipped.push((
                    path_of(relative),
                    format!("Larger than {}.", format_bytes(limits.max_file_bytes)),
                ));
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
    let removed: Vec<String> = snapshot
        .files
        .keys()
        .filter(|r| !matched.contains(*r) && !current.contains_key(*r) && !excluded(r))
        .cloned()
        .collect();

    // The run's limits: changed files first, then new ones, each in path order.
    let (mut count, mut bytes) = (0usize, 0u64);
    let mut fits = |relative: &str, size: u64, skipped: &mut Vec<(String, String)>| {
        if count >= limits.max_save_files {
            skipped.push((
                path_of(relative),
                format!(
                    "Over the run's limit of {} files saved back.",
                    thousands(limits.max_save_files)
                ),
            ));
            return false;
        }
        if bytes + size > limits.max_save_bytes {
            skipped.push((
                path_of(relative),
                format!(
                    "Over the run's limit of {} saved back.",
                    format_bytes(limits.max_save_bytes)
                ),
            ));
            return false;
        }
        count += 1;
        bytes += size;
        true
    };
    let mut to_change = Vec::new();
    for item in changed {
        let size = if item.content { item.size } else { 0 };
        if fits(&item.relative, size, &mut result.skipped) {
            to_change.push(item);
        }
    }
    let mut to_add = Vec::new();
    for (relative, size) in added {
        if fits(&relative, size, &mut result.skipped) {
            to_add.push(relative);
        }
    }

    let workdir = snapshot.workdir.trim_end_matches('/').to_string();
    let read = |relative: &str| {
        let path = format!("{workdir}/{relative}");
        async move { sandbox.read_file(&path, limits.max_file_bytes).await }
    };
    let mut fatal: Option<String> = None;
    let mut renamed: HashSet<String> = HashSet::new();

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
                let data = read(&change.relative).await.map_err(sandbox_failure)?;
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
                    Ok(()) => Ok(()),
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
                    Err(error) => Err(storage_failure(error)),
                }
            }
            .await;
            match saved {
                Ok(()) => {}
                Err(Failure::Conflict(reason)) => {
                    result.conflicts.push((path, reason));
                    continue;
                }
                Err(Failure::Skipped(reason)) => {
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
                Ok(()) => {}
                Err(Failure::Fatal(reason)) => fatal = Some(reason),
                Err(Failure::Skipped(reason) | Failure::Conflict(reason)) => {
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

    // New files go one at a time, so parent folders are created once.
    for relative in to_add {
        if fatal.is_some() {
            break;
        }
        let path = path_of(&relative);
        if relative.split('/').any(|segment| !is_valid_name(segment)) {
            result
                .skipped
                .push((path, "The name is not allowed in the workspace.".into()));
            continue;
        }
        let parent = dirname(&relative).to_string();
        let name = basename(&relative).to_string();
        let outcome = async {
            let parent_id = ensure_folder(storage, snapshot, &parent, retry).await?;
            let data = read(&relative).await.map_err(sandbox_failure)?;
            let media = media_type_for(&name, &data);
            match with_retries(retry, || {
                storage.create_file(&parent_id, &name, data.clone(), &media)
            })
            .await
            {
                Ok(()) => Ok(()),
                Err(error) if error.status == 409 => Err(Failure::Conflict(
                    "Someone created a file with this name during the run.".into(),
                )),
                Err(error) => Err(storage_failure(error)),
            }
        }
        .await;
        match outcome {
            Ok(()) => result.created.push(path),
            Err(Failure::Conflict(reason)) => result.conflicts.push((path, reason)),
            Err(Failure::Skipped(reason)) => result.skipped.push((path, reason)),
            Err(Failure::Fatal(reason)) => fatal = Some(reason),
        }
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

/// 10000 as "10,000".
fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, digit) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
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
            s.save_as_someone_else("/Marketing/Spring launch/brief.md", "# Marcus changed this")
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
            Some("# Marcus changed this")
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
                    b"5 notes/plan for Marcus.md\x003 bad\xff.txt\x005 two\nlines.md\x00".to_vec()
                }
                "xargs" => {
                    *seen.lock().unwrap() = options.stdin.clone().unwrap_or_default();
                    format!("{answer}  notes/plan for Marcus.md\0{answer}  two\nlines.md\0")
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
            listing.files["notes/plan for Marcus.md"],
            (5, Some(sha.clone()))
        );
        assert_eq!(listing.files["two\nlines.md"], (5, Some(sha)));
        assert_eq!(listing.unreadable, ["bad\u{fffd}.txt"]);
        // Only names storage can hold are hashed.
        assert_eq!(
            *hashed.lock().unwrap(),
            b"notes/plan for Marcus.md\0two\nlines.md\0"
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
}
