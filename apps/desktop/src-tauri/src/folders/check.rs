//! Choosing a workspace folder (contracts/desktop.md, "Choosing the folder"): an empty folder, or
//! one that already matches the workspace, and never one another sync owns. Each refusal says
//! what is wrong in one sentence, with the folder as the person knows it (`~/Code/acme`).

use std::path::{Component, Path, PathBuf};

use otterflo_sync::never_synced::is_never_synced_name;
use serde::{Deserialize, Serialize};

/// The engine's folder in a workspace folder, and the file in it naming whose folder it is.
pub const WORK_DIR: &str = otterflo_sync::mirror::WORK_DIR;
pub const OWNER_FILE: &str = "folder.json";

/// `<folder>/.otterflo-sync/folder.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Owner {
    pub version: u32,
    pub user_id: String,
    pub workspace_id: String,
}

impl Owner {
    pub fn new(user_id: &str, workspace_id: &str) -> Self {
        Self { version: 1, user_id: user_id.into(), workspace_id: workspace_id.into() }
    }

    pub fn read(folder: &Path) -> Option<Self> {
        let bytes = std::fs::read(folder.join(WORK_DIR).join(OWNER_FILE)).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn write(&self, folder: &Path) -> anyhow::Result<()> {
        crate::files::write_private(&folder.join(WORK_DIR).join(OWNER_FILE), &serde_json::to_vec_pretty(self)?)
    }
}

/// Why a folder can't be this workspace's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    /// `folder_not_empty`, `folder_taken`, `folder_nested`, `folder_refused`, `folder_synced` or
    /// `folder_in_repo`: the bridge's error code.
    pub code: &'static str,
    pub message: String,
    /// For `folder_synced`: the other sync, for D23b's picture of the clash.
    pub clash: Option<Clash>,
}

impl Refusal {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), clash: None }
    }
}

/// Another sync app that would sync a folder a second time (D23b): its short name for the
/// picture ("iCloud + Otterflo = synced twice") and a short line beside it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Clash {
    /// `iCloud`, `Dropbox`, `Google Drive`, `OneDrive`, `Box`.
    pub app: String,
    /// "Documents syncs to iCloud Drive. That can break git repos."
    pub line: String,
}

impl Clash {
    fn new(app: &str, place: &str) -> Self {
        Self { app: app.into(), line: format!("{place}. That can break git repos.") }
    }
}

/// What a good folder holds now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fit {
    /// Not there yet: made when used.
    Missing,
    /// Empty (never-synced names don't count).
    Empty,
    /// This workspace's folder from before.
    Resume,
    /// Only folders named like the workspace's team folders: they merge.
    Merge,
}

/// Another workspace's place on this Mac: a folder, or a drive's folder.
#[derive(Debug, Clone)]
pub struct Place {
    pub name: String,
    pub path: PathBuf,
}

/// What a check needs to know besides the folder.
pub struct Context<'a> {
    pub home: &'a Path,
    pub user_id: &'a str,
    pub workspace_id: &'a str,
    /// The team folders the person can open, by name.
    pub team_folders: &'a [String],
    /// Other workspaces' folders and drives on this Mac.
    pub others: &'a [Place],
    /// iCloud Drive's "Desktop & Documents Folders" is on.
    pub icloud_desktop_documents: bool,
}

impl Context<'_> {
    /// `~/Code/acme` for a folder in the home folder.
    pub fn tilde(&self, path: &Path) -> String {
        match path.strip_prefix(self.home) {
            Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
            Ok(rest) => format!("~/{}", rest.display()),
            Err(_) => path.display().to_string(),
        }
    }
}

