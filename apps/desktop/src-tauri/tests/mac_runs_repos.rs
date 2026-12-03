//! Repo work in a run on this Mac (contracts/github.md, "On a Mac"), with real git against repos
//! in a temporary folder that stand in for GitHub: the conversation's worktree made from origin,
//! reused, or on a branch that exists already; the person's own checkout never touched; the guard
//! for their folder and for pushes, a drive's links included; the push at a run's end told to a
//! stand-in API; and the cleanup rules. Nothing reaches the network or the real home folder.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use otterflo_desktop::folders::git::Git;
use otterflo_desktop::mac_runs::client::Client;
use otterflo_desktop::mac_runs::repos::{self, CaughtUp, GitOnly, PullRequest, PullRequests, RepoHome, RepoSetup, RunRepo, Verdict, WorktreeRecord, WorktreeStore};
use otterflo_desktop::mac_runs::rules::tool_ref;
use serde_json::{Value, json};

const BRANCH: &str = "otterflo/DEV-12-fix-the-login-page";
const MOUNT: &str = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

/// A temporary place: `github/` stands in for GitHub (both of a repo's addresses lead there),
/// with git's own global config.
struct Place {
    _dir: tempfile::TempDir,
    root: PathBuf,
    config: PathBuf,
    git: Git,
}

fn place() -> Option<Place> {
    let dir = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(dir.path()).unwrap();
    let github = root.join("github");
    std::fs::create_dir_all(&github).unwrap();
    let config = root.join("gitconfig");
    std::fs::write(
        &config,
        format!(
            "[url \"{0}/\"]\n\tinsteadOf = git@github.com:\n\tinsteadOf = https://github.com/\n[user]\n\tname = Alex Morgan\n\temail = alex@acme.example\n[init]\n\tdefaultBranch = main\n",
            github.display()
        ),
    )
    .unwrap();
    let git = Git::find(&std::env::var("PATH").unwrap_or_default())?.with_global_config(&config);
    Some(Place { _dir: dir, root, config, git })
}

impl Place {
    fn run(&self, dir: &Path, args: &[&str]) -> String {
        let output = std::process::Command::new("git").args(args).current_dir(dir).env("GIT_CONFIG_GLOBAL", &self.config).env("GIT_TERMINAL_PROMPT", "0").output().unwrap();
        assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    /// acme/app on the stand-in GitHub, one commit on main.
    fn github_repo(&self) {
        let work = self.root.join("seed");
        std::fs::create_dir_all(&work).unwrap();
        self.run(&work, &["init", "-q", "-b", "main"]);
        std::fs::write(work.join("README.md"), "# app\n").unwrap();
        self.run(&work, &["add", "-A"]);
        self.run(&work, &["commit", "-q", "-m", "First"]);
        let bare = self.root.join("github/acme/app.git");
        std::fs::create_dir_all(bare.parent().unwrap()).unwrap();
        self.run(&self.root, &["clone", "-q", "--bare", work.to_str().unwrap(), bare.to_str().unwrap()]);
    }

    /// The person's checkout at `dest`, cloned by its GitHub address.
    fn checkout(&self, dest: &Path) {
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        self.run(&self.root, &["clone", "-q", "git@github.com:acme/app.git", dest.to_str().unwrap()]);
    }

    /// Someone else pushes `branch` to GitHub with a file of its own.
    fn push_elsewhere(&self, branch: &str, file: &str) {
        let other = self.root.join(format!("other-{}", file.replace('.', "-")));
        self.checkout(&other);
        self.run(&other, &["checkout", "-q", "-b", branch]);
        std::fs::write(other.join(file), "theirs\n").unwrap();
        self.run(&other, &["add", "-A"]);
        self.run(&other, &["commit", "-q", "-m", "Theirs"]);
        self.run(&other, &["push", "-q", "origin", branch]);
    }

    fn store(&self) -> Arc<WorktreeStore> {
        Arc::new(WorktreeStore::load(&self.root.join("data").join(repos::WORKTREES_FILE)))
    }
}

fn repo(path: &str, name: &str, branch: &str) -> RunRepo {
    RunRepo {
        mount_id: MOUNT.into(),
        path: path.into(),
        repo: name.into(),
        base_branch: "main".into(),
        branch: branch.into(),
        author: None,
        commit_message: Some("DEV-12 Fix the login page".into()),
    }
}

fn setup(place: &Place, home: RepoHome, store: &Arc<WorktreeStore>) -> RepoSetup {
    RepoSetup { git: Some(Clone::clone(&place.git)), home, store: store.clone(), place_id: "u1.w1".into(), task_id: None, chat_id: None }
}

#[tokio::test]
async fn makes_the_conversations_worktree_reuses_it_and_never_touches_the_persons_checkout() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    // The person's own work: a change and a file of theirs, on their own branch.
    place.run(&own, &["checkout", "-q", "-b", "alex/rate-limits"]);
    std::fs::write(own.join("README.md"), "# mine\n").unwrap();
    std::fs::write(own.join("notes.md"), "mine\n").unwrap();
    let store = place.store();
    let repos_in_run = [repo("/Engineering/app", "acme/app", BRANCH), RunRepo { mount_id: "m2".into(), ..repo("/Engineering/api", "acme/api", BRANCH) }];

