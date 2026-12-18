//! The person's own git, for a workspace folder's repo folders (contracts/desktop.md, "Repo
//! folders"). For repo folders the app runs only `git ls-remote`, `clone`, `status`, `fetch` and
//! `pull --ff-only`; a run on this Mac also makes and removes worktrees, commits a task's leftovers
//! and pushes the conversation's own branch from its worktree (`mac_runs::repos`). Never with a
//! terminal or input and with `GIT_TERMINAL_PROMPT=0`, so git never asks: it uses the person's SSH
//! keys, ssh-agent or credential helper as their terminal would. The app never reads, stores,
//! passes or configures credentials.
//!
//! Whatever a repo's own config or files say, the app's git runs none of it (`HELD`): no file
//! system monitor, no hooks, no `ext::` address. Whoever can write a repo's files can write those,
//! an agent in a run's worktree among them. In a run's worktree, git works on the worktree's own
//! folder in its clone (`Git::at`), never on what the worktree's `.git` file says.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncReadExt;

/// How long a quick question to a remote may take (`ls-remote`, `fetch`).
pub const REMOTE_TIMEOUT: Duration = Duration::from_secs(60);
/// How long a local command may take (`status`).
pub const LOCAL_TIMEOUT: Duration = Duration::from_secs(30);
/// How long a clone may take before it is given up.
const CLONE_TIMEOUT: Duration = Duration::from_secs(60 * 60);

/// git's options for every command the app runs, above any config file: `core.fsmonitor` names a
/// command git runs as it reads the files, hooks are programs git runs (from `core.hooksPath`,
/// which may be a folder in the checkout), and an `ext::` address runs a command to reach the
/// remote. A push still uses the person's own SSH keys or credential helper.
pub const HELD: [&str; 6] = ["-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", "-c", "core.hooksPath=/dev/null"];

/// What `git status` says about a checkout.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Status {
    /// The branch, or the short commit when detached.
    pub branch: Option<String>,
    /// Files changed here: staged, unstaged, unmerged or new.
    pub changed: u32,
    /// Commits here not on the upstream branch.
    pub ahead: u32,
    /// Commits on the upstream branch not here (as of the last fetch).
    pub behind: u32,
}

#[derive(Debug, Clone)]
pub struct Git {
    program: PathBuf,
    path_var: String,
    /// Tests only: a global git config of their own (`GIT_CONFIG_GLOBAL`).
    global_config: Option<PathBuf>,
    /// A worktree's own folder in its clone (`--git-dir`) and the worktree (`--work-tree`), for
    /// git held to that worktree (`at`).
    pinned: Option<(PathBuf, PathBuf)>,
}

/// Where git's installers put it: Homebrew's and the system's on a Mac; Git for Windows' (for
/// everyone, or for this user only) on Windows; `/usr/bin` on Linux.
fn usual_places() -> Vec<PathBuf> {
    match crate::platform::OS {
        crate::platform::Os::Macos => ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"].map(PathBuf::from).to_vec(),
        crate::platform::Os::Linux => ["/usr/bin/git", "/usr/local/bin/git"].map(PathBuf::from).to_vec(),
        crate::platform::Os::Windows => {
            let mut places = Vec::new();
            for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
                if let Some(dir) = std::env::var_os(var).map(PathBuf::from).filter(|dir| dir.is_absolute()) {
                    places.push(dir.join("Git").join("cmd").join("git.exe"));
                }
            }
            if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).filter(|dir| dir.is_absolute()) {
                places.push(local.join("Programs").join("Git").join("cmd").join("git.exe"));
            }
            places
        }
    }
}

/// What the person sees when no git is found.
pub fn missing_message() -> &'static str {
    match crate::platform::OS {
        crate::platform::Os::Windows => "Git isn't installed. Install Git for Windows from git-scm.com, then try again.",
        crate::platform::Os::Linux => "Git isn't installed. Install it with your package manager (sudo apt install git, or sudo dnf install git), then try again.",
        crate::platform::Os::Macos => "Git isn't installed. Install the Xcode command line tools (xcode-select --install), then try again.",
    }
}

impl Git {
    pub fn new(program: PathBuf, path_var: String) -> Self {
        Self { program, path_var, global_config: None, pinned: None }
    }

