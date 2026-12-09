//! Favorites in Finder (contracts/side-panel.md, "Favorites"): a `Favorites` folder at the top of
//! each drive and each workspace folder, there only while the person has starred a file or
//! folder. It holds a symbolic link to each starred item at its real place (`Favorites/plan.md`
//! → `../Marketing/plan.md`), never a copy, so opening one opens the file itself. Chats and
//! routines aren't files: they stay in the app.
//!
//! - **Never synced.** The drive's extension keeps the folder on this Mac (`excludedFromSync`:
//!   the engine's `never_syncs` names it), and links never upload anyway; a workspace folder's
//!   mirror leaves `/Favorites` out (`otterflo_sync::mirror::FAVORITES_FOLDER`). A team folder
//!   named "Favorites" wins: the app never puts its links in someone's folder.
//! - **Order.** Finder sorts by name, so the links are named as the items (`plan.md`, then
//!   `plan 2.md` for a second item of that name, in favorites order); the app's side panel shows
//!   the person's own order.
//! - **Kept current.** The favorites are read when the place starts, every minute and when the
//!   place's page asks; the links are checked every few seconds, which costs a folder listing.
//! - **Deleting a link unstars it.** A link the app placed that is gone at the next check, while
//!   its item is still starred, was deleted by the person: the item is unstarred
//!   (`DELETE …/favorites/node/:id`) and the file itself is untouched. A link deleted while the
//!   app wasn't running comes back: the app remembers its links only while it runs. Deleting the
//!   whole folder unstars nothing; it comes back at the next check.
//! - **Nothing of the person's is touched.** Only our links (symbolic links in the folder) are
//!   replaced or removed; a file the person put in the folder stays, takes its name from a link,
//!   and keeps the folder from going when nothing is starred. Dragging something into the folder
//!   doesn't star it.
//! - **macOS and Linux.** A symbolic link needs Developer Mode on Windows, so there is no
//!   Favorites folder there yet (directory junctions could link folders, not files).

use std::collections::{HashMap, HashSet};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use otterflo_sync::never_synced::is_never_synced_name;

use crate::api::{Api, ApiError, Favorite};

/// The folder's name at the top of a drive or workspace folder.
pub const FOLDER: &str = "Favorites";
/// How often the favorites are read again while nothing asks.
pub const READ_EVERY: Duration = Duration::from_secs(60);

/// One link the folder should hold.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Wanted {
    /// The favorite's node id.
    pub id: String,
    /// The item's name, which the link takes (or `<name> 2`…).
    pub name: String,
    /// Where it points, relative to the folder: `../Marketing/plan.md`.
    pub target: PathBuf,
    pub is_file: bool,
}

/// The links for `favorites`, in their order: files and folders only, each pointing at its path.
/// `skip` leaves out paths that have no place here (a team folder left out on this Mac).
pub fn plan(favorites: &[Favorite], skip: &dyn Fn(&str) -> bool) -> Vec<Wanted> {
    favorites
        .iter()
        .filter(|favorite| favorite.kind == "node")
        .filter_map(|favorite| {
            let node = favorite.node.as_ref()?;
            let path = node.path.trim_matches('/');
            // The top itself, or a path that climbs out: never linked.
            if path.is_empty() || path.split('/').any(|part| part.is_empty() || part == "." || part == "..") || skip(&node.path) {
                return None;
            }
            let name = path.rsplit('/').next().unwrap_or(path).to_string();
            Some(Wanted { id: favorite.id.clone(), name, target: Path::new("..").join(path), is_file: node.node_kind != "folder" })
        })
        .collect()
}

/// `plan 2.md` for the second `plan.md`; `Holiday drop 2` for a folder. A dotfile keeps its dot.
fn numbered(name: &str, n: usize, is_file: bool) -> String {
    if n == 1 {
        return name.to_string();
    }
    match name.rfind('.') {
        Some(dot) if is_file && dot > 0 => format!("{} {n}{}", &name[..dot], &name[dot..]),
        _ => format!("{name} {n}"),
    }
}

