//! The git proxy end to end, with real git and no GitHub (contracts/agent-runs.md, "Git proxy";
//! contracts/github.md, "Checkouts"): a bare repo on disk stands in for GitHub, a fake API gives
//! the proxy its upstream, and the checkout and finish scripts the sandbox runs are run here in a
//! temporary folder, as the sandbox's git would, against the proxy.
//!
//! It needs only `git` (in the Docker images the tests run in).

use async_trait::async_trait;
use otterflo_runner::api::{
    Api, ApiError, ExpiredApproval, GitUpstream, PushAnswer, RemoteGitRun, StorageToken,
};
use otterflo_runner::git_proxy::{GitProxy, GitProxyOptions};
use otterflo_runner::git_worktree::{self, CHECK_OUT, COMMIT, Checkout, PUSH};
use otterflo_runner::harness::{ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent};
use otterflo_runner::protocol::{Decision, RunContext};
use otterflo_runner::rules::LiveRules;
use otterflo_runner::sandbox::{
    ErrorCode, ExecOptions, ExecResult, Sandbox, SandboxError, SandboxFile, SandboxProcess,
};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const RUN: &str = "6a1b2c3d-0000-4000-8000-000000000001";
const MOUNT: &str = "7b2c3d4e-0000-4000-8000-000000000002";
const BRANCH: &str = "otterflo/DEV-12-fix-the-login-page";
/// As the API makes them: `ofg_` and an HMAC-SHA-256 in base64url (43 characters).
const TOKEN: &str = "ofg_test-token-for-the-run-0123456789abcdefghij";

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> TempDir {
        let path =
            std::env::temp_dir().join(format!("otterflo-git-proxy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        TempDir(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Runs a shell script as the sandbox would, with a clean git config.
async fn sh(dir: &Path, script: &str, args: &[&str]) -> (i32, String, String) {
    let out = tokio::process::Command::new("sh")
        .arg("-c")
        .arg(script)
        .arg("test")
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("HOME", dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .await
        .unwrap();
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stdout).trim().to_string(),
        String::from_utf8_lossy(&out.stderr).trim().to_string(),
    )
}

/// The run's end as the scripts run it: the commit phase, then the push phase (the turn's changes
/// go between them), with the same arguments; what both said.
async fn commit_and_push(dir: &Path, args: &[&str]) -> (i32, String, String) {
    let (code, said, err) = sh(dir, COMMIT, args).await;
    if code != 0 {
        return (code, said, err);
    }
    let (code, out, more) = sh(dir, PUSH, args).await;
    (
        code,
        format!("{said}\n{out}").trim().to_string(),
        format!("{err}\n{more}").trim().to_string(),
    )
}

async fn ok(dir: &Path, script: &str) -> String {
    let (code, out, err) = sh(dir, script, &[]).await;
    assert_eq!(code, 0, "{script}\n{out}\n{err}");
    out
}

/// The API, as far as the git proxy needs it: the upstream (the bare repo, with a header that
/// the file transport ignores), and the pushes and made branches it hears of.
struct FakeApi {
    /// The run it serves.
    run: String,
    upstream: PathBuf,
    pushes: Mutex<Vec<Value>>,
    /// `POST …/github/branches`: (run, mount, branch).
    branches: Mutex<Vec<(String, String, String)>>,
    upstream_calls: Mutex<u32>,
    /// `GET …/github/remote`: a server's run, or the status it answers.
    remote: Mutex<Result<Value, u16>>,
    remote_calls: Mutex<Vec<String>>,
    /// `POST …/github/push-approval`: the cards it held, the push's own files sent with each (a
    /// helper's), and the answer, refused by Otterflo itself when `held_refused` says so.
    held: Mutex<Vec<ApprovalRequest>>,
    pushed: Mutex<Vec<Option<Vec<String>>>>,
    held_answer: Mutex<Option<ApprovalDecision>>,
    held_refused: Mutex<Option<String>>,
}

impl FakeApi {
    fn new(upstream: PathBuf) -> FakeApi {
        FakeApi::for_run(upstream, RUN)
    }

    fn for_run(upstream: PathBuf, run: &str) -> FakeApi {
        FakeApi {
            run: run.to_string(),
            upstream,
            pushes: Mutex::new(Vec::new()),
            branches: Mutex::new(Vec::new()),
            upstream_calls: Mutex::new(0),
            remote: Mutex::new(Err(404)),
            remote_calls: Mutex::new(Vec::new()),
            held: Mutex::new(Vec::new()),
            pushed: Mutex::new(Vec::new()),
            held_answer: Mutex::new(answer(Decision::AllowOnce, None)),
            held_refused: Mutex::new(None),
        }
    }
}

#[async_trait]
impl Api for FakeApi {
    async fn context(&self, _run_id: &str) -> Result<RunContext, ApiError> {
        unreachable!()
    }
    async fn storage_token(&self, _run_id: &str) -> Result<StorageToken, ApiError> {
        unreachable!()
    }
    async fn expire_approval(
        &self,
        _run_id: &str,
        _approval_id: &str,
    ) -> Result<ExpiredApproval, ApiError> {
        unreachable!()
    }
    async fn git_upstream(&self, run_id: &str, mount_id: &str) -> Result<GitUpstream, ApiError> {
        assert_eq!((run_id, mount_id), (self.run.as_str(), MOUNT));
        *self.upstream_calls.lock().unwrap() += 1;
        Ok(GitUpstream {
            repo: "acme/app".into(),
            upstream_url: self.upstream.display().to_string(),
            authorization: "Basic eC1hY2Nlc3MtdG9rZW46Z2hzX2Zha2U=".into(),
            expires_at: (chrono::Utc::now() + chrono::Duration::hours(1)).to_rfc3339(),
        })
    }
    async fn git_pushed(&self, _run_id: &str, push: &Value) -> Result<(), ApiError> {
        self.pushes.lock().unwrap().push(push.clone());
        Ok(())
    }
    async fn git_branch_made(
        &self,
        run_id: &str,
        mount_id: &str,
        branch: &str,
    ) -> Result<(), ApiError> {
        self.branches
            .lock()
            .unwrap()
            .push((run_id.into(), mount_id.into(), branch.into()));
        Ok(())
    }
    async fn git_remote_run(&self, run_id: &str) -> Result<RemoteGitRun, ApiError> {
        self.remote_calls.lock().unwrap().push(run_id.to_string());
        match &*self.remote.lock().unwrap() {
            Ok(run) if run["runId"] == run_id => Ok(serde_json::from_value(run.clone()).unwrap()),
            Ok(_) | Err(404) => Err(ApiError {
                status: 404,
                message: "Run not found.".into(),
            }),
            Err(status) => Err(ApiError {
                status: *status,
                message: "This run has ended, so it gets no more GitHub access.".into(),
            }),
        }
    }
    async fn git_push_approval(
        &self,
        run_id: &str,
        request: &ApprovalRequest,
        pushed: Option<&[String]>,
    ) -> Result<PushAnswer, ApiError> {
        assert_eq!(run_id, self.run);
        self.held.lock().unwrap().push(request.clone());
        self.pushed
            .lock()
            .unwrap()
            .push(pushed.map(<[String]>::to_vec));
        Ok(PushAnswer {
            decision: self.held_answer.lock().unwrap().clone().expect("an answer"),
            refused: self.held_refused.lock().unwrap().clone(),
        })
    }
}

/// The run's approvals: what the person answers, and the cards asked for.
struct Person {
    answer: Mutex<Option<ApprovalDecision>>,
    asked: Mutex<Vec<ApprovalRequest>>,
}

#[async_trait]
impl Callbacks for Person {
    fn event(&self, _event: HarnessEvent) {}
    async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision> {
        self.asked.lock().unwrap().push(request);
        self.answer.lock().unwrap().clone()
    }
}

fn answer(decision: Decision, message: Option<&str>) -> Option<ApprovalDecision> {
    Some(ApprovalDecision {
        decision,
        message: message.map(str::to_string),
        expired: false,
    })
}

fn context(proxy: &GitProxy, rules: Value) -> RunContext {
    context_for(proxy, rules, RUN, None)
}

/// The run's context, with its repo's `branchMade` as given (None: left out, as an older API
/// sends it).
fn context_for(proxy: &GitProxy, rules: Value, run: &str, made: Option<bool>) -> RunContext {
    let mut body = json!({
        "run": { "id": run, "workspaceId": "ws-1", "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
        "instruction": "Work on the task DEV-12: Fix the login page",
        "model": { "provider": "anthropic", "id": "m", "apiKey": "k" },
        "mcp": { "url": "http://mcp", "token": "ofr_x" },
        "rules": rules,
        "budget": { "maxCostCents": 100, "maxMinutes": 30 },
        "person": { "userId": "u1", "name": "Alex Morgan" },
        "workspace": { "id": "ws-1", "name": "Acme" },
        "folder": "/Engineering",
        "repos": [{
            "mountId": MOUNT, "path": "/Engineering/projects/app", "repo": "acme/app",
            "baseBranch": "main", "branch": BRANCH,
            "gitProxyUrl": format!("{}/acme/app.git", proxy.local_url()), "gitToken": TOKEN,
            "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" },
            "commitMessage": "DEV-12 Fix the login page",
        }],
    });
    if let Some(made) = made {
        body["repos"][0]["branchMade"] = json!(made);
    }
    RunContext::parse(body.to_string().as_bytes()).unwrap()
}

/// The sandbox, as far as the run's end needs it (`git_worktree::finish`): its commands run here,
/// as the sandbox's git would.
struct HostSandbox;

#[async_trait]
impl Sandbox for HostSandbox {
    fn id(&self) -> &str {
        "host"
    }
    fn workdir(&self) -> &str {
        "/"
    }
    async fn exec(
        &self,
        command: &[String],
        options: ExecOptions,
    ) -> Result<ExecResult, SandboxError> {
        let out = tokio::process::Command::new(&command[0])
            .args(&command[1..])
            .current_dir(options.cwd.as_deref().unwrap_or("/"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .await
            .unwrap();
        Ok(ExecResult {
            exit_code: out.status.code().unwrap_or(-1) as i64,
            stdout: out.stdout,
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            truncated: false,
        })
    }
    async fn spawn(
        &self,
        _command: &[String],
        _cwd: Option<&str>,
        _env: &BTreeMap<String, String>,
    ) -> Result<SandboxProcess, SandboxError> {
        Err(SandboxError::new(ErrorCode::Invalid, "No processes here."))
    }
    async fn write_files(&self, _files: Vec<SandboxFile>) -> Result<(), SandboxError> {
        Err(SandboxError::new(ErrorCode::Invalid, "No files here."))
    }
    async fn read_file(&self, _path: &str, _max: u64) -> Result<Vec<u8>, SandboxError> {
        Err(SandboxError::new(ErrorCode::Invalid, "No files here."))
    }
    async fn keep_until(&self, _until_ms: i64) -> Result<(), SandboxError> {
        Ok(())
    }
    async fn stop(&self) -> Result<(), SandboxError> {
        Ok(())
    }
    async fn pause(&self) -> Result<(), SandboxError> {
        Ok(())
    }
}

struct Setup {
    /// The run, and the API's id for it.
    run: String,
    dir: TempDir,
    upstream: PathBuf,
    proxy: GitProxy,
    api: Arc<FakeApi>,
    person: Arc<Person>,
    /// The run's live rules, as its segment keeps them: a `rules` control replaces them.
    rules: LiveRules,
    checkout: Checkout,
    /// The sandbox's workdir, and the checkout in it.
    workdir: PathBuf,
    settings: PathBuf,
}

impl Setup {
    fn repo(&self) -> PathBuf {
        self.workdir.join(&self.checkout.relative)
    }

    /// The checkout script, as `git_worktree::check_out` runs it in the sandbox.
    async fn check_out(&self) -> (i32, String, String) {
        let dir = self.repo();
        sh(
            &self.workdir,
            CHECK_OUT,
            &[
                dir.to_str().unwrap(),
                &self.checkout.url,
                "main",
                BRANCH,
                self.settings.to_str().unwrap(),
                if self.checkout.sparse { "1" } else { "0" },
                "",
                if self.checkout.branch_made { "1" } else { "0" },
            ],
        )
        .await
    }

    async fn finish(&self) -> (i32, String, String) {
        let dir = self.repo();
        commit_and_push(
            &self.workdir,
            &[
                dir.to_str().unwrap(),
                BRANCH,
                "main",
                &self.checkout.commit_message,
                "",
                if self.checkout.branch_made { "1" } else { "0" },
            ],
        )
        .await
    }

    /// The run's end as the runner has it (`git_worktree::finish`): `COMMIT` and `PUSH` in the sandbox, and
    /// the API told of a branch the run made.
    async fn end_of_run(&self) -> Vec<String> {
        self.end_of_run_refusing(None).await
    }

    /// `end_of_run`, with `PUSH` told why it doesn't push (a stopped run's under Ask).
    async fn end_of_run_refusing(&self, refuse: Option<&str>) -> Vec<String> {
        git_worktree::register(&self.run, vec![self.checkout.clone()]);
        let notes = git_worktree::finish(
            &HostSandbox,
            &self.run,
            self.workdir.to_str().unwrap(),
            true,
            refuse,
            None,
        )
        .await;
        git_worktree::forget(&self.run);
        notes
    }

    fn branches_heard(&self) -> Vec<(String, String, String)> {
        self.api.branches.lock().unwrap().clone()
    }

    async fn upstream_tip(&self, branch: &str) -> Option<String> {
        let (code, out, _) = sh(
            &self.upstream,
            &format!("git rev-parse --verify --quiet refs/heads/{branch}"),
            &[],
        )
        .await;
        (code == 0).then_some(out)
    }
}

async fn setup(rules: Value) -> Setup {
    setup_for(rules, RUN, None).await
}

/// `setup` for a run of its own (the runner keeps checkouts by run) and its repo's `branchMade`.
async fn setup_for(rules: Value, run: &str, made: Option<bool>) -> Setup {
    setup_with(rules, run, made, None, None).await
}

/// `setup_for`, with the run's `swarm` (a helper's, with its scope) and its `plan` when given.
async fn setup_with(
    rules: Value,
    run: &str,
    made: Option<bool>,
    swarm: Option<Value>,
    plan: Option<Value>,
) -> Setup {
    let dir = TempDir::new();
    ok(&dir.0, "git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed && printf '# App\\n' > README.md && mkdir -p src && printf 'login\\n' > src/login.ts && git -c user.name=Sam -c user.email=sam@acme.example add -A && git -c user.name='Sam Taylor' -c user.email=sam@acme.example commit -q -m 'First commit' && git push -q ../upstream.git main").await;
    let upstream = dir.0.join("upstream.git");
    let proxy = GitProxy::start(GitProxyOptions {
        host: "127.0.0.1".into(),
        port: 0,
        public_url: None,
        mirror_dir: dir.0.join("mirrors"),
        fresh: Duration::from_millis(0),
    })
    .await
    .unwrap();
    let api = Arc::new(FakeApi::for_run(upstream.clone(), run));
    let person = Arc::new(Person {
        answer: Mutex::new(answer(Decision::AllowOnce, None)),
        asked: Mutex::new(Vec::new()),
    });
    let mut ctx = context_for(&proxy, rules, run, made);
    if let Some(swarm) = swarm {
        ctx.swarm = Some(serde_json::from_value(swarm).unwrap());
    }
    if let Some(plan) = plan {
        ctx.plan = Some(serde_json::from_value(plan).unwrap());
    }
    let rules = LiveRules::new(ctx.rules.clone(), ctx.planning().cloned());
    let mut checkouts = proxy
        .open(&ctx, rules.clone(), person.clone(), api.clone())
        .await
        .unwrap();
    assert_eq!(checkouts.len(), 1);
    let checkout = checkouts.remove(0);
    let workdir = dir.0.join("workspace");
    std::fs::create_dir_all(&workdir).unwrap();
    let settings = dir.0.join("run-settings.config");
    std::fs::write(&settings, git_worktree::settings_file(&checkout).content).unwrap();
    Setup {
        run: run.to_string(),
        dir,
        upstream,
        proxy,
        api,
        person,
        rules,
        checkout,
        workdir,
        settings,
    }
}

#[tokio::test]
async fn checks_out_the_tasks_branch_through_the_proxy_and_pushes_it_after_the_person_approves() {
    // A push rule of Ask, as a person may save it: pushes run without asking by default.
    let s = setup(json!({ "git_push": "ask" })).await;
    assert_eq!(s.checkout.relative, "projects/app");
    assert!(!s.checkout.sparse);

    // The checkout: a blobless partial clone of main, on the task's new branch, at the repo's path.
    let (code, out, err) = s.check_out().await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "checked-out origin/main");
    let repo = s.repo();
    assert_eq!(
        std::fs::read_to_string(repo.join("src/login.ts")).unwrap(),
        "login\n"
    );
    assert_eq!(ok(&repo, "git symbolic-ref --short HEAD").await, BRANCH);
    assert_eq!(
        ok(&repo, "git config remote.origin.partialCloneFilter").await,
        "blob:none"
    );
    // The remote's URL holds no secret; the token is in the run's settings file only.
    let url = ok(&repo, "git remote get-url origin").await;
    assert!(!url.contains("ofg_"), "{url}");

    // The agent's work, left uncommitted: the end of the run commits and pushes it, as the agent for
    // the person, after the person approves the push.
    std::fs::write(repo.join("src/login.ts"), "login, fixed\n").unwrap();
    let (code, out, err) = s.finish().await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert!(out.contains("committed"), "{out}\n{err}");
    assert!(out.contains("pushed 1"), "{out}\n{err}");
    let tip = s
        .upstream_tip(BRANCH)
        .await
        .expect("the branch is on GitHub");
    assert_eq!(
        ok(
            &s.upstream,
            &format!("git log -1 --format='%an <%ae>|%s' {tip}")
        )
        .await,
        "Claude Code for Alex Morgan <agents@otterflo.invalid>|DEV-12 Fix the login page"
    );
    let asked = s.person.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].tool, "git_push");
    assert_eq!(asked[0].title, format!("Push 1 commit to {BRANCH}"));
    assert_eq!(
        asked[0].details,
        format!(
            "Claude Code wants to push 1 commit to acme/app on GitHub, on the branch {BRANCH}."
        )
    );
    assert_eq!(asked[0].input["files"], json!(["src/login.ts"]));
    // The card's "main ← branch" and "1 file · +1 −1" (contracts/github.md, "The `git_push` card").
    assert_eq!(asked[0].input["baseBranch"], "main");
    assert_eq!(asked[0].input["fileCount"], 1);
    assert_eq!(
        (&asked[0].input["additions"], &asked[0].input["deletions"]),
        (&json!(1), &json!(1))
    );
    assert_eq!(
        asked[0].input["fileChanges"],
        json!([{ "path": "src/login.ts", "additions": 1, "deletions": 1, "binary": false }])
    );
    assert_eq!(
        asked[0].input["commits"][0]["subject"],
        "DEV-12 Fix the login page"
    );
    assert_eq!(asked[0].input["forced"], false);
    // The API heard of it, and the mirror has it.
    let pushes = s.api.pushes.lock().unwrap().clone();
    assert_eq!(pushes.len(), 1);
    assert_eq!(pushes[0]["branch"], BRANCH);
    assert_eq!(pushes[0]["after"], tip);
    assert_eq!(
        pushes[0]["before"],
        "0000000000000000000000000000000000000000"
    );
    assert_eq!(pushes[0]["commits"], 1);
    let mirror = s.proxy.mirrors().path("ws-1", "acme/app");
    assert_eq!(
        ok(&mirror, &format!("git rev-parse refs/heads/{BRANCH}")).await,
        tip
    );
    assert_eq!(
        s.proxy.access(TOKEN).unwrap().pushed().as_deref(),
        Some(tip.as_str())
    );

    // Nothing more to push: the end of a run with no new work asks nobody.
    let (_, out, _) = s.finish().await;
    assert_eq!(out, "nothing to push");
    assert_eq!(s.person.asked.lock().unwrap().len(), 1);
    // A context without `branchMade` (an older API): the branch was made, so nothing says so.
    assert!(s.checkout.branch_made);
    assert!(s.branches_heard().is_empty());
}

/// A fresh run id: the runner keeps checkouts by run.
fn new_run() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// contracts/github.md, "Checkouts": without its branch made, the repo starts detached at the
/// base's tip with no branch of its own, and a run that only reads ends with nothing to commit,
/// push or tell.
#[tokio::test]
async fn without_its_branch_made_a_checkout_starts_detached_and_a_run_that_only_reads_makes_none() {
    let s = setup_for(json!({}), &new_run(), Some(false)).await;
    assert!(!s.checkout.branch_made);
    let (code, out, err) = s.check_out().await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "detached at origin/main");
    let repo = s.repo();
    assert_eq!(ok(&repo, "git rev-parse --abbrev-ref HEAD").await, "HEAD");
    assert_eq!(ok(&repo, "git for-each-ref refs/heads").await, "");
    assert_eq!(
        ok(&repo, "git rev-parse HEAD").await,
        s.upstream_tip("main").await.unwrap()
    );
    assert_eq!(
        std::fs::read_to_string(repo.join("src/login.ts")).unwrap(),
        "login\n"
    );

    assert!(s.end_of_run().await.is_empty());
    assert_eq!(ok(&repo, "git for-each-ref refs/heads").await, "");
    assert_eq!(s.upstream_tip(BRANCH).await, None);
    assert!(s.api.pushes.lock().unwrap().is_empty());
    assert!(s.branches_heard().is_empty());
    assert!(s.person.asked.lock().unwrap().is_empty());
}

