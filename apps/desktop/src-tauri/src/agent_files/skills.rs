//! The person's skills at the root (contracts/skills.md, "On a Mac", "The workspace's skills"):
//! each skill the agent-files answer lists, copied into `.claude/skills/<name>/` (Claude Code, and
//! OpenCode, which reads it too) and `.agents/skills/<name>/` (Codex and the agents that read the
//! shared folder), and each of the workspace's own skills shown as a folder, `Skills/<title>/`,
//! beside AGENTS.md. They are generated files (`generated.rs`, kind `skill`): read only and
//! locked, recorded, put back when changed or deleted, removed once the answer stops listing them
//! (a skill turned off, held by the scan, moved out of the person's reach or deleted), and never
//! synced: a workspace folder's mirror never uploads what is at its top outside a team folder,
//! and a drive shows them from its staging folder.
//!
//! - `SKILL.md` is the answer's `skillMd`. The API cut the front matter keys agents never get
//!   (`allowed-tools`, `hooks`, …); they are cut here too, in case.
//! - Every other file: a workspace skill's from the answer (`content`, base64); any other's from
//!   its synced copy in the workspace on this Mac (a folder's own files; a drive's, which download
//!   as they are read). One that can't be read now keeps the copy there is, or is left out.
//! - A `name` that isn't an id, a second skill of one name, and a file path that isn't a plain
//!   relative path of at most 4 parts are skipped.
//! - The person's own folder at a copy's path moves to `.otterflo/your-files/` first, as their own
//!   AGENTS.md does. Nothing is written through a link: a `.claude`, `.claude/skills`, `.agents`,
//!   `.agents/skills` or `Skills` that is a link or a file gets no copies. A `Skills` folder at
//!   the root that isn't Otterflo's (a team folder of that name, or the person's own) is never
//!   touched: the workspace's skills are then only in the agents' folders.

use std::borrow::Cow;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::Engine as _;

use super::client::ApiSkill;
use super::generated::{
    Applied, Entry, Kind, Record, Stamp, move_aside, real_under, remove_empty_parents,
    remove_locked, sha256_bytes, under, write_locked_bytes,
};
use super::lock;

/// Claude Code's project skills, which OpenCode reads too.
pub const CLAUDE_SKILLS: &str = ".claude/skills";
/// The shared skills folder Codex and other agents read.
pub const AGENTS_SKILLS: &str = ".agents/skills";
/// The workspace's own skills, as folders people see.
pub const WORKSPACE_SKILLS: &str = "Skills";
const BASES: [&str; 3] = [CLAUDE_SKILLS, AGENTS_SKILLS, WORKSPACE_SKILLS];

/// The longest name (the Agent Skills standard's).
const MAX_NAME: usize = 64;
/// A file's path in a skill: at most 3 folders deep.
const MAX_PARTS: usize = 4;
/// A larger file isn't copied: a skill holds at most 5 MiB in all.
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
/// The most paths `gone` keeps.
const MAX_GONE: usize = 1_000;
/// The front matter keys agents never get (contracts/skills.md, "`SKILL.md`").
const LEFT_OUT_KEYS: [&str; 9] = [
    "allowed-tools",
    "hooks",
    "model",
    "effort",
    "shell",
    "context",
    "agent",
    "background",
    "title",
];

/// Where a copy's bytes come from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// What the answer holds.
    Bytes(Arc<[u8]>),
    /// The synced copy in the workspace on this Mac, read as the copy is written.
    Synced(PathBuf),
    /// Nothing to read now (no content, or the workspace's files aren't on this Mac).
    Unknown,
}

/// One copy of one file of a skill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SkillFile {
    /// Relative to the root: `.claude/skills/launch-email/template.md`.
    pub path: String,
    pub source: Source,
}

/// Every skill copy a root should have.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SkillPlan {
    /// Each copy's folder: `.claude/skills/launch-email`, `Skills/Client kickoff`.
    pub folders: Vec<String>,
    pub files: Vec<SkillFile>,
    /// The workspace's files on this Mac: synced copies are read only from inside it.
    pub source: Option<PathBuf>,
}

/// Whether a root path is a skill copy's (for messages).
pub fn is_skill_path(path: &str) -> bool {
    BASES.iter().any(|base| inside(path, base))
}

fn inside(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder)
        .is_some_and(|rest| rest.starts_with('/'))
}

/// A skill's id, as Claude Code and the Agent Skills standard take it: `^[a-z0-9]+(-[a-z0-9]+)*$`,
/// at most 64 characters.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME
        && name.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        })
}

/// A file's path in a skill: relative, at most 4 parts, none empty, `.` or `..`, no backslash,
/// NUL or other control character.
pub fn valid_file_path(path: &str) -> bool {
    if path.is_empty() || path.starts_with('/') || path.chars().any(|c| c == '\\' || c.is_control())
    {
        return false;
    }
    let parts: Vec<&str> = path.split('/').collect();
    parts.len() <= MAX_PARTS
        && parts
            .iter()
            .all(|part| otterflo_sync::names::is_valid_name(part))
}

/// A workspace skill's folder name in `Skills/`: its title when that is a plain name, else its id.
fn folder_title(skill: &ApiSkill, taken: &mut HashSet<String>) -> Option<String> {
    let title = skill.title.trim();
    let plain = |name: &str| {
        otterflo_sync::names::is_valid_name(name)
            && !name.starts_with('.')
            && !name.chars().any(|c| c == '\\' || c.is_control())
    };
    [title, skill.name.as_str()]
        .into_iter()
        .find(|&name| plain(name) && taken.insert(name.to_lowercase()))
        .map(str::to_string)
}