/// Whether a folder is ours: it holds only links and Finder's leftovers (or nothing), or one of
/// our links (`../…`), which a team folder never holds (links never sync).
fn looks_ours(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    let mut only_links = true;
    for entry in entries.flatten() {
        if entry.file_type().is_ok_and(|kind| kind.is_symlink()) {
            if std::fs::read_link(entry.path()).is_ok_and(|to| to.starts_with("..")) {
                return true;
            }
        } else if !is_never_synced_name(&entry.file_name().to_string_lossy()) {
            only_links = false;
        }
    }
    only_links
}

/// One place's Favorites folder: a drive's folder or a workspace folder.
#[derive(Debug, Default)]
pub struct FavoritesFolder {
    /// The links placed at the last check, by name: the favorite's id.
    placed: HashMap<String, String>,
}

impl FavoritesFolder {
    /// Links placed at the last check that are gone now while their item is still wanted: the
    /// person deleted them. None when the whole folder is gone (it comes back instead).
    pub fn deleted(&self, root: &Path, wanted: &[Wanted]) -> Vec<String> {
        let dir = root.join(FOLDER);
        if !dir.is_dir() {
            return Vec::new();
        }
        let ids: HashSet<&str> = wanted.iter().map(|wanted| wanted.id.as_str()).collect();
        let mut gone: Vec<String> = self
            .placed
            .iter()
            .filter(|(name, id)| ids.contains(id.as_str()) && std::fs::symlink_metadata(dir.join(name)).is_err())
            .map(|(_, id)| id.clone())
            .collect();
        gone.sort();
        gone.dedup();
        gone
    }

    /// Makes the folder hold exactly a link for each of `wanted`. Returns whether anything changed.
    /// Nothing is made when `root` isn't there, or something that isn't ours has the folder's name.
    pub fn apply(&mut self, root: &Path, wanted: &[Wanted]) -> std::io::Result<bool> {
        if wanted.is_empty() || !LINKS {
            return self.clear(root);
        }
        if !root.is_dir() {
            return Ok(false);
        }
        let dir = root.join(FOLDER);
        let mut changed = false;
        match std::fs::symlink_metadata(&dir) {
            Err(error) if error.kind() == ErrorKind::NotFound => {
                std::fs::create_dir(&dir)?;
                changed = true;
            }
            Err(error) => return Err(error),
            // A team folder or the person's own folder by that name, never ours to fill.
            Ok(meta) if !meta.is_dir() || (self.placed.is_empty() && !looks_ours(&dir)) => {
                self.placed.clear();
                return Ok(false);
            }
            Ok(_) => {}
        }
        // What is there now: our links by name, and the person's own names (any case, as on APFS).
        let mut links: HashMap<String, PathBuf> = HashMap::new();
        let mut theirs: HashSet<String> = HashSet::new();
        for entry in std::fs::read_dir(&dir)?.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type().is_ok_and(|kind| kind.is_symlink()) {
                links.insert(name, std::fs::read_link(entry.path()).unwrap_or_default());
            } else if !is_never_synced_name(&name) {
                theirs.insert(name.to_lowercase());
            }
        }
        // Each favorite's name, in favorites order.
        let mut taken: HashSet<String> = theirs.clone();
        let mut placed: HashMap<String, String> = HashMap::new();
        let mut targets: HashMap<String, PathBuf> = HashMap::new();
        for want in wanted {
            let name = (1..)
                .map(|n| numbered(&want.name, n, want.is_file))
                .find(|name| !taken.contains(&name.to_lowercase()))
                .expect("a free name");
            taken.insert(name.to_lowercase());
            placed.insert(name.clone(), want.id.clone());
            targets.insert(name, want.target.clone());
        }
        // Links no favorite has now go; the rest point where they should.
        for (name, target) in &links {
            if targets.get(name) != Some(target) {
                std::fs::remove_file(dir.join(name))?;
                changed = true;
            }
        }
        for (name, target) in &targets {
            if links.get(name) == Some(target) {
                continue;
            }
            match symlink(target, &dir.join(name)) {
                Ok(()) => changed = true,
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
        }
        self.placed = placed;
        Ok(changed)
    }