/// contracts/github.md, "Checkouts": the run's end makes the branch where there is work, keeping
/// it, then commits and pushes as always; the API hears the branch was made once (the push
/// through the proxy tells it, and the run's end, sharing its report, doesn't again).
#[tokio::test]
async fn the_runs_end_makes_the_branch_where_there_is_work_commits_pushes_and_tells_the_api_once() {
    let s = setup_for(json!({}), &new_run(), Some(false)).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    std::fs::write(repo.join("src/login.ts"), "login, fixed\n").unwrap();

    assert!(s.end_of_run().await.is_empty());
    assert_eq!(ok(&repo, "git rev-parse --abbrev-ref HEAD").await, BRANCH);
    let tip = s
        .upstream_tip(BRANCH)
        .await
        .expect("the branch is on GitHub");
    assert_eq!(
        ok(
            &s.upstream,
            &format!("git log -1 --format='%an <%ae>|%s' {tip}")
        )
        .await,
        "Claude Code for Alex Morgan <agents@otterflo.invalid>|DEV-12 Fix the login page"
    );
    let pushes = s.api.pushes.lock().unwrap().clone();
    assert_eq!(pushes.len(), 1);
    assert_eq!(
        pushes[0]["before"],
        "0000000000000000000000000000000000000000"
    );
    assert_eq!(
        s.branches_heard(),
        [(s.run.clone(), MOUNT.to_string(), BRANCH.to_string())]
    );

    // More work and another end in the run: pushed, and not told again.
    std::fs::write(repo.join("src/login.ts"), "login, fixed twice\n").unwrap();
    assert!(s.end_of_run().await.is_empty());
    assert_eq!(s.api.pushes.lock().unwrap().len(), 2);
    assert_eq!(s.branches_heard().len(), 1);
}

