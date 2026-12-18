//! Git jobs (src/git_jobs.rs; contracts/git-changes.md, "Git jobs") through a real Redis: the
//! worker a server runner starts with its mirror reads (`GitReadWorker`) takes "Undo this turn"
//! jobs sealed and sent as the API sends them (apps/api/src/git-changes/services/git-jobs.client.ts),
//! and a bare repo on disk, reached with a file:// URL, stands in for GitHub. Opt in with a Redis:
//!
//!   REDIS_URL=redis://localhost:4379 cargo test -p otterflo-runner --test git_jobs_redis -- --nocapture
//!
//! It uses database 14 of that Redis, never the one REDIS_URL names (the dev stack's runner serves
//! jobs on database 0 and would take them), and deletes only the keys it uses. CI's Rust job sets
//! REDIS_URL, so it runs there. It checks, in order:
//! - the API's check that a runner serves jobs (`otterflo:git-readers`), while the worker is up;
//! - a pushed turn: the reply says `done`, and the branch's new tip is a commit on top of the old
//!   tip whose tree is the tree from before the turn: nothing is rewritten. The same job again
//!   finds nothing left to undo;
//! - a branch that moves on GitHub after the job is made, and again between the job's fetch and
//!   its push: fetched and tried once more, still one clean revert on the new tip; a move that
//!   changes the turn's lines is a `conflict`, and one that keeps moving fails after the second
//!   try; neither pushes anything;
//! - jobs past `expiresAt`, or sealed with another service token, are dropped: no reply, no push.
//!
//! Every reply is opened as the API opens it, with `git-job-reply:<id>`. The envelopes in
//! src/testdata/git-job-envelopes.json pin the runner's seal and the API's to the same bytes.

use otterflo_runner::git_jobs::{JOBS_STREAM, job_aad, reply_aad, reply_key};
use otterflo_runner::git_mirror::{DEFAULT_FRESH, Mirrors};
use otterflo_runner::git_reads::{GitReadWorker, READERS, REQUESTS_STREAM};
use otterflo_runner::sources::protocol::Sealer;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const SERVICE_TOKEN: &str = "git-jobs-test-service-token";
const BRANCH: &str = "otterflo/chat-4f0e2a77-rate-limit";
/// The test's own database on REDIS_URL's Redis.
const DATABASE: u32 = 14;
const OTTERFLO: &str = "Otterflo for Alex Morgan";

/// REDIS_URL with the test's database in place of the one it names.
fn redis_url() -> Option<String> {
    let url = std::env::var("REDIS_URL")
        .ok()
        .filter(|url| !url.is_empty())?;
    let (base, query) = match url.split_once('?') {
        Some((base, query)) => (base, Some(query)),
        None => (url.as_str(), None),
    };
    let base = base.trim_end_matches('/');
    let base = match base.rsplit_once('/') {
        Some((server, db)) if !server.ends_with('/') && db.parse::<u32>().is_ok() => server,
        _ => base,
    };
    Some(match query {
        Some(query) => format!("{base}/{DATABASE}?{query}"),
        None => format!("{base}/{DATABASE}"),
    })
}

/// A temporary folder, removed when dropped.
struct TempDir(PathBuf);