    let first = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "task-DEV-12", &repos_in_run, 1_000).await;
    assert_eq!(first.worktrees.len(), 1);
    let worktree = &first.worktrees[0];
    assert_eq!(worktree.path, folder.join(".otterflo/worktrees/task-DEV-12/Engineering/app"));
    assert_eq!(place.run(&worktree.path, &["branch", "--show-current"]), BRANCH);
    assert_eq!(place.run(&worktree.path, &["rev-parse", "HEAD"]), place.run(&own, &["rev-parse", "origin/main"]), "a new branch from origin/main");
    assert_eq!(place.run(&worktree.path, &["status", "--porcelain"]), "");
    assert_eq!(worktree.start, None, "not on GitHub yet");
    // The repo that isn't cloned here is left out, and the instructions say so.
    assert_eq!(first.skipped.len(), 1);
    let told = first.instructions().unwrap();
    assert!(told.contains(&format!("work in {}, on the branch {BRANCH}", worktree.path.display())), "{told}");
    assert!(told.contains("/Engineering/api (acme/api) is left out: it isn't cloned on this Mac yet."), "{told}");

    // Untouched: the person's branch, their change, their new file.
    assert_eq!(place.run(&own, &["branch", "--show-current"]), "alex/rate-limits");
    assert_eq!(std::fs::read_to_string(own.join("README.md")).unwrap(), "# mine\n");
    assert!(place.run(&own, &["status", "--porcelain"]).contains("?? notes.md"));

    // A second run of the conversation finds its worktree with the work in it.
    std::fs::write(worktree.path.join("login.ts"), "export {}\n").unwrap();
    let second = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "task-DEV-12", &repos_in_run[..1], 2_000).await;
    assert_eq!(second.worktrees[0].path, worktree.path);
    assert!(worktree.path.join("login.ts").is_file());
    let records = store.records();
    assert_eq!(records.len(), 1);
    assert_eq!((records[0].last_run_at, records[0].conversation.as_str(), records[0].place_id.as_str()), (2_000, "task-DEV-12", "u1.w1"));

    // The worktree never syncs: it is in the folder's own `.otterflo`.
    assert!(otterflo_sync::folder_rules::skipped_by_name(&otterflo_sync::FolderRules::default(), "/.otterflo/worktrees/task-DEV-12/Engineering/app/login.ts"));
}