/// contracts/github.md, "Checkouts": a stopped run under Ask asks nobody. Its end commits what
/// the agent left, makes the branch and tells the API so, but pushes nothing and puts no card to
/// the person; the work stays committed in the checkout.
#[tokio::test]
async fn a_stopped_runs_end_under_ask_commits_and_asks_nobody() {
    let s = setup_for(json!({ "git_push": "ask" }), &new_run(), Some(false)).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    std::fs::write(repo.join("src/login.ts"), "login, half fixed\n").unwrap();
    let refused = git_worktree::refuses_at_end(true, otterflo_runner::rules::Rule::Ask);
    let notes = s.end_of_run_refusing(refused).await;
    assert_eq!(
        notes,
        [format!(
            "The branch {BRANCH} was not pushed to acme/app: the run stopped before anyone answered."
        )]
    );
    assert!(s.person.asked.lock().unwrap().is_empty(), "nobody is asked");
    assert_eq!(s.upstream_tip(BRANCH).await, None);
    assert!(s.api.pushes.lock().unwrap().is_empty());
    assert_eq!(ok(&repo, "git rev-parse --abbrev-ref HEAD").await, BRANCH);
    assert_eq!(
        ok(&repo, "git log -1 --format=%s").await,
        "DEV-12 Fix the login page"
    );
    assert_eq!(ok(&repo, "git status --porcelain").await, "");
    assert_eq!(
        s.branches_heard(),
        [(s.run.clone(), MOUNT.to_string(), BRANCH.to_string())]
    );
}