    /// Removes our links, and the folder when nothing else is in it. Returns whether anything went.
    pub fn clear(&mut self, root: &Path) -> std::io::Result<bool> {
        let had = !self.placed.is_empty();
        self.placed.clear();
        let dir = root.join(FOLDER);
        match std::fs::symlink_metadata(&dir) {
            Ok(meta) if meta.is_dir() => {}
            _ => return Ok(false),
        }
        // Someone's folder of that name (it never held our links): not ours to empty.
        if !had && !looks_ours(&dir) {
            return Ok(false);
        }
        remove_links_in(&dir).map(|removed| removed || had)
    }
}

/// Whether this computer gets the folder: symbolic links, on macOS and Linux.
const LINKS: bool = cfg!(unix);

/// A symbolic link at `link` to `target`, relative to the link's folder.
#[cfg(unix)]
fn symlink(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(not(unix))]
fn symlink(_target: &Path, _link: &Path) -> std::io::Result<()> {
    Err(ErrorKind::Unsupported.into())
}

/// Removes the links in a Favorites folder, Finder's leftovers with them, and the folder when it
/// is empty then. A file of the person's keeps the folder. Returns whether anything went.
fn remove_links_in(dir: &Path) -> std::io::Result<bool> {
    let mut removed = false;
    for entry in std::fs::read_dir(dir)?.flatten() {
        let ours = entry.file_type().is_ok_and(|kind| kind.is_symlink())
            || (entry.file_type().is_ok_and(|kind| kind.is_file()) && is_never_synced_name(&entry.file_name().to_string_lossy()));
        if ours {
            std::fs::remove_file(entry.path())?;
            removed = true;
        }
    }
    if std::fs::remove_dir(dir).is_ok() {
        removed = true;
    }
    Ok(removed)
}

/// Removes a place's Favorites folder when the app stops keeping the place (a workspace folder
/// removed, a drive removed): only when it holds nothing but links.
pub fn remove_folder(root: &Path) {
    let dir = root.join(FOLDER);
    if dir.is_dir()
        && looks_ours(&dir)
        && let Err(error) = remove_links_in(&dir)
    {
        tracing::warn!("{}: the Favorites folder stays: {error}", dir.display());
    }
}

#[derive(Debug, Default)]
struct KeeperState {
    folder: FavoritesFolder,
    /// The links as last planned, from the last read.
    wanted: Option<Vec<Wanted>>,
    read_at: Option<Instant>,
    /// Favorites whose link the person deleted, while the unstar hasn't gone through: never
    /// linked again meanwhile.
    unstarring: HashSet<String>,
}

/// A place's favorites: read from the API, kept in its Favorites folder.
#[derive(Debug, Default)]
pub struct FavoritesKeeper {
    state: Mutex<KeeperState>,
}