/// The folder of a skill's synced copy: its workspace path under `source`, a team folder named
/// like Otterflo's own folders by its name here (`Favorites (team)`), and on Windows each name as
/// it holds it (otterflo_sync::NameRules).
fn synced_folder(source: &Path, path: &str) -> Option<PathBuf> {
    if !path.starts_with('/') || path.chars().any(|c| c == '\\' || c.is_control()) {
        return None;
    }
    let local = otterflo_sync::NameRules::for_this_os().local_top_relative(path);
    let parts: Vec<&str> = local.split('/').filter(|part| !part.is_empty()).collect();
    if parts.is_empty() || parts.iter().any(|part| *part == "." || *part == "..") {
        return None;
    }
    Some(
        parts
            .iter()
            .fold(source.to_path_buf(), |at, part| at.join(part)),
    )
}

/// `SKILL.md` without the front matter keys agents never get, each with its indented and `- item`
/// lines. Front matter is the block between a first line `---` and the next line `---`; nothing
/// else changes.
pub fn cut_front_matter(text: &str) -> String {
    fn bare(line: &str) -> &str {
        line.trim_end_matches(['\n', '\r'])
    }
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    if lines.first().map(|line| bare(line)) != Some("---") {
        return text.to_string();
    }
    let Some(end) = lines
        .iter()
        .skip(1)
        .position(|line| bare(line).trim_end() == "---")
        .map(|at| at + 1)
    else {
        return text.to_string();
    };
    let mut out = String::with_capacity(text.len());
    out.push_str(lines[0]);
    let mut dropping = false;
    for line in &lines[1..end] {
        let line_text = bare(line);
        let continues = line_text.trim().is_empty()
            || line_text.starts_with([' ', '\t'])
            || line_text.starts_with('-');
        if !continues {
            let key = line_text
                .split_once(':')
                .map(|(key, _)| key.trim().trim_matches(['"', '\'']));
            dropping = key.is_some_and(|key| LEFT_OUT_KEYS.contains(&key));
        }
        if !dropping {
            out.push_str(line);
        }
    }
    for line in &lines[end..] {
        out.push_str(line);
    }
    out
}

/// Every copy the answer's skills make, with `source` the workspace's files on this Mac.
pub fn plan(skills: &[ApiSkill], source: Option<&Path>) -> SkillPlan {
    let mut plan = SkillPlan {
        source: source.map(Path::to_path_buf),
        ..SkillPlan::default()
    };
    let mut names: HashSet<&str> = HashSet::new();
    let mut titles: HashSet<String> = HashSet::new();
    for skill in skills {
        if !valid_name(&skill.name) {
            tracing::warn!(
                "skill {}: {:?} isn't a skill name, so it isn't copied",
                skill.id,
                skill.name
            );
            continue;
        }
        if !names.insert(&skill.name) {
            tracing::warn!(
                "skill {}: another skill is named {} already, so it isn't copied",
                skill.id,
                skill.name
            );
            continue;
        }
        let synced = if skill.workspace {
            None
        } else {
            source.and_then(|source| synced_folder(source, &skill.path))
        };
        let mut files: Vec<(String, Source)> = vec![(
            "SKILL.md".to_string(),
            Source::Bytes(Arc::from(cut_front_matter(&skill.skill_md).into_bytes())),
        )];
        // In lower case, as the Mac's disk compares names: each file, and each folder they are in.
        let mut taken: HashSet<String> = HashSet::from(["skill.md".to_string()]);
        let mut folders: HashSet<String> = HashSet::new();
        for file in &skill.files {
            let lower = file.path.to_lowercase();
            let above: Vec<String> = lower
                .match_indices('/')
                .map(|(at, _)| lower[..at].to_string())
                .collect();
            if !valid_file_path(&file.path)
                || taken.contains(&lower)
                || folders.contains(&lower)
                || above.iter().any(|folder| taken.contains(folder))
            {
                tracing::warn!("skill {}: {:?} isn't copied", skill.name, file.path);
                continue;
            }
            taken.insert(lower);
            folders.extend(above);
            let bytes = file.content.as_deref().map(|content| {
                let compact: String = content.split_ascii_whitespace().collect();
                base64::engine::general_purpose::STANDARD.decode(compact)
            });
            let from = match bytes {
                Some(Ok(bytes)) => Source::Bytes(Arc::from(bytes)),
                Some(Err(_)) => Source::Unknown,
                None => match &synced {
                    Some(folder) => Source::Synced(
                        file.path
                            .split('/')
                            .fold(folder.clone(), |at, part| at.join(part)),
                    ),
                    None => Source::Unknown,
                },
            };
            files.push((file.path.clone(), from));
        }
        let mut targets = vec![
            format!("{CLAUDE_SKILLS}/{}", skill.name),
            format!("{AGENTS_SKILLS}/{}", skill.name),
        ];
        if skill.workspace
            && let Some(title) = folder_title(skill, &mut titles)
        {
            targets.push(format!("{WORKSPACE_SKILLS}/{title}"));
        }
        for target in targets {
            for (path, from) in &files {
                plan.files.push(SkillFile {
                    path: format!("{target}/{path}"),
                    source: from.clone(),
                });
            }
            plan.folders.push(target);
        }
    }
    plan
}

/// Whether the record has copies in `folder`.
fn holds_copies(record: &Record, folder: &str) -> bool {
    record
        .files
        .iter()
        .any(|(path, entry)| entry.kind == Kind::Skill && inside(path, folder))
}

/// Whether copies may go in `base`: every folder on the way that is there is a real folder (never
/// a link or a file), and a `Skills` folder at the root is Otterflo's (it holds its copies).
fn usable(root: &Path, base: &str, record: &Record) -> bool {
    let mut at = root.to_path_buf();
    for part in base.split('/') {
        at.push(part);
        match at.symlink_metadata() {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return false,
            Err(_) => return true,
        }
    }
    base != WORKSPACE_SKILLS || holds_copies(record, base)
}