#[tokio::test]
async fn checks_out_a_branch_that_is_on_github_already() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    place.checkout(&folder.join("Engineering/app"));
    let chat_branch = "otterflo/chat-3f2a9c41-rate-limits";
    place.push_elsewhere(chat_branch, "limits.ts");
    let store = place.store();
    let made = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "chat-3f2a9c41", &[repo("/Engineering/app", "acme/app", chat_branch)], 1).await;
    let worktree = &made.worktrees[0];
    assert!(worktree.path.join("limits.ts").is_file(), "the branch as it is on GitHub");
    assert_eq!(place.run(&worktree.path, &["branch", "--show-current"]), chat_branch);
    assert!(worktree.start.is_some());
    assert!(store.records()[0].pushed);
}

/// A drive: `~/Otterflo/Acme` holds a link to the clone in `~/Otterflo/.repos/Acme`.
fn drive(place: &Place) -> (RepoHome, PathBuf, PathBuf) {
    let otterflo = place.root.join("Otterflo");
    let clone = otterflo.join(".repos/Acme/Engineering/app");
    place.checkout(&clone);
    let link_root = otterflo.join("Acme");
    std::fs::create_dir_all(link_root.join("Engineering")).unwrap();
    let link = link_root.join("Engineering/app");
    std::os::unix::fs::symlink(&clone, &link).unwrap();
    (RepoHome::for_drive(&link_root, &otterflo.join(".repos")).unwrap(), link, clone)
}

fn edit(path: &Path) -> Value {
    json!({ "toolCallId": "e1", "kind": "edit", "locations": [{ "path": path }] })
}

fn command(command: &str, cwd: Option<&Path>) -> Value {
    match cwd {
        Some(cwd) => json!({ "toolCallId": "c1", "kind": "execute", "rawInput": { "command": command, "cwd": cwd } }),
        None => json!({ "toolCallId": "c1", "kind": "execute", "rawInput": { "command": command } }),
    }
}

