//! The git proxy end to end, with real git and no GitHub (contracts/agent-runs.md, "Git proxy";
//! contracts/github.md, "Checkouts"): a bare repo on disk stands in for GitHub, a fake API gives
//! the proxy its upstream, and the checkout and finish scripts the sandbox runs are run here in a
//! temporary folder, as the sandbox's git would, against the proxy.
//!
//! It needs only `git` (in the Docker images the tests run in).

use async_trait::async_trait;
use otterflo_runner::api::{
    Api, ApiError, ExpiredApproval, GitUpstream, RemoteGitRun, StorageToken,
};
use otterflo_runner::git_proxy::{GitProxy, GitProxyOptions};
use otterflo_runner::git_worktree::{self, CHECK_OUT, Checkout, FINISH};
use otterflo_runner::harness::{ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent};
use otterflo_runner::protocol::{Decision, RunContext};
use serde_json::{Value, json};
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

async fn ok(dir: &Path, script: &str) -> String {
    let (code, out, err) = sh(dir, script, &[]).await;
    assert_eq!(code, 0, "{script}\n{out}\n{err}");
    out
}

/// The API, as far as the git proxy needs it: the upstream (the bare repo, with a header that
/// the file transport ignores), and the pushes it hears of.
struct FakeApi {
    upstream: PathBuf,
    pushes: Mutex<Vec<Value>>,
    upstream_calls: Mutex<u32>,
    /// `GET …/github/remote`: a server's run, or the status it answers.
    remote: Mutex<Result<Value, u16>>,
    remote_calls: Mutex<Vec<String>>,
    /// `POST …/github/push-approval`: the cards it held, and the person's answer.
    held: Mutex<Vec<ApprovalRequest>>,
    held_answer: Mutex<Option<ApprovalDecision>>,
}

impl FakeApi {
    fn new(upstream: PathBuf) -> FakeApi {
        FakeApi {
            upstream,
            pushes: Mutex::new(Vec::new()),
            upstream_calls: Mutex::new(0),
            remote: Mutex::new(Err(404)),
            remote_calls: Mutex::new(Vec::new()),
            held: Mutex::new(Vec::new()),
            held_answer: Mutex::new(answer(Decision::AllowOnce, None)),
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
        assert_eq!((run_id, mount_id), (RUN, MOUNT));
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
    ) -> Result<ApprovalDecision, ApiError> {
        assert_eq!(run_id, RUN);
        self.held.lock().unwrap().push(request.clone());
        Ok(self.held_answer.lock().unwrap().clone().expect("an answer"))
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
    let body = json!({
        "run": { "id": RUN, "workspaceId": "ws-1", "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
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
    RunContext::parse(body.to_string().as_bytes()).unwrap()
}

struct Setup {
    dir: TempDir,
    upstream: PathBuf,
    proxy: GitProxy,
    api: Arc<FakeApi>,
    person: Arc<Person>,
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
            ],
        )
        .await
    }

    async fn finish(&self) -> (i32, String, String) {
        let dir = self.repo();
        sh(
            &self.workdir,
            FINISH,
            &[
                dir.to_str().unwrap(),
                BRANCH,
                "main",
                &self.checkout.commit_message,
                "",
            ],
        )
        .await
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
    let api = Arc::new(FakeApi::new(upstream.clone()));
    let person = Arc::new(Person {
        answer: Mutex::new(answer(Decision::AllowOnce, None)),
        asked: Mutex::new(Vec::new()),
    });
    let ctx = context(&proxy, rules);
    let mut checkouts = proxy.open(&ctx, person.clone(), api.clone()).await.unwrap();
    assert_eq!(checkouts.len(), 1);
    let checkout = checkouts.remove(0);
    let workdir = dir.0.join("workspace");
    std::fs::create_dir_all(&workdir).unwrap();
    let settings = dir.0.join("run-settings.config");
    std::fs::write(&settings, git_worktree::settings_file(&checkout).content).unwrap();
    Setup {
        dir,
        upstream,
        proxy,
        api,
        person,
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

    // The branch is the run's own: rewriting it is allowed, and the card says so.
    *s.person.answer.lock().unwrap() = answer(Decision::AllowOnce, None);
    ok(
        &repo,
        "git commit -q --amend -m 'Even more, reworded' && git push -q -f origin HEAD",
    )
    .await;
    assert_eq!(
        s.upstream_tip(BRANCH).await,
        Some(ok(&repo, "git rev-parse HEAD").await)
    );
    assert_eq!(s.api.pushes.lock().unwrap().last().unwrap()["forced"], true);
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
        sh(
            &dir.clone(),
            FINISH,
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