/// Checks `path` as a workspace folder.
pub fn check(path: &Path, cx: &Context) -> Result<Fit, Refusal> {
    let shown = cx.tilde(path);
    let anywhere = || Refusal::new("folder_refused", "Pick a folder in your home folder or on an external drive.");
    if !path.is_absolute() || path.components().any(|part| matches!(part, Component::ParentDir | Component::CurDir)) {
        return Err(anywhere());
    }
    let in_home = path.starts_with(cx.home) && path != cx.home;
    let on_volume = path.starts_with("/Volumes") && path.components().count() >= 4;
    if !in_home && !on_volume {
        return Err(anywhere());
    }
    // Symbolic links resolved: `~/Otterflo/Acme` is a drive's folder in CloudStorage.
    let real = resolve(path);
    let home = std::fs::canonicalize(cx.home).unwrap_or_else(|_| cx.home.to_path_buf());

    if let Some((message, clash)) = synced_by(&real, &home, cx.icloud_desktop_documents) {
        return Err(Refusal { clash, ..Refusal::new("folder_synced", message) });
    }
    for other in cx.others {
        let theirs = resolve(&other.path);
        if real.starts_with(&theirs) || theirs.starts_with(&real) || path.starts_with(&other.path) || other.path.starts_with(path) {
            return Err(Refusal::new("folder_nested", format!("{shown} overlaps the folder of {} on this Mac.", other.name)));
        }
    }
    if let Some(repo) = real.ancestors().skip(1).take_while(|dir| dir.starts_with(&home) && *dir != home).find(|dir| dir.join(".git").exists()) {
        let repo = cx.tilde(&home_relative(repo, &home, cx.home));
        return Err(Refusal::new("folder_in_repo", format!("{repo} is a git repo: git there would see the whole workspace. Pick a folder outside it.")));
    }

    let meta = match std::fs::symlink_metadata(&real) {
        Err(_) => return Ok(Fit::Missing),
        Ok(meta) => meta,
    };
    if !meta.is_dir() {
        return Err(Refusal::new("folder_refused", format!("{shown} is a file. Pick a folder.")));
    }
    if real.join(".git").exists() {
        return Err(Refusal::new("folder_in_repo", format!("{shown} is a git repo: git there would see the whole workspace. Pick a folder outside it.")));
    }
    if real.join(WORK_DIR).exists() {
        return match Owner::read(&real) {
            Some(owner) if owner.workspace_id == cx.workspace_id && owner.user_id == cx.user_id => Ok(Fit::Resume),
            _ => Err(Refusal::new("folder_taken", format!("{shown} is the folder of another workspace or sync on this Mac."))),
        };
    }
    let entries = std::fs::read_dir(&real).map_err(|_| Refusal::new("folder_refused", format!("Otterflo can't open {shown}.")))?;
    let mut merge = false;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_never_synced_name(&name) || name == ".otterflo" || name.eq_ignore_ascii_case("CLAUDE.md") || name.eq_ignore_ascii_case("AGENTS.md") || name.eq_ignore_ascii_case("MEMORY.md") {
            continue;
        }
        let is_team_folder = entry.file_type().is_ok_and(|kind| kind.is_dir()) && cx.team_folders.iter().any(|team| team.eq_ignore_ascii_case(&name));
        if !is_team_folder {
            return Err(Refusal::new(
                "folder_not_empty",
                format!("{shown} has other files in it. Pick an empty folder, or this workspace's folder from before."),
            ));
        }
        merge = true;
    }
    Ok(if merge { Fit::Merge } else { Fit::Empty })
}

