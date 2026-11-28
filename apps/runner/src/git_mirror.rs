//! The runner's mirrors of GitHub repos (contracts/agent-runs.md, "Git proxy"): one bare repo per
//! workspace and repo on the runner's disk, which the git proxy serves fetches from, and beside
//! each a scratch repo per run that takes its pushes before they go upstream.
//!
//! Everything here runs the `git` program with a clean environment: no system or global config,
//! no prompts, and the upstream's `Authorization` header passed in the environment, never on the
//! command line and never written to disk.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex as AsyncMutex;

/// What a mirror fetches from and the run's pushes go to, with the header the provider gave.
#[derive(Clone)]
pub struct Upstream {
    pub url: String,
    /// The `Authorization` header's value. Never logged.
    pub authorization: String,
}

impl std::fmt::Debug for Upstream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Upstream")
            .field("url", &self.url)
            .field("authorization", &"[hidden]")
            .finish()
    }
}

/// A mirror is fetched again at most this often.
pub const DEFAULT_FRESH: Duration = Duration::from_secs(10);
/// Sparse checkouts for repos with more files than this at the base branch's tip.
pub const SPARSE_FILES: u64 = 20_000;
/// …or more bytes of files than this (the sandbox's workdir is 1 GiB).
pub const SPARSE_BYTES: u64 = 256 * 1024 * 1024;
/// A git command that takes longer is stopped.
const GIT_TIMEOUT: Duration = Duration::from_secs(600);
/// The empty object id: a ref that doesn't exist.
pub const ZERO: &str = "0000000000000000000000000000000000000000";

/// The empty tree: what a push is compared with when there is nothing to compare it with.
pub const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// One file a push changes: lines added and deleted (none for a binary file).
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct FileStat {
    pub path: String,
    pub additions: u64,
    pub deletions: u64,
    pub binary: bool,
}

/// What a push changes (contracts/agent-runs.md, "Git proxy"): every file it touches, at most 50
/// of them with their lines, and the lines over all of them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DiffStats {
    pub count: u64,
    pub files: Vec<FileStat>,
    pub additions: u64,
    pub deletions: u64,
}

/// `git diff --numstat -z` without renames: `<added> TAB <deleted> TAB <path> NUL`, `-` for a binary file.
pub fn parse_numstat(out: &[u8]) -> DiffStats {
    let mut stats = DiffStats::default();
    for record in out.split(|b| *b == 0).filter(|record| !record.is_empty()) {
        let text = String::from_utf8_lossy(record);
        let mut fields = text.splitn(3, '\t');
        let (Some(added), Some(deleted), Some(path)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        let binary = added == "-" || deleted == "-";
        let additions = added.parse().unwrap_or(0);
        let deletions = deleted.parse().unwrap_or(0);
        stats.count += 1;
        stats.additions += additions;
        stats.deletions += deletions;
        if stats.files.len() < 50 {
            stats.files.push(FileStat {
                path: path.to_string(),
                additions,
                deletions,
                binary,
            });
        }
    }
    stats
}

/// What a git command printed.
#[derive(Debug)]
pub struct GitOutput {
    pub status: i32,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

impl GitOutput {
    pub fn ok(&self) -> bool {
        self.status == 0
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).trim().to_string()
    }
}

/// The environment every git command gets: nothing from the machine's own config, no prompts,
/// and, with an upstream, its header for that one command.
pub fn git_env(home: &Path, upstream: Option<&Upstream>) -> Vec<(String, String)> {
    let mut env = vec![
        ("GIT_CONFIG_NOSYSTEM".to_string(), "1".to_string()),
        ("GIT_CONFIG_GLOBAL".to_string(), "/dev/null".to_string()),
        ("HOME".to_string(), home.display().to_string()),
        ("GIT_TERMINAL_PROMPT".to_string(), "0".to_string()),
        ("GIT_ASKPASS".to_string(), "/bin/false".to_string()),
        (
            "GIT_ALLOW_PROTOCOL".to_string(),
            "https:http:file".to_string(),
        ),
        ("LC_ALL".to_string(), "C".to_string()),
    ];
    if let Some(upstream) = upstream {
        env.push(("GIT_CONFIG_COUNT".into(), "1".into()));
        env.push(("GIT_CONFIG_KEY_0".into(), "http.extraHeader".into()));
        env.push((
            "GIT_CONFIG_VALUE_0".into(),
            format!("Authorization: {}", upstream.authorization),
        ));
    }
    env
}

/// Runs `git` with `args` in `dir`, with the clean environment, and `stdin` when given.
pub async fn git(
    home: &Path,
    dir: &Path,
    args: &[&str],
    upstream: Option<&Upstream>,
    stdin: Option<&[u8]>,
) -> Result<GitOutput, String> {
    let mut command = tokio::process::Command::new("git");
    command
        .args(args)
        .current_dir(dir)
        .env_clear()
        .env(
            "PATH",
            std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into()),
        )
        .envs(git_env(home, upstream))
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|error| format!("git can't run on this runner ({error}). Install git."))?;
    if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
        let bytes = bytes.to_vec();
        tokio::spawn(async move {
            let _ = pipe.write_all(&bytes).await;
        });
    }
    let output = tokio::time::timeout(GIT_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| format!("git {} took too long.", args.first().unwrap_or(&"")))?
        .map_err(|error| format!("git failed to run ({error})."))?;
    Ok(GitOutput {
        status: output.status.code().unwrap_or(-1),
        stdout: output.stdout,
        stderr: redact(&String::from_utf8_lossy(&output.stderr)),
    })
}