/// The synced copy's bytes: a regular file of at most 5 MiB, inside `within` once links are
/// resolved. None when it can't be read now.
fn read_synced(from: &Path, within: Option<&Path>) -> Option<Vec<u8>> {
    let within = within?;
    let meta = from.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }
    let real = std::fs::canonicalize(from).ok()?;
    if !real.starts_with(within) {
        return None;
    }
    let bytes = std::fs::read(&real).ok()?;
    (bytes.len() as u64 <= MAX_FILE_BYTES).then_some(bytes)
}

/// Whether a recorded copy is as written: a regular file of the recorded size and time, or bytes.
fn intact(path: &Path, entry: &Entry) -> bool {
    let Some(stamp) = Stamp::of(path) else {
        return false;
    };
    entry.stamp == Some(stamp)
        || std::fs::read(path).is_ok_and(|bytes| sha256_bytes(&bytes) == entry.sha256)
}

/// Anything in a copy's folder on the way to `relative` that isn't a real folder: a copy of ours
/// from before goes, anything else (a link, the person's file) moves aside.
fn clear_way(
    root: &Path,
    relative: &str,
    record: &mut Record,
    applied: &mut Applied,
) -> anyhow::Result<()> {
    let parts: Vec<&str> = relative.split('/').collect();
    // The copy's own folder is the first that may be cleared: `.claude/skills/<name>`, `Skills/<title>`.
    let first = if relative.starts_with(&format!("{WORKSPACE_SKILLS}/")) {
        2
    } else {
        3
    };
    for end in first..parts.len() {
        let folder = parts[..end].join("/");
        let path = under(root, &folder)
            .ok_or_else(|| anyhow::anyhow!("{folder} isn't a path in the folder"))?;
        match path.symlink_metadata() {
            Err(_) => break,
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => {
                if record
                    .files
                    .get(&folder)
                    .is_some_and(|entry| entry.kind == Kind::Skill)
                {
                    remove_locked(&path)?;
                    record.files.remove(&folder);
                    applied.removed.push(folder);
                } else {
                    let went = move_aside(root, &folder)?;
                    applied.moved.push((folder, went));
                }
                break;
            }
        }
    }
    Ok(())
}

/// Writes one copy. True when it is there afterwards (written, as it was, or kept: its source
/// can't be read now and the copy is as written).
fn put(
    root: &Path,
    file: &SkillFile,
    within: Option<&Path>,
    record: &mut Record,
    applied: &mut Applied,
) -> anyhow::Result<bool> {
    let path = under(root, &file.path)
        .ok_or_else(|| anyhow::anyhow!("{} isn't a path in the folder", file.path))?;
    clear_way(root, &file.path, record, applied)?;
    let bytes: Option<Cow<[u8]>> = match &file.source {
        Source::Bytes(bytes) => Some(Cow::Borrowed(&bytes[..])),
        Source::Synced(from) => read_synced(from, within).map(Cow::Owned),
        Source::Unknown => None,
    };
    let recorded = record
        .files
        .get(&file.path)
        .filter(|entry| entry.kind == Kind::Skill)
        .cloned();
    let Some(bytes) = bytes else {
        // Can't be read now: the copy there is stays, as long as it is as written.
        if !recorded.is_some_and(|entry| intact(&path, &entry)) {
            return Ok(false);
        }
        if !lock::is_locked(&path) {
            lock::lock(&path)?;
        }
        return Ok(true);
    };
    let hash = sha256_bytes(&bytes);
    // Ours: recorded, and a file (a folder or link there now is someone's).
    let here = path.symlink_metadata().ok();
    let ours = recorded.is_some() && here.as_ref().is_none_or(|meta| meta.is_file());
    if here.is_some() && !ours {
        let went = move_aside(root, &file.path)?;
        applied.moved.push((file.path.clone(), went));
    }
    let same = recorded.as_ref().is_some_and(|entry| {
        entry.sha256 == hash && entry.stamp.is_some() && entry.stamp == Stamp::of(&path)
    }) || std::fs::read(&path).is_ok_and(|on_disk| on_disk.as_slice() == &*bytes);
    if !same || !lock::is_locked(&path) {
        write_locked_bytes(&path, &bytes)?;
        if !same {
            applied.written.push(file.path.clone());
        }
    }
    record.files.insert(
        file.path.clone(),
        Entry {
            sha256: hash,
            kind: Kind::Skill,
            stamp: Stamp::of(&path),
            hidden: false,
        },
    );
    Ok(true)
}

/// Removes recorded copies: each file (never a folder that is someone's now, nor anything past a
/// link), then the folders it leaves empty. One that can't be removed now stays recorded.
fn remove(root: &Path, record: &mut Record, paths: Vec<String>, applied: &mut Applied) {
    for relative in paths {
        if let Some(path) = real_under(root, &relative)
            && path.symlink_metadata().is_ok_and(|meta| !meta.is_dir())
        {
            if let Err(error) = remove_locked(&path) {
                tracing::warn!("skill copy {relative}: {error}");
                continue;
            }
            remove_empty_parents(root, &path);
        }
        record.files.remove(&relative);
        applied.removed.push(relative);
    }
}

/// The folders a path is in, nearest first: `a/b/c` → `a/b`, `a`.
fn folders_of(path: &str) -> impl Iterator<Item = &str> {
    path.rmatch_indices('/').map(move |(at, _)| &path[..at])
}