    /// This git, held to one worktree: `git_dir` is its own folder in the clone
    /// (`<clone>/.git/worktrees/<id>`), `work_tree` the worktree. The worktree's `.git` file, which
    /// whatever writes the worktree's files can change, isn't read.
    pub fn at(&self, git_dir: &Path, work_tree: &Path) -> Self {
        Self { pinned: Some((git_dir.to_path_buf(), work_tree.to_path_buf())), ..Clone::clone(self) }
    }

    /// Tests: git with its own global config, such as `url.<base>.insteadOf` for a local GitHub.
    #[doc(hidden)]
    pub fn with_global_config(mut self, path: &Path) -> Self {
        self.global_config = Some(path.to_path_buf());
        self
    }

    /// `git` on the login shell's `PATH`, as the person's terminal finds it; on Windows, Git for
    /// Windows where its installer puts it too, so a `PATH` without it still finds it.
    pub fn find(path_var: &str) -> Option<Self> {
        let program = crate::platform::find_program(Some(path_var), "git", &usual_places(), is_executable)?;
        // Without the command line tools, /usr/bin/git only offers to install them.
        if cfg!(target_os = "macos") && program == Path::new("/usr/bin/git") && !Path::new("/Library/Developer/CommandLineTools/usr/bin/git").exists() {
            let xcode = crate::platform::std_command("/usr/bin/xcode-select").arg("-p").output();
            if !xcode.is_ok_and(|output| output.status.success()) {
                return None;
            }
        }
        Some(Self::new(program, path_var.to_string()))
    }

    fn command(&self, dir: &Path) -> tokio::process::Command {
        let mut command = crate::platform::command(&self.program);
        command.args(HELD);
        if let Some((git_dir, work_tree)) = &self.pinned {
            let option = |name: &str, path: &Path| {
                let mut option = OsString::from(name);
                option.push(path);
                option
            };
            command.arg(option("--git-dir=", git_dir)).arg(option("--work-tree=", work_tree));
        }
        command
            .current_dir(dir)
            .env("PATH", &self.path_var)
            .env("GIT_TERMINAL_PROMPT", "0")
            // Messages in English, so progress and status read the same everywhere.
            .env("LC_ALL", "C")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(config) = &self.global_config {
            command.env("GIT_CONFIG_GLOBAL", config);
        }
        command
    }

    /// git in `dir`, set up as every command here is, for callers that read its exit code.
    pub fn command_in(&self, dir: &Path) -> tokio::process::Command {
        self.command(dir)
    }

    /// `git <args>` in `dir`: its output, or git's last line when it fails.
    pub async fn run(&self, dir: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
        let output = tokio::time::timeout(timeout, self.command(dir).args(args).output())
            .await
            .map_err(|_| "git took too long.".to_string())?
            .map_err(|error| format!("git couldn't start: {error}"))?;
        if output.status.success() {
            return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
        }
        Err(last_line(&String::from_utf8_lossy(&output.stderr)))
    }

    /// Whether the person's git can reach `url` (`git ls-remote <url> HEAD`).
    pub async fn reachable(&self, dir: &Path, url: &str) -> bool {
        self.reach(dir, url).await.is_ok()
    }

    /// `git ls-remote <url> HEAD`: nothing when the person's git can reach `url`, else git's last line.
    pub async fn reach(&self, dir: &Path, url: &str) -> Result<(), String> {
        self.run(dir, &["ls-remote", "--quiet", url, "HEAD"], REMOTE_TIMEOUT).await.map(|_| ())
    }