#[tokio::test]
async fn keeps_a_drives_clone_out_of_reach_through_its_link_and_reads_pushes() {
    let Some(place) = place() else { return };
    place.github_repo();
    let (home, link, clone) = drive(&place);
    let store = place.store();
    let made = repos::prepare(setup(&place, home, &store), "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 1).await;
    let worktree = made.worktrees[0].path.clone();
    assert_eq!(worktree, place.root.join("Otterflo/.repos/.worktrees/task-DEV-12/Engineering/app"));
    let folder = place.root.join("Otterflo/Acme");
    let judge = |call: Value| {
        let made = &made;
        let folder = folder.clone();
        async move { made.judge(&tool_ref(&call), &call, &folder).await }
    };
    let work_in = Verdict::Refuse(format!("Work in {}: Otterflo keeps {} as you left it.", worktree.display(), link.display()));

    // Edits through the link, in the clone itself, or a new file there (relative to the run's
    // folder): refused. In the worktree: as usual.
    assert_eq!(judge(edit(&link.join("README.md"))).await, work_in);
    assert_eq!(judge(edit(&clone.join("src/new.ts"))).await, work_in);
    assert_eq!(judge(edit(Path::new("Engineering/app/README.md"))).await, work_in);
    assert_eq!(judge(edit(&worktree.join("README.md"))).await, Verdict::Usual);
    assert_eq!(judge(edit(&folder.join("Engineering/plan.md"))).await, Verdict::Usual);
    // A command in the person's checkout: refused. Elsewhere, as usual.
    assert_eq!(judge(command("npm test", Some(&link))).await, work_in);
    assert_eq!(judge(command("npm test", Some(&worktree))).await, Verdict::Usual);
    assert_eq!(judge(command("npm test", None)).await, Verdict::Usual);

    // Pushes: the conversation's branch from its worktree goes to the rule git_push.
    let push = Verdict::Push { mount_id: MOUNT.into(), branch: BRANCH.into() };
    let only = Verdict::Refuse(format!("Push {BRANCH} only."));
    assert_eq!(judge(command(&format!("git -C {} push origin {BRANCH}", worktree.display()), None)).await, push);
    assert_eq!(judge(command(&format!("git push -u origin {BRANCH}"), Some(&worktree))).await, push);
    assert_eq!(judge(command("git push origin HEAD", Some(&worktree))).await, push);
    assert_eq!(judge(command(&format!("cd {} && git push --force-with-lease origin HEAD:{BRANCH}", worktree.display()), None)).await, push);
    // Anything else it pushes: refused.
    assert_eq!(judge(command("git push origin HEAD:main", Some(&worktree))).await, only);
    assert_eq!(judge(command("git push origin main", Some(&worktree))).await, only);
    assert_eq!(judge(command(&format!("git push upstream {BRANCH}"), Some(&worktree))).await, only);
    assert_eq!(judge(command("git push --tags", Some(&worktree))).await, only);
    assert_eq!(judge(command(&format!("git push origin :{BRANCH}"), Some(&worktree))).await, only);
    assert_eq!(judge(command(&format!("git -C {} push origin {BRANCH}", clone.display()), None)).await, only);
    assert_eq!(judge(command(&format!("git -C {} push origin {BRANCH}", place.root.display()), None)).await, only);
    // A push from the person's checkout is refused as a command there first.
    assert_eq!(judge(command(&format!("git push origin {BRANCH}"), Some(&link))).await, work_in);
    // Can't tell: the shell rule, as any command.
    assert_eq!(judge(command(&format!("git push origin {BRANCH}"), None)).await, Verdict::Usual);
    assert_eq!(judge(command("git push", Some(&worktree))).await, Verdict::Usual);
    assert_eq!(judge(command(&format!("git add -A && git commit -m x && git push origin {BRANCH}"), Some(&worktree))).await, Verdict::Usual);
    assert_eq!(judge(command("git status", Some(&worktree))).await, Verdict::Usual);
}

#[tokio::test]
async fn a_run_task_folder_in_a_repo_starts_in_its_worktree() {
    let Some(place) = place() else { return };
    place.github_repo();
    let (home, _link, _clone) = drive(&place);
    let made = repos::prepare(setup(&place, home, &place.store()), "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 1).await;
    let worktree = made.worktrees[0].path.clone();
    assert_eq!(made.folder_in_worktree("/Engineering/app"), Some(worktree.clone()));
    assert_eq!(made.folder_in_worktree("/engineering/App/"), Some(worktree));
    assert_eq!(made.folder_in_worktree("/Engineering"), None);
    assert_eq!(made.folder_in_worktree("/Engineering/application"), None);
}

/// A stand-in for the API's `POST /v1/runner/runs/:id/github/pushes`, keeping each request's
/// path, authorization and body.
async fn pushes_api() -> (url::Url, Arc<Mutex<Vec<(String, String, Value)>>>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = url::Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let kept = seen.clone();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let kept = kept.clone();
            tokio::spawn(async move {
                let mut request = Vec::new();
                let mut buf = [0u8; 4096];
                let (head, body) = loop {
                    let Ok(n) = socket.read(&mut buf).await else { return };
                    if n == 0 {
                        return;
                    }
                    request.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&request).to_string();
                    if let Some((head, body)) = text.split_once("\r\n\r\n") {
                        let length = head
                            .lines()
                            .find_map(|line| line.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                            .unwrap_or(0);
                        if body.len() >= length {
                            break (head.to_string(), body.to_string());
                        }
                    }
                };
                let path = head.lines().next().unwrap_or_default().to_string();
                let auth = head.lines().find_map(|line| line.to_lowercase().starts_with("authorization:").then(|| line[14..].trim().to_string())).unwrap_or_default();
                kept.lock().unwrap().push((path, auth, serde_json::from_str(&body).unwrap_or(Value::Null)));
                let _ = socket.write_all(b"HTTP/1.1 204 No Content\r\nconnection: close\r\n\r\n").await;
            });
        }
    });
    (url, seen)
}

