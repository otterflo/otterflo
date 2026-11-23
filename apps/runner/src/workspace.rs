//! A run's workspace folder in its sandbox: copied in at the start, and what changed saved back
//! at the end, each changed file with the version it was copied in at, so a file someone else
//! saved meanwhile comes back as a conflict instead of being overwritten. Ported from
//! packages/sandbox (`workspace/sync.ts` and `paths.ts`).

use crate::sandbox::{ExecOptions, Sandbox, SandboxFile, command};
use crate::storage::{StorageClient, StorageError};
use futures::StreamExt;
use std::collections::HashMap;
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
}

pub const DEFAULT_LIMITS: Limits = Limits {
    max_files: 10_000,
    max_bytes: 500 * 1024 * 1024,
    max_file_bytes: 100 * 1024 * 1024,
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
    /// Regular files with their size and SHA-256, by relative path.
    pub files: HashMap<String, (u64, String)>,
    /// Files whose names are not valid UTF-8 (shown with replacement characters): storage
    /// can't hold those names, so they are not saved.
    pub unreadable: Vec<String>,
}

/// Regular files under `workdir` with their size and SHA-256. Both listings are NUL-separated,
/// so they are read as bytes.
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
    let mut listing = Listing::default();
    let mut sizes: Vec<(String, u64)> = Vec::new();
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
            Ok(path) => sizes.push((path.to_string(), size)),
            Err(_) => listing
                .unreadable
                .push(crate::text::from_sandbox(&record[space + 1..])),
        }
    }
    if sizes.is_empty() {
        return Ok(listing);
    }
    let stdin: Vec<u8> = sizes
        .iter()
        .flat_map(|(path, _)| path.bytes().chain(std::iter::once(0)))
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
    if hashed.exit_code != 0 {
        return Err(format!(
            "Could not read the files in the sandbox: {}",
            hashed.stderr.trim()
        ));
    }
    let size_of: HashMap<&str, u64> = sizes.iter().map(|(p, s)| (p.as_str(), *s)).collect();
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
        listing.files.insert(
            path.to_string(),
            (size_of.get(path).copied().unwrap_or(0), sha.to_string()),
        );
    }
    Ok(listing)
}

/// The node id of a folder below the snapshot's folder, creating missing folders.
fn ensure_folder<'a>(
    storage: &'a StorageClient,
    snapshot: &'a mut Snapshot,
    relative: &'a str,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<String, String>> + Send + 'a>> {
    Box::pin(async move {
        if let Some(known) = snapshot.folders.get(relative) {
            return Ok(known.clone());
        }
        if relative.is_empty() {
            return Err("Files go inside a team folder.".into());
        }
        let parent = dirname(relative).to_string();
        if parent.is_empty() && snapshot.folder == "/" {
            return Err("A run can not create new team folders.".into());
        }
        let parent_id = ensure_folder(storage, snapshot, &parent).await?;
        let id = match storage.create_folder(&parent_id, basename(relative)).await {
            Ok(node) => node.id,
            Err(error) if error.status == 409 => {
                let path = join(&snapshot.folder, relative);
                match storage.resolve(&path).await.map_err(|e| e.message)? {
                    Some(node) if node.kind == "folder" => node.id,
                    _ => return Err(format!("{path} is a file, not a folder.")),
                }
            }
            Err(error) => return Err(error.message),
        };
        snapshot.folders.insert(relative.to_string(), id.clone());
        Ok(id)
    })
}

