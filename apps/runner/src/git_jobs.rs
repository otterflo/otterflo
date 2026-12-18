//! Git jobs (contracts/git-changes.md, "Git jobs"): the API asks the server runners, over Redis,
//! to change a conversation's branch on GitHub from their mirror, so the job works while the
//! run's sandbox is paused or gone. One op today: `revert_turn`, "Undo this turn" for a turn that
//! is on GitHub.
//!
//! - Jobs and replies are sealed as mirror reads are (`sources::protocol::Sealer`), with
//!   `git-job:<id>` and `git-job-reply:<id>` as additional data: a job carries the upstream's
//!   `Authorization` header with write access to the branch. Never logged.
//! - The runners that serve mirror reads serve jobs (`git_reads::GitReadWorker` starts this
//!   worker): at most `CONCURRENCY` at once, one at a time per mirror. A job past `expiresAt` is
//!   dropped: the API stopped waiting.
//! - `revert_turn` never rewrites history: it reverses the turn in a temporary worktree of the
//!   mirror at the branch's tip, commits, and pushes with a lease on that tip, never forcing; a tip
//!   that moved meanwhile is fetched and tried once more. The API records the push from the reply.

use crate::git_mirror::{GitOutput, Mirrors, Upstream, git};
use crate::git_reads::{UpstreamSpec, valid_ref};
use crate::sources::protocol::Sealer;
use redis::aio::{ConnectionManager, MultiplexedConnection};
use redis::streams::{StreamId, StreamReadReply};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{Mutex as AsyncMutex, Semaphore};
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

/// API → runners: `id` and `sealed`, read with the runners' consumer group.
pub const JOBS_STREAM: &str = "otterflo:git-jobs";
/// The runners' consumer group, as for runs, sources and mirror reads.
pub const GROUP: &str = "runner";
/// Jobs a runner works on at once.
pub const CONCURRENCY: usize = 2;
/// How long a reply waits in Redis for the API.
pub const REPLY_TTL_SECONDS: u64 = 600;
/// Files a conflict names.
const MAX_CONFLICT_FILES: usize = 50;
const BLOCK_MS: usize = 2_000;

/// runner → API: the list the API waits on for job `id`.
pub fn reply_key(id: &str) -> String {
    format!("otterflo:git-job-replies:{id}")
}

pub fn job_aad(id: &str) -> String {
    format!("git-job:{id}")
}

pub fn reply_aad(id: &str) -> String {
    format!("git-job-reply:{id}")
}

#[derive(Clone, Deserialize)]
pub struct Author {
    pub name: String,
    pub email: String,
}

/// A job, as the API sends it. No Debug: it holds the upstream's header.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub op: String,
    /// The turn's run, for the logs.
    #[serde(default)]
    pub run_id: String,
    pub workspace_id: String,
    pub repo: String,
    pub default_branch: String,
    pub branch: String,
    pub upstream: UpstreamSpec,
    pub start_sha: String,
    pub end_sha: String,
    /// The turn's kept patch, for a turn that started with uncommitted work: there is no commit
    /// to diff from, so it is applied reversed instead.
    #[serde(default)]
    pub patch: Option<String>,
    pub author: Author,
    pub message: String,
}

/// Why a job didn't run.
#[derive(Debug, PartialEq, Eq)]
pub struct JobError {
    pub code: &'static str,
    pub message: String,
}

impl JobError {
    fn new(code: &'static str, message: impl Into<String>) -> JobError {
        JobError {
            code,
            message: message.into(),
        }
    }
}

