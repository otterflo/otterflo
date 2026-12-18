//! The app's log: tracing's lines on the console, as before, and in a file, so an app started from
//! Finder keeps one too (`platform::log_dir`: `~/Library/Logs/Otterflo` on a Mac). `otterflo.log`
//! grows to 2 MB, then becomes `otterflo.1.log` (that one `otterflo.2.log`, and so on): four files
//! at most. Each line is scrubbed before it reaches the file: an address's password or token, a
//! bearer token, a token in a query or a field, and anything shaped like an Otterflo or GitHub
//! token. The Mac's Help menu has Show Log, which shows the file in Finder.

use std::borrow::Cow;
use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use tracing_subscriber::EnvFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

/// The log file's name. The older ones are `otterflo.1.log`, `otterflo.2.log` and `otterflo.3.log`.
pub const FILE_NAME: &str = "otterflo.log";
/// How big a file grows before the next one starts.
pub const MAX_BYTES: u64 = 2 * 1024 * 1024;
/// How many files are kept, the current one included.
pub const KEEP: usize = 4;
/// Help › Show Log, in the Mac's menu bar.
pub const MENU_SHOW: &str = "show-log";

/// What stands in for a secret.
const HIDDEN: &str = "[hidden]";

static PATH: OnceLock<PathBuf> = OnceLock::new();

/// The log file, once logging started with one.
pub fn path() -> Option<&'static Path> {
    PATH.get().map(PathBuf::as_path)
}

/// Starts the app's logging: the console and, when its folder can be made, the file. `OTTERFLO_LOG`
/// filters both (`info` without it).
pub fn init(home: Option<&Path>) {
    let filter = EnvFilter::try_from_env("OTTERFLO_LOG").unwrap_or_else(|_| "info".into());
    let file = home.map(|home| crate::platform::log_dir(home, crate::config::BUNDLE_ID)).and_then(|dir| match RollingFile::new(&dir, MAX_BYTES, KEEP) {
        Ok(file) => Some(Arc::new(file)),
        Err(error) => {
            eprintln!("the log stays on the console: {} can't be written: {error}", dir.display());
            None
        }
    });
    if let Some(file) = &file {
        let _ = PATH.set(file.current());
    }
    let _ = subscriber(filter, file).try_init();
}

/// The console's lines and, with a file, the same lines there, without colors and scrubbed.
pub fn subscriber(filter: EnvFilter, file: Option<Arc<RollingFile>>) -> impl tracing::Subscriber + Send + Sync {
    let to_file = file.map(|file| tracing_subscriber::fmt::layer().with_ansi(false).with_writer(file));
    tracing_subscriber::registry().with(filter).with(tracing_subscriber::fmt::layer()).with(to_file)
}

/// A log file that rotates by size: the current file, then numbered older ones.
pub struct RollingFile {
    dir: PathBuf,
    max_bytes: u64,
    keep: usize,
    open: Mutex<Option<(File, u64)>>,
}

impl RollingFile {
    /// The log in `dir` (made when missing), opened now so a folder that can't take it says so at start.
    pub fn new(dir: &Path, max_bytes: u64, keep: usize) -> io::Result<Self> {
        std::fs::create_dir_all(dir)?;
        let file = Self { dir: dir.to_path_buf(), max_bytes, keep: keep.max(2), open: Mutex::new(None) };
        let opened = file.open_current()?;
        *file.open.lock().unwrap() = Some(opened);
        Ok(file)
    }

    /// `otterflo.log`.
    pub fn current(&self) -> PathBuf {
        self.numbered(0)
    }

    fn numbered(&self, n: usize) -> PathBuf {
        if n == 0 { self.dir.join(FILE_NAME) } else { self.dir.join(format!("otterflo.{n}.log")) }
    }

    fn open_current(&self) -> io::Result<(File, u64)> {
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(self.current())?;
        let size = file.metadata()?.len();
        Ok((file, size))
    }

    /// The oldest file goes, each other moves up one, and a new one starts.
    fn rotate(&self) -> io::Result<(File, u64)> {
        let _ = std::fs::remove_file(self.numbered(self.keep - 1));
        for n in (0..self.keep - 1).rev() {
            let _ = std::fs::rename(self.numbered(n), self.numbered(n + 1));
        }
        self.open_current()
    }

    fn append(&self, line: &[u8]) -> io::Result<()> {
        let mut open = self.open.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let full = open.as_ref().is_some_and(|(_, size)| *size > 0 && size + line.len() as u64 > self.max_bytes);
        if full {
            // Closed first, so the move works wherever an open file can't be renamed.
            *open = None;
            *open = Some(self.rotate()?);
        } else if open.is_none() {
            *open = Some(self.open_current()?);
        }
        let Some((file, size)) = open.as_mut() else { return Ok(()) };
        file.write_all(line)?;
        *size += line.len() as u64;
        Ok(())
    }
}