/// The path with symbolic links resolved: the nearest part that exists, then the rest as given.
fn resolve(path: &Path) -> PathBuf {
    let mut missing = Vec::new();
    let mut at = path;
    loop {
        if let Ok(real) = std::fs::canonicalize(at) {
            return missing.iter().rev().fold(real, |acc, part| acc.join(part));
        }
        match (at.file_name(), at.parent()) {
            (Some(name), Some(parent)) => {
                missing.push(name.to_os_string());
                at = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// `dir` under the home folder as given (not resolved), for messages.
fn home_relative(dir: &Path, real_home: &Path, home: &Path) -> PathBuf {
    dir.strip_prefix(real_home).map(|rest| home.join(rest)).unwrap_or_else(|_| dir.to_path_buf())
}

/// Which other sync owns the folder at `real`, as one sentence, and the clash to draw (none for
/// an Otterflo drive), if one does.
fn synced_by(real: &Path, home: &Path, icloud_desktop_documents: bool) -> Option<(String, Option<Clash>)> {
    let twice = "which would sync it a second time and can break git repos.";
    if real.starts_with(home.join("Library/Mobile Documents")) {
        return Some((format!("That folder is in iCloud Drive, {twice}"), Some(Clash::new("iCloud", "That folder is in iCloud Drive"))));
    }
    if let Ok(rest) = real.strip_prefix(home.join("Library/CloudStorage"))
        && let Some(first) = rest.components().next()
    {
        let folder = first.as_os_str().to_string_lossy();
        let provider = if folder.starts_with("Dropbox") {
            "Dropbox".to_string()
        } else if folder.starts_with("GoogleDrive") {
            "Google Drive".to_string()
        } else if folder.starts_with("OneDrive") {
            "OneDrive".to_string()
        } else if folder.starts_with("Box") {
            "Box".to_string()
        } else if folder.starts_with("Otterflo") {
            return Some(("That folder is an Otterflo drive. Pick a folder outside ~/Otterflo and the drives.".into(), None));
        } else {
            folder.split('-').next().unwrap_or("another app").to_string()
        };
        let clash = Clash::new(&provider, &format!("That folder is in {provider}"));
        return Some((format!("That folder is in {provider}, {twice}"), Some(clash)));
    }
    if icloud_desktop_documents {
        for (name, label) in [("Desktop", "Desktop"), ("Documents", "Documents")] {
            if real.starts_with(home.join(name)) {
                return Some((
                    format!("Your {label} folder syncs to iCloud Drive, {twice} Pick a folder outside Desktop and Documents, such as ~/Code."),
                    Some(Clash::new("iCloud", &format!("{label} syncs to iCloud Drive"))),
                ));
            }
        }
    }
    for dir in real.ancestors() {
        if dir.join(".dropbox").exists() || dir.join(".dropbox.cache").exists() {
            return Some((format!("That folder is in Dropbox, {twice}"), Some(Clash::new("Dropbox", "That folder is in Dropbox"))));
        }
    }
    None
}

/// Finder's flags for iCloud Drive's "Desktop & Documents Folders".
pub async fn icloud_desktop_documents() -> bool {
    for key in ["FXICloudDriveDesktop", "FXICloudDriveDocuments"] {
        let output =
            tokio::process::Command::new("/usr/bin/defaults").args(["read", "com.apple.finder", key]).stdin(std::process::Stdio::null()).output().await;
        if output.is_ok_and(|output| output.status.success() && String::from_utf8_lossy(&output.stdout).trim() == "1") {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Setup {
        _dir: tempfile::TempDir,
        home: PathBuf,
        teams: Vec<String>,
        others: Vec<Place>,
        icloud: bool,
    }

    impl Setup {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let home = std::fs::canonicalize(dir.path()).unwrap().join("alex");
            std::fs::create_dir_all(&home).unwrap();
            Self { _dir: dir, home, teams: vec!["General".into(), "Development".into()], others: vec![], icloud: false }
        }
        fn at(&self, path: &str) -> PathBuf {
            self.home.join(path)
        }
        fn mkdir(&self, path: &str) -> PathBuf {
            let dir = self.at(path);
            std::fs::create_dir_all(&dir).unwrap();
            dir
        }
        fn check(&self, path: &Path) -> Result<Fit, Refusal> {
            let cx = Context {
                home: &self.home,
                user_id: "u1",
                workspace_id: "w1",
                team_folders: &self.teams,
                others: &self.others,
                icloud_desktop_documents: self.icloud,
            };
            check(path, &cx)
        }
        fn code(&self, path: &Path) -> &'static str {
            self.check(path).unwrap_err().code
        }
    }

    #[test]
    fn a_new_or_empty_folder_is_fine() {
        let s = Setup::new();
        assert_eq!(s.check(&s.at("Code/acme")), Ok(Fit::Missing));
        let empty = s.mkdir("Code/empty");
        std::fs::write(empty.join(".DS_Store"), b"").unwrap();
        assert_eq!(s.check(&empty), Ok(Fit::Empty));
    }

    #[test]
    fn a_folder_with_other_files_is_refused() {
        let s = Setup::new();
        let busy = s.mkdir("Code/busy");
        std::fs::write(busy.join("notes.txt"), b"x").unwrap();
        let refusal = s.check(&busy).unwrap_err();
        assert_eq!(refusal.code, "folder_not_empty");
        assert_eq!(refusal.message, "~/Code/busy has other files in it. Pick an empty folder, or this workspace's folder from before.");
        // A folder not named like a team folder counts too.
        let other = s.mkdir("Code/other");
        s.mkdir("Code/other/Photos");
        assert_eq!(s.code(&other), "folder_not_empty");
    }

    #[test]
    fn team_folders_from_before_merge_and_its_own_folder_resumes() {
        let s = Setup::new();
        let merge = s.mkdir("Code/acme");
        s.mkdir("Code/acme/general");
        s.mkdir("Code/acme/Development");
        std::fs::write(merge.join("CLAUDE.md"), b"x").unwrap();
        assert_eq!(s.check(&merge), Ok(Fit::Merge));

        Owner::new("u1", "w1").write(&merge).unwrap();
        assert_eq!(s.check(&merge), Ok(Fit::Resume));
        Owner::new("u1", "w2").write(&merge).unwrap();
        assert_eq!(s.code(&merge), "folder_taken");
    }

    #[test]
    fn outside_the_home_folder_and_the_home_folder_itself_are_refused() {
        let s = Setup::new();
        for path in [s.home.clone(), PathBuf::from("/tmp/acme"), PathBuf::from("/Volumes/Backup"), s.home.join("Code/../acme"), PathBuf::from("Code/acme")] {
            assert_eq!(s.code(&path), "folder_refused", "{}", path.display());
        }
        assert!(matches!(s.check(Path::new("/Volumes/Backup/acme")), Ok(_) | Err(Refusal { code: "folder_nested", .. })));
        std::fs::write(s.at("file.txt"), b"x").unwrap();
        assert_eq!(s.check(&s.at("file.txt")).unwrap_err().message, "~/file.txt is a file. Pick a folder.");
    }

    #[test]
    fn other_syncs_are_refused_by_name() {
        let mut s = Setup::new();
        let message = |path: &Path, s: &Setup| s.check(path).unwrap_err().message;
        s.mkdir("Library/Mobile Documents/com~apple~CloudDocs");
        assert!(message(&s.at("Library/Mobile Documents/com~apple~CloudDocs/acme"), &s).starts_with("That folder is in iCloud Drive"));
        s.mkdir("Library/CloudStorage/Dropbox");
        assert!(message(&s.at("Library/CloudStorage/Dropbox/acme"), &s).starts_with("That folder is in Dropbox"));
        s.mkdir("Library/CloudStorage/GoogleDrive-alex@acme.example");
        assert!(message(&s.at("Library/CloudStorage/GoogleDrive-alex@acme.example/acme"), &s).starts_with("That folder is in Google Drive"));
        // An Otterflo drive, reached through its ~/Otterflo link.
        let drive = s.mkdir("Library/CloudStorage/Otterflo-u1.w2");
        s.mkdir("Otterflo");
        std::os::unix::fs::symlink(&drive, s.at("Otterflo/Kestrel")).unwrap();
        assert_eq!(s.code(&s.at("Otterflo/Kestrel/acme")), "folder_synced");
        // Dropbox's own folder anywhere.
        let dropbox = s.mkdir("Dropbox");
        std::fs::write(dropbox.join(".dropbox"), b"{}").unwrap();
        assert_eq!(s.code(&s.at("Dropbox/Code/acme")), "folder_synced");
        // Desktop and Documents only while iCloud syncs them.
        assert_eq!(s.check(&s.at("Documents/acme")), Ok(Fit::Missing));
        s.icloud = true;
        assert!(message(&s.at("Documents/acme"), &s).starts_with("Your Documents folder syncs to iCloud Drive"));
        assert_eq!(s.check(&s.at("Code/acme")), Ok(Fit::Missing));
    }

    #[test]
    fn the_clash_names_the_other_sync_in_a_short_line() {
        let mut s = Setup::new();
        let clash = |path: &Path, s: &Setup| s.check(path).unwrap_err().clash;
        s.icloud = true;
        assert_eq!(
            clash(&s.at("Documents/acme"), &s),
            Some(Clash { app: "iCloud".into(), line: "Documents syncs to iCloud Drive. That can break git repos.".into() })
        );
        s.mkdir("Library/CloudStorage/Dropbox");
        assert_eq!(clash(&s.at("Library/CloudStorage/Dropbox/acme"), &s).unwrap().app, "Dropbox");
        s.mkdir("Library/Mobile Documents/com~apple~CloudDocs");
        assert_eq!(
            clash(&s.at("Library/Mobile Documents/com~apple~CloudDocs/acme"), &s).unwrap().line,
            "That folder is in iCloud Drive. That can break git repos."
        );
        // An Otterflo drive is no clash of another app's: the sentence says what to do.
        s.mkdir("Library/CloudStorage/Otterflo-u1.w2");
        assert_eq!(clash(&s.at("Library/CloudStorage/Otterflo-u1.w2/acme"), &s), None);
        // Other refusals have none.
        s.mkdir("Code/site/.git");
        assert_eq!(clash(&s.at("Code/site/acme"), &s), None);
    }

    #[test]
    fn other_workspaces_folders_never_overlap() {
        let mut s = Setup::new();
        s.others.push(Place { name: "Kestrel Studio".into(), path: s.at("Code/kestrel") });
        assert_eq!(s.check(&s.at("Code/kestrel/acme")).unwrap_err().message, "~/Code/kestrel/acme overlaps the folder of Kestrel Studio on this Mac.");
        assert_eq!(s.code(&s.at("Code")), "folder_nested");
        assert_eq!(s.check(&s.at("Code/acme")), Ok(Fit::Missing));
    }

    #[test]
    fn git_repos_are_refused_inside_and_as_the_folder() {
        let s = Setup::new();
        s.mkdir("Code/site/.git");
        assert_eq!(
            s.check(&s.at("Code/site/acme")).unwrap_err().message,
            "~/Code/site is a git repo: git there would see the whole workspace. Pick a folder outside it."
        );
        assert_eq!(s.code(&s.at("Code/site")), "folder_in_repo");
    }
}