    /// `git clone --progress <url> <dest>`, reporting progress from 0 to 1.
    pub async fn clone(&self, dir: &Path, url: &str, dest: &Path, progress: impl Fn(f32)) -> Result<(), String> {
        let dest = dest.to_str().ok_or("The folder's path isn't UTF-8.")?;
        let mut child = self.command(dir).args(["clone", "--progress", "--", url, dest]).spawn().map_err(|error| format!("git couldn't start: {error}"))?;
        let mut stderr = child.stderr.take().ok_or("git has no error output.")?;
        let work = async {
            let mut text = String::new();
            let mut buffer = [0u8; 4096];
            let mut line = Vec::new();
            loop {
                let read = stderr.read(&mut buffer).await.unwrap_or(0);
                if read == 0 {
                    break;
                }
                for byte in &buffer[..read] {
                    if *byte == b'\r' || *byte == b'\n' {
                        let current = String::from_utf8_lossy(&line).into_owned();
                        if let Some(done) = parse_progress(&current) {
                            progress(done);
                        } else if !current.trim().is_empty() {
                            text.push_str(&current);
                            text.push('\n');
                        }
                        line.clear();
                    } else {
                        line.push(*byte);
                    }
                }
            }
            let status = child.wait().await.map_err(|error| error.to_string())?;
            if status.success() { Ok(()) } else { Err(last_line(&text)) }
        };
        tokio::time::timeout(CLONE_TIMEOUT, work).await.map_err(|_| "The clone took over an hour, so it stopped.".to_string())?
    }

    /// `git status --porcelain=v2 --branch`.
    pub async fn status(&self, checkout: &Path) -> Result<Status, String> {
        self.run(checkout, &["status", "--porcelain=v2", "--branch"], LOCAL_TIMEOUT).await.map(|text| parse_status(&text))
    }

    /// `git fetch --quiet`: what is new on GitHub, for "behind".
    pub async fn fetch(&self, checkout: &Path) -> Result<(), String> {
        self.run(checkout, &["fetch", "--quiet"], REMOTE_TIMEOUT).await.map(|_| ())
    }

    /// `git pull --ff-only`. When it can't fast-forward, git's message says so.
    pub async fn pull(&self, checkout: &Path) -> Result<(), String> {
        self.run(checkout, &["pull", "--ff-only", "--quiet"], REMOTE_TIMEOUT).await.map(|_| ())
    }

    /// The checkout's `origin` address as configured (before any `insteadOf` rewrite), if any.
    pub async fn origin(&self, checkout: &Path) -> Option<String> {
        self.run(checkout, &["config", "--get", "remote.origin.url"], LOCAL_TIMEOUT).await.ok().map(|url| url.trim().to_string())
    }
}

fn is_executable(path: &Path) -> bool {
    crate::platform::is_executable(path)
}

/// The addresses to clone `owner/name` from GitHub, in the order they are tried: SSH, then HTTPS.
pub fn addresses(repo: &str) -> [String; 2] {
    [format!("git@github.com:{repo}.git"), format!("https://github.com/{repo}.git")]
}

/// Whether a remote address is `owner/name` on GitHub, over SSH or HTTPS, with or without `.git`.
pub fn same_repo(url: &str, repo: &str) -> bool {
    let url = url.trim().trim_end_matches('/');
    let url = url.strip_suffix(".git").unwrap_or(url);
    let path = if let Some(rest) = url.strip_prefix("git@github.com:") {
        rest
    } else if let Some(rest) = url.strip_prefix("ssh://git@github.com/") {
        rest
    } else if let Some(rest) = url.split_once("://").map(|(_, rest)| rest) {
        // https://github.com/owner/name, maybe with a user before the host.
        let host_and_path = rest.rsplit_once('@').map_or(rest, |(_, after)| after);
        match host_and_path.strip_prefix("github.com/") {
            Some(path) => path,
            None => return false,
        }
    } else {
        return false;
    };
    path.eq_ignore_ascii_case(repo)
}

/// Overall progress, 0 to 1, from one of `git clone --progress`'s lines: receiving objects is
/// most of it, then resolving deltas, then writing the files.
pub fn parse_progress(line: &str) -> Option<f32> {
    let line = line.trim().trim_start_matches("remote:").trim();
    let (phase, start, span) = if line.starts_with("Receiving objects:") {
        ("Receiving objects:", 0.0, 0.8)
    } else if line.starts_with("Resolving deltas:") {
        ("Resolving deltas:", 0.8, 0.1)
    } else if line.starts_with("Updating files:") {
        ("Updating files:", 0.9, 0.1)
    } else {
        return None;
    };
    let rest = line[phase.len()..].trim_start();
    let percent: f32 = rest.split('%').next()?.trim().parse().ok()?;
    Some((start + span * (percent.clamp(0.0, 100.0) / 100.0)).min(1.0))
}