/// Git's own messages, without anything that looks like a credential in a URL.
pub fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.lines() {
        let mut line = line.to_string();
        while let Some(at) = line.find('@') {
            let Some(scheme) = line[..at].rfind("://") else {
                break;
            };
            line.replace_range(scheme + 3..at + 1, "");
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(line.trim_end());
    }
    out
}

/// A name for disk: letters, digits, `.`, `_` and `-`; anything else becomes `_`.
fn disk_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    match cleaned.as_str() {
        "" | "." | ".." => "_".into(),
        _ => cleaned,
    }
}

/// The mirrors on this runner, under one folder (`GIT_MIRROR_DIR`).
pub struct Mirrors {
    root: PathBuf,
    fresh: Duration,
    /// One lock per mirror: when it was last fetched.
    locks: Mutex<HashMap<PathBuf, Arc<AsyncMutex<Option<Instant>>>>>,
}

impl Mirrors {
    pub fn new(root: impl Into<PathBuf>, fresh: Duration) -> Mirrors {
        Mirrors {
            root: root.into(),
            fresh,
            locks: Mutex::new(HashMap::new()),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Where a workspace's mirror of `owner/name` lives. Never shared between workspaces.
    pub fn path(&self, workspace_id: &str, repo: &str) -> PathBuf {
        let (owner, name) = repo.split_once('/').unwrap_or(("_", repo));
        self.root
            .join(disk_name(workspace_id))
            .join(disk_name(owner))
            .join(format!("{}.git", disk_name(name)))
    }

    fn lock(&self, mirror: &Path) -> Arc<AsyncMutex<Option<Instant>>> {
        self.locks
            .lock()
            .unwrap()
            .entry(mirror.to_path_buf())
            .or_default()
            .clone()
    }

    async fn run(
        &self,
        dir: &Path,
        args: &[&str],
        upstream: Option<&Upstream>,
    ) -> Result<GitOutput, String> {
        git(&self.root, dir, args, upstream, None).await
    }

    /// The mirror, made when it isn't there: a bare repo that serves partial clones, whose HEAD
    /// is the repo's default branch.
    pub async fn ensure(&self, mirror: &Path, default_branch: &str) -> Result<(), String> {
        if !mirror.join("HEAD").exists() {
            std::fs::create_dir_all(mirror)
                .map_err(|error| format!("The runner can't make its mirror folder ({error})."))?;
            let made = self
                .run(mirror, &["init", "--quiet", "--bare", "."], None)
                .await?;
            if !made.ok() {
                return Err(format!("The runner can't make its mirror: {}", made.stderr));
            }
            for (key, value) in [
                ("uploadpack.allowFilter", "true"),
                ("uploadpack.allowAnySHA1InWant", "true"),
                ("core.logAllRefUpdates", "false"),
                ("gc.autoDetach", "false"),
                ("receive.fsckObjects", "true"),
            ] {
                self.run(mirror, &["config", key, value], None).await?;
            }
        }
        let head = format!("refs/heads/{default_branch}");
        self.run(mirror, &["symbolic-ref", "HEAD", &head], None)
            .await?;
        Ok(())
    }

    /// Fetches what is new upstream (heads and tags), at most every `fresh` unless `force`.
    pub async fn refresh(
        &self,
        mirror: &Path,
        upstream: &Upstream,
        force: bool,
    ) -> Result<(), String> {
        let lock = self.lock(mirror);
        let mut last = lock.lock().await;
        if !force && last.is_some_and(|at| at.elapsed() < self.fresh) {
            return Ok(());
        }
        let fetched = self
            .run(
                mirror,
                &[
                    "fetch",
                    "--quiet",
                    "--prune",
                    "--no-tags",
                    &upstream.url,
                    "+refs/heads/*:refs/heads/*",
                    "+refs/tags/*:refs/tags/*",
                ],
                Some(upstream),
            )
            .await?;
        if !fetched.ok() {
            return Err(format!(
                "The runner couldn't fetch the repo from GitHub: {}",
                last_line(&fetched.stderr)
            ));
        }
        *last = Some(Instant::now());
        Ok(())
    }

    /// The commit a branch is at in a repo on disk, if it is there.
    pub async fn tip(&self, repo: &Path, branch: &str) -> Option<String> {
        let name = format!("refs/heads/{branch}");
        let out = self
            .run(repo, &["rev-parse", "--verify", "--quiet", &name], None)
            .await
            .ok()?;
        out.ok().then(|| out.text()).filter(|sha| sha.len() == 40)
    }

    /// Files, and bytes of files, at a branch's tip: whether a checkout should be sparse.
    pub async fn size_at(&self, mirror: &Path, branch: &str) -> Result<(u64, u64), String> {
        let name = format!("refs/heads/{branch}");
        let out = self
            .run(mirror, &["ls-tree", "-r", "-l", "--full-tree", &name], None)
            .await?;
        if !out.ok() {
            return Err(format!("The branch {branch} isn't in the repo."));
        }
        let (mut files, mut bytes) = (0u64, 0u64);
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            // <mode> <type> <object> <size>\t<path>
            let mut fields = line.split_whitespace();
            let (_, kind, _, size) = (fields.next(), fields.next(), fields.next(), fields.next());
            if kind == Some("blob") {
                files += 1;
                bytes += size.and_then(|s| s.parse().ok()).unwrap_or(0);
            }
        }
        Ok((files, bytes))
    }

    /// The run's scratch repo for pushes, beside the mirror: it borrows the mirror's objects, so a
    /// push sends only what is new, and nothing it receives enters the mirror until it is upstream.
    pub async fn push_repo(&self, mirror: &Path, run_id: &str) -> Result<PathBuf, String> {
        let pushes = mirror.with_extension("pushes");
        let path = pushes.join(format!("{}.git", disk_name(run_id)));
        if !path.join("HEAD").exists() {
            std::fs::create_dir_all(&path)
                .map_err(|error| format!("The runner can't make a folder for pushes ({error})."))?;
            let made = self
                .run(&path, &["init", "--quiet", "--bare", "."], None)
                .await?;
            if !made.ok() {
                return Err(format!(
                    "The runner can't make a repo for pushes: {}",
                    made.stderr
                ));
            }
            let objects = mirror.join("objects");
            std::fs::write(
                path.join("objects/info/alternates"),
                format!("{}\n", objects.display()),
            )
            .map_err(|error| format!("The runner can't set up the push repo ({error})."))?;
            for (key, value) in [
                ("http.receivepack", "true"),
                ("receive.fsckObjects", "true"),
                ("receive.denyDeletes", "true"),
                ("receive.denyNonFastForwards", "false"),
                ("receive.unpackLimit", "1"),
                ("core.logAllRefUpdates", "false"),
            ] {
                self.run(&path, &["config", key, value], None).await?;
            }
        }
        Ok(path)
    }

    /// Sets a branch in a repo on disk to `sha`, or deletes it when `sha` is None.
    pub async fn set_branch(
        &self,
        repo: &Path,
        branch: &str,
        sha: Option<&str>,
    ) -> Result<(), String> {
        let name = format!("refs/heads/{branch}");
        let out = match sha {
            Some(sha) => self.run(repo, &["update-ref", &name, sha], None).await?,
            None => self.run(repo, &["update-ref", "-d", &name], None).await?,
        };
        if out.ok() { Ok(()) } else { Err(out.stderr) }
    }

    /// Pushes `sha` from a push repo to the upstream branch, with a lease on what the branch was
    /// (`expected`, None: it must not exist), so another push in between is never overwritten.
    pub async fn push_upstream(
        &self,
        push_repo: &Path,
        upstream: &Upstream,
        branch: &str,
        sha: &str,
        expected: Option<&str>,
    ) -> Result<(), String> {
        let lease = format!(
            "--force-with-lease=refs/heads/{branch}:{}",
            expected.unwrap_or("")
        );
        let refspec = format!("{sha}:refs/heads/{branch}");
        let out = self
            .run(
                push_repo,
                &[
                    "push",
                    "--porcelain",
                    "--quiet",
                    &lease,
                    &upstream.url,
                    &refspec,
                ],
                Some(upstream),
            )
            .await?;
        if out.ok() {
            return Ok(());
        }
        Err(push_refusal(
            &String::from_utf8_lossy(&out.stdout),
            &out.stderr,
        ))
    }

    /// The mirror takes a branch from a push repo, once it is upstream.
    pub async fn take_branch(
        &self,
        mirror: &Path,
        push_repo: &Path,
        branch: &str,
    ) -> Result<(), String> {
        let from = push_repo.display().to_string();
        let refspec = format!("+refs/heads/{branch}:refs/heads/{branch}");
        let out = self
            .run(
                mirror,
                &["fetch", "--quiet", "--no-tags", &from, &refspec],
                None,
            )
            .await?;
        if out.ok() { Ok(()) } else { Err(out.stderr) }
    }

    /// Removes a run's push repos, under every mirror.
    pub fn forget_run(&self, mirrors: &[PathBuf], run_id: &str) {
        for mirror in mirrors {
            let path = mirror
                .with_extension("pushes")
                .join(format!("{}.git", disk_name(run_id)));
            let _ = std::fs::remove_dir_all(path);
        }
    }

    /// Commits in `range` (git rev-list arguments) in a repo: how many, and the first 50 as
    /// (sha, subject).
    pub async fn commits(&self, repo: &Path, range: &[&str]) -> (u64, Vec<(String, String)>) {
        let mut count_args = vec!["rev-list", "--count"];
        count_args.extend_from_slice(range);
        let count = self
            .run(repo, &count_args, None)
            .await
            .ok()
            .filter(GitOutput::ok)
            .and_then(|out| out.text().parse().ok())
            .unwrap_or(0);
        let mut log_args = vec!["log", "--format=%H%x09%s", "-n", "50"];
        log_args.extend_from_slice(range);
        let listed = self
            .run(repo, &log_args, None)
            .await
            .ok()
            .filter(GitOutput::ok)
            .map(|out| {
                String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .filter_map(|line| {
                        let (sha, subject) = line.split_once('\t')?;
                        Some((sha.to_string(), subject.chars().take(200).collect()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        (count, listed)
    }

    /// What `sha` changes against `base` (None: against nothing, the whole tree), line by line.
    /// `from_fork`: from where `sha` left `base` (`base...sha`), as a pull request's diff.
    pub async fn diff_stats(
        &self,
        repo: &Path,
        base: Option<&str>,
        sha: &str,
        from_fork: bool,
    ) -> DiffStats {
        let range = match base {
            Some(base) if from_fork => format!("{base}...{sha}"),
            Some(base) => format!("{base}..{sha}"),
            None => format!("{EMPTY_TREE}..{sha}"),
        };
        self.run(
            repo,
            &["diff", "--numstat", "-z", "--no-renames", range.as_str()],
            None,
        )
        .await
        .ok()
        .filter(GitOutput::ok)
        .map(|out| parse_numstat(&out.stdout))
        .unwrap_or_default()
    }

    /// Whether `ancestor` is an ancestor of `sha` (a push that only adds commits).
    pub async fn is_ancestor(&self, repo: &Path, ancestor: &str, sha: &str) -> bool {
        self.run(repo, &["merge-base", "--is-ancestor", ancestor, sha], None)
            .await
            .is_ok_and(|out| out.ok())
    }
}

fn last_line(text: &str) -> String {
    text.lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("git said nothing")
        .trim()
        .to_string()
}

/// Why upstream refused a push, from `git push --porcelain`: the reason in brackets or
/// parentheses on the refused ref's line, else git's last words.
pub fn push_refusal(stdout: &str, stderr: &str) -> String {
    for line in stdout.lines() {
        if let Some(rest) = line.strip_prefix('!') {
            let reason = rest.rsplit('\t').next().unwrap_or(rest).trim();
            if !reason.is_empty() {
                return format!("GitHub refused the push: {reason}");
            }
        }
    }
    format!("GitHub refused the push: {}", last_line(stderr))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A temporary folder, removed when dropped.
    pub struct TempDir(pub PathBuf);

    impl TempDir {
        pub fn new(label: &str) -> TempDir {
            let path =
                std::env::temp_dir().join(format!("otterflo-git-{label}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).unwrap();
            TempDir(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    pub async fn sh(dir: &Path, script: &str) -> String {
        let out = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(script)
            .current_dir(dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("HOME", dir)
            .env("GIT_AUTHOR_NAME", "Alex Morgan")
            .env("GIT_AUTHOR_EMAIL", "alex@acme.example")
            .env("GIT_COMMITTER_NAME", "Alex Morgan")
            .env("GIT_COMMITTER_EMAIL", "alex@acme.example")
            .output()
            .await
            .unwrap();
        assert!(
            out.status.success(),
            "{script}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// A bare repo standing in for GitHub, with `main` holding one commit.
    pub async fn upstream_repo(dir: &Path) -> PathBuf {
        let bare = dir.join("upstream.git");
        sh(dir, "git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed && echo '# App' > README.md && mkdir src && echo 'fn main() {}' > src/main.rs && git add -A && git commit -q -m 'First commit' && git push -q ../upstream.git main").await;
        bare
    }

    pub fn file_upstream(bare: &Path) -> Upstream {
        Upstream {
            url: bare.display().to_string(),
            authorization: "Basic dGVzdA==".into(),
        }
    }

    #[test]
    fn keeps_credentials_out_of_gits_messages_and_names_mirrors_per_workspace() {
        assert_eq!(
            redact(
                "fatal: unable to access 'https://x-access-token:ghs_secret@github.com/acme/app.git/'"
            ),
            "fatal: unable to access 'https://github.com/acme/app.git/'"
        );
        let mirrors = Mirrors::new("/var/lib/git", DEFAULT_FRESH);
        assert_eq!(
            mirrors.path("WS-1", "Acme/App"),
            PathBuf::from("/var/lib/git/ws-1/acme/app.git")
        );
        assert_ne!(
            mirrors.path("ws-1", "acme/app"),
            mirrors.path("ws-2", "acme/app")
        );
        assert_eq!(
            mirrors.path("ws", "../x"),
            PathBuf::from("/var/lib/git/ws/_/x.git")
        );
        let env = git_env(Path::new("/tmp"), Some(&file_upstream(Path::new("/x"))));
        assert!(env.contains(&(
            "GIT_CONFIG_VALUE_0".into(),
            "Authorization: Basic dGVzdA==".into()
        )));
        assert!(env.contains(&("GIT_TERMINAL_PROMPT".into(), "0".into())));
        assert!(!format!("{:?}", file_upstream(Path::new("/x"))).contains("dGVzdA"));
    }

    #[tokio::test]
    async fn counts_a_pushs_lines_from_where_it_left_its_base() {
        assert_eq!(
            parse_numstat(b"3\t1\tsrc/a.ts\0-\t-\tlogo.png\0"),
            DiffStats {
                count: 2,
                files: vec![
                    FileStat {
                        path: "src/a.ts".into(),
                        additions: 3,
                        deletions: 1,
                        binary: false
                    },
                    FileStat {
                        path: "logo.png".into(),
                        additions: 0,
                        deletions: 0,
                        binary: true
                    },
                ],
                additions: 3,
                deletions: 1,
            }
        );
        let dir = TempDir::new("stats");
        let bare = upstream_repo(&dir.0).await;
        // The branch adds two lines and changes one; main moves on meanwhile, which isn't the push's.
        sh(&dir.0, "cd seed && git checkout -qb task && printf 'x\\ny\\n' > new.txt && echo 'fn main() { run() }' > src/main.rs && git add -A && git commit -qm 'Task' && git push -q ../upstream.git task && git checkout -q main && echo later > later.txt && git add -A && git commit -qm 'Later' && git push -q ../upstream.git main").await;
        let mirrors = Mirrors::new(dir.0.join("mirrors"), DEFAULT_FRESH);
        let mirror = mirrors.path("ws", "acme/app");
        mirrors.ensure(&mirror, "main").await.unwrap();
        mirrors
            .refresh(&mirror, &file_upstream(&bare), true)
            .await
            .unwrap();
        let (main, task) = (
            mirrors.tip(&mirror, "main").await.unwrap(),
            mirrors.tip(&mirror, "task").await.unwrap(),
        );
        let stats = mirrors.diff_stats(&mirror, Some(&main), &task, true).await;
        assert_eq!((stats.count, stats.additions, stats.deletions), (2, 3, 1));
        assert!(stats.files.iter().all(|file| file.path != "later.txt"));
        let whole = mirrors.diff_stats(&mirror, None, &task, false).await;
        assert_eq!(whole.count, 3);
    }

    #[test]
    fn reads_why_upstream_refused_a_push() {
        assert_eq!(
            push_refusal(
                "To x\n!\trefs/heads/a:refs/heads/a\t[rejected] (stale info)\nDone\n",
                ""
            ),
            "GitHub refused the push: [rejected] (stale info)"
        );
        assert_eq!(
            push_refusal("", "remote: error\nerror: failed to push some refs\n"),
            "GitHub refused the push: error: failed to push some refs"
        );
    }

    #[tokio::test]
    async fn fetches_only_whats_new_and_at_most_every_few_seconds() {
        let dir = TempDir::new("mirror");
        let bare = upstream_repo(&dir.0).await;
        let mirrors = Mirrors::new(dir.0.join("mirrors"), Duration::from_secs(60));
        let mirror = mirrors.path("ws", "acme/app");
        mirrors.ensure(&mirror, "main").await.unwrap();
        let upstream = file_upstream(&bare);
        mirrors.refresh(&mirror, &upstream, false).await.unwrap();
        let first = mirrors.tip(&mirror, "main").await.unwrap();
        assert_eq!(first, sh(&bare, "git rev-parse main").await);
        assert_eq!(mirrors.size_at(&mirror, "main").await.unwrap().0, 2);

        // A new commit upstream: not seen until the mirror is fresh no more, or asked.
        sh(&dir.0, "cd seed && echo more >> README.md && git commit -qam 'Second' && git push -q ../upstream.git main").await;
        mirrors.refresh(&mirror, &upstream, false).await.unwrap();
        assert_eq!(mirrors.tip(&mirror, "main").await.unwrap(), first);
        mirrors.refresh(&mirror, &upstream, true).await.unwrap();
        let second = mirrors.tip(&mirror, "main").await.unwrap();
        assert_ne!(second, first);
        // The fetch brought one new commit, onto what the mirror had.
        assert!(mirrors.is_ancestor(&mirror, &first, &second).await);
        assert_eq!(sh(&mirror, "git rev-list --count main").await, "2");

        // A branch deleted upstream goes from the mirror too.
        sh(&dir.0, "cd seed && git push -q ../upstream.git main:refs/heads/old && git push -q ../upstream.git :refs/heads/old").await;
        mirrors.refresh(&mirror, &upstream, true).await.unwrap();
        assert!(mirrors.tip(&mirror, "old").await.is_none());
    }

    #[tokio::test]
    async fn a_push_repo_borrows_the_mirrors_objects_and_pushes_with_a_lease() {
        let dir = TempDir::new("push");
        let bare = upstream_repo(&dir.0).await;
        let mirrors = Mirrors::new(dir.0.join("mirrors"), DEFAULT_FRESH);
        let mirror = mirrors.path("ws", "acme/app");
        mirrors.ensure(&mirror, "main").await.unwrap();
        let upstream = file_upstream(&bare);
        mirrors.refresh(&mirror, &upstream, true).await.unwrap();
        let push = mirrors.push_repo(&mirror, "run-1").await.unwrap();
        let main = mirrors.tip(&mirror, "main").await.unwrap();
        // It reads the mirror's objects without holding them.
        assert_eq!(
            sh(&push, &format!("git cat-file -t {main}")).await,
            "commit"
        );
        mirrors
            .set_branch(&push, "otterflo/DEV-1-x", Some(&main))
            .await
            .unwrap();
        mirrors
            .push_upstream(&push, &upstream, "otterflo/DEV-1-x", &main, None)
            .await
            .unwrap();
        assert_eq!(sh(&bare, "git rev-parse otterflo/DEV-1-x").await, main);
        // The lease: someone else pushed to the branch meanwhile, so a push that expects it where
        // it was is refused instead of overwriting theirs.
        sh(&dir.0, "cd seed && echo theirs > theirs.md && git add -A && git commit -qm 'Theirs' && git push -q ../upstream.git HEAD:refs/heads/otterflo/DEV-1-x").await;
        let refused = mirrors
            .push_upstream(&push, &upstream, "otterflo/DEV-1-x", &main, Some(&main))
            .await
            .unwrap_err();
        assert!(refused.starts_with("GitHub refused the push"), "{refused}");
        mirrors
            .take_branch(&mirror, &push, "otterflo/DEV-1-x")
            .await
            .unwrap();
        assert_eq!(
            mirrors.tip(&mirror, "otterflo/DEV-1-x").await.unwrap(),
            main
        );
        mirrors.forget_run(std::slice::from_ref(&mirror), "run-1");
        assert!(!push.exists());
    }
}