/// A branch the run made but couldn't push (pushes Off): the run's end still tells the API it
/// was made, so the conversation shows it as not pushed yet.
#[tokio::test]
async fn a_branch_the_run_made_and_could_not_push_is_told_at_the_runs_end() {
    let s = setup_for(json!({ "git_push": "off" }), &new_run(), Some(false)).await;
    assert_eq!(s.check_out().await.0, 0);
    std::fs::write(s.repo().join("README.md"), "# App, fixed\n").unwrap();
    let notes = s.end_of_run().await;
    assert_eq!(notes.len(), 1, "{notes:?}");
    assert!(notes[0].contains("was not pushed"), "{notes:?}");
    assert_eq!(s.upstream_tip(BRANCH).await, None);
    assert_eq!(
        s.branches_heard(),
        [(s.run.clone(), MOUNT.to_string(), BRANCH.to_string())]
    );
}

/// contracts/github.md, "Checkouts": the agent pushes the conversation's branch mid-run from the
/// detached HEAD (`git push origin HEAD:refs/heads/<branch>`). The proxy takes it as a new
/// branch (its lease: it must not exist yet), and the API hears it was made, once; the run's end
/// makes the local branch there and tells it nothing new.
#[tokio::test]
async fn a_push_from_the_detached_head_makes_the_branch_on_github_and_tells_the_api_once() {
    let s = setup_for(json!({}), &new_run(), Some(false)).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    ok(
        &repo,
        "printf 'login, fixed\\n' > src/login.ts && git commit -qam 'Fix the login page'",
    )
    .await;
    assert_eq!(ok(&repo, "git rev-parse --abbrev-ref HEAD").await, "HEAD");
    let (code, out, err) = sh(
        &repo,
        &format!("git push origin HEAD:refs/heads/{BRANCH}"),
        &[],
    )
    .await;
    assert_eq!(code, 0, "{out}\n{err}");
    let head = ok(&repo, "git rev-parse HEAD").await;
    assert_eq!(s.upstream_tip(BRANCH).await.as_deref(), Some(head.as_str()));
    let pushes = s.api.pushes.lock().unwrap().clone();
    assert_eq!(pushes.len(), 1);
    assert_eq!(
        pushes[0]["before"],
        "0000000000000000000000000000000000000000"
    );
    assert_eq!(
        s.branches_heard(),
        [(s.run.clone(), MOUNT.to_string(), BRANCH.to_string())]
    );
    // Still no local branch: the run's end makes it at that commit, with nothing more to push.
    assert_eq!(ok(&repo, "git for-each-ref refs/heads").await, "");
    assert!(s.end_of_run().await.is_empty());
    assert_eq!(ok(&repo, "git rev-parse --abbrev-ref HEAD").await, BRANCH);
    assert_eq!(ok(&repo, "git rev-parse HEAD").await, head);
    assert_eq!(s.api.pushes.lock().unwrap().len(), 1);
    assert_eq!(s.branches_heard().len(), 1);
    // A later push of it, now from the branch: a push as any, and not told again.
    ok(
        &repo,
        "printf 'more\\n' >> README.md && git commit -qam 'More' && git push -q origin HEAD",
    )
    .await;
    assert_eq!(s.api.pushes.lock().unwrap().len(), 2);
    assert_eq!(s.branches_heard().len(), 1);
}

/// `branchMade: true`: the checkout is on the branch and the run ends as before; nothing tells
/// the API the branch was made.
#[tokio::test]
async fn with_its_branch_made_the_checkout_is_on_it_and_ends_as_before() {
    let s = setup_for(json!({}), &new_run(), Some(true)).await;
    assert!(s.checkout.branch_made);
    let (code, out, err) = s.check_out().await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "checked-out origin/main");
    let repo = s.repo();
    assert_eq!(ok(&repo, "git symbolic-ref --short HEAD").await, BRANCH);
    std::fs::write(repo.join("src/login.ts"), "login, fixed\n").unwrap();
    let (code, out, err) = s.finish().await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "committed\npushed 1");
    assert!(s.upstream_tip(BRANCH).await.is_some());
    assert_eq!(s.api.pushes.lock().unwrap().len(), 1);
    assert!(s.end_of_run().await.is_empty());
    assert!(s.branches_heard().is_empty());
}

#[tokio::test]
async fn pushes_go_to_the_runs_branch_only_and_a_no_leaves_github_as_it_was() {
    let s = setup(json!({ "git_push": "ask" })).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    ok(
        &repo,
        "printf 'more\\n' >> README.md && git commit -qam 'More docs'",
    )
    .await;

    // Another branch, a tag, a delete: refused before anything is received, and nobody is asked.
    for refspec in [
        "HEAD:refs/heads/main",
        "HEAD:refs/tags/v1",
        &format!(":refs/heads/{BRANCH}"),
    ] {
        let (code, out, err) = sh(&repo, &format!("git push origin '{refspec}'"), &[]).await;
        assert_ne!(code, 0, "{refspec}: {out}");
        assert!(err.contains("[remote rejected]"), "{refspec}: {err}");
    }
    let (_, _, err) = sh(&repo, "git push origin HEAD:refs/heads/main", &[]).await;
    assert!(
        err.contains(&format!("pushes go to {BRANCH} only")),
        "{err}"
    );
    assert!(s.person.asked.lock().unwrap().is_empty());
    assert_eq!(
        s.upstream_tip("main").await,
        Some(ok(&s.dir.0, "git -C upstream.git rev-parse main").await)
    );

    // The person says no: GitHub stays as it was, and git says why.
    *s.person.answer.lock().unwrap() = answer(Decision::Deny, Some("Not yet, tests first."));
    let (code, _, err) = sh(&repo, "git push origin HEAD", &[]).await;
    assert_ne!(code, 0);
    assert!(
        err.contains("Alex Morgan said no: Not yet, tests first."),
        "{err}"
    );
    assert!(
        err.contains("Otterflo: waiting for Alex Morgan to approve this push"),
        "{err}"
    );
    assert_eq!(s.upstream_tip(BRANCH).await, None);
    assert!(s.api.pushes.lock().unwrap().is_empty());

    // "Always allow": this push and the run's later ones go.
    *s.person.answer.lock().unwrap() = answer(Decision::AlwaysAllow, None);
    let (code, _, err) = sh(&repo, "git push origin HEAD", &[]).await;
    assert_eq!(code, 0, "{err}");
    ok(&repo, "printf 'even more\\n' >> README.md && git commit -qam 'Even more' && git push -q origin HEAD").await;
    assert_eq!(s.person.asked.lock().unwrap().len(), 2);
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );

    // Rewriting the branch asks again, Always allow or not (rule `git_force_push`), and the card
    // says so; once allowed, it goes.
    *s.person.answer.lock().unwrap() = answer(Decision::AllowOnce, None);
    ok(
        &repo,
        "git commit -q --amend -m 'Even more, reworded' && git push -q -f origin HEAD",
    )
    .await;
    let asked = s.person.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 3);
    assert_eq!(asked[2].input["forced"], true);
    assert!(
        asked[2].details.ends_with(", rewriting it."),
        "{}",
        asked[2].details
    );
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );
    assert_eq!(s.api.pushes.lock().unwrap().last().unwrap()["forced"], true);
}

/// contracts/agent-swarms.md, "Repos": a helper's commits that change files outside its scope
/// in the repo are refused before anything leaves, naming them; the person is never asked, and
/// GitHub stays as it was. Commits inside its scope go as any run's.
#[tokio::test]
async fn a_helpers_push_outside_its_scope_is_refused_before_anything_leaves() {
    let swarm = json!({ "role": "helper", "depth": 1, "canStartHelpers": false,
        "helper": { "leadAgent": "Claude Code", "combine": "lead_branch",
                    "scope": { "write": ["/Engineering/projects/app/src"], "shared": [] } } });
    let s = setup_with(
        json!({ "git_push": "ask" }),
        &new_run(),
        None,
        Some(swarm),
        None,
    )
    .await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    ok(
        &repo,
        "printf 'login, fixed\\n' > src/login.ts && git commit -qam 'Fix the login' && printf 'more\\n' >> README.md && git commit -qam 'Docs too'",
    )
    .await;
    let (code, _, err) = sh(&repo, "git push origin HEAD", &[]).await;
    assert_ne!(code, 0);
    assert!(
        err.contains(
            "it changes files outside this helper's scope: README.md (it may change only src)"
        ),
        "{err}"
    );
    assert!(s.person.asked.lock().unwrap().is_empty());
    assert_eq!(s.upstream_tip(BRANCH).await, None);
    assert!(s.api.pushes.lock().unwrap().is_empty());

    // Without the commit outside its scope, the push goes, after the person's yes.
    ok(&repo, "git reset -q --hard HEAD~1").await;
    let (code, _, err) = sh(&repo, "git push origin HEAD", &[]).await;
    assert_eq!(code, 0, "{err}");
    assert_eq!(s.person.asked.lock().unwrap().len(), 1);
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );
}

