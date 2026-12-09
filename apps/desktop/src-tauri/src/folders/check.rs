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
    /// `~/Code/acme` for a folder in the home folder (the whole path on Windows).
    pub fn tilde(&self, path: &Path) -> String {
        crate::platform::display_path(self.home, path)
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
    if !in_home && !on_volume(path, cx.home) {
        return Err(anywhere());
    }
    // Symbolic links resolved: `~/Otterflo/Acme` is a drive's folder in CloudStorage.
    let real = resolve(path);
    let home = crate::platform::canonical(cx.home).unwrap_or_else(|_| cx.home.to_path_buf());

    if let Some((message, clash)) = synced_by(&real, &home, cx.icloud_desktop_documents) {
        return Err(Refusal { clash, ..Refusal::new("folder_synced", message) });
    }
    for other in cx.others {
        let theirs = resolve(&other.path);
        if real.starts_with(&theirs) || theirs.starts_with(&real) || path.starts_with(&other.path) || other.path.starts_with(path) {
            return Err(Refusal::new("folder_nested", format!("{shown} overlaps the folder of {} on this computer.", other.name)));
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
            _ => Err(Refusal::new("folder_taken", format!("{shown} is the folder of another workspace or sync on this computer."))),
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

/// Whether `path` is on an external drive, in a folder of its own: `/Volumes/<name>/…` on a Mac;
/// `/media/<user>/<name>/…`, `/run/media/<user>/<name>/…` or `/mnt/<name>/…` on Linux; on Windows
/// any drive but the one the home folder is on (`D:\Code\acme`), never a drive's top folder or a
/// network share.
fn on_volume(path: &Path, home: &Path) -> bool {
    let count = path.components().count();
    match crate::platform::OS {
        crate::platform::Os::Macos => path.starts_with("/Volumes") && count >= 4,
        crate::platform::Os::Linux => {
            ((path.starts_with("/media") || path.starts_with("/run/media")) && count >= if path.starts_with("/run") { 6 } else { 5 })
                || (path.starts_with("/mnt") && count >= 4)
        }
        crate::platform::Os::Windows => {
            let drive = |path: &Path| match path.components().next() {
                Some(Component::Prefix(prefix)) => match prefix.kind() {
                    std::path::Prefix::Disk(letter) | std::path::Prefix::VerbatimDisk(letter) => Some(letter.to_ascii_uppercase()),
                    _ => None,
                },
                _ => None,
            };
            matches!((drive(path), drive(home)), (Some(theirs), Some(home)) if theirs != home) && count >= 3
        }
    }
}

/// The path with symbolic links resolved: the nearest part that exists, then the rest as given.
fn resolve(path: &Path) -> PathBuf {
    let mut missing = Vec::new();
    let mut at = path;
    loop {
        if let Ok(real) = crate::platform::canonical(at) {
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
        // Nextcloud's and ownCloud's sync clients keep their journal at the top of what they sync.
        if std::fs::read_dir(dir).is_ok_and(|entries| {
            entries.flatten().any(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                (name.starts_with(".sync_") && name.ends_with(".db")) || name == ".owncloudsync.log"
            })
        }) {
            return Some((format!("That folder is in Nextcloud, {twice}"), Some(Clash::new("Nextcloud", "That folder is in Nextcloud"))));
        }
    }
    if crate::platform::OS != crate::platform::Os::Macos {
        return synced_folder_by_name(real, home).map(|app| (format!("That folder is in {app}, {twice}"), Some(Clash::new(&app, &format!("That folder is in {app}")))));
    }
    None
}

/// Windows and Linux: a folder inside one another sync app keeps, by the folder's name in the home
/// folder (`~/Dropbox`, `C:\Users\alex\OneDrive - Acme`, `~/Google Drive`, `C:\Users\alex\iCloudDrive`),
/// or OneDrive's own folders as Windows names them (`OneDrive`, `OneDriveCommercial`,
/// `OneDriveConsumer`).
fn synced_folder_by_name(real: &Path, home: &Path) -> Option<String> {
    let onedrive = ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"]
        .iter()
        .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
        .filter(|dir| dir.is_absolute())
        .filter_map(|dir| crate::platform::canonical(&dir).ok().or(Some(dir)))
        .any(|dir| real.starts_with(&dir));
    if onedrive {
        return Some("OneDrive".into());
    }
    let first = real.strip_prefix(home).ok()?.components().next()?.as_os_str().to_string_lossy().into_owned();
    let lower = first.to_lowercase();
    let app = if lower == "dropbox" || lower.starts_with("dropbox (") {
        "Dropbox"
    } else if lower == "onedrive" || lower.starts_with("onedrive - ") {
        "OneDrive"
    } else if lower == "google drive" || lower == "googledrive" || lower == "my drive" || lower == "insync" {
        "Google Drive"
    } else if lower == "icloud drive" || lower == "iclouddrive" {
        "iCloud"
    } else if lower == "box" || lower == "box sync" {
        "Box"
    } else if lower == "nextcloud" || lower == "owncloud" {
        if lower == "nextcloud" { "Nextcloud" } else { "ownCloud" }
    } else if lower == "mega" || lower == "megasync" {
        "MEGA"
    } else if lower == "pcloud drive" || lower == "pclouddrive" {
        "pCloud"
    } else {
        return None;
    };
    Some(app.to_string())
}

/// Finder's flags for iCloud Drive's "Desktop & Documents Folders".
pub async fn icloud_desktop_documents() -> bool {
    if crate::platform::OS != crate::platform::Os::Macos {
        return false;
    }
    for key in ["FXICloudDriveDesktop", "FXICloudDriveDocuments"] {
        let output =
            crate::platform::command("/usr/bin/defaults").args(["read", "com.apple.finder", key]).stdin(std::process::Stdio::null()).output().await;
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
            let home = crate::platform::canonical(dir.path()).unwrap().join("alex");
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

    #[cfg(unix)]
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

    #[cfg(target_os = "macos")]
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

    #[cfg(target_os = "macos")]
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

    #[cfg(target_os = "macos")]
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

    #[cfg(unix)]
    #[test]
    fn other_workspaces_folders_never_overlap() {
        let mut s = Setup::new();
        s.others.push(Place { name: "Kestrel Studio".into(), path: s.at("Code/kestrel") });
        assert_eq!(s.check(&s.at("Code/kestrel/acme")).unwrap_err().message, "~/Code/kestrel/acme overlaps the folder of Kestrel Studio on this computer.");
        assert_eq!(s.code(&s.at("Code")), "folder_nested");
        assert_eq!(s.check(&s.at("Code/acme")), Ok(Fit::Missing));
    }

    #[cfg(unix)]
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

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn other_syncs_on_windows_and_linux_are_refused_by_name() {
        let s = Setup::new();
        let app = |path: &Path| s.check(path).unwrap_err().clash.map(|clash| clash.app);
        for (folder, name) in [("Dropbox", "Dropbox"), ("OneDrive - Acme", "OneDrive"), ("Google Drive", "Google Drive"), ("iCloudDrive", "iCloud"), ("Nextcloud", "Nextcloud")] {
            s.mkdir(folder);
            assert_eq!(app(&s.at(folder).join("acme")).as_deref(), Some(name), "{folder}");
        }
        // Nextcloud's journal marks a folder of any name.
        let synced = s.mkdir("Work files");
        std::fs::write(synced.join(".sync_0a1b2c.db"), b"").unwrap();
        assert_eq!(app(&s.at("Work files/acme")).as_deref(), Some("Nextcloud"));
        // Names merely like them are fine.
        assert_eq!(s.check(&s.at("Code/Dropbox notes")), Ok(Fit::Missing));
        assert_eq!(s.check(&s.at("Otterflo/acme")), Ok(Fit::Missing));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn outside_the_home_folder_only_external_drives() {
        let s = Setup::new();
        assert_eq!(s.code(&s.home), "folder_refused");
        assert_eq!(s.code(&s.home.join("Code").join("..").join("acme")), "folder_refused");
        if cfg!(windows) {
            assert!(on_volume(Path::new(r"D:\Code\acme"), Path::new(r"C:\Users\alex")));
            assert!(!on_volume(Path::new(r"D:\"), Path::new(r"C:\Users\alex")));
            assert!(!on_volume(Path::new(r"C:\Code\acme"), Path::new(r"C:\Users\alex")));
            assert!(!on_volume(Path::new(r"\\server\share\acme"), Path::new(r"C:\Users\alex")));
        } else {
            assert_eq!(s.code(Path::new("/tmp/acme")), "folder_refused");
            assert!(on_volume(Path::new("/media/alex/Backup/acme"), Path::new("/home/alex")));
            assert!(on_volume(Path::new("/run/media/alex/Backup/acme"), Path::new("/home/alex")));
            assert!(on_volume(Path::new("/mnt/data/acme"), Path::new("/home/alex")));
            assert!(!on_volume(Path::new("/media/alex/Backup"), Path::new("/home/alex")));
            assert!(!on_volume(Path::new("/mnt/data"), Path::new("/home/alex")));
        }
    }
}