#[tokio::test]
async fn pushes_what_is_committed_at_the_end_and_tells_the_api() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    place.checkout(&folder.join("Engineering/app"));
    let made = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &place.store()), "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 1).await;
    let worktree = made.worktrees[0].path.clone();
    assert!(made.pending().await.is_empty(), "nothing committed yet");

    // The agent's commit, and leftovers the run's end commits as the agent for the person.
    std::fs::write(worktree.join("login.ts"), "export {}\n").unwrap();
    place.run(&worktree, &["add", "-A"]);
    place.run(&worktree, &["commit", "-q", "-m", "Fix the login page"]);
    std::fs::write(worktree.join("notes.md"), "left over\n").unwrap();
    made.commit_leftovers("Codex for Alex Morgan", "DEV-12 Work").await;
    assert_eq!(place.run(&worktree, &["log", "-1", "--format=%an <%ae> %s"]), "Codex for Alex Morgan <agents@otterflo.invalid> DEV-12 Fix the login page");
    assert_eq!(place.run(&worktree, &["status", "--porcelain"]), "");

    let pending = made.pending().await;
    assert_eq!((pending.len(), pending[0].commits, pending[0].forced), (1, 2, false));
    made.push(&pending[0]).await.unwrap();
    let pushed = made.news(MOUNT).await.unwrap();
    let head = place.run(&worktree, &["rev-parse", "HEAD"]);
    assert_eq!(pushed, json!({ "mountId": MOUNT, "branch": BRANCH, "before": repos::NO_COMMIT, "after": head, "commits": 2, "forced": false }));
    assert_eq!(made.news(MOUNT).await, None, "told once");

    let (url, seen) = pushes_api().await;
    let client = Client::new(url, "test").unwrap();
    client.pushed("ofrl_lease", "11111111-1111-4111-8111-111111111111", &pushed).await.unwrap();
    let seen = seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 1);
    assert!(seen[0].0.starts_with("POST /v1/runner/runs/11111111-1111-4111-8111-111111111111/github/pushes "), "{}", seen[0].0);
    assert_eq!(seen[0].1, "Bearer ofrl_lease");
    assert_eq!(seen[0].2, pushed);

    // A rewrite of the branch is pushed with a lease, and said to be forced.
    place.run(&worktree, &["reset", "-q", "--hard", "HEAD~1"]);
    std::fs::write(worktree.join("login.ts"), "export const x = 1\n").unwrap();
    place.run(&worktree, &["commit", "-q", "-am", "Again"]);
    let pending = made.pending().await;
    assert!(pending[0].forced);
    made.push(&pending[0]).await.unwrap();
    let rewritten = made.news(MOUNT).await.unwrap();
    assert_eq!((rewritten["before"].as_str(), rewritten["forced"].as_bool()), (Some(head.as_str()), Some(true)));
}

