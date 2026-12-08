//! `~/Otterflo/<Workspace>`: a symbolic link to each drive's folder in `~/Library/CloudStorage`,
//! the way Dropbox works, and the path the app shows and opens (contracts/desktop.md, "Drives").

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

/// Where `name`'s link goes: `~/Otterflo/<name>`, or `<name> 2`, `<name> 3`… when another drive or
/// a file of the person's own already has that name. `ours` is the link this drive had, if any.
pub fn choose(folder: &Path, name: &str, target: &Path, ours: Option<&Path>, taken: &[PathBuf]) -> PathBuf {
    let mut n = 1;
    loop {
        let candidate = if n == 1 { folder.join(name) } else { folder.join(format!("{name} {n}")) };
        let free = !taken.contains(&candidate)
            && (Some(candidate.as_path()) == ours || points_to(&candidate, target) || fs::symlink_metadata(&candidate).is_err());
        if free {
            return candidate;
        }
        n += 1;
    }
}

/// Makes `link` point to `target`, replacing a link that is there (never a real file or folder),
/// and removes `old` when the drive's link moved.
pub fn place(link: &Path, target: &Path, old: Option<&Path>) -> std::io::Result<()> {
    if let Some(old) = old
        && old != link
    {
        remove(old)?;
    }
    if points_to(link, target) {
        return Ok(());
    }
    if let Some(parent) = link.parent() {
        fs::create_dir_all(parent)?;
    }
    match fs::symlink_metadata(link) {
        Ok(meta) if meta.file_type().is_symlink() => fs::remove_file(link)?,
        Ok(_) => return Err(std::io::Error::new(ErrorKind::AlreadyExists, format!("{} is taken", link.display()))),
        Err(_) => {}
    }
    crate::platform::link_folder(target, link)
}

/// Removes a drive's link, if it is still a link. A real file or folder by that name stays.
pub fn remove(link: &Path) -> std::io::Result<()> {
    match fs::symlink_metadata(link) {
        Ok(meta) if meta.file_type().is_symlink() => fs::remove_file(link),
        _ => Ok(()),
    }
}

/// Whether `link` is a symbolic link to `target`.
pub fn points_to(link: &Path, target: &Path) -> bool {
    fs::read_link(link).is_ok_and(|to| to == target)
}

/// A path under a drive's link, as the same path under its CloudStorage folder (and back).
pub fn translate(path: &Path, from: &Path, to: &Path) -> Option<PathBuf> {
    path.strip_prefix(from).ok().map(|rest| if rest.as_os_str().is_empty() { to.to_path_buf() } else { to.join(rest) })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn links_point_into_cloud_storage_and_move_on_rename() {
        let home = tempfile::tempdir().unwrap();
        let cloud = home.path().join("Library/CloudStorage/Otterflo-Acme Software");
        fs::create_dir_all(&cloud).unwrap();
        let folder = home.path().join("Otterflo");

        let link = choose(&folder, "Acme Software", &cloud, None, &[]);
        assert_eq!(link, folder.join("Acme Software"));
        place(&link, &cloud, None).unwrap();
        assert!(points_to(&link, &cloud));
        place(&link, &cloud, None).unwrap();

        let renamed = choose(&folder, "Acme", &cloud, Some(&link), &[]);
        place(&renamed, &cloud, Some(&link)).unwrap();
        assert!(points_to(&renamed, &cloud));
        assert!(fs::symlink_metadata(&link).is_err(), "the old link is gone");

        remove(&renamed).unwrap();
        assert!(fs::symlink_metadata(&renamed).is_err());
        assert!(cloud.exists(), "only the link goes");
    }

    #[cfg(unix)]
    #[test]
    fn never_replaces_the_persons_own_files() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join("Otterflo");
        let cloud = home.path().join("cloud");
        fs::create_dir_all(folder.join("Sandbox")).unwrap();
        let other = home.path().join("other");
        fs::create_dir_all(&other).unwrap();
        std::os::unix::fs::symlink(&other, folder.join("Sandbox 2")).unwrap();

        // A folder of theirs and another drive's link are both taken.
        let link = choose(&folder, "Sandbox", &cloud, None, &[folder.join("Sandbox 2")]);
        assert_eq!(link, folder.join("Sandbox 3"));
        assert!(place(&folder.join("Sandbox"), &cloud, None).is_err());
        remove(&folder.join("Sandbox")).unwrap();
        assert!(folder.join("Sandbox").is_dir(), "remove leaves real folders alone");
    }

    #[test]
    fn translates_paths_between_the_link_and_the_folder() {
        let link = Path::new("/Users/alex/Otterflo/Acme Software");
        let cloud = Path::new("/Users/alex/Library/CloudStorage/Otterflo-AcmeSoftware");
        assert_eq!(translate(&link.join("Marketing/plan.md"), link, cloud), Some(cloud.join("Marketing/plan.md")));
        assert_eq!(translate(link, link, cloud), Some(cloud.to_path_buf()));
        assert_eq!(translate(Path::new("/tmp/x"), link, cloud), None);
    }
}