#[tokio::test]
async fn takes_only_the_runs_own_token_serves_fetches_from_the_mirror_and_keeps_a_sessions_checkout()
 {
    let s = setup(json!({})).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();

    // Without the run's token, or with another, git gets nothing.
    for header in [
        "",
        "-c http.extraHeader='Authorization: Bearer ofg_someone-else'",
    ] {
        let script = format!(
            "git -c include.path=/dev/null {header} ls-remote {}",
            s.checkout.url
        );
        let (code, _, err) = sh(&s.dir.0, &script, &[]).await;
        assert_ne!(code, 0, "{script}: {err}");
        assert!(!err.contains(BRANCH), "{err}");
    }

    // New work upstream reaches the checkout through the mirror.
    ok(&s.dir.0, "cd seed && printf 'b\\n' > b.md && git add -A && git -c user.name=Sam -c user.email=sam@acme.example commit -qm 'Upstream' && git push -q ../upstream.git main").await;
    ok(&repo, "git fetch -q origin").await;
    assert_eq!(
        ok(&repo, "git rev-parse refs/remotes/origin/main").await,
        s.upstream_tip("main").await.unwrap()
    );

    // A session's next run: the checkout is kept as it is, with the agent's unsaved work.
    std::fs::write(repo.join("wip.txt"), "unsaved\n").unwrap();
    let (code, out, err) = s.check_out().await;
    assert_eq!(code, 0, "{err}");
    assert!(out.starts_with("kept"), "{out}");
    assert_eq!(
        std::fs::read_to_string(repo.join("wip.txt")).unwrap(),
        "unsaved\n"
    );

    // When the run ends its tokens stop working.
    s.proxy.close(RUN);
    assert!(s.proxy.access(TOKEN).is_none());
    let (code, _, _) = sh(&repo, "git fetch -q origin", &[]).await;
    assert_ne!(code, 0);
}

/// Run host names (contracts/agent-runs.md, "Run host names"): with them on, the run's token
/// works only on its sandbox's own name, as the edge passes it on. A token planted in another
/// sandbox gets nothing there.
#[tokio::test]
async fn with_run_host_names_takes_the_runs_token_only_on_its_sandboxs_name() {
    use otterflo_runner::run_hosts;
    let s = setup(json!({})).await;
    s.proxy.check_hosts(run_hosts::HostCheck {
        header: run_hosts::DEFAULT_HEADER.into(),
    });
    run_hosts::bind(RUN, "gitlabelmine0000");
    let ls_remote = |reached: &str| {
        format!(
            "git -c include.path=/dev/null -c http.extraHeader='Authorization: Bearer {TOKEN}' -c http.extraHeader='{}: {reached}' ls-remote {}",
            run_hosts::DEFAULT_HEADER,
            s.checkout.url
        )
    };
    let (code, out, err) = sh(
        &s.dir.0,
        &ls_remote("gitlabelmine0000.git.run.otterflo.example"),
        &[],
    )
    .await;
    assert_eq!(code, 0, "{err}");
    assert!(out.contains("refs/heads/main"), "{out}");
    for reached in [
        "gitlabeltheirs00.git.run.otterflo.example",
        "git.run.otterflo.example",
    ] {
        let (code, _, err) = sh(&s.dir.0, &ls_remote(reached), &[]).await;
        assert_ne!(code, 0, "{reached}");
        assert!(err.contains("another sandbox"), "{reached}: {err}");
    }
    run_hosts::forget(RUN);
    let (code, _, err) = sh(
        &s.dir.0,
        &ls_remote("gitlabelmine0000.git.run.otterflo.example"),
        &[],
    )
    .await;
    assert_ne!(code, 0, "{err}");
}

#[tokio::test]
async fn a_push_rule_of_off_refuses_every_push_and_full_access_asks_nobody() {
    let off = setup(json!({ "git_push": "off" })).await;
    assert_eq!(off.check_out().await.0, 0);
    let repo = off.repo();
    ok(&repo, "printf 'x\\n' >> README.md && git commit -qam 'X'").await;
    let (code, _, err) = sh(&repo, "git push origin HEAD", &[]).await;
    assert_ne!(code, 0);
    assert!(err.contains("turned off"), "{err}");
    assert!(off.person.asked.lock().unwrap().is_empty());
    assert_eq!(off.upstream_tip(BRANCH).await, None);

    let open = setup(json!({ "*": "allowed" })).await;
    assert_eq!(open.check_out().await.0, 0);
    let repo = open.repo();
    ok(
        &repo,
        "printf 'x\\n' >> README.md && git commit -qam 'X' && git push -q origin HEAD",
    )
    .await;
    assert!(open.person.asked.lock().unwrap().is_empty());
    assert!(open.upstream_tip(BRANCH).await.is_some());
}

/// contracts/agent-runs.md, "Plan first": while the run plans, a push is refused in the plan's
/// words and GitHub keeps the branch as it was, at once while no approval can be on its way.
/// Once a held call (its plan card) was answered, a push waits for the approval's `rules`
/// control, which lets pushes go by the approved rules from then on.
#[tokio::test]
async fn a_planning_runs_pushes_wait_for_its_plan_and_go_once_it_is_approved() {
    let approved = json!({ "*": "ask", "git_push": "allowed", "git_force_push": "ask" });
    let s = setup_with(
        json!({ "*": "ask", "git_push": "off", "git_force_push": "off" }),
        &new_run(),
        None,
        None,
        Some(json!({ "status": "planning", "rules": approved })),
    )
    .await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    ok(&repo, "printf 'x\\n' >> README.md && git commit -qam 'X'").await;
    let started = std::time::Instant::now();
    let (code, _, err) = sh(&repo, "git push origin HEAD", &[]).await;
    assert_ne!(code, 0);
    assert!(
        err.contains("pushes wait until your plan is approved"),
        "{err}"
    );
    assert!(started.elapsed() < otterflo_runner::rules::PLAN_WAIT);
    assert!(s.person.asked.lock().unwrap().is_empty());
    assert_eq!(s.upstream_tip(BRANCH).await, None);

    // The plan card is answered, and the approval lands while the next push waits: it goes,
    // asking nobody.
    s.rules.answered();
    let approving = s.rules.clone();
    let rules = serde_json::from_value(approved).unwrap();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(500)).await;
        approving.set(rules);
    });
    let (code, _, err) = sh(&repo, "git push -q origin HEAD", &[]).await;
    assert_eq!(code, 0, "{err}");
    assert!(s.person.asked.lock().unwrap().is_empty());
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );
}

/// With no rule, a push of the run's own branch goes without asking (decided 2026-12-03): the
/// person reviews at the pull request (contracts/github.md, "The push rule"). Other refs are
/// still refused.
#[tokio::test]
async fn with_no_push_rule_the_runs_branch_goes_without_asking() {
    let s = setup(json!({})).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    ok(
        &repo,
        "printf 'x\\n' >> README.md && git commit -qam 'X' && git push -q origin HEAD",
    )
    .await;
    assert!(s.person.asked.lock().unwrap().is_empty());
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );
    assert_eq!(s.api.pushes.lock().unwrap().len(), 1);
    let (code, _, err) = sh(&repo, "git push origin HEAD:refs/heads/main", &[]).await;
    assert_ne!(code, 0);
    assert!(
        err.contains(&format!("pushes go to {BRANCH} only")),
        "{err}"
    );
}