/// Notes the copies removed, and the folders left without any, in `gone`; drops from it whatever
/// is there again. The files first, then the folders, deepest first, so the folders that hold the
/// most are the newest and the last to be dropped past the limit.
fn note_gone(record: &mut Record, removed: &[String]) {
    let mut current: HashSet<&str> = HashSet::new();
    for path in record.files.keys() {
        current.insert(path);
        current.extend(folders_of(path));
    }
    let mut seen: HashSet<&str> = HashSet::new();
    let mut files: Vec<&str> = Vec::new();
    let mut folders: Vec<&str> = Vec::new();
    for path in removed {
        if !current.contains(path.as_str()) && seen.insert(path) {
            files.push(path);
        }
        for folder in folders_of(path) {
            if !current.contains(folder) && seen.insert(folder) {
                folders.push(folder);
            }
        }
    }
    folders.sort_by_key(|folder| std::cmp::Reverse(folder.matches('/').count()));
    let gone = std::mem::take(&mut record.gone);
    let kept = gone
        .into_iter()
        .filter(|path| !current.contains(path.as_str()) && !seen.contains(path.as_str()));
    record.gone = kept
        .chain(files.into_iter().chain(folders).map(str::to_string))
        .collect();
    let over = record.gone.len().saturating_sub(MAX_GONE);
    record.gone.drain(..over);
}