impl TempDir {
    fn new(label: &str) -> TempDir {
        let path = std::env::temp_dir().join(format!(
            "otterflo-git-jobs-redis-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&path).unwrap();
        TempDir(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn sh(dir: &Path, script: &str) -> String {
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

/// GitHub's repo (a bare repo) with `main` and the conversation's branch, and a checkout of it.
struct Repo {
    dir: TempDir,
    bare: PathBuf,
}

/// How the stand-in for GitHub moves the branch when the undo pushes.
enum Moves {
    /// Once, with a change to a file of its own.
    Once(&'static str),
    /// Once, with a change to a file the turn changed.
    OnceOnTheTurnsLines(&'static str),
    /// At every push.
    Always(&'static str),
}

impl Repo {
    async fn new(label: &str) -> Repo {
        let dir = TempDir::new(label);
        sh(
            &dir.0,
            &format!(
                "git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed \
                 && echo '# App' > README.md && mkdir src && echo 'fn main() {{}}' > src/main.rs \
                 && git add -A && git commit -q -m 'First commit' && git push -q ../upstream.git main \
                 && git checkout -qb {BRANCH} && git push -q ../upstream.git {BRANCH}"
            ),
        )
        .await;
        let bare = dir.0.join("upstream.git");
        Repo { dir, bare }
    }

    fn url(&self) -> String {
        format!("file://{}", self.bare.display())
    }

    /// A commit on the branch in the checkout, pushed when `push`: its sha.
    async fn commit(&self, file: &str, text: &str, push: bool) -> String {
        let push = if push {
            format!(" && git push -q ../upstream.git {BRANCH}")
        } else {
            String::new()
        };
        sh(
            &self.dir.0,
            &format!(
                "cd seed && mkdir -p \"$(dirname {file})\" && printf '%s\\n' '{text}' > {file} \
                 && git add -A && git commit -qm 'Change {file}'{push} && git rev-parse HEAD"
            ),
        )
        .await
        .lines()
        .last()
        .unwrap()
        .to_string()
    }

    /// Someone else's commit, pushed straight to GitHub's branch: its sha.
    async fn teammate_pushes(&self, file: &str, text: &str) -> String {
        sh(
            &self.dir.0,
            &format!(
                "git clone -q upstream.git teammate-{file} && cd teammate-{file} && git checkout -q {BRANCH} \
                 && printf '%s\\n' '{text}' > {file} && git add -A \
                 && GIT_AUTHOR_NAME='Sam Taylor' GIT_AUTHOR_EMAIL=sam@acme.example git commit -qm 'Sam: {file}' \
                 && git push -q origin {BRANCH} && git rev-parse HEAD"
            ),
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

    async fn on_github(&self, what: &str) -> String {
        sh(&self.bare, what).await
    }

    async fn tip(&self) -> String {
        self.on_github(&format!("git rev-parse refs/heads/{BRANCH}"))
            .await
    }

    /// GitHub's branch moves when a push comes in, and the push is refused: as if someone else's
    /// push landed between the undo's fetch and its own. Counts the moves in `moves`.
    fn moves_on_push(&self, moves: Moves) {
        let (file, always) = match moves {
            Moves::Once(file) | Moves::OnceOnTheTurnsLines(file) => (file, false),
            Moves::Always(file) => (file, true),
        };
        let once = if always {
            ""
        } else {
            "[ -e moves ] && exit 0\n"
        };
        let hook = format!(
            r#"#!/bin/sh
{once}n=$(( $(cat moves 2>/dev/null || echo 0) + 1 ))
echo "$n" > moves
unset GIT_QUARANTINE_PATH GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
blob=$(printf 'Sam, move %s\n' "$n" | git hash-object -w --stdin)
tree=$( (git ls-tree "refs/heads/{BRANCH}" | grep -v "	{file}$"; printf '100644 blob %s\t{file}\n' "$blob") | git mktree)
commit=$(echo "Sam: {file}, move $n" | GIT_AUTHOR_NAME='Sam Taylor' GIT_AUTHOR_EMAIL=sam@acme.example GIT_COMMITTER_NAME='Sam Taylor' GIT_COMMITTER_EMAIL=sam@acme.example git commit-tree "$tree" -p "refs/heads/{BRANCH}")
git update-ref "refs/heads/{BRANCH}" "$commit"
echo "moved meanwhile" >&2
exit 1
"#
        );
        let path = self.bare.join("hooks/pre-receive");
        std::fs::write(&path, hook).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn moves(&self) -> u32 {
        std::fs::read_to_string(self.bare.join("moves"))
            .ok()
            .and_then(|n| n.trim().parse().ok())
            .unwrap_or(0)
    }
}

/// A `revert_turn` job's body, as the API makes it: `{ id, expiresAt, ...job }`.
fn job(id: &str, repo: &Repo, workspace: &str, start: &str, end: &str, ttl_seconds: i64) -> Value {
    let expires_at = chrono::Utc::now() + chrono::Duration::seconds(ttl_seconds);
    json!({
        "id": id,
        "expiresAt": expires_at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        "op": "revert_turn",
        "runId": "6a1b2c3d-0000-4000-8000-0000000000a1",
        "workspaceId": workspace,
        "repo": "acme/app",
        "defaultBranch": "main",
        "branch": BRANCH,
        "upstream": { "url": repo.url(), "authorization": "Basic dGVzdA==" },
        "startSha": start,
        "endSha": end,
        "author": { "name": OTTERFLO, "email": "agents@otterflo.invalid" },
        "message": "Undo \"Add a Retry-After header\"\n\nReverts the changes the agent made for Alex Morgan.",
    })
}

/// The API's side: seals jobs, sends them and waits for their replies.
struct Api {
    url: String,
    sealer: Sealer,
    redis: redis::aio::MultiplexedConnection,
}

impl Api {
    async fn connect(url: &str) -> Api {
        let redis = redis::Client::open(url)
            .unwrap()
            .get_multiplexed_async_connection()
            .await
            .unwrap();
        Api {
            url: url.to_string(),
            sealer: Sealer::new(SERVICE_TOKEN),
            redis,
        }
    }

    /// Whether a runner serves jobs now, as `GitJobsClient.available` asks.
    async fn available(&mut self) -> Vec<String> {
        redis::cmd("ZRANGEBYSCORE")
            .arg(READERS)
            .arg(chrono::Utc::now().timestamp_millis())
            .arg("+inf")
            .query_async(&mut self.redis)
            .await
            .unwrap()
    }

    /// Sends a job sealed with `sealer` (the API's own, unless a test says otherwise): its id.
    async fn send_sealed(&mut self, body: &Value, sealer: &Sealer) -> String {
        let id = body["id"].as_str().unwrap().to_string();
        let sealed = sealer.seal(&job_aad(&id), body.to_string().as_bytes());
        assert!(
            !sealed.contains("dGVzdA"),
            "the upstream's header travels sealed"
        );
        let _: String = redis::cmd("XADD")
            .arg(JOBS_STREAM)
            .arg("MAXLEN")
            .arg("~")
            .arg(1000)
            .arg("*")
            .arg("id")
            .arg(&id)
            .arg("sealed")
            .arg(sealed)
            .query_async(&mut self.redis)
            .await
            .unwrap();
        id
    }

    async fn send(&mut self, body: &Value) -> String {
        let sealer = Sealer::new(SERVICE_TOKEN);
        self.send_sealed(body, &sealer).await
    }

    /// The job's reply, opened as the API opens it, within `seconds`.
    async fn reply(&self, id: &str, seconds: u64) -> Option<Value> {
        let config = redis::AsyncConnectionConfig::new()
            .set_response_timeout(Some(Duration::from_secs(seconds + 10)));
        let mut waiter = redis::Client::open(self.url.as_str())
            .unwrap()
            .get_multiplexed_async_connection_with_config(&config)
            .await
            .unwrap();
        let reply: Option<(String, String)> = redis::cmd("BLPOP")
            .arg(reply_key(id))
            .arg(seconds)
            .query_async(&mut waiter)
            .await
            .unwrap();
        let (_, sealed) = reply?;
        let opened = self
            .sealer
            .open(&reply_aad(id), &sealed)
            .expect("the reply opens with the API's key and the job's id");
        Some(serde_json::from_slice(&opened).unwrap())
    }

    /// Sends a job and waits for its reply.
    async fn run(&mut self, body: &Value) -> Value {
        let id = self.send(body).await;
        self.reply(&id, 60)
            .await
            .unwrap_or_else(|| panic!("no reply to job {id}"))
    }

    async fn exists(&mut self, key: &str) -> bool {
        redis::cmd("EXISTS")
            .arg(key)
            .query_async::<i64>(&mut self.redis)
            .await
            .unwrap()
            > 0
    }

    /// Jobs the runners' group has read and not acknowledged.
    async fn pending(&mut self) -> i64 {
        let summary: Vec<redis::Value> = redis::cmd("XPENDING")
            .arg(JOBS_STREAM)
            .arg("runner")
            .query_async(&mut self.redis)
            .await
            .unwrap();
        redis::from_redis_value_ref(&summary[0]).unwrap()
    }

    async fn forget(&mut self, keys: &[String]) {
        let _: i64 = redis::cmd("DEL")
            .arg(keys)
            .query_async(&mut self.redis)
            .await
            .unwrap();
    }
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[tokio::test]
async fn the_worker_undoes_pushed_turns_from_redis_and_drops_what_it_shouldnt_do() {
    let Some(url) = redis_url() else {
        eprintln!("Skipped: set REDIS_URL (the test uses its database {DATABASE})");
        return;
    };
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "warn,otterflo_runner::git_jobs=info".into()),
        )
        .with_test_writer()
        .try_init();
    let mut api = Api::connect(&url).await;
    let fixed_keys: Vec<String> = [JOBS_STREAM, REQUESTS_STREAM, READERS]
        .map(String::from)
        .to_vec();
    api.forget(&fixed_keys).await;

    let runner_dir = TempDir::new("runner");
    let mirrors = Arc::new(Mirrors::new(runner_dir.0.join("mirrors"), DEFAULT_FRESH));
    let consumer = format!("git-jobs-test-{}", std::process::id());
    let worker = GitReadWorker::connect(&url, SERVICE_TOKEN, &consumer, mirrors.clone())
        .await
        .unwrap();
    worker.start().await.unwrap();
    assert_eq!(
        api.available().await,
        vec![consumer.clone()],
        "the API sees a runner that serves jobs"
    );
    let mut replies = Vec::new();

    // 1. A pushed turn: one new commit on top of the old tip, whose tree is the tree from before
    // the turn.
    let repo = Repo::new("pushed").await;
    let start = repo.head().await;
    let middle = repo
        .commit("src/limit.ts", "export const limit = 60;", true)
        .await;
    let end = repo.commit("README.md", "# App, retried", true).await;
    let commits_before: u32 = repo
        .on_github(&format!("git rev-list --count refs/heads/{BRANCH}"))
        .await
        .parse()
        .unwrap();
    let body = job(&new_id(), &repo, "ws-pushed", &start, &end, 60);
    replies.push(reply_key(body["id"].as_str().unwrap()));
    let reply = api.run(&body).await;
    println!("GIT JOB pushed turn: {reply}");
    assert_eq!(reply["ok"], true, "{reply}");
    assert_eq!(reply["result"]["state"], "done", "{reply}");
    assert_eq!(reply["result"]["partial"], false, "{reply}");
    let sha = reply["result"]["sha"].as_str().unwrap().to_string();
    assert_eq!(repo.tip().await, sha, "the branch's tip is the undo");
    assert_eq!(
        repo.on_github(&format!("git rev-parse {sha}^")).await,
        end,
        "on top of the old tip"
    );
    assert_eq!(
        repo.on_github(&format!("git rev-parse {sha}^{{tree}}"))
            .await,
        repo.on_github(&format!("git rev-parse {start}^{{tree}}"))
            .await,
        "the tree from before the turn"
    );
    assert_eq!(
        repo.on_github(&format!("git rev-list --count {sha}"))
            .await
            .parse::<u32>()
            .unwrap(),
        commits_before + 1,
        "one commit more, nothing rewritten"
    );
    for kept in [&start, &middle, &end] {
        repo.on_github(&format!("git merge-base --is-ancestor {kept} {sha}"))
            .await;
    }
    assert_eq!(
        repo.on_github(&format!("git log -1 --format='%an <%ae>|%s' {sha}"))
            .await,
        format!("{OTTERFLO} <agents@otterflo.invalid>|Undo \"Add a Retry-After header\"")
    );
    let mirror = mirrors.path("ws-pushed", "acme/app");
    assert_eq!(
        mirrors.tip(&mirror, BRANCH).await.as_deref(),
        Some(sha.as_str()),
        "the mirror's branch moved with it"
    );
    // The same undo again (the API timed out and the person tried again): nothing of the turn is
    // left, so it is done already, and nothing more is pushed.
    let again = job(&new_id(), &repo, "ws-pushed", &start, &end, 60);
    replies.push(reply_key(again["id"].as_str().unwrap()));
    let reply = api.run(&again).await;
    println!("GIT JOB the same undo again: {reply}");
    assert_eq!(
        reply,
        json!({ "ok": true, "result": { "state": "done", "sha": sha, "partial": false } })
    );
    assert_eq!(repo.tip().await, sha);

    // 2. The branch moves after the job is made (a teammate's push), and again between the job's
    // fetch and its push: fetched, tried once more, and still one clean revert on the new tip.
    let repo = Repo::new("moved").await;
    let start = repo.head().await;
    repo.commit("src/limit.ts", "export const limit = 60;", false)
        .await;
    let end = repo.commit("README.md", "# App, retried", true).await;
    let body = job(&new_id(), &repo, "ws-moved", &start, &end, 60);
    let teammate = repo.teammate_pushes("NOTES.md", "Notes from Sam").await;
    repo.moves_on_push(Moves::Once("TODO.md"));
    replies.push(reply_key(body["id"].as_str().unwrap()));
    let reply = api.run(&body).await;
    println!("GIT JOB a branch that moved: {reply}");
    assert_eq!(reply["result"]["state"], "done", "{reply}");
    assert_eq!(repo.moves(), 1, "the first push met a moved branch");
    let sha = reply["result"]["sha"].as_str().unwrap().to_string();
    assert_eq!(repo.tip().await, sha);
    let moved = repo.on_github(&format!("git rev-parse {sha}^")).await;
    assert_eq!(
        repo.on_github(&format!("git log -1 --format=%an {moved}"))
            .await,
        "Sam Taylor",
        "on top of the branch as it moved"
    );
    repo.on_github(&format!("git merge-base --is-ancestor {teammate} {sha}"))
        .await;
    repo.on_github(&format!("git merge-base --is-ancestor {end} {sha}"))
        .await;
    // All of the turn is gone and the others' changes stay: from before the turn, the branch
    // differs by their files only.
    assert_eq!(
        repo.on_github(&format!("git diff --name-only {start} {sha}"))
            .await,
        "NOTES.md\nTODO.md"
    );

    // A move that changes the turn's lines: a conflict, and nothing pushed.
    let repo = Repo::new("conflict").await;
    let start = repo.head().await;
    let end = repo.commit("README.md", "# App, retried", true).await;
    repo.moves_on_push(Moves::OnceOnTheTurnsLines("README.md"));
    let body = job(&new_id(), &repo, "ws-conflict", &start, &end, 60);
    replies.push(reply_key(body["id"].as_str().unwrap()));
    let reply = api.run(&body).await;
    println!("GIT JOB a move on the turn's lines: {reply}");
    assert_eq!(
        reply,
        json!({ "ok": true, "result": { "state": "conflict", "files": ["README.md"] } })
    );
    assert_eq!(repo.moves(), 1);
    assert_eq!(
        repo.on_github(&format!("git log -1 --format=%an refs/heads/{BRANCH}"))
            .await,
        "Sam Taylor",
        "nothing pushed"
    );

    // A branch that keeps moving: tried twice, then the undo fails, and nothing is pushed.
    let repo = Repo::new("busy").await;
    let start = repo.head().await;
    let end = repo.commit("README.md", "# App, retried", true).await;
    repo.moves_on_push(Moves::Always("NOTES.md"));
    let body = job(&new_id(), &repo, "ws-busy", &start, &end, 60);
    replies.push(reply_key(body["id"].as_str().unwrap()));
    let reply = api.run(&body).await;
    println!("GIT JOB a branch that keeps moving: {reply}");
    assert_eq!(reply["ok"], false, "{reply}");
    assert_eq!(reply["error"]["code"], "failed", "{reply}");
    assert!(
        reply["error"]["message"]
            .as_str()
            .unwrap()
            .starts_with("GitHub didn't take the undo"),
        "{reply}"
    );
    assert_eq!(repo.moves(), 2, "one try, and once more");
    assert!(
        !repo
            .on_github(&format!("git log --format=%an refs/heads/{BRANCH}"))
            .await
            .contains(OTTERFLO),
        "nothing pushed"
    );

    // 3. A job past `expiresAt` (the API stopped waiting) and one sealed with another service
    // token are dropped: no reply, no push. A job sent after them is the first to change the
    // branch.
    let repo = Repo::new("dropped").await;
    let start = repo.head().await;
    let end = repo.commit("README.md", "# App, retried", true).await;
    let expired = api
        .send(&job(&new_id(), &repo, "ws-dropped", &start, &end, -1))
        .await;
    let foreign = api
        .send_sealed(
            &job(&new_id(), &repo, "ws-dropped", &start, &end, 60),
            &Sealer::new("another-deployments-service-token"),
        )
        .await;
    replies.extend([reply_key(&expired), reply_key(&foreign)]);
    let body = job(&new_id(), &repo, "ws-dropped", &start, &end, 60);
    replies.push(reply_key(body["id"].as_str().unwrap()));
    let reply = api.run(&body).await;
    assert_eq!(reply["result"]["state"], "done", "{reply}");
    let sha = reply["result"]["sha"].as_str().unwrap();
    assert_eq!(
        repo.on_github(&format!("git rev-parse {sha}^")).await,
        end,
        "the dropped jobs pushed nothing"
    );
    assert!(
        api.reply(&expired, 1).await.is_none(),
        "no reply to an expired job"
    );
    assert!(
        !api.exists(&reply_key(&foreign)).await,
        "no reply to a job the runner can't open"
    );
    assert_eq!(api.pending().await, 0, "every job read was acknowledged");
    println!("GIT JOB dropped an expired job and one sealed with another token");

    worker.stop().await;
    assert!(
        api.available().await.is_empty(),
        "a stopped runner no longer says it serves jobs"
    );
    api.forget(&replies).await;
    api.forget(&fixed_keys).await;
}