/// A push that rewrites the run's branch asks even where pushes go without asking (rule
/// `git_force_push`, Ask by default): an Always allow on its card counts once, a rule of Allowed
/// lets it go, and Off refuses it while ordinary pushes still go.
#[tokio::test]
async fn a_push_that_rewrites_the_branch_asks_unless_its_own_rule_allows_it() {
    let rewrite = "git commit -q --amend -m 'X, reworded' && git push -q -f origin HEAD";

    // No rules: the push goes, the rewrite asks; Always allow on it doesn't cover the next one.
    let s = setup_for(json!({}), &new_run(), None).await;
    assert_eq!(s.check_out().await.0, 0);
    let repo = s.repo();
    ok(
        &repo,
        "printf 'x\\n' >> README.md && git commit -qam 'X' && git push -q origin HEAD",
    )
    .await;
    assert!(s.person.asked.lock().unwrap().is_empty());
    *s.person.answer.lock().unwrap() = answer(Decision::AlwaysAllow, None);
    ok(&repo, rewrite).await;
    ok(
        &repo,
        "git commit -q --amend -m 'X, again' && git push -q -f origin HEAD",
    )
    .await;
    let asked = s.person.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 2);
    assert!(
        asked
            .iter()
            .all(|card| card.tool == "git_push" && card.input["forced"] == true)
    );
    // Ordinary pushes still go without asking.
    ok(
        &repo,
        "printf 'y\\n' >> README.md && git commit -qam 'Y' && git push -q origin HEAD",
    )
    .await;
    assert_eq!(s.person.asked.lock().unwrap().len(), 2);
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );

    // A rule of Allowed: rewrites go too, asking nobody.
    let open = setup_for(json!({ "git_force_push": "allowed" }), &new_run(), None).await;
    assert_eq!(open.check_out().await.0, 0);
    let repo = open.repo();
    ok(
        &repo,
        "printf 'x\\n' >> README.md && git commit -qam 'X' && git push -q origin HEAD",
    )
    .await;
    ok(&repo, rewrite).await;
    assert!(open.person.asked.lock().unwrap().is_empty());
    assert_eq!(
        open.api.pushes.lock().unwrap().last().unwrap()["forced"],
        true
    );

    // Off: the rewrite is refused and GitHub keeps the branch; ordinary pushes go.
    let off = setup_for(json!({ "git_force_push": "off" }), &new_run(), None).await;
    assert_eq!(off.check_out().await.0, 0);
    let repo = off.repo();
    ok(
        &repo,
        "printf 'x\\n' >> README.md && git commit -qam 'X' && git push -q origin HEAD",
    )
    .await;
    let before = off.upstream_tip(BRANCH).await;
    assert!(before.is_some());
    let (code, _, err) = sh(&repo, rewrite, &[]).await;
    assert_ne!(code, 0);
    assert!(
        err.contains("rewriting a pushed branch is turned off"),
        "{err}"
    );
    assert!(off.person.asked.lock().unwrap().is_empty());
    assert_eq!(off.upstream_tip(BRANCH).await, before);
}

#[tokio::test]
async fn a_huge_repo_is_checked_out_sparse_with_its_top_level_files_only() {
    let mut s = setup(json!({})).await;
    // The runner decides from the mirror (more than 20,000 files or 256 MiB at the base branch's
    // tip); the script does what it says.
    s.checkout.sparse = true;
    let (code, out, err) = s.check_out().await;
    assert_eq!(code, 0, "{out}\n{err}");
    let repo = s.repo();
    assert!(repo.join("README.md").exists());
    assert!(!repo.join("src/login.ts").exists());
    ok(&repo, "git sparse-checkout add src").await;
    assert_eq!(
        std::fs::read_to_string(repo.join("src/login.ts")).unwrap(),
        "login\n"
    );
}

/// A huge repo whose branch isn't made yet: sparse and detached alike, and the run's end makes
/// the branch from there.
#[tokio::test]
async fn a_huge_repo_without_its_branch_made_is_checked_out_sparse_and_detached() {
    let mut s = setup_for(json!({}), &new_run(), Some(false)).await;
    s.checkout.sparse = true;
    let (code, out, err) = s.check_out().await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "detached at origin/main");
    let repo = s.repo();
    assert!(repo.join("README.md").exists());
    assert!(!repo.join("src/login.ts").exists());
    assert_eq!(ok(&repo, "git for-each-ref refs/heads").await, "");
    ok(&repo, "git sparse-checkout add src").await;
    std::fs::write(repo.join("src/login.ts"), "login, fixed\n").unwrap();
    assert!(s.end_of_run().await.is_empty());
    assert!(s.upstream_tip(BRANCH).await.is_some());
    assert_eq!(s.branches_heard().len(), 1);
}

/// A run on a person's or a team's own server (contracts/run-locations.md, "Repos on a server"):
/// its runner opened nothing here, so the deployment's proxy asks the API about the run its
/// token comes with, keeps the answer a while, holds its pushes for the API's card, and stops
/// taking its token once the API says the run ended.
#[tokio::test]
async fn takes_a_servers_runs_token_through_the_api_and_holds_its_pushes_for_the_apis_card() {
    let dir = TempDir::new();
    ok(&dir.0, "git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed && printf '# App\\n' > README.md && git -c user.name=Sam -c user.email=sam@acme.example add -A && git -c user.name='Sam Taylor' -c user.email=sam@acme.example commit -q -m 'First commit' && git push -q ../upstream.git main").await;
    let upstream = dir.0.join("upstream.git");
    let proxy = GitProxy::start(GitProxyOptions {
        host: "127.0.0.1".into(),
        port: 0,
        public_url: None,
        mirror_dir: dir.0.join("mirrors"),
        fresh: Duration::from_millis(0),
    })
    .await
    .unwrap();
    let api = Arc::new(FakeApi::new(upstream.clone()));
    // Long enough for the checkout's requests on a busy machine, short enough to wait out.
    let fresh = Duration::from_secs(4);
    proxy.take_servers_runs_for(api.clone(), fresh);
    // The server's context, as the API gives it; the runner there makes its checkouts from it.
    let ctx = context(&proxy, json!({}));
    *api.remote.lock().unwrap() = Ok(json!({
        "runId": RUN,
        "runnerId": "9c0d1e2f-0000-4000-8000-000000000003",
        "agent": { "id": "claude-code", "name": "Claude Code" },
        "person": { "userId": "u1", "name": "Alex Morgan" },
        // A rule of Ask the person saved: with none, the push would go without a card.
        "gitPush": "ask",
        "repos": [{
            "mountId": MOUNT, "path": "/Engineering/projects/app", "repo": "acme/app",
            "baseBranch": "main", "branch": BRANCH,
            "gitProxyUrl": ctx.repos[0].git_proxy_url, "gitToken": TOKEN,
            "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" },
            "commitMessage": "DEV-12 Fix the login page",
        }],
    }));
    let mut checkouts = git_worktree::server_checkouts(&ctx).unwrap();
    let checkout = checkouts.remove(0);
    let settings = dir.0.join("run-settings.config");
    std::fs::write(&settings, git_worktree::settings_file(&checkout).content).unwrap();
    let workdir = dir.0.join("workspace");
    std::fs::create_dir_all(&workdir).unwrap();
    let repo = workdir.join(&checkout.relative);

    // The token without its run: nothing, and the API isn't asked.
    let script = format!(
        "git -c include.path=/dev/null -c http.extraHeader='Authorization: Bearer {TOKEN}' ls-remote {}",
        checkout.url
    );
    let (code, _, err) = sh(&dir.0, &script, &[]).await;
    assert_ne!(code, 0, "{err}");
    assert!(api.remote_calls.lock().unwrap().is_empty());
    // Nor with a token that isn't one the API makes, or a run id that isn't a UUID: the proxy
    // never asks the API, so made-up requests can't fill its memory or the API's queue.
    for (token, run) in [
        ("ofg_short", RUN),
        ("ofg_test-token-for-the-run-0123456789abcdefghi!", RUN),
        (TOKEN, "run-1"),
        (TOKEN, "6A1B2C3D00004000800000000000000001"),
    ] {
        let script = format!(
            "git -c include.path=/dev/null -c http.extraHeader='Authorization: Bearer {token}' -c http.extraHeader='Otterflo-Run: {run}' ls-remote {}",
            checkout.url
        );
        let (code, _, err) = sh(&dir.0, &script, &[]).await;
        assert_ne!(code, 0, "{err}");
    }
    assert!(api.remote_calls.lock().unwrap().is_empty());

    // The checkout, as the server's sandbox makes it: the API is asked once for all its requests.
    let (code, out, err) = sh(
        &workdir,
        CHECK_OUT,
        &[
            repo.to_str().unwrap(),
            &checkout.url,
            "main",
            BRANCH,
            settings.to_str().unwrap(),
            "0",
            "",
        ],
    )
    .await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "checked-out origin/main");
    assert_eq!(*api.remote_calls.lock().unwrap(), [RUN]);
    let access = proxy.access(TOKEN).expect("the server's run's token is in");
    assert!(access.from_server());
    // Kept per workspace, or, when the API doesn't say which, per runner.
    assert!(
        access.mirror.starts_with(
            dir.0
                .join("mirrors")
                .join("runner-9c0d1e2f-0000-4000-8000-000000000003")
        )
    );

    // A push asks through the API's card, and "Always allow" stops asking for the rest of the run.
    *api.held_answer.lock().unwrap() = answer(Decision::AlwaysAllow, None);
    std::fs::write(repo.join("README.md"), "# App, fixed\n").unwrap();
    let finish = |dir: PathBuf| async move {
        commit_and_push(
            &dir.clone(),
            &[
                dir.to_str().unwrap(),
                BRANCH,
                "main",
                "DEV-12 Fix the login page",
                "",
            ],
        )
        .await
    };
    let (code, out, err) = finish(repo.clone()).await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert!(out.contains("pushed 1"), "{out}\n{err}");
    let held = api.held.lock().unwrap().clone();
    assert_eq!(held.len(), 1);
    assert_eq!(held[0].tool, "git_push");
    assert_eq!(held[0].title, format!("Push 1 commit to {BRANCH}"));
    assert_eq!(
        held[0].details,
        format!(
            "Claude Code wants to push 1 commit to acme/app on GitHub, on the branch {BRANCH}."
        )
    );
    assert_eq!(held[0].input["files"], json!(["README.md"]));
    // Not a helper: no files of its own go with the card, and the API checks no scope.
    assert_eq!(*api.pushed.lock().unwrap(), [None]);
    let tip = ok(&upstream, &format!("git rev-parse refs/heads/{BRANCH}")).await;
    assert_eq!(api.pushes.lock().unwrap()[0]["after"], tip);
    std::fs::write(repo.join("README.md"), "# App, fixed twice\n").unwrap();
    let (code, out, err) = finish(repo.clone()).await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert!(out.contains("pushed 1"), "{out}\n{err}");
    assert_eq!(api.held.lock().unwrap().len(), 1, "always allowed");

    // A token it doesn't know, with another run's id: the API says no such server run, and git
    // gets nothing. (The run's own token goes by the run it was taken for, whatever id comes with it.)
    let other = "6a1b2c3d-0000-4000-8000-0000000000ff";
    let script = format!(
        "git -c include.path=/dev/null -c http.extraHeader='Authorization: Bearer ofg_someone-else-0123456789abcdefghijklmnopqrst' -c http.extraHeader='Otterflo-Run: {other}' ls-remote {}",
        checkout.url
    );
    let (code, _, _) = sh(&dir.0, &script, &[]).await;
    assert_ne!(code, 0);
    assert!(
        api.remote_calls
            .lock()
            .unwrap()
            .contains(&other.to_string())
    );

    // The run ends: once the answer is older than it is kept, the token stops working, and its
    // push repo goes.
    *api.remote.lock().unwrap() = Err(409);
    tokio::time::sleep(fresh + Duration::from_millis(100)).await;
    let (code, _, err) = sh(&repo, "git fetch -q origin", &[]).await;
    assert_ne!(code, 0, "{err}");
    assert!(proxy.access(TOKEN).is_none());
    let pushes = access.mirror.with_extension("pushes");
    assert!(
        std::fs::read_dir(&pushes).map(|d| d.count()).unwrap_or(0) == 0,
        "the run's push repo is gone"
    );
}