/// Saves what changed in the sandbox back to storage. Deleted files are reported and kept.
pub async fn save_back(
    storage: &StorageClient,
    sandbox: &dyn Sandbox,
    snapshot: &mut Snapshot,
    limits: Limits,
) -> Result<SaveResult, String> {
    let exclude = DEFAULT_EXCLUDE;
    let mut result = SaveResult::default();
    let listing = list_sandbox_files(sandbox, &snapshot.workdir, &exclude).await?;
    for name in &listing.unreadable {
        result.skipped.push((
            join(&snapshot.folder, name),
            "Its name is not valid UTF-8.".into(),
        ));
    }
    let current = listing.files;
    let excluded = |relative: &str| {
        relative
            .split('/')
            .any(|segment| exclude.contains(&segment))
    };
    let mut changed = Vec::new();
    let mut added = Vec::new();
    for (relative, (size, sha)) in &current {
        let before = snapshot.files.get(relative);
        if *size > limits.max_file_bytes {
            if before.is_none_or(|b| &b.sha256 != sha) {
                result.skipped.push((
                    join(&snapshot.folder, relative),
                    format!("Larger than {}.", format_bytes(limits.max_file_bytes)),
                ));
            }
            continue;
        }
        match before {
            None => added.push(relative.clone()),
            Some(before) if &before.sha256 != sha => changed.push(relative.clone()),
            _ => {}
        }
    }
    let mut removed: Vec<String> = snapshot
        .files
        .keys()
        .filter(|r| !current.contains_key(*r) && !excluded(r))
        .cloned()
        .collect();

    changed.sort();
    for relative in changed {
        let path = join(&snapshot.folder, &relative);
        let Some(before) = snapshot.files.get(&relative).cloned() else {
            continue;
        };
        let bytes = match sandbox
            .read_file(&format!(
                "{}/{relative}",
                snapshot.workdir.trim_end_matches('/')
            ))
            .await
        {
            Ok(bytes) => bytes,
            Err(error) => {
                result.skipped.push((path, error.message));
                continue;
            }
        };
        match storage
            .save(
                &before.node_id,
                bytes,
                before.version,
                before.media_type.as_deref(),
            )
            .await
        {
            Ok(()) => result.saved.push(path),
            Err(error) if error.status == 409 => {
                let reason = match error.current {
                    Some(version) => format!("Someone saved version {version} during the run."),
                    None => "Someone saved it during the run.".into(),
                };
                result.conflicts.push((path, reason));
            }
            Err(error) if error.status == 404 => result
                .conflicts
                .push((path, "It was moved or deleted during the run.".into())),
            Err(error) => result.skipped.push((path, error.message)),
        }
    }

    // New files go one at a time, so parent folders are created once.
    added.sort();
    for relative in added {
        let path = join(&snapshot.folder, &relative);
        if relative.split('/').any(|segment| !is_valid_name(segment)) {
            result
                .skipped
                .push((path, "The name is not allowed in the workspace.".into()));
            continue;
        }
        let parent = dirname(&relative).to_string();
        let outcome = async {
            let parent_id = ensure_folder(storage, snapshot, &parent).await?;
            let bytes = sandbox
                .read_file(&format!(
                    "{}/{relative}",
                    snapshot.workdir.trim_end_matches('/')
                ))
                .await
                .map_err(|e| e.message)?;
            let media = media_type_for(basename(&relative), &bytes);
            match storage
                .create_file(&parent_id, basename(&relative), bytes, &media)
                .await
            {
                Ok(()) => Ok(true),
                Err(error) if error.status == 409 => Ok(false),
                Err(error) => Err(error.message),
            }
        }
        .await;
        match outcome {
            Ok(true) => result.created.push(path),
            Ok(false) => result.conflicts.push((
                path,
                "Someone created a file with this name during the run.".into(),
            )),
            Err(reason) => result.skipped.push((path, reason)),
        }
    }

    removed.sort();
    result.deleted = removed
        .iter()
        .map(|relative| join(&snapshot.folder, relative))
        .collect();
    result.saved.sort();
    result.created.sort();
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sandbox::ExecResult;
    use crate::sandbox::testing::FakeSandbox;
    use crate::storage::testing::{FakeStorage, tokens};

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
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, DEFAULT_LIMITS)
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
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, DEFAULT_LIMITS)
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
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, DEFAULT_LIMITS)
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
        let result = save_back(&client, whole.as_ref(), &mut snapshot, DEFAULT_LIMITS)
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
            })
        }));
        let listing = list_sandbox_files(sandbox.as_ref(), "/workspace", &DEFAULT_EXCLUDE)
            .await
            .unwrap();
        assert_eq!(listing.files.len(), 2);
        assert_eq!(listing.files["notes/plan for Marcus.md"], (5, sha.clone()));
        assert_eq!(listing.files["two\nlines.md"], (5, sha));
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
            })
        }));
        let result = save_back(&client, sandbox.as_ref(), &mut snapshot, DEFAULT_LIMITS)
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