impl FavoritesKeeper {
    /// One check of the folder at `root` for the person behind `token` in `workspace_id`: unstars
    /// what the person deleted, reads the favorites when due (or with `now`), and places the
    /// links. `skip` leaves out paths without a place here. Returns whether the folder changed.
    pub async fn check(&self, api: &Api, token: Option<&str>, workspace_id: &str, root: &Path, now: bool, skip: &(dyn Fn(&str) -> bool + Sync)) -> bool {
        // No folder on this computer (Windows): nothing to read or keep.
        let Some(token) = token.filter(|_| LINKS) else { return false };
        // Links the person deleted since the last check: their items are unstarred.
        let (deleted, due) = {
            let mut state = self.state.lock().unwrap();
            let wanted = state.wanted.clone().unwrap_or_default();
            let deleted = state.folder.deleted(root, &wanted);
            state.unstarring.extend(deleted.iter().cloned());
            let due = now || state.read_at.is_none_or(|at| at.elapsed() > READ_EVERY);
            (state.unstarring.iter().cloned().collect::<Vec<_>>(), due)
        };
        let mut unstarred = false;
        for id in &deleted {
            match api.unstar_node(token, workspace_id, id).await {
                Ok(()) => {
                    self.state.lock().unwrap().unstarring.remove(id);
                    unstarred = true;
                }
                Err(ApiError::Unauthorized) => return false,
                Err(error) => tracing::warn!("Favorites: unstarring {id} waits: {error}"),
            }
        }
        if due || unstarred {
            match api.favorites(token, workspace_id).await {
                Ok(favorites) => {
                    let mut state = self.state.lock().unwrap();
                    state.wanted = Some(plan(&favorites, skip));
                    state.read_at = Some(Instant::now());
                }
                Err(error) => {
                    // Kept as they are until Otterflo answers.
                    tracing::debug!("Favorites: not read: {error}");
                    self.state.lock().unwrap().read_at = Some(Instant::now());
                }
            }
        }
        let mut state = self.state.lock().unwrap();
        let Some(wanted) = state.wanted.clone() else { return false };
        let wanted: Vec<Wanted> = wanted.into_iter().filter(|want| !state.unstarring.contains(&want.id)).collect();
        match state.folder.apply(root, &wanted) {
            Ok(changed) => changed,
            Err(error) => {
                tracing::warn!("{}: Favorites: {error}", root.display());
                false
            }
        }
    }

    /// Read the favorites at the next check (the place's page opened, or the person starred
    /// something in the app).
    pub fn refresh(&self) {
        self.state.lock().unwrap().read_at = None;
    }

    /// The place is going: its links go, and the folder when nothing else is in it.
    pub fn clear(&self, root: &Path) {
        let mut state = self.state.lock().unwrap();
        state.wanted = None;
        if let Err(error) = state.folder.clear(root) {
            tracing::warn!("{}: Favorites: {error}", root.display());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::FavoriteNode;

    fn node(id: &str, path: &str, kind: &str) -> Favorite {
        Favorite { kind: "node".into(), id: id.into(), name: String::new(), node: Some(FavoriteNode { path: path.into(), node_kind: kind.into() }) }
    }

    #[cfg(unix)]
    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().flatten().map(|entry| entry.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }

    #[test]
    fn plans_links_for_files_and_folders_only() {
        let favorites = vec![
            node("a", "/Marketing/plan.md", "file"),
            Favorite { kind: "chat".into(), id: "c".into(), name: "Spring launch".into(), node: None },
            node("b", "/Sales/projects/Renewals", "folder"),
            node("c", "/Support/faq.md", "file"),
            node("d", "/Marketing/../escape.md", "file"),
        ];
        let wanted = plan(&favorites, &|path| path.starts_with("/Support"));
        assert_eq!(wanted.len(), 2);
        assert_eq!(wanted[0].target, PathBuf::from("../Marketing/plan.md"));
        assert_eq!(wanted[1].name, "Renewals");
        assert!(!wanted[1].is_file);
    }

    #[test]
    fn numbers_repeated_names_in_favorites_order() {
        assert_eq!(numbered("plan.md", 2, true), "plan 2.md");
        assert_eq!(numbered("Holiday drop", 3, false), "Holiday drop 3");
        assert_eq!(numbered(".env", 2, true), ".env 2");
        assert_eq!(numbered("v1.2", 2, false), "v1.2 2");
    }

    // Symbolic links: macOS and Linux.
    #[cfg(unix)]
    #[test]
    fn links_point_at_the_real_place_and_follow_the_favorites() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("Marketing")).unwrap();
        std::fs::create_dir_all(root.path().join("Sales")).unwrap();
        std::fs::write(root.path().join("Marketing/plan.md"), b"marketing").unwrap();
        std::fs::write(root.path().join("Sales/plan.md"), b"sales").unwrap();
        let mut folder = FavoritesFolder::default();

        // Nothing starred: no folder.
        assert!(!folder.apply(root.path(), &[]).unwrap());
        assert!(!root.path().join(FOLDER).exists());

        let wanted = plan(&[node("a", "/Marketing/plan.md", "file"), node("b", "/Sales/plan.md", "file")], &|_| false);
        assert!(folder.apply(root.path(), &wanted).unwrap());
        let dir = root.path().join(FOLDER);
        assert_eq!(names(&dir), vec!["plan 2.md", "plan.md"]);
        assert_eq!(std::fs::read_to_string(dir.join("plan.md")).unwrap(), "marketing", "the link opens the file itself");
        assert_eq!(std::fs::read_to_string(dir.join("plan 2.md")).unwrap(), "sales");
        assert!(!folder.apply(root.path(), &wanted).unwrap(), "nothing changes the second time");

        // One unstarred in the app: its link goes, the file stays.
        assert!(folder.apply(root.path(), &wanted[1..]).unwrap());
        assert_eq!(names(&dir), vec!["plan.md"]);
        assert_eq!(std::fs::read_to_string(dir.join("plan.md")).unwrap(), "sales");
        assert!(root.path().join("Marketing/plan.md").exists());

        // None left: the folder goes, Finder's leftovers with it.
        std::fs::write(dir.join(".DS_Store"), b"").unwrap();
        assert!(folder.apply(root.path(), &[]).unwrap());
        assert!(!dir.exists());
    }