fn is_sha(name: &str) -> bool {
    name.len() == 40
        && name
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// Serves jobs from the runner's mirrors. Shared by the Redis worker and the tests.
pub struct Jobs {
    mirrors: Arc<Mirrors>,
    /// One job at a time per mirror.
    locks: Mutex<HashMap<PathBuf, Arc<AsyncMutex<()>>>>,
}

impl Jobs {
    pub fn new(mirrors: Arc<Mirrors>) -> Jobs {
        Jobs {
            mirrors,
            locks: Mutex::default(),
        }
    }

    fn lock(&self, mirror: &Path) -> Arc<AsyncMutex<()>> {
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
        stdin: Option<&[u8]>,
    ) -> Result<GitOutput, JobError> {
        git(self.mirrors.root(), dir, args, None, stdin)
            .await
            .map_err(|message| JobError::new("failed", message))
    }

    /// One job: the reply's JSON, `{ ok: true, result }` or `{ ok: false, error }`.
    pub async fn serve(&self, job: &Job) -> Value {
        let answer = match job.op.as_str() {
            "revert_turn" => self.revert_turn(job).await,
            _ => Err(JobError::new("invalid", "This runner doesn't do that job.")),
        };
        match answer {
            Ok(result) => json!({ "ok": true, "result": result }),
            Err(error) => {
                json!({ "ok": false, "error": { "code": error.code, "message": error.message } })
            }
        }
    }

    /// contracts/git-changes.md, "Revert (pushed)": reverses what GitHub has of a turn, on its
    /// branch, as one new commit. `{ state: "done", sha, partial }`, `{ state: "conflict", files }`
    /// or `{ state: "not_pushed" }`. A turn none of which is left on the branch is `done` at the
    /// branch's tip, with nothing pushed.
    pub async fn revert_turn(&self, job: &Job) -> Result<Value, JobError> {
        if !valid_ref(&job.branch) || !valid_ref(&job.default_branch) {
            return Err(JobError::new("invalid", "That isn't a branch name."));
        }
        if job.branch == job.default_branch {
            return Err(JobError::new(
                "invalid",
                "Undo never changes the default branch.",
            ));
        }
        if !is_sha(&job.start_sha) || !is_sha(&job.end_sha) {
            return Err(JobError::new(
                "invalid",
                "The turn's commits aren't commit ids.",
            ));
        }
        let mirror = self.mirrors.path(&job.workspace_id, &job.repo);
        let lock = self.lock(&mirror);
        let _one = lock.lock().await;
        self.mirrors
            .ensure(&mirror, &job.default_branch)
            .await
            .map_err(|message| JobError::new("failed", message))?;
        let upstream = Upstream {
            url: job.upstream.url.clone(),
            authorization: job.upstream.authorization.clone(),
        };
        let mut last_refusal = String::new();
        for _try in 0..2 {
            self.mirrors
                .refresh(&mirror, &upstream, true)
                .await
                .map_err(|message| JobError::new("failed", message))?;
            let Some(tip) = self.mirrors.tip(&mirror, &job.branch).await else {
                return Ok(json!({ "state": "not_pushed" }));
            };
            // What GitHub has of the turn: all of it, part of it (the agent pushed in the middle
            // of it, and the run's end push didn't go), or none.
            let (to, partial) = if self.has(&mirror, &job.end_sha).await
                && self.mirrors.is_ancestor(&mirror, &job.end_sha, &tip).await
            {
                (job.end_sha.clone(), false)
            } else if tip != job.start_sha
                && self.has(&mirror, &job.start_sha).await
                && self
                    .mirrors
                    .is_ancestor(&mirror, &job.start_sha, &tip)
                    .await
            {
                (tip.clone(), true)
            } else {
                return Ok(json!({ "state": "not_pushed" }));
            };
            match self.reverse_on(&mirror, job, &upstream, &tip, &to).await? {
                Reversed::Done(sha) => {
                    return Ok(json!({ "state": "done", "sha": sha, "partial": partial }));
                }
                Reversed::Conflict(files) => {
                    return Ok(json!({ "state": "conflict", "files": files }));
                }
                // The tip moved meanwhile (or GitHub said no): fetched and tried once more.
                Reversed::Refused(reason) => last_refusal = reason,
            }
        }
        Err(JobError::new(
            "failed",
            format!("GitHub didn't take the undo: {last_refusal}"),
        ))
    }

    async fn has(&self, mirror: &Path, sha: &str) -> bool {
        let object = format!("{sha}^{{commit}}");
        self.run(mirror, &["cat-file", "-e", &object], None)
            .await
            .is_ok_and(|out| out.ok())
    }

    /// In a temporary worktree at `tip`: the turn (`start_sha` to `to`, or the job's patch)
    /// reversed, committed, and pushed with a lease on `tip`.
    async fn reverse_on(
        &self,
        mirror: &Path,
        job: &Job,
        upstream: &Upstream,
        tip: &str,
        to: &str,
    ) -> Result<Reversed, JobError> {
        let patch = match &job.patch {
            Some(patch) => patch.clone().into_bytes(),
            None => {
                let out = self
                    .run(
                        mirror,
                        &[
                            "diff",
                            "--binary",
                            "--full-index",
                            "--no-color",
                            "--no-ext-diff",
                            "--no-textconv",
                            &job.start_sha,
                            to,
                        ],
                        None,
                    )
                    .await?;
                if !out.ok() {
                    return Err(JobError::new("failed", out.stderr));
                }
                out.stdout
            }
        };
        let jobs = mirror.with_extension("jobs");
        std::fs::create_dir_all(&jobs)
            .map_err(|error| JobError::new("failed", format!("No room for the job ({error}).")))?;
        let tree = jobs.join(format!("{}", uuid::Uuid::new_v4()));
        let tree_text = tree.display().to_string();
        let made = self
            .run(
                mirror,
                &["worktree", "add", "--detach", "--quiet", &tree_text, tip],
                None,
            )
            .await?;
        if !made.ok() {
            return Err(JobError::new("failed", made.stderr));
        }
        let reversed = self
            .reverse_in(&tree, mirror, job, upstream, tip, &patch, to)
            .await;
        let _ = self
            .run(mirror, &["worktree", "remove", "--force", &tree_text], None)
            .await;
        let _ = std::fs::remove_dir_all(&tree);
        let _ = self.run(mirror, &["worktree", "prune"], None).await;
        reversed
    }

    #[allow(clippy::too_many_arguments)]
    async fn reverse_in(
        &self,
        tree: &Path,
        mirror: &Path,
        job: &Job,
        upstream: &Upstream,
        tip: &str,
        patch: &[u8],
        to: &str,
    ) -> Result<Reversed, JobError> {
        if !patch.is_empty() {
            // The turn applies as it is at the tip: none of it is left on the branch, undone
            // already (by an undo whose reply the API didn't get, say). Reversed, it would only
            // meet its own files and say they conflict.
            let undone = self
                .run(tree, &["apply", "--check", "--index"], Some(patch))
                .await?;
            if undone.ok() {
                return Ok(Reversed::Done(tip.to_string()));
            }
            let applied = self
                .run(tree, &["apply", "--3way", "--index", "-R"], Some(patch))
                .await?;
            if !applied.ok() {
                let unmerged = self
                    .run(
                        tree,
                        &["diff", "--name-only", "-z", "--diff-filter=U"],
                        None,
                    )
                    .await?;
                let mut files = names(&unmerged.stdout);
                if files.is_empty() {
                    let all = self
                        .run(
                            mirror,
                            &["diff", "--name-only", "-z", &job.start_sha, to],
                            None,
                        )
                        .await?;
                    files = names(&all.stdout);
                }
                files.truncate(MAX_CONFLICT_FILES);
                return Ok(Reversed::Conflict(files));
            }
        }
        let same = self
            .run(tree, &["diff", "--cached", "--quiet"], None)
            .await?;
        if same.ok() {
            // Nothing of it is left on the branch: undone already.
            return Ok(Reversed::Done(tip.to_string()));
        }
        let name = format!("user.name={}", job.author.name);
        let email = format!("user.email={}", job.author.email);
        let committed = self
            .run(
                tree,
                &[
                    "-c",
                    &name,
                    "-c",
                    &email,
                    "commit",
                    "-q",
                    "--no-verify",
                    "-m",
                    &job.message,
                ],
                None,
            )
            .await?;
        if !committed.ok() {
            return Err(JobError::new("failed", committed.stderr));
        }
        let sha = self.run(tree, &["rev-parse", "HEAD"], None).await?.text();
        match self
            .mirrors
            .push_upstream(tree, upstream, &job.branch, &sha, Some(tip))
            .await
        {
            Ok(()) => {
                // The mirror has the commit (the worktree writes into its objects): its branch
                // moves too, so reads see the undo before the next fetch.
                if let Err(message) = self
                    .mirrors
                    .set_branch(mirror, &job.branch, Some(&sha))
                    .await
                {
                    tracing::warn!(
                        "Git job {}: the mirror's branch didn't move: {message}",
                        job.id
                    );
                }
                Ok(Reversed::Done(sha))
            }
            Err(reason) => Ok(Reversed::Refused(reason)),
        }
    }
}

enum Reversed {
    Done(String),
    Conflict(Vec<String>),
    Refused(String),
}

fn names(out: &[u8]) -> Vec<String> {
    out.split(|b| *b == 0 || *b == b'\n')
        .filter(|name| !name.is_empty())
        .map(|name| String::from_utf8_lossy(name).into_owned())
        .collect()
}

// --- the worker ------------------------------------------------------------------------------------

/// Serves git jobs from Redis until it is stopped. No Debug: it holds the service token's key.
pub struct GitJobWorker {
    consumer: String,
    sealer: Sealer,
    jobs: Jobs,
    client: redis::Client,
    redis: ConnectionManager,
    permits: Arc<Semaphore>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
}

impl GitJobWorker {
    pub async fn connect(
        redis_url: &str,
        service_token: &str,
        consumer: &str,
        mirrors: Arc<Mirrors>,
    ) -> anyhow::Result<Arc<GitJobWorker>> {
        let client = redis::Client::open(redis_url)?;
        let manager = redis::aio::ConnectionManagerConfig::new()
            .set_response_timeout(Some(Duration::from_secs(10)));
        let redis = client.get_connection_manager_with_config(manager).await?;
        Ok(Arc::new(GitJobWorker {
            consumer: consumer.to_string(),
            sealer: Sealer::new(service_token),
            jobs: Jobs::new(mirrors),
            client,
            redis,
            permits: Arc::new(Semaphore::new(CONCURRENCY)),
            shutdown: CancellationToken::new(),
            tasks: TaskTracker::new(),
        }))
    }

    /// Starts reading jobs. The runner says it serves them in `otterflo:git-readers`, with its
    /// mirror reads.
    pub async fn start(self: &Arc<Self>) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let created: redis::RedisResult<String> = redis::cmd("XGROUP")
            .arg("CREATE")
            .arg(JOBS_STREAM)
            .arg(GROUP)
            .arg("$")
            .arg("MKSTREAM")
            .query_async(&mut redis)
            .await;
        match created {
            Ok(_) => {}
            Err(error) if error.to_string().contains("BUSYGROUP") => {}
            Err(error) => return Err(error.into()),
        }
        let me = self.clone();
        self.tasks.spawn(async move { me.read_loop().await });
        tracing::info!(
            "Git jobs: serving {JOBS_STREAM} as {} ({CONCURRENCY} at once)",
            self.consumer
        );
        Ok(())
    }

    /// Stops reading, and waits a little for the jobs in progress.
    pub async fn stop(&self) {
        self.shutdown.cancel();
        self.tasks.close();
        let _ = tokio::time::timeout(Duration::from_secs(30), self.tasks.wait()).await;
    }

    async fn reader(&self) -> redis::RedisResult<MultiplexedConnection> {
        let config = redis::AsyncConnectionConfig::new()
            .set_response_timeout(Some(Duration::from_millis(BLOCK_MS as u64 + 10_000)));
        self.client
            .get_multiplexed_async_connection_with_config(&config)
            .await
    }

    async fn read_loop(self: Arc<Self>) {
        let mut from = "0";
        let mut connection: Option<MultiplexedConnection> = None;
        while !self.shutdown.is_cancelled() {
            let free = self.permits.available_permits();
            if free == 0 {
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
            if connection.is_none() {
                match self.reader().await {
                    Ok(reader) => connection = Some(reader),
                    Err(error) => {
                        tracing::warn!("Reading {JOBS_STREAM}: {error}; retrying");
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                }
            }
            let reader = connection.as_mut().expect("a connection");
            let mut command = redis::cmd("XREADGROUP");
            command
                .arg("GROUP")
                .arg(GROUP)
                .arg(&self.consumer)
                .arg("COUNT")
                .arg(free);
            if from == ">" {
                command.arg("BLOCK").arg(BLOCK_MS);
            }
            command.arg("STREAMS").arg(JOBS_STREAM).arg(from);
            let reply: redis::RedisResult<Option<StreamReadReply>> = tokio::select! {
                reply = command.query_async(reader) => reply,
                _ = self.shutdown.cancelled() => break,
            };
            let entries: Vec<StreamId> = match reply {
                Ok(reply) => reply
                    .map(|r| r.keys.into_iter().flat_map(|key| key.ids).collect())
                    .unwrap_or_default(),
                Err(error) => {
                    tracing::warn!("Reading {JOBS_STREAM}: {error}; retrying");
                    connection = None;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            if from == "0" && entries.is_empty() {
                from = ">";
                continue;
            }
            for entry in entries {
                // At most once: a job lost with a runner that stopped times out at the API, which
                // marks the undo failed, and the person tries again.
                self.ack(&entry.id).await;
                let field = |name: &str| {
                    entry
                        .map
                        .get(name)
                        .and_then(|value| redis::from_redis_value_ref::<String>(value).ok())
                };
                let (Some(id), Some(sealed)) = (field("id"), field("sealed")) else {
                    continue;
                };
                let Ok(permit) = self.permits.clone().acquire_owned().await else {
                    return;
                };
                let me = self.clone();
                self.tasks.spawn(async move {
                    me.serve(&id, &sealed).await;
                    drop(permit);
                });
            }
        }
    }

    async fn ack(&self, entry: &str) {
        let mut redis = self.redis.clone();
        let acked: redis::RedisResult<i64> = redis::cmd("XACK")
            .arg(JOBS_STREAM)
            .arg(GROUP)
            .arg(entry)
            .query_async(&mut redis)
            .await;
        if let Err(error) = acked {
            tracing::warn!("Could not acknowledge git job {entry}: {error}");
        }
    }

    /// Opens a job, does it and replies. Never logs its upstream, patch or message.
    async fn serve(&self, id: &str, sealed: &str) {
        let Some(job) = open_job(&self.sealer, id, sealed) else {
            tracing::warn!(
                "Git job {id}: it can't be opened with this runner's AGENTS_SERVICE_TOKEN, so it was dropped"
            );
            return;
        };
        if job.expires_at <= chrono::Utc::now() {
            tracing::debug!("Git job {id}: it expired before it could run");
            return;
        }
        let started = std::time::Instant::now();
        let reply = self.jobs.serve(&job).await;
        tracing::info!(
            "Git job {} of {} for run {}: {} in {} ms",
            job.op,
            job.repo,
            job.run_id,
            reply["result"]["state"]
                .as_str()
                .or_else(|| reply["error"]["code"].as_str())
                .unwrap_or("ok"),
            started.elapsed().as_millis()
        );
        let reply = self
            .sealer
            .seal(&reply_aad(id), reply.to_string().as_bytes());
        let key = reply_key(id);
        let mut pipe = redis::pipe();
        pipe.cmd("RPUSH")
            .arg(&key)
            .arg(reply)
            .ignore()
            .cmd("EXPIRE")
            .arg(&key)
            .arg(REPLY_TTL_SECONDS)
            .ignore();
        let mut redis = self.redis.clone();
        let sent: redis::RedisResult<()> = pipe.query_async(&mut redis).await;
        if let Err(error) = sent {
            tracing::warn!("Git job {id}: could not send the reply: {error}");
        }
    }
}

/// A sealed job, opened: None when it was sealed with another key or for another id.
pub fn open_job(sealer: &Sealer, id: &str, sealed: &str) -> Option<Job> {
    sealer
        .open(&job_aad(id), sealed)
        .and_then(|plain| serde_json::from_slice::<Job>(&plain).ok())
        .filter(|job| job.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git_mirror::DEFAULT_FRESH;
    use crate::git_mirror::tests::{TempDir, file_upstream, sh, upstream_repo};

    const BRANCH: &str = "otterflo/chat-4f0e2a77-rate-limit";

    struct Setup {
        dir: TempDir,
        bare: PathBuf,
        jobs: Jobs,
    }

    impl Setup {
        async fn new() -> Setup {
            let dir = TempDir::new("jobs");
            let bare = upstream_repo(&dir.0).await;
            sh(
                &dir.0,
                &format!(
                    "cd seed && git checkout -qb {BRANCH} && git push -q ../upstream.git {BRANCH}"
                ),
            )
            .await;
            let mirrors = Arc::new(Mirrors::new(dir.0.join("mirrors"), DEFAULT_FRESH));
            Setup {
                dir,
                bare,
                jobs: Jobs::new(mirrors),
            }
        }

        /// A commit on the branch in the seed checkout, pushed when `push`: its sha.
        async fn commit(&self, file: &str, text: &str, push: bool) -> String {
            let push = if push {
                format!(" && git push -q ../upstream.git {BRANCH}")
            } else {
                String::new()
            };
            sh(
                &self.dir.0,
                &format!("cd seed && printf '{text}\\n' > {file} && git add -A && git commit -qm 'Change {file}'{push} && git rev-parse HEAD"),
            )
            .await
            .lines()
            .last()
            .unwrap()
            .to_string()
        }

        async fn head(&self) -> String {
            sh(&self.dir.0, "cd seed && git rev-parse HEAD").await
        }

        fn job(&self, start: &str, end: &str) -> Job {
            let up = file_upstream(&self.bare);
            Job {
                id: "j-1".into(),
                expires_at: chrono::Utc::now() + chrono::Duration::seconds(60),
                op: "revert_turn".into(),
                run_id: "run-1".into(),
                workspace_id: "ws".into(),
                repo: "acme/app".into(),
                default_branch: "main".into(),
                branch: BRANCH.into(),
                upstream: UpstreamSpec {
                    url: up.url,
                    authorization: up.authorization,
                },
                start_sha: start.into(),
                end_sha: end.into(),
                patch: None,
                author: Author {
                    name: "Otterflo for Alex Morgan".into(),
                    email: "agents@otterflo.invalid".into(),
                },
                message: "Undo \"Add a Retry-After header\"\n\nReverts the changes Claude Code made for Alex Morgan.".into(),
            }
        }

        async fn on_github(&self, what: &str) -> String {
            sh(&self.bare, what).await
        }
    }

    /// contracts/git-changes.md, "Revert (pushed)": a pushed turn is reversed by a new commit on
    /// the branch, as the person's Otterflo, pushed without rewriting anything; the mirror's
    /// branch moves with it.
    #[tokio::test]
    async fn reverts_a_pushed_turn_with_a_new_commit() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        setup.commit("src/limit.ts", "limit", false).await;
        let end = setup.commit("README.md", "# App, retried", true).await;
        let later = setup.commit("src/later.ts", "later", true).await;
        let reply = setup.jobs.serve(&setup.job(&start, &end)).await;
        assert_eq!(reply["ok"], true, "{reply}");
        assert_eq!(reply["result"]["state"], "done");
        assert_eq!(reply["result"]["partial"], false);
        let sha = reply["result"]["sha"].as_str().unwrap().to_string();
        let tip = setup
            .on_github(&format!("git rev-parse refs/heads/{BRANCH}"))
            .await;
        assert_eq!(tip, sha);
        assert_eq!(
            setup.on_github(&format!("git rev-parse {sha}^")).await,
            later
        );
        assert_eq!(
            setup
                .on_github(&format!("git log -1 --format='%an <%ae>|%s' {sha}"))
                .await,
            "Otterflo for Alex Morgan <agents@otterflo.invalid>|Undo \"Add a Retry-After header\""
        );
        // The turn's files are back as they were; what came after stays.
        assert_eq!(
            setup.on_github(&format!("git show {sha}:README.md")).await,
            "# App"
        );
        assert!(
            setup
                .on_github(&format!("git ls-tree -r --name-only {sha}"))
                .await
                .contains("src/later.ts")
        );
        assert!(
            !setup
                .on_github(&format!("git ls-tree -r --name-only {sha}"))
                .await
                .contains("src/limit.ts")
        );
        let mirror = setup.jobs.mirrors.path("ws", "acme/app");
        assert_eq!(
            setup.jobs.mirrors.tip(&mirror, BRANCH).await.as_deref(),
            Some(sha.as_str())
        );
        // No worktree is left behind.
        assert_eq!(
            sh(
                &mirror,
                "git worktree list --porcelain | grep -c '^worktree' || true"
            )
            .await,
            "1"
        );
    }

    /// Later changes to the same lines: a conflict, and nothing is pushed.
    #[tokio::test]
    async fn a_later_change_to_the_same_lines_is_a_conflict() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        let end = setup.commit("README.md", "# App, retried", true).await;
        let later = setup.commit("README.md", "# App, later", true).await;
        let reply = setup.jobs.serve(&setup.job(&start, &end)).await;
        assert_eq!(
            reply["result"],
            json!({ "state": "conflict", "files": ["README.md"] }),
            "{reply}"
        );
        assert_eq!(
            setup
                .on_github(&format!("git rev-parse refs/heads/{BRANCH}"))
                .await,
            later
        );
    }

    /// Nothing of the turn on GitHub: `not_pushed`, so the API drops it instead.
    #[tokio::test]
    async fn a_turn_github_doesnt_have_is_not_pushed() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        let end = setup.commit("README.md", "# App, retried", false).await;
        let reply = setup.jobs.serve(&setup.job(&start, &end)).await;
        assert_eq!(reply["result"], json!({ "state": "not_pushed" }), "{reply}");
        // A branch GitHub doesn't have at all: the same.
        let mut gone = setup.job(&start, &end);
        gone.branch = "otterflo/never-pushed".into();
        assert_eq!(
            setup.jobs.serve(&gone).await["result"]["state"],
            "not_pushed"
        );
    }

    /// The agent pushed in the middle of the turn and the run's end push didn't go: what GitHub
    /// has (start to its tip) is reverted, `partial`.
    #[tokio::test]
    async fn a_partly_pushed_turn_reverts_what_github_has() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        let middle = setup.commit("src/limit.ts", "limit", true).await;
        let end = setup.commit("README.md", "# App, retried", false).await;
        let reply = setup.jobs.serve(&setup.job(&start, &end)).await;
        assert_eq!(reply["result"]["state"], "done", "{reply}");
        assert_eq!(reply["result"]["partial"], true);
        let sha = reply["result"]["sha"].as_str().unwrap();
        assert_eq!(
            setup.on_github(&format!("git rev-parse {sha}^")).await,
            middle
        );
        assert!(
            !setup
                .on_github(&format!("git ls-tree -r --name-only {sha}"))
                .await
                .contains("src/limit.ts")
        );
    }

    /// A turn that started with uncommitted work: the kept patch, reversed.
    #[tokio::test]
    async fn an_unclean_turn_is_reverted_from_its_kept_patch() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        let end = setup.commit("src/limit.ts", "limit", true).await;
        let mut job = setup.job(&start, &end);
        job.patch = Some(
            sh(
                &setup.dir.0,
                &format!("cd seed && git diff --full-index {start} {end}"),
            )
            .await
                + "\n",
        );
        let reply = setup.jobs.serve(&job).await;
        assert_eq!(reply["result"]["state"], "done", "{reply}");
        let sha = reply["result"]["sha"].as_str().unwrap();
        assert!(
            !setup
                .on_github(&format!("git ls-tree -r --name-only {sha}"))
                .await
                .contains("src/limit.ts")
        );
    }

    /// The same undo again (its first reply never reached the API, and the person tried again):
    /// none of the turn is left on the branch, so it is done at the tip, and nothing is pushed.
    #[tokio::test]
    async fn a_turn_undone_already_is_done_without_a_push() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        setup.commit("src/limit.ts", "limit", false).await;
        let end = setup.commit("README.md", "# App, retried", true).await;
        let first = setup.jobs.serve(&setup.job(&start, &end)).await;
        assert_eq!(first["result"]["state"], "done", "{first}");
        let sha = first["result"]["sha"].as_str().unwrap().to_string();
        let done =
            json!({ "ok": true, "result": { "state": "done", "sha": sha, "partial": false } });
        assert_eq!(setup.jobs.serve(&setup.job(&start, &end)).await, done);
        // From the turn's kept patch, the same.
        let mut job = setup.job(&start, &end);
        job.patch = Some(
            sh(
                &setup.dir.0,
                &format!("cd seed && git diff --full-index {start} {end}"),
            )
            .await
                + "\n",
        );
        assert_eq!(setup.jobs.serve(&job).await, done);
        assert_eq!(
            setup
                .on_github(&format!("git rev-parse refs/heads/{BRANCH}"))
                .await,
            sha
        );
    }

    /// The envelopes the API's tests open too (apps/api/src/git-changes/lib/__tests__/git-jobs.spec.ts):
    /// a job sealed by the API and a reply sealed by this runner. Both sides open both, with their
    /// own additional data for the id, so neither side's seal can drift from the other's.
    #[test]
    fn opens_the_envelopes_shared_with_the_api() {
        let cases: Value =
            serde_json::from_str(include_str!("testdata/git-job-envelopes.json")).unwrap();
        let sealer = Sealer::new(cases["token"].as_str().unwrap());
        let id = cases["id"].as_str().unwrap();
        let (job, reply) = (&cases["job"], &cases["reply"]);
        assert_eq!(job["aad"], job_aad(id));
        assert_eq!(reply["aad"], reply_aad(id));
        for case in [job, reply] {
            assert_eq!(
                sealer
                    .open(
                        case["aad"].as_str().unwrap(),
                        case["sealed"].as_str().unwrap()
                    )
                    .as_deref(),
                Some(case["plain"].as_str().unwrap().as_bytes()),
                "{case}"
            );
        }
        // Each opens for its own direction only.
        assert!(
            sealer
                .open(&reply_aad(id), job["sealed"].as_str().unwrap())
                .is_none()
        );
        assert!(
            sealer
                .open(&job_aad(id), reply["sealed"].as_str().unwrap())
                .is_none()
        );
        // The API's job reads as this runner's Job.
        let opened = open_job(&sealer, id, job["sealed"].as_str().unwrap()).expect("a job");
        assert_eq!(opened.op, "revert_turn");
        assert_eq!(opened.branch, BRANCH);
        assert_eq!(opened.upstream.authorization, "Basic dGVzdA==");
        assert_eq!(opened.expires_at.to_rfc3339(), "2030-01-01T00:00:00+00:00");
    }

    /// Prints a reply envelope for testdata/git-job-envelopes.json:
    /// `cargo test -p otterflo-runner --lib -- --ignored --nocapture seals_a_reply_for_the_api`.
    #[test]
    #[ignore]
    fn seals_a_reply_for_the_api() {
        let cases: Value =
            serde_json::from_str(include_str!("testdata/git-job-envelopes.json")).unwrap();
        let sealer = Sealer::new(cases["token"].as_str().unwrap());
        let plain = cases["reply"]["plain"].as_str().unwrap();
        println!(
            "{}",
            sealer.seal(&reply_aad(cases["id"].as_str().unwrap()), plain.as_bytes())
        );
    }

    /// The branch moved between the fetch and the push: GitHub refuses the lease, and the job
    /// fetches and tries once more from the new tip.
    #[tokio::test]
    async fn a_tip_that_moved_is_fetched_and_tried_once_more() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        let end = setup.commit("src/limit.ts", "limit", true).await;
        // The first push GitHub hears of moves the branch itself, then refuses.
        let hook = format!(
            r#"#!/bin/sh
if [ ! -e moved-once ]; then
  touch moved-once
  unset GIT_QUARANTINE_PATH GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
  tree=$(git rev-parse "refs/heads/{BRANCH}^{{tree}}")
  commit=$(echo moved | GIT_AUTHOR_NAME=Sam GIT_AUTHOR_EMAIL=sam@acme.example GIT_COMMITTER_NAME=Sam GIT_COMMITTER_EMAIL=sam@acme.example git commit-tree "$tree" -p "refs/heads/{BRANCH}")
  git update-ref "refs/heads/{BRANCH}" "$commit"
  echo "moved meanwhile" >&2
  exit 1
fi
exit 0
"#
        );
        std::fs::write(setup.bare.join("hooks/pre-receive"), hook).unwrap();
        sh(&setup.bare, "chmod +x hooks/pre-receive").await;
        let reply = setup.jobs.serve(&setup.job(&start, &end)).await;
        assert_eq!(reply["result"]["state"], "done", "{reply}");
        let sha = reply["result"]["sha"].as_str().unwrap();
        assert_eq!(
            setup
                .on_github(&format!("git log -1 --format=%an {sha}^"))
                .await,
            "Sam"
        );
        assert_eq!(
            setup
                .on_github(&format!("git rev-parse refs/heads/{BRANCH}"))
                .await,
            sha
        );
    }

    #[tokio::test]
    async fn refuses_what_it_shouldnt_do_and_opens_only_its_own_jobs() {
        let setup = Setup::new().await;
        let start = setup.head().await;
        let mut job = setup.job(&start, &start);
        job.branch = "main".into();
        assert_eq!(setup.jobs.serve(&job).await["error"]["code"], "invalid");
        let mut job = setup.job("HEAD", &start);
        job.op = "revert_turn".into();
        assert_eq!(setup.jobs.serve(&job).await["error"]["code"], "invalid");
        let mut job = setup.job(&start, &start);
        job.op = "force_push".into();
        assert_eq!(setup.jobs.serve(&job).await["error"]["code"], "invalid");
        // Sealed for its id only, apart from mirror reads.
        let sealer = Sealer::new("local-only-agents-service-token");
        let body = json!({ "id": "j-9", "expiresAt": "2030-01-01T00:00:00Z", "op": "revert_turn", "workspaceId": "ws",
            "repo": "acme/app", "defaultBranch": "main", "branch": BRANCH, "upstream": { "url": "https://github.com/acme/app.git", "authorization": "Basic x" },
            "startSha": start, "endSha": start, "author": { "name": "Otterflo for Alex Morgan", "email": "agents@otterflo.invalid" }, "message": "Undo" });
        let sealed = sealer.seal(&job_aad("j-9"), body.to_string().as_bytes());
        assert!(open_job(&sealer, "j-9", &sealed).is_some());
        assert!(open_job(&sealer, "j-8", &sealed).is_none());
        let as_read = sealer.seal(
            &crate::git_reads::request_aad("j-9"),
            body.to_string().as_bytes(),
        );
        assert!(open_job(&sealer, "j-9", &as_read).is_none());
        assert_eq!(reply_key("j-9"), "otterflo:git-job-replies:j-9");
    }
}