/// A server's run whose branch isn't made yet (contracts/run-locations.md, "Repos on a server"):
/// its checkout through the deployment's proxy starts detached, its end makes the branch and
/// pushes it, and the API hears it was made once, from the server's runner (here, its report with
/// the API), never from the deployment's proxy, which only sees the push.
#[tokio::test]
async fn a_servers_run_without_its_branch_made_starts_detached_and_its_runner_tells_the_api() {
    let dir = TempDir::new();
    ok(&dir.0, "git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed && printf '# App\\n' > README.md && git -c user.name=Sam -c user.email=sam@acme.example add -A && git -c user.name='Sam Taylor' -c user.email=sam@acme.example commit -q -m 'First commit' && git push -q ../upstream.git main").await;
    let upstream = dir.0.join("upstream.git");
    let proxy = GitProxy::start(GitProxyOptions {
        host: "127.0.0.1".into(),
        port: 0,
        public_url: None,
        mirror_dir: dir.0.join("mirrors"),
        fresh: Duration::from_millis(0),
    })
    .await
    .unwrap();
    let run = new_run();
    let api = Arc::new(FakeApi::for_run(upstream.clone(), &run));
    proxy.take_servers_runs_for(api.clone(), Duration::from_secs(30));
    let ctx = context_for(&proxy, json!({}), &run, Some(false));
    *api.remote.lock().unwrap() = Ok(json!({
        "runId": run,
        "runnerId": "9c0d1e2f-0000-4000-8000-000000000003",
        "agent": { "id": "claude-code", "name": "Claude Code" },
        "person": { "userId": "u1", "name": "Alex Morgan" },
        "gitPush": "allowed",
        "repos": [{
            "mountId": MOUNT, "path": "/Engineering/projects/app", "repo": "acme/app",
            "baseBranch": "main", "branch": BRANCH, "branchMade": false,
            "gitProxyUrl": ctx.repos[0].git_proxy_url, "gitToken": TOKEN,
            "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" },
            "commitMessage": "DEV-12 Fix the login page",
        }],
    }));
    let mut checkout = git_worktree::server_checkouts(&ctx).unwrap().remove(0);
    assert!(!checkout.branch_made);
    // As `Coding` sets it on a server: the run's own API.
    checkout.report = git_worktree::BranchReport::new(api.clone());
    let settings = dir.0.join("run-settings.config");
    std::fs::write(&settings, git_worktree::settings_file(&checkout).content).unwrap();
    let workdir = dir.0.join("workspace");
    std::fs::create_dir_all(&workdir).unwrap();
    let repo = workdir.join(&checkout.relative);
    let (code, out, err) = sh(
        &workdir,
        CHECK_OUT,
        &[
            repo.to_str().unwrap(),
            &checkout.url,
            "main",
            BRANCH,
            settings.to_str().unwrap(),
            "0",
            "",
            "0",
        ],
    )
    .await;
    assert_eq!(code, 0, "{out}\n{err}");
    assert_eq!(out, "detached at origin/main");
    assert_eq!(ok(&repo, "git for-each-ref refs/heads").await, "");

    std::fs::write(repo.join("README.md"), "# App, fixed\n").unwrap();
    git_worktree::register(&run, vec![checkout]);
    let notes = git_worktree::finish(
        &HostSandbox,
        &run,
        workdir.to_str().unwrap(),
        true,
        None,
        None,
    )
    .await;
    git_worktree::forget(&run);
    assert!(notes.is_empty(), "{notes:?}");
    assert_eq!(ok(&repo, "git rev-parse --abbrev-ref HEAD").await, BRANCH);
    assert_eq!(
        ok(
            &upstream,
            &format!("git log -1 --format=%s refs/heads/{BRANCH}")
        )
        .await,
        "DEV-12 Fix the login page"
    );
    assert_eq!(api.pushes.lock().unwrap().len(), 1);
    assert_eq!(
        *api.branches.lock().unwrap(),
        [(run.clone(), MOUNT.to_string(), BRANCH.to_string())]
    );
    proxy.stop();
}

/// A helper on a server (contracts/github.md, "Agents a run starts"), checked out through the
/// deployment's proxy as its server's sandbox does: its scope is the repo's `src`, and its pushes
/// ask (a rule of Ask its person saved; with none they'd go without a card).
struct ServerHelper {
    dir: TempDir,
    upstream: PathBuf,
    proxy: GitProxy,
    api: Arc<FakeApi>,
    /// The checkout in the server's sandbox.
    repo: PathBuf,
}