    // Symbolic links: macOS and Linux.
    #[cfg(unix)]
    #[test]
    fn a_deleted_link_is_reported_once_and_the_folder_coming_back_unstars_nothing() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("Marketing")).unwrap();
        let wanted = plan(&[node("a", "/Marketing/plan.md", "file"), node("b", "/Marketing/notes.md", "file")], &|_| false);
        let mut folder = FavoritesFolder::default();
        folder.apply(root.path(), &wanted).unwrap();
        let dir = root.path().join(FOLDER);

        assert!(folder.deleted(root.path(), &wanted).is_empty());
        std::fs::remove_file(dir.join("plan.md")).unwrap();
        assert_eq!(folder.deleted(root.path(), &wanted), vec!["a".to_string()]);
        // Unstarred elsewhere meanwhile: nothing to unstar.
        assert!(folder.deleted(root.path(), &wanted[1..]).is_empty());

        // The whole folder in the Trash: nothing is unstarred, and it comes back.
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(folder.deleted(root.path(), &wanted).is_empty());
        assert!(folder.apply(root.path(), &wanted).unwrap());
        assert_eq!(names(&dir), vec!["notes.md", "plan.md"]);
    }

    // Symbolic links: macOS and Linux.
    #[cfg(unix)]
    #[test]
    fn never_touches_what_isnt_ours() {
        let root = tempfile::tempdir().unwrap();
        let wanted = plan(&[node("a", "/Marketing/plan.md", "file")], &|_| false);

        // A team folder named Favorites, with files in it: left alone.
        let dir = root.path().join(FOLDER);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("brief.md"), b"team").unwrap();
        let mut folder = FavoritesFolder::default();
        assert!(!folder.apply(root.path(), &wanted).unwrap());
        assert_eq!(names(&dir), vec!["brief.md"]);
        assert!(!folder.clear(root.path()).unwrap());
        assert!(dir.join("brief.md").exists());
        remove_folder(root.path());
        assert!(dir.join("brief.md").exists());

        // Ours, with a file the person dropped in: the link takes another name, and the file
        // keeps the folder when nothing is starred. After a restart too: the folder is known by
        // our links in it.
        std::fs::remove_dir_all(&dir).unwrap();
        let both = plan(&[node("a", "/Marketing/plan.md", "file"), node("b", "/Marketing/notes.md", "file")], &|_| false);
        let mut folder = FavoritesFolder::default();
        folder.apply(root.path(), &both).unwrap();
        std::fs::remove_file(dir.join("plan.md")).unwrap();
        std::fs::write(dir.join("PLAN.md"), b"theirs").unwrap();
        let mut fresh = FavoritesFolder::default();
        fresh.apply(root.path(), &both).unwrap();
        assert_eq!(names(&dir), vec!["PLAN.md", "notes.md", "plan 2.md"]);
        fresh.clear(root.path()).unwrap();
        assert_eq!(names(&dir), vec!["PLAN.md"]);
    }
}
