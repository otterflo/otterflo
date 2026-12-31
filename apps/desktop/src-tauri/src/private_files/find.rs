//! The files git skips in the person's own copy of a repo that look like keys or settings the code
//! needs. Folders of packages, builds, caches and logs are passed over, and so is every file whose
//! name says nothing: the person can still choose any of them.

use std::path::Path;

use otterflo_policy::private_files::{PrivateKind, is_live, private_kind};
use otterflo_policy::private_values;

use super::{MAX_BYTES, own_file, relative};
use crate::folders::git::{Git, LOCAL_TIMEOUT};

/// Folders that hold packages, builds, caches and logs: made again, never a private file's place.
const PASSED_OVER: &[&str] = &[
    "node_modules",
    "bower_components",
    "vendor",
    "dist",
    "build",
    "out",
    "target",
    "logs",
    "log",
    "tmp",
    "temp",
    "coverage",
    "venv",
    "__pycache__",
    "pods",
    "deriveddata",
    "obj",
    "bin",
];
/// How deep a folder git skips whole is looked through, and how many things in it.
const MAX_DEPTH: usize = 3;
const MAX_LOOKED_AT: usize = 2_000;
/// The most files that are listed.
const MAX_FOUND: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundFile {
    pub path: String,
    pub kind: PrivateKind,
    pub keys: Vec<String>,
    pub live: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Found {
    pub files: Vec<FoundFile>,
    pub left_out: Vec<String>,
}

pub fn kind_of(path: &str) -> PrivateKind {
    private_kind(path).unwrap_or(PrivateKind::Settings)
}

/// What a file is and the names of its keys, read from the file.
pub fn look(file: &Path, path: &str) -> (PrivateKind, Vec<String>) {
    let text = read_text(file).unwrap_or_default();
    (kind_of(path), private_values::key_names(path, &text))
}

/// A small file's text; None for one that isn't text.
pub fn read_text(file: &Path) -> Option<String> {
    let size = std::fs::metadata(file).ok()?.len();
    if size > MAX_BYTES {
        return None;
    }
    String::from_utf8(std::fs::read(file).ok()?).ok()
}

/// A folder that is passed over: by name, or a tool's own hidden one (`.next`, `.turbo`, `.venv`),
/// but not one named for keys (`.secrets`).
fn passed_over(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let says_keys = ["secret", "cert", "key", "credential"].iter().any(|word| lower.contains(word));
    (lower.starts_with('.') && !says_keys) || PASSED_OVER.contains(&lower.as_str())
}

/// Looks through what git skips in `clone`. Links aren't followed.
pub async fn find(git: &Git, clone: &Path) -> Result<Found, String> {
    let args = ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"];
    let listed = git.run(clone, &args, LOCAL_TIMEOUT).await?;
    let mut paths: Vec<String> = Vec::new();
    let mut left_out: Vec<String> = Vec::new();
    for entry in listed.split('\0').filter(|entry| !entry.is_empty()) {
        let Some(folder) = entry.strip_suffix('/') else {
            paths.push(entry.to_string());
            continue;
        };
        let name = folder.rsplit('/').next().unwrap_or(folder);
        if passed_over(name) {
            if !name.starts_with('.') && !left_out.iter().any(|known| known == name) {
                left_out.push(name.to_string());
            }
            continue;
        }
        let mut looked_at = 0;
        inside(clone, folder, MAX_DEPTH, &mut looked_at, &mut paths);
    }
    // git names a file and the folder that holds nothing else too: once is enough.
    paths.sort();
    paths.dedup();
    let mut files: Vec<FoundFile> = paths
        .iter()
        .filter_map(|path| relative(path))
        .filter(|path| private_kind(path).is_some())
        .filter_map(|path| {
            let file = own_file(clone, &path).ok()?;
            let (kind, keys) = look(&file, &path);
            Some(FoundFile { live: is_live(&path), kind, keys, path })
        })
        .collect();
    // The repo's own first, then what is deeper; the ones with keys before plain settings.
    files.sort_by_key(|file| (file.kind == PrivateKind::Settings, file.path.matches('/').count(), file.path.to_lowercase()));
    files.truncate(MAX_FOUND);
    // `node_modules` first: the one people look for.
    left_out.sort_by_key(|name| PASSED_OVER.iter().position(|known| name.eq_ignore_ascii_case(known)));
    Ok(Found { files, left_out })
}

fn inside(clone: &Path, folder: &str, depth: usize, looked_at: &mut usize, paths: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(clone.join(folder)) else { return };
    for entry in entries.flatten() {
        *looked_at += 1;
        if *looked_at > MAX_LOOKED_AT {
            return;
        }
        let (Ok(kind), Some(name)) = (entry.file_type(), entry.file_name().to_str().map(str::to_string)) else { continue };
        let path = format!("{folder}/{name}");
        if kind.is_file() {
            paths.push(path);
        } else if kind.is_dir() && depth > 1 && !passed_over(&name) {
            inside(clone, &path, depth - 1, looked_at, paths);
        }
    }
}