impl ServerHelper {
    async fn start() -> ServerHelper {
        let dir = TempDir::new();
        ok(&dir.0, "git init -q --bare -b main upstream.git && git init -q -b main seed && cd seed && printf '# App\\n' > README.md && mkdir -p src && printf 'login\\n' > src/login.ts && git -c user.name=Sam -c user.email=sam@acme.example add -A && git -c user.name='Sam Taylor' -c user.email=sam@acme.example commit -q -m 'First commit' && git push -q ../upstream.git main").await;
        let upstream = dir.0.join("upstream.git");
        let proxy = GitProxy::start(GitProxyOptions {
            host: "127.0.0.1".into(),
            port: 0,
            public_url: None,
            mirror_dir: dir.0.join("mirrors"),
            fresh: Duration::from_millis(0),
        })
        .await
        .unwrap();
        let run = new_run();
        let api = Arc::new(FakeApi::for_run(upstream.clone(), &run));
        proxy.take_servers_runs_for(api.clone(), Duration::from_secs(30));
        let ctx = context_for(&proxy, json!({}), &run, None);
        *api.remote.lock().unwrap() = Ok(json!({
            "runId": run,
            "runnerId": "9c0d1e2f-0000-4000-8000-000000000003",
            "workspaceId": "ws-1",
            "agent": { "id": "opencode", "name": "OpenCode" },
            "person": { "userId": "u1", "name": "Alex Morgan" },
            "gitPush": "ask",
            // Its context's `swarm.helper.scope`: the repo's src folder, spelled as the rule allows.
            "helperScope": { "write": ["/engineering/Projects/app/src/"], "shared": [] },
            "repos": [{
                "mountId": MOUNT, "path": "/Engineering/projects/app", "repo": "acme/app",
                "baseBranch": "main", "branch": BRANCH,
                "gitProxyUrl": ctx.repos[0].git_proxy_url, "gitToken": TOKEN,
                "author": { "name": "OpenCode for Alex Morgan", "email": "agents@otterflo.invalid" },
                "commitMessage": "DEV-12 Fix the login page",
                "writePaths": ["src"],
            }],
        }));
        let checkout = git_worktree::server_checkouts(&ctx).unwrap().remove(0);
        let settings = dir.0.join("run-settings.config");
        std::fs::write(&settings, git_worktree::settings_file(&checkout).content).unwrap();
        let workdir = dir.0.join("workspace");
        std::fs::create_dir_all(&workdir).unwrap();
        let repo = workdir.join(&checkout.relative);
        let (code, out, err) = sh(
            &workdir,
            CHECK_OUT,
            &[
                repo.to_str().unwrap(),
                &checkout.url,
                "main",
                BRANCH,
                settings.to_str().unwrap(),
                "0",
                "",
            ],
        )
        .await;
        assert_eq!(code, 0, "{out}\n{err}");
        assert!(proxy.access(TOKEN).expect("taken").from_server());
        ServerHelper {
            dir,
            upstream,
            proxy,
            api,
            repo,
        }
    }

    async fn push(&self) -> (i32, String) {
        let (code, _, err) = sh(&self.repo, "git push origin HEAD", &[]).await;
        (code, err)
    }

    async fn upstream_tip(&self) -> Option<String> {
        let (code, out, _) = sh(
            &self.upstream,
            &format!("git rev-parse --verify --quiet refs/heads/{BRANCH}"),
            &[],
        )
        .await;
        (code == 0).then_some(out)
    }
}

/// contracts/github.md, "Agents a run starts": a helper on a server pushes through the
/// deployment's proxy, which holds it to the scope the API gives with its run (`helperScope`) as
/// it holds its own runs' helpers. Commits that change a file outside the scope are refused before
/// anyone is asked or anything leaves, naming the file; commits inside it go, after the API's card,
/// which gets the files the proxy checked.
#[tokio::test]
async fn the_deployments_proxy_holds_a_servers_helper_to_its_scope() {
    let s = ServerHelper::start().await;

    // One commit inside its scope, one outside: refused, naming the file outside, and nobody asked.
    ok(
        &s.repo,
        "printf 'login, fixed\\n' > src/login.ts && git commit -qam 'Fix the login' && printf 'more\\n' >> README.md && git commit -qam 'Docs too'",
    )
    .await;
    let (code, err) = s.push().await;
    assert_ne!(code, 0);
    assert!(
        err.contains(
            "it changes files outside this helper's scope: README.md (it may change only src)"
        ),
        "{err}"
    );
    assert!(s.api.held.lock().unwrap().is_empty());
    assert_eq!(s.upstream_tip().await, None, "nothing left for GitHub");
    assert!(s.api.pushes.lock().unwrap().is_empty());

    // Without the commit outside its scope, the push goes after the API's card, which gets the
    // files the proxy checked, for the API's own check.
    ok(&s.repo, "git reset -q --hard HEAD~1").await;
    let (code, err) = s.push().await;
    assert_eq!(code, 0, "{err}");
    let held = s.api.held.lock().unwrap().clone();
    assert_eq!(held.len(), 1);
    assert_eq!(held[0].input["files"], json!(["src/login.ts"]));
    assert_eq!(
        *s.api.pushed.lock().unwrap(),
        [Some(vec!["src/login.ts".to_string()])]
    );
    assert_eq!(
        s.upstream_tip().await,
        Some(ok(&s.repo, "git rev-parse HEAD").await)
    );
    assert_eq!(s.api.pushes.lock().unwrap().len(), 1);
    s.proxy.stop();
}

/// contracts/github.md, "Agents a run starts": a helper that merged its base into a branch it had
/// pushed sends its person the branch's diff, the base's files included, and the API the files its
/// own commits change, which the proxy checked: those are what the API checks again, so a push the
/// proxy passed isn't refused there for the base's files.
#[tokio::test]
async fn a_servers_helper_that_merged_its_base_sends_its_own_files_with_its_card() {
    let s = ServerHelper::start().await;
    ok(
        &s.repo,
        "printf 'login, fixed\\n' > src/login.ts && git commit -qam 'Fix the login'",
    )
    .await;
    let (code, err) = s.push().await;
    assert_eq!(code, 0, "{err}");

    // Someone changes README.md on main meanwhile; the helper merges main, then works on.
    let other = s.dir.0.join("other");
    ok(
        &s.dir.0,
        &format!("git clone -q {} other", s.upstream.display()),
    )
    .await;
    ok(&other, "printf '# App, by Sam\\n' > README.md && git -c user.name='Sam Taylor' -c user.email=sam@acme.example commit -qam 'Readme' && git push -q origin main").await;
    ok(
        &s.repo,
        "git fetch -q origin && git merge -q --no-edit origin/main && printf 'login, tested\\n' > src/login.ts && git commit -qam 'Test the login'",
    )
    .await;
    let (code, err) = s.push().await;
    assert_eq!(code, 0, "{err}");
    let held = s.api.held.lock().unwrap().clone();
    assert_eq!(held.len(), 2);
    assert_eq!(held[1].input["files"], json!(["README.md", "src/login.ts"]));
    assert_eq!(
        s.api.pushed.lock().unwrap()[1],
        Some(vec!["src/login.ts".to_string()])
    );
    s.proxy.stop();
}

/// contracts/github.md, "Agents a run starts": the API's own scope refusal (`refused: "scope"`)
/// reaches git as the refusal it is, in its words; a person's no stays theirs.
#[tokio::test]
async fn an_automatic_scope_refusal_reaches_git_as_one_and_a_persons_no_as_theirs() {
    let s = ServerHelper::start().await;
    ok(
        &s.repo,
        "printf 'login, fixed\\n' > src/login.ts && git commit -qam 'Fix the login'",
    )
    .await;
    let refusal = "it changes files outside this helper's scope: src/login.ts (it may change only src/server). Say what else needs changing in your summary";
    *s.api.held_answer.lock().unwrap() = answer(Decision::Deny, Some(refusal));
    *s.api.held_refused.lock().unwrap() = Some("scope".into());
    let (code, err) = s.push().await;
    assert_ne!(code, 0);
    assert!(err.contains(&format!("({refusal})")), "{err}");
    assert!(!err.contains("said no"), "{err}");

    *s.api.held_answer.lock().unwrap() =
        answer(Decision::Deny, Some("Not yet: wait for the copy."));
    *s.api.held_refused.lock().unwrap() = None;
    let (code, err) = s.push().await;
    assert_ne!(code, 0);
    assert!(
        err.contains("Alex Morgan said no: Not yet: wait for the copy."),
        "{err}"
    );
    assert_eq!(s.upstream_tip().await, None);
    s.proxy.stop();
}