#[tokio::test]
async fn cleans_up_worktrees_that_are_done_and_keeps_those_with_changes() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    place.checkout(&folder.join("Engineering/app"));
    let store = place.store();
    let day = 24 * 60 * 60;
    let make = |conversation: &'static str, branch: &'static str, at: i64| {
        let store = store.clone();
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[repo("/Engineering/app", "acme/app", branch)], at).await.worktrees[0].path.clone() }
    };
    let old_clean = make("task-DEV-1", "otterflo/DEV-1-old", 0).await;
    let old_dirty = make("task-DEV-2", "otterflo/DEV-2-dirty", 0).await;
    let fresh = make("task-DEV-3", "otterflo/DEV-3-fresh", 10 * day).await;
    let merged = make("task-DEV-4", "otterflo/DEV-4-merged", 10 * day).await;
    std::fs::write(old_dirty.join("draft.md"), "not committed\n").unwrap();
    // DEV-4's branch went to GitHub, and GitHub deleted it once its pull request was merged.
    place.run(&merged, &["push", "-q", "origin", "otterflo/DEV-4-merged"]);
    let pushed = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "task-DEV-4", &[repo("/Engineering/app", "acme/app", "otterflo/DEV-4-merged")], 10 * day).await;
    assert!(pushed.worktrees[0].start.is_some());
    place.run(&merged, &["push", "-q", "origin", "--delete", "otterflo/DEV-4-merged"]);

    let sweep = store.sweep(&place.git, 15 * day, &GitOnly).await;
    assert_eq!(sweep.removed.len(), 2, "{sweep:?}");
    assert!(sweep.removed.contains(&old_clean) && sweep.removed.contains(&merged));
    assert_eq!(sweep.with_changes, vec![old_dirty.clone()]);
    assert!(!old_clean.exists() && !merged.exists());
    assert!(!folder.join(".otterflo/worktrees/task-DEV-1").exists(), "its empty folders go too");
    assert!(old_dirty.join("draft.md").is_file() && fresh.is_dir());
    assert_eq!(store.with_changes("u1.w1"), 1);
    assert_eq!(store.records().len(), 2);
    // The branch and its commits stay in the clone.
    let own = folder.join("Engineering/app");
    place.run(&own, &["rev-parse", "--verify", "refs/heads/otterflo/DEV-1-old"]);

    // Once its work is committed, the old one goes too; one removed by hand is forgotten.
    place.run(&old_dirty, &["add", "-A"]);
    place.run(&old_dirty, &["commit", "-q", "-m", "Draft"]);
    std::fs::remove_dir_all(&fresh).unwrap();
    let sweep = store.sweep(&place.git, 15 * day, &GitOnly).await;
    assert_eq!(sweep.removed, vec![old_dirty]);
    assert!(store.records().is_empty());
    assert_eq!(store.with_changes("u1.w1"), 0);
}

/// The API's word on pull requests, by branch.
struct Says(Vec<(&'static str, PullRequest)>);

#[async_trait::async_trait]
impl PullRequests for Says {
    async fn state(&self, record: &WorktreeRecord) -> Option<PullRequest> {
        self.0.iter().find(|(branch, _)| *branch == record.branch).map(|(_, state)| *state)
    }
}

#[tokio::test]
async fn cleanup_takes_the_apis_word_on_pull_requests_over_gits_guess() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    place.checkout(&folder.join("Engineering/app"));
    let store = place.store();
    let day = 24 * 60 * 60;
    let make = |conversation: &'static str, branch: &'static str| {
        let setup = RepoSetup { task_id: Some("8c5f3b1e-0000-4000-8000-000000000001".into()), ..setup(&place, RepoHome::for_folder(&folder), &store) };
        async move { repos::prepare(setup, conversation, &[repo("/Engineering/app", "acme/app", branch)], 10 * day).await.worktrees[0].path.clone() }
    };
    // Merged, as the API says (squash-merged: nothing git could tell).
    let merged = make("task-DEV-5", "otterflo/DEV-5-merged").await;
    // Its branch is gone from GitHub, but the API says its pull request is still open.
    let open = make("task-DEV-6", "otterflo/DEV-6-open").await;
    place.run(&open, &["push", "-q", "origin", "otterflo/DEV-6-open"]);
    repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "task-DEV-6", &[repo("/Engineering/app", "acme/app", "otterflo/DEV-6-open")], 10 * day).await;
    place.run(&open, &["push", "-q", "origin", "--delete", "otterflo/DEV-6-open"]);
    // Closed as the API says, but with uncommitted work: kept.
    let closed = make("task-DEV-7", "otterflo/DEV-7-closed").await;
    std::fs::write(closed.join("draft.md"), "mine\n").unwrap();
    assert_eq!(store.records()[0].task_id.as_deref(), Some("8c5f3b1e-0000-4000-8000-000000000001"));

    let says = Says(vec![("otterflo/DEV-5-merged", PullRequest::Merged), ("otterflo/DEV-6-open", PullRequest::Open), ("otterflo/DEV-7-closed", PullRequest::Closed)]);
    let sweep = store.sweep(&place.git, 11 * day, &says).await;
    assert_eq!(sweep.removed, vec![merged]);
    assert_eq!(sweep.with_changes, vec![closed]);
    assert!(open.is_dir());
    // Without the API's word, git's guess (the branch is gone from GitHub) removes it.
    let sweep = store.sweep(&place.git, 11 * day, &GitOnly).await;
    assert_eq!(sweep.removed, vec![open]);
}

