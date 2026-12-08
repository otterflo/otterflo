//! The `BROWSER` helper `agy` gets, and Google's sign-in links. `agy` is a Python program: its
//! `webbrowser` runs `BROWSER` with the link instead of opening a browser itself. The helper only
//! writes the link to its standard error, which is `agy`'s, where the app reads it, and exits 0.
//! So `agy` never opens a browser on its own: during the person's sign-in the app opens the link
//! in their browser; during a run, a sign-in link means the profile isn't signed in, and the run
//! ends saying so (a run never starts a sign-in).
//!
//! Python splits `BROWSER` on `:` and on spaces, so the helper's path has neither: it lives in
//! the app's own temporary folder (`$TMPDIR/otterflo-agy`, the person's own, 0700), with each
//! `agy` process's temporary folder beside it (`agy` unpacks about 1 GB there on every start).

use std::path::{Path, PathBuf};

/// The user id a file belongs to (macOS, Linux); none on Windows, where Antigravity doesn't run.
fn owner(meta: &std::fs::Metadata) -> Option<u32> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(meta.uid())
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        None
    }
}

/// What the helper writes before the link.
pub const MARKER: &str = "__OTTERFLO_AGY_SIGN_IN__";
/// How older `agy` builds print the link on their standard output instead.
pub const STDOUT_PREFIX: &str = "Open the following link to authenticate the ACP server: ";

const SCRIPT: &str = "#!/bin/sh\n# Otterflo: hands Google's sign-in link to the Otterflo app instead of opening a browser.\nprintf '%s%s\\n' '__OTTERFLO_AGY_SIGN_IN__' \"$1\" >&2\nexit 0\n";

/// The app's temporary folder for `agy`: the helper and each process's own folder.
pub fn base_dir() -> PathBuf {
    let temp = std::env::temp_dir();
    let usable = |path: &Path| path.is_absolute() && !path.display().to_string().contains([' ', ':', '\t', '\n', '%']);
    if usable(&temp) {
        return temp.join("otterflo-agy");
    }
    let uid = std::fs::metadata(&temp).ok().and_then(|meta| owner(&meta)).unwrap_or(0);
    PathBuf::from(format!("/tmp/otterflo-agy-{uid}"))
}

/// Makes `dir` the person's own and private (0700), refusing a link or someone else's folder.
fn private_dir(dir: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(dir) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => {
            return Err(std::io::Error::other(format!("{} isn't a folder of the app's own.", dir.display())));
        }
        Ok(_) => {}
        Err(_) => std::fs::create_dir_all(dir)?,
    }
    let meta = std::fs::metadata(dir)?;
    let mine = std::fs::metadata(std::env::temp_dir()).ok().and_then(|temp| owner(&temp)).or(owner(&meta));
    if owner(&meta) != mine {
        return Err(std::io::Error::other(format!("{} belongs to another user.", dir.display())));
    }
    crate::platform::set_mode(dir, 0o700)
}

/// Writes the helper in `base` (each time, so it is always this app's), and returns its path.
pub fn helper(base: &Path) -> std::io::Result<PathBuf> {
    private_dir(base)?;
    let path = base.join("browser");
    if std::fs::read_to_string(&path).ok().as_deref() != Some(SCRIPT) {
        let staged = base.join(format!("browser.{}", std::process::id()));
        std::fs::write(&staged, SCRIPT)?;
        crate::platform::set_mode(&staged, 0o700)?;
        std::fs::rename(&staged, &path)?;
    }
    Ok(path)
}

/// A temporary folder of one `agy` process's own, in `base`: removed when the process ends.
pub fn run_dir(base: &Path) -> std::io::Result<PathBuf> {
    private_dir(base)?;
    let dir = base.join(format!("run-{}", crate::mac_runs::run::uuid()));
    std::fs::create_dir(&dir)?;
    crate::platform::set_mode(&dir, 0o700)?;
    Ok(dir)
}

/// Removes what processes left in `base` (a crash, a KILL): no `agy` runs when the app starts.
pub fn sweep(base: &Path) {
    let Ok(entries) = std::fs::read_dir(base) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with("run-") && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Google's sign-in link in a line `agy` wrote: the helper's, the older stdout one, or a bare
/// link. Only `https://accounts.google.com/o/oauth2/…`, at most 16,384 characters.
pub fn sign_in_url(line: &str) -> Option<String> {
    let line = line.trim();
    let candidate = line.strip_prefix(MARKER).or_else(|| line.strip_prefix(STDOUT_PREFIX)).unwrap_or(line).trim().trim_matches('"');
    google_url(candidate).then(|| candidate.to_string())
}

/// Whether a link is Google's sign-in page.
pub fn google_url(text: &str) -> bool {
    text.len() <= 16_384
        && url::Url::parse(text).is_ok_and(|url| url.scheme() == "https" && url.host_str() == Some("accounts.google.com") && url.path().starts_with("/o/oauth2/"))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    #[test]
    fn writes_a_private_helper_that_hands_the_link_back_on_standard_error() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("otterflo-agy");
        let helper = helper(&base).unwrap();
        assert_eq!(std::fs::metadata(&base).unwrap().permissions().mode() & 0o777, 0o700);
        let out = std::process::Command::new(&helper).arg("https://accounts.google.com/o/oauth2/auth?state=s").output().unwrap();
        assert!(out.status.success());
        assert!(out.stdout.is_empty());
        let said = String::from_utf8(out.stderr).unwrap();
        assert_eq!(sign_in_url(&said).as_deref(), Some("https://accounts.google.com/o/oauth2/auth?state=s"));
        // Written again unchanged, and run folders come and go.
        assert_eq!(super::helper(&base).unwrap(), helper);
        let run = run_dir(&base).unwrap();
        assert!(run.file_name().unwrap().to_string_lossy().starts_with("run-"));
        sweep(&base);
        assert!(!run.exists() && helper.exists());
    }

    #[test]
    fn has_no_colon_or_space_in_its_path() {
        let base = base_dir().display().to_string();
        assert!(!base.contains([' ', ':']), "{base}");
    }

    #[test]
    fn accepts_only_googles_sign_in_page() {
        let link = "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=x";
        assert_eq!(sign_in_url(&format!("{STDOUT_PREFIX}{link}")).as_deref(), Some(link));
        assert_eq!(sign_in_url(link).as_deref(), Some(link));
        assert_eq!(sign_in_url("https://accounts.google.com.evil.example/o/oauth2/auth"), None);
        assert_eq!(sign_in_url("http://accounts.google.com/o/oauth2/auth"), None);
        assert_eq!(sign_in_url("{\"jsonrpc\":\"2.0\"}"), None);
    }
}