/// Reads `git status --porcelain=v2 --branch`.
pub fn parse_status(text: &str) -> Status {
    let mut status = Status::default();
    let mut oid = None;
    for line in text.lines() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            if head != "(detached)" {
                status.branch = Some(head.to_string());
            }
        } else if let Some(commit) = line.strip_prefix("# branch.oid ") {
            if commit != "(initial)" {
                oid = Some(commit.chars().take(7).collect::<String>());
            }
        } else if let Some(counts) = line.strip_prefix("# branch.ab ") {
            for count in counts.split_whitespace() {
                if let Some(ahead) = count.strip_prefix('+') {
                    status.ahead = ahead.parse().unwrap_or(0);
                } else if let Some(behind) = count.strip_prefix('-') {
                    status.behind = behind.parse().unwrap_or(0);
                }
            }
        } else if ["1 ", "2 ", "u ", "? "].iter().any(|kind| line.starts_with(kind)) {
            status.changed += 1;
        }
    }
    if status.branch.is_none() {
        status.branch = oid;
    }
    status
}

/// The hint git adds after a remote it can't read, which says nothing about why.
const REMOTE_HINT: [&str; 3] =
    ["fatal: Could not read from remote repository.", "Please make sure you have the correct access rights", "and the repository exists."];

/// Git's last line worth showing (past the hint it adds after a remote it can't read: the line
/// before it says why), without any address that carries a password or token.
pub fn last_line(text: &str) -> String {
    let worth = |line: &&str| !line.is_empty() && parse_progress(line).is_none();
    let lines = || text.lines().map(str::trim).filter(worth);
    let line = lines().rfind(|line| !REMOTE_HINT.contains(line)).or_else(|| lines().next_back()).unwrap_or("git failed.");
    redact(line).chars().take(300).collect()
}

/// `https://user:secret@host/…` becomes `https://host/…`.
pub fn redact(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, after) = rest.split_at(at + 3);
        out.push_str(before);
        let end = after.find(|c: char| c.is_whitespace() || c == '\'' || c == '"').unwrap_or(after.len());
        let address = &after[..end];
        let host_start = address.find('/').unwrap_or(address.len());
        match address[..host_start].rfind('@') {
            Some(user) => out.push_str(&address[user + 1..]),
            None => out.push_str(address),
        }
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

/// Git for tests, and repos on this machine standing in for GitHub.
#[cfg(test)]
pub(crate) mod tests_support {
    use super::*;

    pub fn git_for_tests() -> Option<Git> {
        Git::find(&std::env::var("PATH").unwrap_or_default())
    }

    pub fn run(dir: &Path, args: &[&str]) {
        let output = std::process::Command::new("git")
            .args(args)
            .current_dir(dir)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_AUTHOR_NAME", "Alex Morgan")
            .env("GIT_AUTHOR_EMAIL", "alex@acme.example")
            .env("GIT_COMMITTER_NAME", "Alex Morgan")
            .env("GIT_COMMITTER_EMAIL", "alex@acme.example")
            .output()
            .unwrap();
        assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
    }

    /// A bare repo with one commit at `dir/origin.git`.
    pub fn origin(dir: &Path) -> PathBuf {
        let bare = dir.join("origin.git");
        origin_at(dir, &bare);
        bare
    }

    /// A bare repo with one commit at `bare`.
    pub fn origin_at(dir: &Path, bare: &Path) {
        let work = dir.join(format!("work-{}", bare.file_name().unwrap().to_string_lossy()));
        std::fs::create_dir_all(&work).unwrap();
        run(&work, &["init", "-q", "-b", "main"]);
        std::fs::write(work.join("README.md"), "# web\n").unwrap();
        run(&work, &["add", "-A"]);
        run(&work, &["commit", "-q", "-m", "First"]);
        std::fs::create_dir_all(bare.parent().unwrap()).unwrap();
        run(dir, &["clone", "-q", "--bare", work.to_str().unwrap(), bare.to_str().unwrap()]);
    }