#[tokio::test]
async fn a_reused_worktree_catches_up_with_its_branch_or_keeps_its_own_work() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    place.checkout(&folder.join("Engineering/app"));
    let store = place.store();
    let prepare = |conversation: &'static str, branch: &'static str| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[repo("/Engineering/app", "acme/app", branch)], 1).await }
    };
    let push_from = |branch: &str, file: &str| {
        // The run moved: another place pushed the branch on from where this worktree left it.
        let other = place.root.join(format!("elsewhere-{file}"));
        place.checkout(&other);
        place.run(&other, &["checkout", "-q", branch]);
        std::fs::write(other.join(file), "from elsewhere\n").unwrap();
        place.run(&other, &["add", "-A"]);
        place.run(&other, &["commit", "-q", "-m", "Elsewhere"]);
        place.run(&other, &["push", "-q", "origin", branch]);
    };

    // Nothing of its own here: fast-forwarded to what was pushed.
    let first = prepare("chat-3f2a9c41", "otterflo/chat-3f2a9c41-limits").await;
    let worktree = first.worktrees[0].path.clone();
    std::fs::write(worktree.join("limits.ts"), "export {}\n").unwrap();
    place.run(&worktree, &["add", "-A"]);
    place.run(&worktree, &["commit", "-q", "-m", "Limits"]);
    place.run(&worktree, &["push", "-q", "origin", "otterflo/chat-3f2a9c41-limits"]);
    push_from("otterflo/chat-3f2a9c41-limits", "later.ts");
    let second = prepare("chat-3f2a9c41", "otterflo/chat-3f2a9c41-limits").await;
    assert_eq!(second.worktrees[0].caught_up, CaughtUp::FastForwarded);
    assert!(worktree.join("later.ts").is_file());
    assert!(!second.instructions().unwrap().contains("moved on GitHub"));

    // Work of its own here: kept as it is, and the agent is told.
    push_from("otterflo/chat-3f2a9c41-limits", "again.ts");
    std::fs::write(worktree.join("limits.ts"), "export const mine = 1\n").unwrap();
    let third = prepare("chat-3f2a9c41", "otterflo/chat-3f2a9c41-limits").await;
    assert_eq!(third.worktrees[0].caught_up, CaughtUp::Kept);
    assert!(!worktree.join("again.ts").exists());
    assert_eq!(std::fs::read_to_string(worktree.join("limits.ts")).unwrap(), "export const mine = 1\n");
    let told = third.instructions().unwrap();
    assert!(told.contains("otterflo/chat-3f2a9c41-limits moved on GitHub since this worktree's last run, and the work here was kept as it was"), "{told}");

    // Nothing new on GitHub: the same.
    std::fs::remove_file(worktree.join("limits.ts")).unwrap();
    place.run(&worktree, &["checkout", "-q", "--", "limits.ts"]);
    place.run(&worktree, &["merge", "-q", "--ff-only", "origin/otterflo/chat-3f2a9c41-limits"]);
    let fourth = prepare("chat-3f2a9c41", "otterflo/chat-3f2a9c41-limits").await;
    assert_eq!(fourth.worktrees[0].caught_up, CaughtUp::Same);
}