/// Each write is one formatted line (tracing's fmt layer writes a whole event at once).
impl Write for &RollingFile {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let text = String::from_utf8_lossy(buf);
        self.append(scrub(&text).as_bytes())?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// A log line without secrets: no password or token in an address (`https://user:secret@host`),
/// no bearer token, no value of a field or query parameter named like a secret (`token=…`), and
/// nothing shaped like an Otterflo token (`ofk_…`, `ofd_…`) or a GitHub token (`ghp_…`).
pub fn scrub(line: &str) -> String {
    let line = crate::folders::git::redact(line);
    let line = hide_bearer(&line);
    let line = hide_fields(&line);
    hide_token_words(&line).into_owned()
}

/// Where a value ends: whitespace, a separator, or its closing quote.
fn value_end(rest: &str) -> (usize, usize) {
    if let Some(quoted) = rest.strip_prefix('"') {
        return (1, 1 + quoted.find('"').unwrap_or(quoted.len()));
    }
    (0, rest.find(|c: char| c.is_whitespace() || matches!(c, '&' | ',' | ';' | '"' | '\'' | ')' | ']' | '}')).unwrap_or(rest.len()))
}

fn hide_bearer(line: &str) -> String {
    let lower = line.to_ascii_lowercase();
    let mut out = String::with_capacity(line.len());
    let mut at = 0;
    while let Some(found) = lower[at..].find("bearer ") {
        let start = at + found + "bearer ".len();
        let rest = &line[start..];
        let skip = rest.len() - rest.trim_start().len();
        let (open, end) = value_end(&rest[skip..]);
        out.push_str(&line[at..start + skip + open]);
        if end > open {
            out.push_str(HIDDEN);
        }
        at = start + skip + end;
    }
    out.push_str(&line[at..]);
    out
}

/// Field and query names whose values are secrets.
const SECRET_NAMES: [&str; 11] =
    ["token", "access_token", "refresh_token", "id_token", "password", "passwd", "secret", "client_secret", "api_key", "apikey", "authorization"];

fn hide_fields(line: &str) -> String {
    let lower = line.to_ascii_lowercase();
    let mut out = String::with_capacity(line.len());
    let mut at = 0;
    let mut from = 0;
    while let Some(eq) = lower[from..].find('=').map(|found| from + found) {
        from = eq + 1;
        let name_start = lower[..eq].rfind(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-')).map_or(0, |i| i + 1);
        if name_start < at || !SECRET_NAMES.contains(&&lower[name_start..eq]) {
            continue;
        }
        let rest = &line[eq + 1..];
        let (open, end) = value_end(rest);
        out.push_str(&line[at..eq + 1 + open]);
        if end > open {
            out.push_str(HIDDEN);
        }
        at = eq + 1 + end;
        from = at;
    }
    out.push_str(&line[at..]);
    out
}

/// Words shaped like a token: an Otterflo prefix (`of` and up to four letters, then `_`) or a
/// GitHub one, then at least 12 more characters.
fn hide_token_words(line: &str) -> Cow<'_, str> {
    let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    let token_rest = |word: &str| -> Option<usize> {
        let prefix = if let Some(rest) = word.strip_prefix("github_pat_") {
            word.len() - rest.len()
        } else if word.len() > 4 && ["ghp_", "gho_", "ghu_", "ghs_", "ghr_"].iter().any(|p| word.starts_with(p)) {
            4
        } else {
            // Otterflo's: random letters and digits after the prefix (a word without a digit is just a word).
            let after = word.strip_prefix("of")?;
            let letters = after.find('_')?;
            if !(1..=4).contains(&letters)
                || !after[..letters].chars().all(|c| c.is_ascii_lowercase())
                || !after[letters + 1..].contains(|c: char| c.is_ascii_digit())
            {
                return None;
            }
            2 + letters + 1
        };
        (word.len() - prefix >= 12).then_some(prefix)
    };
    let mut out = String::new();
    let mut at = 0;
    let mut changed = false;
    let mut chars = line.char_indices().peekable();
    while let Some((start, c)) = chars.next() {
        if !is_word(c) {
            continue;
        }
        let mut end = start + c.len_utf8();
        while let Some(&(i, next)) = chars.peek() {
            if !is_word(next) {
                break;
            }
            end = i + next.len_utf8();
            chars.next();
        }
        if let Some(prefix) = token_rest(&line[start..end]) {
            out.push_str(&line[at..start + prefix]);
            out.push_str(HIDDEN);
            at = end;
            changed = true;
        }
    }
    if !changed {
        return Cow::Borrowed(line);
    }
    out.push_str(&line[at..]);
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrubs_secrets_and_keeps_the_rest() {
        let line = "push to https://alex:hunter2@github.com/acme/web.git failed; Authorization: Bearer ofd_0123456789abcdef, \
                    url=https://api.acme.example/v1?token=s3cr3t-value&page=2 password=\"correct horse\" key ofk_live0123456789xyz \
                    and ghp_0123456789abcdefghij0123 in acme/web mount=m1 code=git_failed off_reason=server offset_value_for_the_layout";
        let clean = scrub(line);
        // The failure messages never print a planted value.
        for (n, planted) in ["hunter2", "ofd_0123456789abcdef", "s3cr3t-value", "correct horse", "ofk_live0123456789xyz", "ghp_0123456789abcdefghij0123"].iter().enumerate() {
            assert!(!clean.contains(planted), "planted value {n} reached the scrubbed line");
        }
        for kept in [
            "https://github.com/acme/web.git",
            "Bearer [hidden]",
            "token=[hidden]&page=2",
            "password=\"[hidden]\"",
            "ofk_[hidden]",
            "mount=m1",
            "code=git_failed",
            "off_reason=server",
            "offset_value_for_the_layout",
            "in acme/web",
        ] {
            assert!(clean.contains(kept), "{kept} missing from the scrubbed line");
        }
        assert_eq!(scrub("nothing to hide in acme/web: fatal: early EOF"), "nothing to hide in acme/web: fatal: early EOF");
    }

    #[test]
    fn the_file_rotates_by_size_and_keeps_a_few() {
        let dir = tempfile::tempdir().unwrap();
        let file = RollingFile::new(&dir.path().join("Logs/Otterflo"), 200, 3).unwrap();
        for n in 0..40 {
            (&file).write_all(format!("line {n:02} of the log, 30 bytes\n").as_bytes()).unwrap();
        }
        let logs = dir.path().join("Logs/Otterflo");
        let mut names: Vec<String> = std::fs::read_dir(&logs).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, ["otterflo.1.log", "otterflo.2.log", "otterflo.log"]);
        for name in &names {
            assert!(std::fs::metadata(logs.join(name)).unwrap().len() <= 200, "{name}");
        }
        assert!(std::fs::read_to_string(logs.join("otterflo.log")).unwrap().ends_with("line 39 of the log, 30 bytes\n"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(logs.join("otterflo.log")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // A new start appends to the current file.
        drop(file);
        let again = RollingFile::new(&logs, 200, 3).unwrap();
        (&again).write_all(b"started again\n").unwrap();
        assert!(std::fs::read_to_string(logs.join("otterflo.log")).unwrap().contains("line 39 of the log, 30 bytes\nstarted again\n"));
    }

    /// A clone that fails is in the file at warn with whose repo it is and git's line, and nothing
    /// secret logged anywhere reaches the file.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_failed_clone_is_in_the_log_file_without_secrets() {
        use crate::api::RepoMount;
        use crate::folders::repos::{Layout, RepoSet};

        let dir = tempfile::tempdir().unwrap();
        let Some(git) = crate::folders::git::tests_support::local_github(dir.path()) else { return };
        let file = Arc::new(RollingFile::new(&dir.path().join("Logs"), MAX_BYTES, KEEP).unwrap());
        let _logging = tracing::subscriber::set_default(subscriber(EnvFilter::new("info"), Some(file.clone())));

        let layout = Layout { root: dir.path().join("repos/Acme"), clones: dir.path().join("repos/.clones"), home: dir.path().to_path_buf() };
        let mount =
            RepoMount { id: "m7".into(), path: "/Product/web".into(), repo: "acme/web".into(), default_branch: "main".into(), status: "connected".into() };
        let set = RepoSet::new("drive", "u1.w1", [mount]);
        set.keep(&git, &layout, false, &[], &|| false, &|| {}).await;
        tracing::warn!(token = "s3cr3t-value", "pushing to https://alex:hunter2@github.com/acme/web.git with Bearer ofd_0123456789abcdef");

        let text = std::fs::read_to_string(file.current()).unwrap();
        let line = text.lines().find(|line| line.contains("repo clone failed")).expect("a clone line in the log file");
        for part in ["WARN", "place=drive", "id=u1.w1", "mount=m7", "repo=acme/web", "failures=1", "retry_in_secs=60", "ssh: ", "https: "] {
            assert!(line.contains(part), "{part} missing from the clone line");
        }
        assert!(line.contains("fatal:") || line.contains("error:"), "git's own line in the clone line");
        assert!(!text.contains('\u{1b}'), "no colors in the file");
        for (n, planted) in ["hunter2", "s3cr3t-value", "ofd_0123456789abcdef"].iter().enumerate() {
            assert!(!text.contains(planted), "planted value {n} reached the log file");
        }
        assert!(text.contains("https://github.com/acme/web.git"));
    }
}