    /// Git whose GitHub is `dir/github`: both of a repo's addresses (SSH and HTTPS) lead to
    /// `dir/github/<owner>/<name>.git`, so nothing reaches the network.
    pub fn local_github(dir: &Path) -> Option<Git> {
        let github = dir.join("github");
        std::fs::create_dir_all(&github).unwrap();
        let config = dir.join("gitconfig");
        // Forward slashes: a backslash in git's config is an escape (Windows' paths).
        let base = github.display().to_string().replace('\\', "/");
        std::fs::write(&config, format!("[url \"{base}/\"]\n\tinsteadOf = git@github.com:\n\tinsteadOf = https://github.com/\n")).unwrap();
        Some(git_for_tests()?.with_global_config(&config))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_clone_progress() {
        assert_eq!(parse_progress("Receiving objects:  50% (500/1000), 1.20 MiB | 2.00 MiB/s"), Some(0.4));
        assert_eq!(parse_progress("Receiving objects: 100% (1000/1000), done."), Some(0.8));
        assert_eq!(parse_progress("Resolving deltas: 100% (10/10), done."), Some(0.90000004));
        assert_eq!(parse_progress("Updating files: 100% (12/12), done."), Some(1.0));
        assert_eq!(parse_progress("remote: Counting objects: 100% (5/5), done."), None);
        assert_eq!(parse_progress("Cloning into 'x'..."), None);
    }

    #[test]
    fn reads_status() {
        let text = "# branch.oid 1f2e3d4c5b6a\n# branch.head alex/rate-limits\n# branch.upstream origin/alex/rate-limits\n# branch.ab +1 -2\n1 .M N... 100644 100644 100644 a b src/app.ts\n2 R. N... 100644 100644 100644 a b R100 new.ts\told.ts\nu UU N... 1 2 3 4 a b c conflict.ts\n? notes.md\n! ignored.log\n";
        assert_eq!(parse_status(text), Status { branch: Some("alex/rate-limits".into()), changed: 4, ahead: 1, behind: 2 });
        let detached = "# branch.oid 1f2e3d4c5b6a\n# branch.head (detached)\n";
        assert_eq!(parse_status(detached).branch.as_deref(), Some("1f2e3d4"));
        let fresh = "# branch.oid (initial)\n# branch.head main\n";
        assert_eq!(parse_status(fresh), Status { branch: Some("main".into()), ..Status::default() });
    }

    #[test]
    fn knows_a_repo_by_any_of_its_addresses() {
        for url in [
            "git@github.com:acme/web.git",
            "git@github.com:Acme/Web",
            "ssh://git@github.com/acme/web.git",
            "https://github.com/acme/web.git",
            "https://alex@github.com/acme/web/",
        ] {
            assert!(same_repo(url, "acme/web"), "{url}");
        }
        for url in ["https://gitlab.com/acme/web.git", "git@github.com:acme/website.git", "/tmp/web.git"] {
            assert!(!same_repo(url, "acme/web"), "{url}");
        }
        assert_eq!(addresses("acme/web"), ["git@github.com:acme/web.git", "https://github.com/acme/web.git"]);
    }

    #[test]
    fn never_shows_a_password() {
        assert_eq!(
            redact("fatal: unable to access 'https://alex:ghp_secret@github.com/acme/web.git/': 403"),
            "fatal: unable to access 'https://github.com/acme/web.git/': 403"
        );
        assert_eq!(last_line("Cloning into 'web'...\nfatal: repository not found\n\n"), "fatal: repository not found");
        assert_eq!(last_line(""), "git failed.");
        // Past git's hint, to the line that says why.
        let ssh = "git@github.com: Permission denied (publickey).\r\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n";
        assert_eq!(last_line(ssh), "git@github.com: Permission denied (publickey).");
        assert_eq!(last_line("fatal: Could not read from remote repository.\n"), "fatal: Could not read from remote repository.");
    }

    use super::tests_support::{git_for_tests, origin, run};

    #[tokio::test]
    async fn clones_checks_fetches_and_pulls_with_the_persons_git() {
        let Some(git) = git_for_tests() else { return };
        let dir = tempfile::tempdir().unwrap();
        let bare = origin(dir.path());
        let url = bare.to_str().unwrap();
        assert!(git.reachable(dir.path(), url).await);
        assert!(!git.reachable(dir.path(), dir.path().join("missing.git").to_str().unwrap()).await);

        let seen = std::sync::Mutex::new(Vec::new());
        let dest = dir.path().join("web");
        git.clone(dir.path(), url, &dest, |done| seen.lock().unwrap().push(done)).await.unwrap();
        assert!(dest.join("README.md").is_file());
        assert!(seen.lock().unwrap().iter().all(|done| (0.0..=1.0).contains(done)));
        assert_eq!(git.origin(&dest).await.as_deref(), Some(url));
        assert_eq!(git.status(&dest).await.unwrap(), Status { branch: Some("main".into()), ..Status::default() });

        // Someone pushes to the origin: after a fetch the checkout is behind, and pulls.
        let other = dir.path().join("other");
        run(dir.path(), &["clone", "-q", url, other.to_str().unwrap()]);
        std::fs::write(other.join("NEW.md"), "new\n").unwrap();
        run(&other, &["add", "-A"]);
        run(&other, &["commit", "-q", "-m", "Second"]);
        run(&other, &["push", "-q"]);
        git.fetch(&dest).await.unwrap();
        assert_eq!(git.status(&dest).await.unwrap().behind, 1);
        git.pull(&dest).await.unwrap();
        assert!(dest.join("NEW.md").is_file());

        // Changes here count, and a failed clone says why without hanging.
        std::fs::write(dest.join("README.md"), "# changed\n").unwrap();
        std::fs::write(dest.join("draft.md"), "new\n").unwrap();
        assert_eq!(git.status(&dest).await.unwrap().changed, 2);
        let failed = git.clone(dir.path(), dir.path().join("nope.git").to_str().unwrap(), &dir.path().join("x"), |_| {}).await;
        let failed = failed.unwrap_err();
        // Windows' git names the missing repository in an earlier line than its last.
        assert!(cfg!(windows) || failed.contains("nope.git"), "{failed}");
    }

    /// Plain git, as a person's terminal runs it.
    #[cfg(unix)]
    fn plain_git(dir: &Path, args: &[&str]) -> std::process::Output {
        std::process::Command::new("git").args(args).current_dir(dir).env("GIT_CONFIG_GLOBAL", "/dev/null").output().unwrap()
    }

    /// What a repo's own files can make git run (a file system monitor, hooks from a folder of the
    /// checkout, an `ext::` address) runs with plain git, and never with the app's.
    // A Unix shell's hooks and modes: macOS and Linux.
    #[cfg(unix)]
    #[tokio::test]
    async fn runs_nothing_a_repos_config_or_hooks_say_and_still_pushes() {
        let Some(git) = git_for_tests() else { return };
        let dir = tempfile::tempdir().unwrap();
        let dir = std::fs::canonicalize(dir.path()).unwrap();
        let bare = origin(&dir);
        let repo = dir.join("repo");
        run(&dir, &["clone", "-q", bare.to_str().unwrap(), repo.to_str().unwrap()]);
        let marker = |name: &str| dir.join(format!("ran-{name}"));
        let touch = |name: &str| format!("touch {}", marker(name).display());
        run(&repo, &["config", "core.fsmonitor", &format!("{}; false", touch("fsmonitor"))]);
        run(&repo, &["config", "core.hooksPath", "hooks"]);
        std::fs::create_dir_all(repo.join("hooks")).unwrap();
        for hook in ["pre-commit", "post-commit", "reference-transaction", "pre-push", "post-checkout"] {
            crate::platform::tests_support::write_program(&repo.join("hooks").join(hook), &format!("#!/bin/sh\n{}\n", touch(hook)));
        }
        run(&repo, &["config", "protocol.ext.allow", "always"]);
        run(&repo, &["remote", "add", "other", &format!("ext::sh -c touch% {}", marker("ext").display())]);

        // Plain git runs each of them.
        plain_git(&repo, &["status", "--porcelain"]);
        plain_git(&repo, &["hook", "run", "post-commit"]);
        plain_git(&repo, &["ls-remote", "other"]);
        for name in ["fsmonitor", "post-commit", "ext"] {
            assert!(marker(name).exists(), "plain git ran no {name}");
            std::fs::remove_file(marker(name)).unwrap();
        }

        // The app's git runs none of them, and its commit and push still go.
        std::fs::write(repo.join("new.md"), "new\n").unwrap();
        assert_eq!(git.status(&repo).await.unwrap().changed, 2, "new.md and the hooks folder");
        git.run(&repo, &["add", "-A"], LOCAL_TIMEOUT).await.unwrap();
        git.run(&repo, &["-c", "user.name=Alex Morgan", "-c", "user.email=alex@acme.example", "commit", "-q", "-m", "New"], LOCAL_TIMEOUT).await.unwrap();
        git.run(&repo, &["switch", "-q", "-c", "alex/new"], LOCAL_TIMEOUT).await.unwrap();
        git.run(&repo, &["push", "-q", "origin", "alex/new"], REMOTE_TIMEOUT).await.unwrap();
        assert!(git.run(&repo, &["ls-remote", "other"], REMOTE_TIMEOUT).await.is_err());
        git.fetch(&repo).await.unwrap();
        for name in ["fsmonitor", "pre-commit", "post-commit", "reference-transaction", "pre-push", "post-checkout", "ext"] {
            assert!(!marker(name).exists(), "the app's git ran {name}");
        }
        assert!(plain_git(&dir, &["--git-dir", bare.to_str().unwrap(), "rev-parse", "--verify", "--quiet", "refs/heads/alex/new"]).status.success());
    }

    /// A worktree's `.git` file pointed at a folder the agent made: plain git reads that folder's
    /// config and runs it; git held to the worktree's own folder in the clone reads the clone's.
    // Symbolic links: macOS and Linux.
    #[cfg(unix)]
    #[tokio::test]
    async fn git_held_to_a_worktree_reads_its_folder_in_the_clone_not_its_git_file() {
        let Some(git) = git_for_tests() else { return };
        let dir = tempfile::tempdir().unwrap();
        let dir = std::fs::canonicalize(dir.path()).unwrap();
        let bare = origin(&dir);
        let clone = dir.join("clone");
        run(&dir, &["clone", "-q", bare.to_str().unwrap(), clone.to_str().unwrap()]);
        let worktree = dir.join("worktree");
        run(&clone, &["worktree", "add", "-q", "-b", "alex/fix", worktree.to_str().unwrap()]);
        let admin = clone.join(".git/worktrees/worktree");
        assert!(admin.join("gitdir").is_file());
        // The agent's own git folder in the worktree, and the worktree's `.git` file pointed at it.
        let fake = worktree.join("x");
        std::fs::create_dir_all(fake.join("refs/heads")).unwrap();
        std::os::unix::fs::symlink(clone.join(".git/objects"), fake.join("objects")).unwrap();
        let head = String::from_utf8(plain_git(&clone, &["rev-parse", "HEAD"]).stdout).unwrap();
        std::fs::write(fake.join("refs/heads/agents-own"), &head).unwrap();
        std::fs::write(fake.join("HEAD"), "ref: refs/heads/agents-own\n").unwrap();
        let marker = dir.join("ran-fsmonitor");
        std::fs::write(fake.join("config"), format!("[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tfsmonitor = \"touch {}; false\"\n", marker.display())).unwrap();
        std::fs::write(worktree.join(".git"), "gitdir: x\n").unwrap();
        plain_git(&worktree, &["status", "--porcelain"]);
        assert!(marker.exists(), "plain git ran no fsmonitor");
        std::fs::remove_file(&marker).unwrap();

        let held = git.at(&admin, &worktree);
        assert_eq!(held.run(&worktree, &["symbolic-ref", "--short", "HEAD"], LOCAL_TIMEOUT).await.unwrap().trim(), "alex/fix");
        let git_dir = held.run(&worktree, &["rev-parse", "--absolute-git-dir"], LOCAL_TIMEOUT).await.unwrap();
        assert_eq!(std::fs::canonicalize(git_dir.trim()).unwrap(), std::fs::canonicalize(&admin).unwrap());
        held.status(&worktree).await.unwrap();
        assert!(!marker.exists(), "the app's git ran the agent's fsmonitor");
    }
}