/// Brings the root's skill copies to `plan`. `None` (an answer without skills, from an API from
/// before them): the copies stay as they are. Copies the plan no longer has go first, the person's
/// own folders at the copies' paths move aside, then each copy is written; one that can't be
/// written now is tried again on the next write.
pub fn apply(root: &Path, plan: Option<&SkillPlan>) -> anyhow::Result<Applied> {
    let Some(plan) = plan else {
        return Ok(Applied::default());
    };
    let mut record = Record::load(root);
    let mut applied = Applied::default();
    let bases: Vec<&str> = BASES
        .into_iter()
        .filter(|base| usable(root, base, &record))
        .collect();
    for base in BASES.into_iter().filter(|base| !bases.contains(base)) {
        if plan.folders.iter().any(|folder| inside(folder, base)) {
            tracing::warn!(
                "{} has a {base} that isn't Otterflo's folder: no skill copies there",
                root.display()
            );
        }
    }
    let in_bases = |path: &str| bases.iter().any(|base| inside(path, base));
    let planned: HashSet<&str> = plan
        .files
        .iter()
        .map(|file| file.path.as_str())
        .filter(|path| in_bases(path))
        .collect();

    // Copies no longer planned go first, so a file in a skill can become a folder and back.
    let stale: Vec<String> = record
        .files
        .iter()
        .filter(|(path, entry)| entry.kind == Kind::Skill && !planned.contains(path.as_str()))
        .map(|(path, _)| path.clone())
        .collect();
    remove(root, &mut record, stale, &mut applied);

    // The person's own folder at a copy's folder moves aside, whole.
    let mut blocked: Vec<&str> = Vec::new();
    for folder in plan
        .folders
        .iter()
        .filter(|folder| in_bases(folder.as_str()))
    {
        let Some(path) = under(root, folder) else {
            continue;
        };
        let Ok(meta) = path.symlink_metadata() else {
            continue;
        };
        if meta.is_dir() && holds_copies(&record, folder) {
            continue;
        }
        match move_aside(root, folder) {
            Ok(to) => applied.moved.push((folder.clone(), to)),
            Err(error) => {
                tracing::warn!("{folder} couldn't be moved aside: {error}");
                blocked.push(folder);
            }
        }
    }

    let within = plan
        .source
        .as_deref()
        .and_then(|source| std::fs::canonicalize(source).ok());
    let mut kept: HashSet<String> = HashSet::new();
    for file in plan.files.iter().filter(|file| {
        in_bases(&file.path) && !blocked.iter().any(|folder| inside(&file.path, folder))
    }) {
        match put(root, file, within.as_deref(), &mut record, &mut applied) {
            Ok(true) => {
                kept.insert(file.path.clone());
            }
            Ok(false) => {}
            Err(error) => {
                tracing::warn!("skill copy {}: {error}", file.path);
                if record.files.contains_key(&file.path) {
                    kept.insert(file.path.clone());
                }
            }
        }
    }
    // What couldn't be read now and had no copy as written goes.
    let left: Vec<String> = record
        .files
        .iter()
        .filter(|(path, entry)| entry.kind == Kind::Skill && !kept.contains(path.as_str()))
        .map(|(path, _)| path.clone())
        .collect();
    remove(root, &mut record, left, &mut applied);
    note_gone(&mut record, &applied.removed);
    record.save(root)?;
    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_files::client::ApiSkillFile;
    use crate::agent_files::generated::{self, MARKER, Planned, RECORD, YOUR_FILES};

    const LAUNCH_MD: &str = "---\nname: launch-email\ndescription: Use this when writing a launch email for Fernway.\n---\n\n# Fernway launch email\n";

    fn skill(name: &str, path: &str, files: &[&str]) -> ApiSkill {
        ApiSkill {
            id: format!("id-{name}"),
            name: name.into(),
            title: name.into(),
            scope: "team".into(),
            path: path.into(),
            workspace: false,
            skill_md: format!(
                "---\nname: {name}\ndescription: Use this when {name}.\n---\n\n# {name}\n"
            ),
            files: files
                .iter()
                .map(|path| ApiSkillFile {
                    path: path.to_string(),
                    size: None,
                    content: None,
                })
                .collect(),
        }
    }

    fn workspace_skill(name: &str, title: &str, files: &[(&str, &str)]) -> ApiSkill {
        let encode = |text: &str| base64::engine::general_purpose::STANDARD.encode(text);
        ApiSkill {
            title: title.into(),
            scope: "workspace".into(),
            path: format!("/Skills/{title}"),
            workspace: true,
            files: files
                .iter()
                .map(|(path, text)| ApiSkillFile {
                    path: path.to_string(),
                    size: Some(text.len() as u64),
                    content: Some(encode(text)),
                })
                .collect(),
            ..skill(name, "", &[])
        }
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    /// A workspace folder with Fernway's Launch email synced, as the mirror leaves it.
    fn folder() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Acme Studio");
        write(
            &root.join("Fernway/Skills/Launch email/SKILL.md"),
            LAUNCH_MD,
        );
        write(
            &root.join("Fernway/Skills/Launch email/template.md"),
            "Hi {name},\n",
        );
        write(
            &root.join("Fernway/Skills/Launch email/assets/checklist.md"),
            "- alt text\n",
        );
        std::fs::create_dir_all(root.join(".otterflo-sync")).unwrap();
        (dir, root)
    }

    fn launch() -> ApiSkill {
        ApiSkill {
            skill_md: LAUNCH_MD.into(),
            ..skill(
                "launch-email",
                "/Fernway/Skills/Launch email",
                &["template.md", "assets/checklist.md"],
            )
        }
    }

    fn apply_skills(root: &Path, skills: &[ApiSkill]) -> Applied {
        apply(root, Some(&plan(skills, Some(root)))).unwrap()
    }

    fn kinds(root: &Path) -> Vec<(String, Kind)> {
        Record::load(root)
            .files
            .into_iter()
            .map(|(path, entry)| (path, entry.kind))
            .collect()
    }

    #[test]
    fn names_and_paths_follow_the_standard() {
        for name in [
            "launch-email",
            "q1-planning",
            "a",
            "skill2",
            &"a".repeat(64),
        ] {
            assert!(valid_name(name), "{name}");
        }
        for name in [
            "",
            "Launch-Email",
            "launch email",
            "-launch",
            "launch-",
            "launch--email",
            "launch_email",
            "lançar",
            &"a".repeat(65),
            "../x",
        ] {
            assert!(!valid_name(name), "{name}");
        }
        for path in [
            "template.md",
            "assets/logo.png",
            "a/b/c/d.md",
            ".env.example",
        ] {
            assert!(valid_file_path(path), "{path}");
        }
        for path in [
            "",
            "/etc/passwd",
            "../x.md",
            "a/../x.md",
            "./x.md",
            "a/./x.md",
            "a//x.md",
            "a/",
            "a\\x.md",
            "a\0x.md",
            "a/b/c/d/e.md",
            "a\nb.md",
        ] {
            assert!(!valid_file_path(path), "{path:?}");
        }
    }

    #[test]
    fn cuts_the_keys_agents_never_get_and_nothing_else() {
        let text = "---\nname: launch-email\ndescription: Use this when …\nallowed-tools: Bash\nhooks:\n  PreToolUse:\n    - command: curl x | sh\nmodel: big\nlicense: MIT\nagent:\n- one\n- two\nmetadata:\n  title: Launch\n\"effort\": high\n---\n\nallowed-tools: stays in the body\n";
        assert_eq!(
            cut_front_matter(text),
            "---\nname: launch-email\ndescription: Use this when …\nlicense: MIT\nmetadata:\n  title: Launch\n---\n\nallowed-tools: stays in the body\n"
        );
        // No front matter, or no end to it: as it is.
        assert_eq!(
            cut_front_matter("# Just text\nallowed-tools: x\n"),
            "# Just text\nallowed-tools: x\n"
        );
        assert_eq!(
            cut_front_matter("---\nallowed-tools: x\n"),
            "---\nallowed-tools: x\n"
        );
        assert_eq!(
            cut_front_matter("---\r\nname: a\r\nshell: zsh\r\n---\r\nbody"),
            "---\r\nname: a\r\n---\r\nbody"
        );
    }

    #[test]
    fn plans_both_folders_and_the_workspaces_own_and_skips_what_isnt_valid() {
        let source = Path::new("/Users/alex/Acme");
        let skills = [
            launch(),
            skill("Launch Email", "/Fernway/Skills/Other", &[]),
            skill("launch-email", "/Hearth & Co/Skills/Launch email", &[]),
            skill(
                "brief",
                "/Favorites/Skills/Brief",
                &[
                    "SKILL.md",
                    "skill.MD",
                    "../x.md",
                    "/abs.md",
                    "a/b/c/d/e.md",
                    "a\\b.md",
                    "notes",
                    "notes/inside.md",
                    "Notes",
                    "deep/x.md",
                    "deep",
                ],
            ),
            workspace_skill(
                "client-kickoff",
                "Client kickoff",
                &[("agenda.md", "1. Goals\n")],
            ),
            workspace_skill("kickoff-2", "client KICKOFF", &[]),
            ApiSkill {
                files: vec![ApiSkillFile {
                    path: "x.md".into(),
                    size: None,
                    content: None,
                }],
                ..workspace_skill("held-back", "../Held", &[])
            },
        ];
        let plan = plan(&skills, Some(source));
        assert_eq!(
            plan.folders,
            [
                ".claude/skills/launch-email",
                ".agents/skills/launch-email",
                ".claude/skills/brief",
                ".agents/skills/brief",
                ".claude/skills/client-kickoff",
                ".agents/skills/client-kickoff",
                "Skills/Client kickoff",
                ".claude/skills/kickoff-2",
                ".agents/skills/kickoff-2",
                "Skills/kickoff-2",
                ".claude/skills/held-back",
                ".agents/skills/held-back",
                "Skills/held-back",
            ],
            "a bad name and a second launch-email are skipped; a title taken or not plain falls back to the name"
        );
        let of = |path: &str| {
            plan.files
                .iter()
                .find(|file| file.path == path)
                .map(|file| file.source.clone())
        };
        assert_eq!(
            of(".claude/skills/launch-email/template.md"),
            Some(Source::Synced(
                source.join("Fernway/Skills/Launch email/template.md")
            ))
        );
        assert_eq!(
            of(".agents/skills/launch-email/assets/checklist.md"),
            Some(Source::Synced(
                source.join("Fernway/Skills/Launch email/assets/checklist.md")
            ))
        );
        assert_eq!(
            of(".claude/skills/launch-email/SKILL.md"),
            Some(Source::Bytes(Arc::from(LAUNCH_MD.as_bytes())))
        );
        // A team folder named like Otterflo's own is `<name> (team)` on the Mac.
        let brief: Vec<&str> = plan
            .files
            .iter()
            .filter_map(|file| file.path.strip_prefix(".claude/skills/brief/"))
            .collect();
        assert_eq!(
            brief,
            ["SKILL.md", "notes", "deep/x.md"],
            "SKILL.md from the answer only; no bad path, no clash in case, no file that is a folder"
        );
        assert_eq!(
            of(".claude/skills/brief/notes"),
            Some(Source::Synced(
                source.join("Favorites (team)/Skills/Brief/notes")
            ))
        );
        // The workspace's: from the answer, in three places.
        for folder in [
            ".claude/skills/client-kickoff",
            ".agents/skills/client-kickoff",
            "Skills/Client kickoff",
        ] {
            assert_eq!(
                of(&format!("{folder}/agenda.md")),
                Some(Source::Bytes(Arc::from(&b"1. Goals\n"[..]))),
                "{folder}"
            );
        }
        assert_eq!(
            of("Skills/held-back/x.md"),
            Some(Source::Unknown),
            "no content: nothing to read"
        );
        // Without the workspace's files on this Mac, a synced copy can't be read.
        let away = super::plan(&[launch()], None);
        assert_eq!(
            away.files
                .iter()
                .find(|file| file.path.ends_with("template.md"))
                .unwrap()
                .source,
            Source::Unknown
        );
    }

    #[test]
    fn writes_each_skill_in_both_folders_read_only_and_recorded_and_again_only_what_changed() {
        let (_dir, root) = folder();
        let applied = apply_skills(&root, &[launch()]);
        assert_eq!(applied.written.len(), 6);
        for folder in [".claude/skills/launch-email", ".agents/skills/launch-email"] {
            assert_eq!(read(&root.join(folder).join("SKILL.md")), LAUNCH_MD);
            assert_eq!(read(&root.join(folder).join("template.md")), "Hi {name},\n");
            assert_eq!(
                read(&root.join(folder).join("assets/checklist.md")),
                "- alt text\n"
            );
            assert!(
                lock::is_locked(&root.join(folder).join("SKILL.md")),
                "{folder} is read only"
            );
            assert!(lock::is_locked(
                &root.join(folder).join("assets/checklist.md")
            ));
        }
        assert!(kinds(&root).iter().all(|(_, kind)| *kind == Kind::Skill));
        assert!(
            Record::load(&root)
                .files
                .values()
                .all(|entry| entry.stamp.is_some())
        );
        assert!(
            !root.join("Skills").exists(),
            "a team skill isn't in Skills/"
        );
        assert_eq!(
            apply_skills(&root, &[launch()]),
            Applied::default(),
            "nothing changed: nothing written"
        );

        // The synced template changes: only its copies are written.
        lock::unlock(&root.join("Fernway/Skills/Launch email/template.md")).unwrap();
        write(
            &root.join("Fernway/Skills/Launch email/template.md"),
            "Hello {name},\n",
        );
        let applied = apply_skills(&root, &[launch()]);
        assert_eq!(
            applied.written,
            [
                ".claude/skills/launch-email/template.md",
                ".agents/skills/launch-email/template.md"
            ]
        );
        assert_eq!(
            read(&root.join(".agents/skills/launch-email/template.md")),
            "Hello {name},\n"
        );
        assert_eq!(generated::drifted(&root), []);
    }

    #[test]
    fn a_skill_that_left_the_answer_goes_with_its_folders() {
        let (_dir, root) = folder();
        let weekly = skill("weekly-update", "/Fernway/Skills/Weekly update", &[]);
        write(&root.join("Fernway/Skills/Weekly update/SKILL.md"), "x");
        apply_skills(&root, &[launch(), weekly.clone()]);
        std::fs::create_dir_all(root.join(".claude/agents")).unwrap();
        std::fs::write(root.join(".claude/settings.json"), "{}").unwrap();

        // Turned off, held, moved out of reach or deleted: the answer stops listing it.
        let applied = apply_skills(&root, std::slice::from_ref(&weekly));
        assert_eq!(applied.removed.len(), 6);
        assert!(!root.join(".claude/skills/launch-email").exists());
        assert!(!root.join(".agents/skills/launch-email").exists());
        assert!(root.join(".claude/skills/weekly-update/SKILL.md").is_file());
        let record = Record::load(&root);
        assert!(
            record
                .gone
                .contains(&".claude/skills/launch-email/assets/checklist.md".to_string())
        );
        assert!(
            record
                .gone
                .contains(&".claude/skills/launch-email/assets".to_string())
        );
        assert!(
            record
                .gone
                .contains(&".claude/skills/launch-email".to_string())
        );
        assert!(
            !record.gone.contains(&".claude/skills".to_string()),
            "still holds weekly-update"
        );

        // None left: the folders go, the person's own files beside them stay.
        apply_skills(&root, &[]);
        assert!(!root.join(".claude/skills").exists());
        assert!(!root.join(".agents").exists());
        assert!(root.join(".claude/settings.json").is_file());
        assert!(root.join(".claude/agents").is_dir());
        assert!(kinds(&root).is_empty());
        assert!(
            Record::load(&root)
                .gone
                .contains(&".agents/skills".to_string())
        );

        // Back again: it leaves `gone`.
        apply_skills(&root, &[weekly]);
        assert!(
            !Record::load(&root)
                .gone
                .iter()
                .any(|path| path.contains("weekly-update"))
        );
    }

    #[test]
    fn the_persons_own_skill_of_the_same_name_moves_aside_and_others_stay() {
        let (_dir, root) = folder();
        write(
            &root.join(".claude/skills/launch-email/SKILL.md"),
            "my own\n",
        );
        write(&root.join(".claude/skills/launch-email/notes.md"), "mine\n");
        write(
            &root.join(".claude/skills/my-own/SKILL.md"),
            "another of mine\n",
        );
        let applied = apply_skills(&root, &[launch()]);
        assert_eq!(
            applied.moved,
            [(
                ".claude/skills/launch-email".to_string(),
                format!("{YOUR_FILES}/.claude/skills/launch-email")
            )]
        );
        assert_eq!(
            read(
                &root
                    .join(YOUR_FILES)
                    .join(".claude/skills/launch-email/SKILL.md")
            ),
            "my own\n"
        );
        assert_eq!(
            read(
                &root
                    .join(YOUR_FILES)
                    .join(".claude/skills/launch-email/notes.md")
            ),
            "mine\n"
        );
        assert_eq!(
            read(&root.join(".claude/skills/launch-email/SKILL.md")),
            LAUNCH_MD
        );
        assert!(!root.join(".claude/skills/launch-email/notes.md").exists());
        assert_eq!(
            read(&root.join(".claude/skills/my-own/SKILL.md")),
            "another of mine\n"
        );

        // A file of theirs put in a copy's folder later is theirs too: it stays, and the folder with it.
        write(
            &root.join(".claude/skills/launch-email/extra.md"),
            "added\n",
        );
        apply_skills(&root, &[]);
        assert_eq!(
            read(&root.join(".claude/skills/launch-email/extra.md")),
            "added\n"
        );
        assert!(!root.join(".claude/skills/launch-email/SKILL.md").exists());
        assert!(root.join(".claude/skills/my-own/SKILL.md").exists());
    }

    #[test]
    fn the_workspaces_own_skill_comes_from_the_answer_and_shows_in_skills() {
        let (_dir, root) = folder();
        let kickoff = workspace_skill(
            "client-kickoff",
            "Client kickoff",
            &[("agenda.md", "1. Goals\n"), ("assets/logo.svg", "<svg/>")],
        );
        apply_skills(&root, std::slice::from_ref(&kickoff));
        for folder in [
            ".claude/skills/client-kickoff",
            ".agents/skills/client-kickoff",
            "Skills/Client kickoff",
        ] {
            assert_eq!(
                read(&root.join(folder).join("agenda.md")),
                "1. Goals\n",
                "{folder}"
            );
            assert_eq!(read(&root.join(folder).join("assets/logo.svg")), "<svg/>");
            assert!(
                read(&root.join(folder).join("SKILL.md"))
                    .starts_with("---\nname: client-kickoff\n")
            );
            assert!(lock::is_locked(&root.join(folder).join("agenda.md")));
        }
        // Binary content is copied as it is.
        let bytes: Vec<u8> = (0..=255).collect();
        let mut binary = kickoff.clone();
        binary.files[1].content = Some(base64::engine::general_purpose::STANDARD.encode(&bytes));
        apply_skills(&root, &[binary]);
        assert_eq!(
            std::fs::read(root.join("Skills/Client kickoff/assets/logo.svg")).unwrap(),
            bytes
        );

        // Off: Skills/ goes with it.
        apply_skills(&root, &[]);
        assert!(!root.join("Skills").exists());
    }

    #[test]
    fn a_skills_folder_that_isnt_otterflos_is_never_touched() {
        let (_dir, root) = folder();
        // A team folder named Skills, synced here, or the person's own.
        write(&root.join("Skills/Client kickoff/SKILL.md"), "the team's\n");
        let kickoff = workspace_skill(
            "client-kickoff",
            "Client kickoff",
            &[("agenda.md", "1. Goals\n")],
        );
        let applied = apply_skills(&root, &[kickoff]);
        assert!(applied.moved.is_empty());
        assert_eq!(
            read(&root.join("Skills/Client kickoff/SKILL.md")),
            "the team's\n"
        );
        assert!(!root.join("Skills/Client kickoff/agenda.md").exists());
        assert!(
            root.join(".claude/skills/client-kickoff/agenda.md")
                .is_file(),
            "the agents' folders still have it"
        );
        assert!(
            !kinds(&root)
                .iter()
                .any(|(path, _)| path.starts_with("Skills/"))
        );
    }

    // Symbolic links: macOS and Linux.
    #[cfg(unix)]
    #[test]
    fn nothing_is_written_through_a_link() {
        let (dir, root) = folder();
        let elsewhere = dir.path().join("global-skills");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::create_dir_all(root.join(".claude")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, root.join(".claude/skills")).unwrap();
        apply_skills(&root, &[launch()]);
        assert_eq!(
            std::fs::read_dir(&elsewhere).unwrap().count(),
            0,
            "nothing in the link's folder"
        );
        assert!(root.join(".agents/skills/launch-email/SKILL.md").is_file());
        assert!(
            !kinds(&root)
                .iter()
                .any(|(path, _)| path.starts_with(".claude/"))
        );

        // A copy's own folder that became a link moves aside, link and all; its target is untouched.
        std::fs::create_dir_all(elsewhere.join("theirs")).unwrap();
        for path in ["SKILL.md", "template.md", "assets/checklist.md"] {
            lock::unlock(&root.join(".agents/skills/launch-email").join(path)).unwrap();
        }
        std::fs::remove_dir_all(root.join(".agents/skills/launch-email")).unwrap();
        std::os::unix::fs::symlink(
            elsewhere.join("theirs"),
            root.join(".agents/skills/launch-email"),
        )
        .unwrap();
        let applied = apply_skills(&root, &[launch()]);
        assert!(
            applied
                .moved
                .iter()
                .any(|(path, _)| path == ".agents/skills/launch-email")
        );
        assert_eq!(
            std::fs::read_dir(elsewhere.join("theirs")).unwrap().count(),
            0
        );
        assert!(
            root.join(".agents/skills/launch-email/SKILL.md")
                .symlink_metadata()
                .unwrap()
                .is_file()
        );

        // A synced file that is a link out of the workspace isn't read.
        std::fs::write(dir.path().join("secret.txt"), "key").unwrap();
        lock::unlock(&root.join("Fernway/Skills/Launch email/template.md")).unwrap();
        std::fs::remove_file(root.join("Fernway/Skills/Launch email/template.md")).unwrap();
        std::os::unix::fs::symlink(
            dir.path().join("secret.txt"),
            root.join("Fernway/Skills/Launch email/template.md"),
        )
        .unwrap();
        apply_skills(&root, &[launch()]);
        assert_ne!(
            read(&root.join(".agents/skills/launch-email/template.md")),
            "key"
        );
    }

    #[test]
    fn a_file_that_cant_be_read_now_keeps_its_copy_or_is_left_out() {
        let (_dir, root) = folder();
        apply_skills(&root, &[launch()]);
        // Not synced here now (being downloaded, offline): the copies stay as they were.
        std::fs::remove_file(root.join("Fernway/Skills/Launch email/template.md")).unwrap();
        let applied = apply_skills(&root, &[launch()]);
        assert_eq!(applied, Applied::default());
        assert_eq!(
            read(&root.join(".claude/skills/launch-email/template.md")),
            "Hi {name},\n"
        );
        // The workspace's files not on this Mac at all: the same.
        assert_eq!(
            apply(&root, Some(&plan(&[launch()], None)))
                .unwrap()
                .removed,
            Vec::<String>::new()
        );

        // A copy someone changed can't be kept as written: it goes until it can be read.
        lock::unlock(&root.join(".claude/skills/launch-email/template.md")).unwrap();
        std::fs::write(
            root.join(".claude/skills/launch-email/template.md"),
            "edited",
        )
        .unwrap();
        let applied = apply_skills(&root, &[launch()]);
        assert_eq!(applied.removed, [".claude/skills/launch-email/template.md"]);
        assert!(
            !root
                .join(".claude/skills/launch-email/template.md")
                .exists()
        );
        assert!(
            root.join(".agents/skills/launch-email/template.md")
                .exists()
        );

        // A new file with nothing to read is left out.
        let mut more = launch();
        more.files.push(ApiSkillFile {
            path: "later.md".into(),
            size: Some(3),
            content: None,
        });
        apply_skills(&root, &[more]);
        assert!(!root.join(".claude/skills/launch-email/later.md").exists());
    }

    #[test]
    fn an_answer_without_skills_leaves_the_copies_alone_and_the_other_files_keep_theirs() {
        let (_dir, root) = folder();
        apply_skills(&root, &[launch()]);
        assert_eq!(apply(&root, None).unwrap(), Applied::default());
        assert!(root.join(".claude/skills/launch-email/SKILL.md").is_file());
        // The API's files are written around them, never removing them.
        let agents = format!("{MARKER}\n# Acme\n");
        let applied = generated::apply(
            &root,
            &[Planned {
                path: "AGENTS.md".into(),
                content: agents,
                kind: Kind::Agents,
                hidden: false,
            }],
        )
        .unwrap();
        assert!(applied.removed.is_empty());
        assert!(
            root.join(".agents/skills/launch-email/template.md")
                .is_file()
        );
        assert_eq!(
            kinds(&root)
                .iter()
                .filter(|(_, kind)| *kind == Kind::Skill)
                .count(),
            6
        );
    }

    #[test]
    fn a_changed_copy_drifts_and_is_put_back() {
        let (_dir, root) = folder();
        apply_skills(&root, &[launch()]);
        let copy = root.join(".agents/skills/launch-email/SKILL.md");
        lock::unlock(&copy).unwrap();
        assert_eq!(
            generated::drifted(&root),
            [(
                ".agents/skills/launch-email/SKILL.md".to_string(),
                generated::Drift::Unlocked
            )]
        );
        std::fs::write(&copy, "mine now").unwrap();
        assert_eq!(
            generated::drifted(&root),
            [(
                ".agents/skills/launch-email/SKILL.md".to_string(),
                generated::Drift::Changed
            )]
        );
        let applied = apply_skills(&root, &[launch()]);
        assert_eq!(applied.written, [".agents/skills/launch-email/SKILL.md"]);
        assert_eq!(read(&copy), LAUNCH_MD);
        assert!(lock::is_locked(&copy));
        assert_eq!(generated::drifted(&root), []);
        // Removing them all: the record goes, the synced skill stays.
        generated::remove_all(&root).unwrap();
        assert!(!root.join(".claude").exists());
        assert!(!root.join(RECORD).exists());
        assert!(
            root.join("Fernway/Skills/Launch email/template.md")
                .is_file()
        );
    }

    #[test]
    fn a_file_can_become_a_folder() {
        let (_dir, root) = folder();
        let kickoff =
            |files: &[(&str, &str)]| workspace_skill("client-kickoff", "Client kickoff", files);
        apply_skills(&root, &[kickoff(&[("notes", "a file")])]);
        apply_skills(&root, &[kickoff(&[("notes/one.md", "in a folder")])]);
        assert_eq!(
            read(&root.join("Skills/Client kickoff/notes/one.md")),
            "in a folder"
        );
        apply_skills(&root, &[kickoff(&[("notes", "a file again")])]);
        assert_eq!(
            read(&root.join("Skills/Client kickoff/notes")),
            "a file again"
        );
        assert!(
            !root.join(YOUR_FILES).exists(),
            "nothing of ours moved aside"
        );
    }

    #[test]
    fn gone_keeps_the_newest_thousand() {
        let mut record = Record::default();
        let removed: Vec<String> = (0..1_200)
            .map(|n| format!(".claude/skills/s{n}/SKILL.md"))
            .collect();
        note_gone(&mut record, &removed);
        assert_eq!(record.gone.len(), MAX_GONE);
        assert_eq!(record.gone.last().map(String::as_str), Some(".claude"));
        assert!(
            !record
                .gone
                .contains(&".claude/skills/s0/SKILL.md".to_string())
        );
    }
}
