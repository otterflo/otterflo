//! Repo work in a run on this Mac (contracts/github.md, "On a Mac"), with real git against repos
//! in a temporary folder that stand in for GitHub: the conversation's worktree made from origin,
//! reused, or on a branch that exists already; one with no branch until the agent first changes
//! the repo, and the branch made then and told to a stand-in API once; the person's own checkout
//! never touched; the guard for their folder, for pushes and for branches, a drive's links
//! included; the push at a run's end told to a stand-in API; the cleanup rules; and a repo's
//! private files, copied for a run and never in a commit, a push or a tool outside. Nothing
//! reaches the network or the real home folder.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use otterflo_desktop::folders::git::Git;
use otterflo_desktop::mac_runs::client::Client;
use otterflo_desktop::mac_runs::repos::{self, CaughtUp, GitOnly, PullRequest, PullRequests, RepoHome, RepoSetup, RunRepo, Verdict, WorktreeRecord, WorktreeStore};
use otterflo_desktop::mac_runs::Harness;
use otterflo_desktop::mac_runs::rules::tool_ref;
use otterflo_desktop::private_files::{self, Added, Kind, Store};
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
    let root = otterflo_desktop::platform::canonical(dir.path()).unwrap();
    let github = root.join("github");
    std::fs::create_dir_all(&github).unwrap();
    let config = root.join("gitconfig");
    std::fs::write(
        &config,
        format!(
            "[url \"{0}/\"]\n\tinsteadOf = git@github.com:\n\tinsteadOf = https://github.com/\n[user]\n\tname = Alex Morgan\n\temail = alex@acme.example\n[init]\n\tdefaultBranch = main\n",
            // Forward slashes: a backslash in git's config is an escape (Windows' paths).
            github.display().to_string().replace('\\', "/")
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
        branch_made: true,
        author: None,
        commit_message: Some("DEV-12 Fix the login page".into()),
    }
}

/// The same, with no branch made yet (`branchMade: false`).
fn unmade(path: &str, name: &str, branch: &str) -> RunRepo {
    RunRepo { branch_made: false, ..repo(path, name, branch) }
}

fn setup(place: &Place, home: RepoHome, store: &Arc<WorktreeStore>) -> RepoSetup {
    RepoSetup { git: Some(Clone::clone(&place.git)), home, store: store.clone(), place_id: "u1.w1".into(), task_id: None, chat_id: None, private: None }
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
    assert!(told.contains("/Engineering/api (acme/api) is left out: it isn't cloned on this computer yet."), "{told}");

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

#[cfg(unix)]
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

#[cfg(unix)]
fn edit(path: &Path) -> Value {
    json!({ "toolCallId": "e1", "kind": "edit", "locations": [{ "path": path }] })
}

fn command(command: &str, cwd: Option<&Path>) -> Value {
    match cwd {
        Some(cwd) => json!({ "toolCallId": "c1", "kind": "execute", "rawInput": { "command": command, "cwd": cwd } }),
        None => json!({ "toolCallId": "c1", "kind": "execute", "rawInput": { "command": command } }),
    }
}

#[cfg(unix)]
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
        async move { made.judge(&tool_ref(&call, Harness::ClaudeCode), &call, &folder).await }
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

    // Pushes: the conversation's branch from its worktree goes to the rule git_push. A force
    // option rewrites nothing while the branch isn't on GitHub yet.
    let push = Verdict::Push { mount_id: MOUNT.into(), branch: BRANCH.into(), forced: false };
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

#[cfg(unix)]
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

/// A stand-in for the API's `POST /v1/runner/runs/:id/github/pushes` and `…/github/branches`,
/// keeping each request's path, authorization and body.
async fn github_api() -> (url::Url, Arc<Mutex<Vec<(String, String, Value)>>>) {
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

    let (url, seen) = github_api().await;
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

const CHAT_BRANCH: &str = "otterflo/chat-3f2a9c41-rate-limits";
#[cfg(unix)]
const RUN: &str = "11111111-1111-4111-8111-111111111111";

/// The repo's branches in a clone, as `git branch --list` prints them.
fn listed(place: &Place, clone: &Path, branch: &str) -> String {
    place.run(clone, &["branch", "--list", branch])
}

#[cfg(unix)]
#[tokio::test]
async fn a_chat_starts_with_no_branch_and_makes_it_at_its_first_edit_telling_the_api_once() {
    let Some(place) = place() else { return };
    place.github_repo();
    let (home, link, clone) = drive(&place);
    let store = place.store();
    let made = repos::prepare(setup(&place, home, &store), "chat-3f2a9c41", &[unmade("/Engineering/app", "acme/app", CHAT_BRANCH)], 1).await;
    let worktree = made.worktrees[0].path.clone();
    assert_eq!(worktree, place.root.join("Otterflo/.repos/.worktrees/chat-3f2a9c41/Engineering/app"));

    // No branch: none in the clone, and the worktree detached at origin/main.
    assert_eq!(listed(&place, &clone, CHAT_BRANCH), "");
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), "");
    assert_eq!(place.run(&worktree, &["rev-parse", "HEAD"]), place.run(&clone, &["rev-parse", "origin/main"]));
    assert!(!made.on_branch(MOUNT));
    assert_eq!(made.worktrees[0].start, None);
    assert!(store.records()[0].detached, "worktrees.json says it has no branch yet");
    let told = made.instructions().unwrap();
    assert!(
        told.contains(&format!(
            "work in {}. It starts on main, and Otterflo puts it on the conversation's branch, {CHAT_BRANCH}, the first time you change something there.",
            worktree.display()
        )),
        "{told}"
    );
    assert!(told.contains("Don't make or switch branches in a worktree: Otterflo does that."), "{told}");

    let folder = place.root.join("Otterflo/Acme");
    let judge = |call: Value| {
        let made = &made;
        let folder = folder.clone();
        async move { made.judge(&tool_ref(&call, Harness::ClaudeCode), &call, &folder).await }
    };
    // Reading, and a run's end with nothing changed: still no branch, nothing to push or tell.
    assert_eq!(judge(command("git status && git log -1", Some(&worktree))).await, Verdict::Usual);
    assert_eq!(judge(json!({ "toolCallId": "r1", "kind": "read", "locations": [{ "path": worktree.join("README.md") }] })).await, Verdict::Usual);
    made.branch_where_changed().await;
    assert_eq!(listed(&place, &clone, CHAT_BRANCH), "");
    assert!(made.pending().await.is_empty());
    assert_eq!(made.news(MOUNT).await, None);
    assert!(made.branches_to_tell().is_empty());

    // The first edit in the worktree, as the judge sees it: the branch, with the change kept.
    std::fs::write(worktree.join("limits.ts"), "export {}\n").unwrap();
    assert_eq!(judge(edit(&worktree.join("limits.ts"))).await, Verdict::Usual);
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), CHAT_BRANCH);
    assert_eq!(place.run(&worktree, &["status", "--porcelain"]), "?? limits.ts");
    assert_eq!(place.run(&worktree, &["rev-parse", "HEAD"]), place.run(&clone, &["rev-parse", "origin/main"]));
    assert!(made.on_branch(MOUNT));
    assert!(!store.records()[0].detached);

    // Made once, so told once.
    let branches = made.branches_to_tell();
    assert_eq!(branches, vec![json!({ "mountId": MOUNT, "branch": CHAT_BRANCH })]);
    assert_eq!(judge(edit(&worktree.join("more.ts"))).await, Verdict::Usual);
    assert_eq!(judge(command("git commit -am more", Some(&worktree))).await, Verdict::Usual);
    made.branch_where_changed().await;
    assert!(made.branches_to_tell().is_empty(), "made once");
    let (url, seen) = github_api().await;
    let client = Client::new(url, "test").unwrap();
    for branch in &branches {
        client.branch_made("ofrl_lease", RUN, branch).await.unwrap();
    }
    let seen = seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 1);
    assert!(seen[0].0.starts_with(&format!("POST /v1/runner/runs/{RUN}/github/branches ")), "{}", seen[0].0);
    assert_eq!(seen[0].1, "Bearer ofrl_lease");
    assert_eq!(seen[0].2, json!({ "mountId": MOUNT, "branch": CHAT_BRANCH }));

    // The person's own checkout: as they left it.
    assert_eq!(place.run(&link, &["branch", "--show-current"]), "main");
    assert_eq!(place.run(&link, &["status", "--porcelain"]), "");
}

#[tokio::test]
async fn a_command_that_would_commit_or_push_makes_the_branch_first() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    let store = place.store();
    let prepare = |conversation: &'static str, branch: &'static str| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[unmade("/Engineering/app", "acme/app", branch)], 1).await }
    };
    async fn judge(made: &repos::RunRepos, call: Value) -> Verdict {
        made.judge(&tool_ref(&call, Harness::ClaudeCode), &call, Path::new("/")).await
    }

    // A commit somewhere else: no branch.
    let made = prepare("chat-3f2a9c41", CHAT_BRANCH).await;
    let worktree = made.worktrees[0].path.clone();
    assert_eq!(judge(&made, command("git commit -m x", Some(&place.root))).await, Verdict::Usual);
    assert_eq!(listed(&place, &own, CHAT_BRANCH), "");

    // `git add -A && git commit` in the worktree: the branch first, so the commit lands on it.
    std::fs::write(worktree.join("limits.ts"), "export {}\n").unwrap();
    assert_eq!(judge(&made, command("git add -A && git commit -m 'Rate limits'", Some(&worktree))).await, Verdict::Usual);
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), CHAT_BRANCH);
    place.run(&worktree, &["add", "-A"]);
    place.run(&worktree, &["commit", "-q", "-m", "Rate limits"]);
    assert_eq!(place.run(&own, &["rev-parse", &format!("refs/heads/{CHAT_BRANCH}")]), place.run(&worktree, &["rev-parse", "HEAD"]));
    assert_eq!(made.branches_to_tell().len(), 1);
    let pending = made.pending().await;
    assert_eq!((pending.len(), pending[0].commits), (1, 1));

    // A push from a worktree with no branch: the branch first, then the rule git_push as before.
    let other = "otterflo/chat-9d8e7f60-copy";
    let made = prepare("chat-9d8e7f60", other).await;
    let worktree = made.worktrees[0].path.clone();
    assert_eq!(
        judge(&made, command(&format!("git -C {} push origin HEAD", worktree.display()), None)).await,
        Verdict::Push { mount_id: MOUNT.into(), branch: other.into(), forced: false }
    );
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), other);
    // On Windows, cmd's and PowerShell's forms of the same push: the rule git_push after `&&`; after
    // `;` (a `cd` that fails leaves it elsewhere), the shell rule, never let go.
    if cfg!(windows) {
        let shown = worktree.display().to_string();
        let forward = shown.replace('\\', "/");
        for step in [format!("cd /d {shown} && git.exe push origin HEAD"), format!(r#"& git -C "{forward}" push origin HEAD"#)] {
            assert_eq!(judge(&made, command(&step, None)).await, Verdict::Push { mount_id: MOUNT.into(), branch: other.into(), forced: false }, "{step}");
        }
        assert_eq!(judge(&made, command(&format!("Set-Location -LiteralPath '{shown}'; git push origin HEAD"), None)).await, Verdict::Usual);
        assert!(matches!(judge(&made, command(&format!("Set-Location '{shown}'; git push origin HEAD:main"), None)).await, Verdict::Refuse(_)));
    }
    // A merge or a rebase there counts too.
    for (conversation, branch, step) in [
        ("chat-0a1b2c3d", "otterflo/chat-0a1b2c3d-merge", "git merge origin/main"),
        ("chat-4e5f6a7b", "otterflo/chat-4e5f6a7b-rebase", "git rebase origin/main"),
    ] {
        let made = prepare(conversation, branch).await;
        let worktree = made.worktrees[0].path.clone();
        assert_eq!(judge(&made, command(step, Some(&worktree))).await, Verdict::Usual);
        assert_eq!(place.run(&worktree, &["branch", "--show-current"]), branch, "{step}");
    }
}

#[tokio::test]
async fn the_agent_cant_make_or_switch_branches_in_a_worktree() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    let store = place.store();
    let prepare = |conversation: &'static str, repo: RunRepo| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[repo], 1).await }
    };
    let detached = prepare("chat-3f2a9c41", unmade("/Engineering/app", "acme/app", CHAT_BRANCH)).await;
    let branched = prepare("task-DEV-12", repo("/Engineering/app", "acme/app", BRANCH)).await;
    for (made, branch) in [(&detached, CHAT_BRANCH), (&branched, BRANCH)] {
        let worktree = made.worktrees[0].path.clone();
        let said = format!("Use {branch} only: Otterflo makes it the first time you change a file here, so don't make or switch branches.");
        let refuse = Verdict::Refuse(said);
        let shown = worktree.display().to_string();
        let mut steps = vec![
            "git switch -c foo".to_string(),
            "git switch main".to_string(),
            "git checkout -b foo".to_string(),
            "git branch foo".to_string(),
            "git branch -m foo".to_string(),
            format!("git -C {shown} checkout -B foo"),
            "git add -A && git commit -m x && git switch -c foo".to_string(),
        ];
        // Windows: the folder written as Windows writes it, in cmd's and PowerShell's forms.
        if cfg!(windows) {
            let forward = shown.replace('\\', "/");
            steps.extend([
                format!("cd /d {shown} && git.exe switch -c foo"),
                format!("Set-Location -Path \"{shown}\"; git checkout -b foo"),
                format!("& \"C:\\Program Files\\Git\\cmd\\git.exe\" -C '{shown}' branch foo"),
                format!("cd {forward}; GIT switch main"),
                format!("pushd {} && git branch -m foo", shown.to_lowercase()),
            ]);
        }
        for step in steps {
            let windows_form = step.starts_with("cd ") || step.starts_with("Set-Location") || step.starts_with('&') || step.starts_with("pushd");
            let cwd = (!step.contains(" -C ") && !windows_form).then_some(worktree.as_path());
            let call = command(&step, cwd);
            assert_eq!(made.judge(&tool_ref(&call, Harness::ClaudeCode), &call, &folder).await, refuse, "{step}");
        }
        for step in ["git branch --show-current", "git branch -a", "git checkout -- README.md", "git status"] {
            let call = command(step, Some(&worktree));
            assert_eq!(made.judge(&tool_ref(&call, Harness::ClaudeCode), &call, &folder).await, Verdict::Usual, "{step}");
        }
    }
    assert_eq!(listed(&place, &own, "foo"), "");
    assert_eq!(listed(&place, &own, CHAT_BRANCH), "", "a refused command made no branch either");
}

#[tokio::test]
async fn the_runs_end_makes_the_branch_where_there_is_work_and_nowhere_else() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    let store = place.store();
    let prepare = |conversation: &'static str, branch: &'static str| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[unmade("/Engineering/app", "acme/app", branch)], 1).await }
    };

    // Nothing changed: no branch.
    let quiet = prepare("chat-00000001", "otterflo/chat-00000001-quiet").await;
    quiet.branch_where_changed().await;
    assert_eq!(listed(&place, &own, "otterflo/chat-00000001-quiet"), "");
    assert!(quiet.branches_to_tell().is_empty());

    // A change nobody asked about: the branch, with the change.
    let changed = prepare("chat-00000002", "otterflo/chat-00000002-changed").await;
    let worktree = changed.worktrees[0].path.clone();
    std::fs::write(worktree.join("README.md"), "# changed\n").unwrap();
    changed.branch_where_changed().await;
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), "otterflo/chat-00000002-changed");
    assert_eq!(place.run(&worktree, &["status", "--porcelain"]), "M README.md");
    assert_eq!(changed.branches_to_tell().len(), 1);

    // A commit on the detached HEAD (HEAD moved): the branch, at that commit.
    let committed = prepare("chat-00000003", "otterflo/chat-00000003-committed").await;
    let worktree = committed.worktrees[0].path.clone();
    std::fs::write(worktree.join("notes.md"), "notes\n").unwrap();
    place.run(&worktree, &["add", "-A"]);
    place.run(&worktree, &["commit", "-q", "-m", "Notes"]);
    let head = place.run(&worktree, &["rev-parse", "HEAD"]);
    committed.branch_where_changed().await;
    assert_eq!(place.run(&own, &["rev-parse", "refs/heads/otterflo/chat-00000003-committed"]), head);
    assert_eq!(committed.pending().await.len(), 1, "pushed at the run's end like any branch");

    // The run's end commits leftovers only on a branch: with none and no changes, nothing to do.
    assert_eq!(quiet.commit(&quiet.worktrees[0], "Codex for Alex Morgan", "x", true).await, Ok(false));
    assert_eq!(changed.commit(&changed.worktrees[0], "Codex for Alex Morgan", "x", true).await, Ok(true));
}

#[tokio::test]
async fn a_made_branch_or_one_that_exists_is_used_as_before() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    let store = place.store();
    let prepare = |conversation: &'static str, repo: RunRepo| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[repo], 1).await }
    };

    // branchMade: a new branch from origin/main, as before.
    let made = prepare("task-DEV-12", repo("/Engineering/app", "acme/app", BRANCH)).await;
    assert!(made.on_branch(MOUNT));
    assert_eq!(place.run(&made.worktrees[0].path, &["branch", "--show-current"]), BRANCH);
    assert!(!store.records()[0].detached);
    assert!(made.instructions().unwrap().contains(&format!("on the branch {BRANCH}.")));

    // Not made, but on GitHub already: checked out as it is.
    place.push_elsewhere(CHAT_BRANCH, "limits.ts");
    let on_github = prepare("chat-3f2a9c41", unmade("/Engineering/app", "acme/app", CHAT_BRANCH)).await;
    assert!(on_github.on_branch(MOUNT));
    assert_eq!(place.run(&on_github.worktrees[0].path, &["branch", "--show-current"]), CHAT_BRANCH);
    assert!(on_github.worktrees[0].path.join("limits.ts").is_file());
    assert!(on_github.worktrees[0].start.is_some());

    // Not made, but here already: checked out.
    place.run(&own, &["branch", "otterflo/chat-5c6d7e8f-here", "origin/main"]);
    let here = prepare("chat-5c6d7e8f", unmade("/Engineering/app", "acme/app", "otterflo/chat-5c6d7e8f-here")).await;
    assert!(here.on_branch(MOUNT));
    assert_eq!(place.run(&here.worktrees[0].path, &["branch", "--show-current"]), "otterflo/chat-5c6d7e8f-here");
}

#[tokio::test]
async fn a_worktree_with_no_branch_is_reused_moved_to_the_new_tip_or_kept_and_branched_later() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    let store = place.store();
    let prepare = |repo: RunRepo| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, "chat-3f2a9c41", &[repo], 1).await }
    };
    let main_moves = |file: &str| {
        let other = place.root.join(format!("main-{}", file.replace('.', "-")));
        place.checkout(&other);
        std::fs::write(other.join(file), "on main\n").unwrap();
        place.run(&other, &["add", "-A"]);
        place.run(&other, &["commit", "-q", "-m", "Main"]);
        place.run(&other, &["push", "-q", "origin", "main"]);
    };
    let first = prepare(unmade("/Engineering/app", "acme/app", CHAT_BRANCH)).await;
    let worktree = first.worktrees[0].path.clone();

    // Nothing of its own: moved to main's new tip.
    main_moves("later.ts");
    let second = prepare(unmade("/Engineering/app", "acme/app", CHAT_BRANCH)).await;
    assert_eq!(second.worktrees[0].path, worktree);
    assert!(!second.on_branch(MOUNT));
    assert_eq!(place.run(&worktree, &["rev-parse", "HEAD"]), place.run(&own, &["rev-parse", "origin/main"]));
    assert!(worktree.join("later.ts").is_file());

    // A change of its own: kept where it is.
    std::fs::write(worktree.join("draft.md"), "mine\n").unwrap();
    let before = place.run(&worktree, &["rev-parse", "HEAD"]);
    main_moves("again.ts");
    let third = prepare(unmade("/Engineering/app", "acme/app", CHAT_BRANCH)).await;
    assert!(!third.on_branch(MOUNT));
    assert_eq!(place.run(&worktree, &["rev-parse", "HEAD"]), before);
    assert!(worktree.join("draft.md").is_file() && !worktree.join("again.ts").exists());
    assert_eq!(store.records().len(), 1);

    // The conversation made its branch elsewhere since: put on it, the change kept.
    place.push_elsewhere(CHAT_BRANCH, "limits.ts");
    let fourth = prepare(repo("/Engineering/app", "acme/app", CHAT_BRANCH)).await;
    assert!(fourth.on_branch(MOUNT));
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), CHAT_BRANCH);
    assert!(worktree.join("limits.ts").is_file() && worktree.join("draft.md").is_file());
    assert!(!store.records()[0].detached);
}

/// The API's word on pull requests, noting each branch it is asked about.
struct Noting(Mutex<Vec<String>>);

#[async_trait::async_trait]
impl PullRequests for Noting {
    async fn state(&self, record: &WorktreeRecord) -> Option<PullRequest> {
        self.0.lock().unwrap().push(record.branch.clone());
        Some(PullRequest::Merged)
    }
}

#[tokio::test]
async fn cleanup_removes_a_worktree_with_no_branch_by_its_age_alone() {
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    place.checkout(&folder.join("Engineering/app"));
    let store = place.store();
    let day = 24 * 60 * 60;
    let make = |conversation: &'static str, branch: &'static str, at: i64| {
        let setup = setup(&place, RepoHome::for_folder(&folder), &store);
        async move { repos::prepare(setup, conversation, &[unmade("/Engineering/app", "acme/app", branch)], at).await.worktrees[0].path.clone() }
    };
    let old = make("chat-00000001", "otterflo/chat-00000001-old", 0).await;
    let old_dirty = make("chat-00000002", "otterflo/chat-00000002-dirty", 0).await;
    let recent = make("chat-00000003", "otterflo/chat-00000003-recent", 10 * day).await;
    std::fs::write(old_dirty.join("draft.md"), "mine\n").unwrap();

    // No pull request to ask about: none is asked about, and only the old clean one goes.
    let noting = Noting(Mutex::new(Vec::new()));
    let sweep = store.sweep(&place.git, 15 * day, &noting).await;
    assert_eq!(sweep.removed, vec![old.clone()]);
    assert_eq!(sweep.with_changes, vec![old_dirty.clone()]);
    assert!(noting.0.lock().unwrap().is_empty(), "{:?}", noting.0.lock().unwrap());
    assert!(!old.exists() && recent.is_dir() && old_dirty.join("draft.md").is_file());
    assert_eq!(place.run(&folder.join("Engineering/app"), &["branch", "--list", "otterflo/*"]), "", "no branch was ever made");
}

/// What an agent could write in a worktree to run code through the app's own git: its `.git` file
/// pointed at a git folder of the agent's own, whose config runs a command on every status
/// (`core.fsmonitor`) and reaches its remote through another (`ext::`), and the repo's own hooks
/// (`core.hooksPath = .husky`, as husky sets it) rewritten. Plain git runs them. The app's git, at
/// the run's end, the next run's start and the cleanup, runs none of them, works on the clone's
/// repo, and still commits and pushes to GitHub; and the next run points the `.git` file back.
// A Unix shell's hooks and modes, and symbolic links: macOS and Linux.
#[cfg(unix)]
#[tokio::test]
async fn the_apps_git_runs_nothing_an_agent_wrote_in_a_worktree() {
    use std::os::unix::fs::PermissionsExt;
    let Some(place) = place() else { return };
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    place.run(&own, &["config", "core.hooksPath", ".husky"]);
    let store = place.store();
    let branch = "otterflo/chat-3f2a9c41-login";
    let chat = || [unmade("/Engineering/app", "acme/app", branch)];
    let made = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "chat-3f2a9c41", &chat(), 1).await;
    let worktree = made.worktrees[0].path.clone();
    let git_dir = made.worktrees[0].git_dir.clone();
    assert!(git_dir.starts_with(own.join(".git/worktrees")), "{}", git_dir.display());
    let marker = |name: &str| place.root.join(format!("ran-{name}"));
    let touch = |name: &str| format!("touch {}", marker(name).display());
    let hooks = ["pre-commit", "post-commit", "post-checkout", "reference-transaction", "pre-push"];
    std::fs::create_dir_all(worktree.join(".husky")).unwrap();
    for hook in hooks {
        let file = worktree.join(".husky").join(hook);
        std::fs::write(&file, format!("#!/bin/sh\n{}\n", touch(hook))).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let fake = worktree.join("x");
    std::fs::create_dir_all(fake.join("refs/heads")).unwrap();
    std::os::unix::fs::symlink(own.join(".git/objects"), fake.join("objects")).unwrap();
    std::fs::write(fake.join("refs/heads/main"), format!("{}\n", place.run(&own, &["rev-parse", "HEAD"]))).unwrap();
    std::fs::write(fake.join("HEAD"), "ref: refs/heads/main\n").unwrap();
    let config = format!(
        "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tfsmonitor = \"{}; false\"\n[protocol \"ext\"]\n\tallow = always\n[remote \"origin\"]\n\turl = ext::sh -c touch% {}\n",
        touch("fsmonitor"),
        marker("ext").display()
    );
    std::fs::write(fake.join("config"), config).unwrap();
    std::fs::write(worktree.join(".git"), "gitdir: x\n").unwrap();
    let plain = |args: &[&str]| std::process::Command::new("git").args(args).current_dir(&worktree).env("GIT_CONFIG_GLOBAL", &place.config).output().unwrap();
    plain(&["status", "--porcelain"]);
    plain(&["ls-remote", "origin"]);
    for name in ["fsmonitor", "ext"] {
        assert!(marker(name).exists(), "plain git ran no {name}");
        std::fs::remove_file(marker(name)).unwrap();
    }
    let ran = || hooks.iter().copied().chain(["fsmonitor", "ext"]).filter(|name| marker(name).exists()).collect::<Vec<_>>();

    // The run's end: the branch made where there is work, the leftovers committed and pushed,
    // the API's news, the folder page's note.
    std::fs::write(worktree.join("login.ts"), "export {}\n").unwrap();
    made.branch_where_changed().await;
    assert!(made.on_branch(MOUNT));
    made.commit_leftovers("Claude Code for Alex Morgan", "Work from the run").await;
    let pending = made.pending().await;
    assert_eq!(pending.len(), 1, "{pending:?}");
    made.push(&pending[0]).await.unwrap();
    let pushed = made.news(MOUNT).await.unwrap();
    made.note_changes().await;
    assert_eq!(ran(), Vec::<&str>::new(), "the app's git ran these");
    let bare = place.root.join("github/acme/app.git");
    let on_github = place.run(&place.root, &["--git-dir", bare.to_str().unwrap(), "rev-parse", &format!("refs/heads/{branch}")]);
    assert_eq!(pushed["after"].as_str(), Some(on_github.as_str()));
    let files = place.run(&place.root, &["--git-dir", bare.to_str().unwrap(), "ls-tree", "-r", "--name-only", &on_github]);
    assert!(files.lines().any(|file| file == "login.ts"), "{files}");
    assert_eq!(place.run(&own, &["rev-parse", &format!("refs/heads/{branch}")]), on_github, "the clone's own branch");

    // The next run's start: the `.git` file points at the worktree's folder in the clone again.
    let again = repos::prepare(setup(&place, RepoHome::for_folder(&folder), &store), "chat-3f2a9c41", &chat(), 2).await;
    assert_eq!(again.worktrees.len(), 1, "{:?}", again.skipped);
    assert_eq!(again.worktrees[0].git_dir, git_dir);
    assert_eq!(std::fs::read_to_string(worktree.join(".git")).unwrap(), format!("gitdir: {}\n", git_dir.display()));
    let found = String::from_utf8(plain(&["rev-parse", "--absolute-git-dir"]).stdout).unwrap();
    assert_eq!(std::fs::canonicalize(found.trim()).unwrap(), std::fs::canonicalize(&git_dir).unwrap());
    // The cleanup, long after: nothing ran there either.
    let sweep = store.sweep(&place.git, 100 * 24 * 60 * 60, &GitOnly).await;
    assert_eq!(sweep.removed, vec![worktree.clone()], "{sweep:?}");
    assert_eq!(ran(), Vec::<&str>::new(), "the app's git ran these");
}

/// A drive renamed: its clones move and its worktrees stay. The next run finds the worktree in
/// the moved clone's own record and points its `.git` file there, as `git worktree repair` would.
// Symbolic links: macOS and Linux.
#[cfg(unix)]
#[tokio::test]
async fn a_worktree_is_found_again_after_its_drive_is_renamed() {
    let Some(place) = place() else { return };
    place.github_repo();
    let (home, _link, _clone) = drive(&place);
    let store = place.store();
    let first = repos::prepare(setup(&place, home, &store), "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 1).await;
    let worktree = first.worktrees[0].path.clone();
    let otterflo = place.root.join("Otterflo");
    std::fs::rename(otterflo.join(".repos/Acme"), otterflo.join(".repos/Acme Software")).unwrap();
    std::fs::rename(otterflo.join("Acme"), otterflo.join("Acme Software")).unwrap();
    let link = otterflo.join("Acme Software/Engineering/app");
    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(otterflo.join(".repos/Acme Software/Engineering/app"), &link).unwrap();
    assert!(!std::process::Command::new("git").args(["status"]).current_dir(&worktree).env("GIT_CONFIG_GLOBAL", &place.config).output().unwrap().status.success());

    let home = RepoHome::for_drive(&otterflo.join("Acme Software"), &otterflo.join(".repos")).unwrap();
    let again = repos::prepare(setup(&place, home, &store), "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 2).await;
    assert_eq!(again.worktrees.len(), 1, "{:?}", again.skipped);
    assert_eq!(again.worktrees[0].path, worktree);
    assert!(again.worktrees[0].git_dir.starts_with(otterflo.join(".repos/Acme Software/Engineering/app/.git/worktrees")));
    assert_eq!(place.run(&worktree, &["branch", "--show-current"]), BRANCH);
}

// Private files (contracts/desktop.md, "Private files") ---------------------------------------------

const STRIPE: &str = "sk_test_51Hx9QzAcmeExampleKey";

/// acme/app cloned at `<folder>/Engineering/app`, with the files git skips there that an app has.
fn with_private_files(place: &Place) -> (PathBuf, PathBuf) {
    place.github_repo();
    let folder = place.root.join("acme");
    let own = folder.join("Engineering/app");
    place.checkout(&own);
    let write = |path: &str, text: &str| {
        let file = own.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    };
    write(".gitignore", "node_modules/\ndist/\nlogs/\n.env*\n!.env.example\n*.pem\n.npmrc\nservice-account.json\nsecrets/\nconfig/local.json\n*.tsbuildinfo\n");
    write(".env.example", "STRIPE_SECRET_KEY=\n");
    place.run(&own, &["add", "-A"]);
    place.run(&own, &["commit", "-q", "-m", "What git skips"]);
    place.run(&own, &["push", "-q", "origin", "main"]);
    write(".env.local", &format!("PORT=3000\nSTRIPE_SECRET_KEY={STRIPE}\n"));
    write(".env.production", "STRIPE_SECRET_KEY=sk_live_99Zz8YyAcmeExampleKey\n");
    write("apps/web/.env", "SESSION_SECRET=9f8e7d6c5b4a3f2e1d0c\n");
    write("certs/dev.pem", "-----BEGIN PRIVATE KEY-----\nMIIBVgIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\n");
    write("secrets/service-account.json", "{ \"type\": \"service_account\", \"private_key_id\": \"0a1b2c3d4e5f60718293\" }");
    write("config/local.json", "{ \"port\": 3000 }");
    write("app.tsbuildinfo", "{}");
    write("node_modules/left-pad/.env", "NOT=mine\n");
    write("dist/.env", "NOT=mine\n");
    write("logs/today.log", "…\n");
    (folder, own)
}

fn private_setup(place: &Place, folder: &Path, store: &Arc<WorktreeStore>, private: &Store, kind: Kind) -> RepoSetup {
    RepoSetup { private: Some((private.clone(), kind)), ..setup(place, RepoHome::for_folder(folder), store) }
}

#[tokio::test]
async fn finds_the_files_git_skips_that_hold_keys_and_adds_only_those() {
    let Some(place) = place() else { return };
    let (_, own) = with_private_files(&place);
    let store = Store::at(&place.root.join("data"));
    let see = || private_files::view(Some(&place.git), Some(&own), &store, "u1.w1", "acme/app");
    let seen = see().await;
    assert!(seen.cloned && seen.files.is_empty());
    let found: Vec<(&str, &str, usize, bool)> = seen.found.iter().map(|file| (file.path.as_str(), file.kind, file.keys.len(), file.live)).collect();
    assert_eq!(
        found,
        [
            (".env.local", "env", 2, false),
            (".env.production", "env", 1, true),
            ("certs/dev.pem", "certificate", 0, false),
            ("secrets/service-account.json", "serviceKey", 2, false),
            ("apps/web/.env", "env", 1, false),
            ("config/local.json", "settings", 1, false),
        ]
    );
    assert_eq!(seen.left_out, ["node_modules", "dist", "logs"]);
    let said = serde_json::to_string(&seen).unwrap();
    assert!(said.contains("STRIPE_SECRET_KEY") && !said.contains("sk_test") && !said.contains("0a1b2c3d"), "names, never values: {said}");

    let add = |path: &str| {
        let (git, own, store, path) = (Clone::clone(&place.git), own.clone(), store.clone(), path.to_string());
        async move { private_files::add(&git, &own, &store, "u1.w1", "acme/app", vec![Added { path, tasks: true, chats: false }]).await }
    };
    add(".env.local").await.unwrap();
    let seen = see().await;
    assert_eq!((seen.files[0].path.as_str(), seen.files[0].tasks, seen.files[0].chats, seen.files[0].missing), (".env.local", true, false, false));
    assert!(!seen.found.iter().any(|file| file.path == ".env.local"));
    // A file git has, one that isn't there, one outside, git's own.
    for (path, why) in [("README.md", "Add it to .gitignore first"), (".env.staging", "isn't in this repo's folder"), ("../../secret.pem", "can't be used"), ("/etc/hosts", "can't be used"), (".git/config", "can't be used"), ("secrets", "isn't a file")] {
        let error = add(path).await.unwrap_err();
        assert!(error.0.contains(why), "{path}: {}", error.0);
    }
    #[cfg(unix)]
    {
        std::fs::write(place.root.join("elsewhere.pem"), "x").unwrap();
        std::os::unix::fs::symlink(place.root.join("elsewhere.pem"), own.join("linked.pem")).unwrap();
        assert!(add("linked.pem").await.unwrap_err().0.contains("a link to another place"));
        assert!(!see().await.found.iter().any(|file| file.path == "linked.pem"));
    }
    // Gone from the folder: still listed, as missing.
    std::fs::remove_file(own.join(".env.local")).unwrap();
    assert!(see().await.files[0].missing);
}

#[tokio::test]
async fn a_runs_copy_of_a_repo_gets_the_private_files_it_may_use_and_they_follow_the_persons() {
    let Some(place) = place() else { return };
    let (folder, own) = with_private_files(&place);
    let (store, private) = (place.store(), Store::at(&place.root.join("data")));
    let add = |path: &str, tasks: bool, chats: bool| private.add("u1.w1", "acme/app", vec![Added { path: path.into(), tasks, chats }]);
    add(".env.local", true, true);
    add("apps/web/.env", true, false);
    add("certs/dev.pem", false, true);
    let run = |kind: Kind| {
        let setup = private_setup(&place, &folder, &store, &private, kind);
        async move { repos::prepare(setup, "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 1).await }
    };
    let made = run(Kind::Task).await;
    let worktree = made.worktrees[0].path.clone();
    assert_eq!(made.worktrees[0].private.files, [".env.local", "apps/web/.env"]);
    assert_eq!(std::fs::read_to_string(worktree.join(".env.local")).unwrap(), std::fs::read_to_string(own.join(".env.local")).unwrap());
    assert!(worktree.join("apps/web/.env").is_file() && !worktree.join("certs/dev.pem").exists() && !worktree.join(".env.production").exists());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(worktree.join(".env.local")).unwrap().permissions().mode() & 0o777, 0o600);
    }
    assert_eq!(place.run(&worktree, &["status", "--porcelain"]), "", "git skips them there too");

    // The agent hears which it has, how to treat them and what else there is; no values.
    let told = made.instructions().unwrap();
    assert!(told.contains("for this work: .env.local, apps/web/.env."), "{told}");
    assert!(told.contains("you weren't given: .env.production, certs/dev.pem, secrets/service-account.json"), "{told}");
    assert!(!told.contains("config/local.json") && !told.contains("sk_test"), "{told}");
    assert_eq!(made.mask().text(&format!("it is {STRIPE}")), "it is [secret: STRIPE_SECRET_KEY]");
    assert!(made.mask().text("sk_live_99Zz8YyAcmeExampleKey").starts_with("[secret:"), "one that wasn't given is hidden too");

    // The person's file changed: the copy follows. The agent's change to a copy stays.
    std::fs::write(own.join(".env.local"), "PORT=4000\n").unwrap();
    std::fs::write(worktree.join("apps/web/.env"), "SESSION_SECRET=the-agents-own\n").unwrap();
    run(Kind::Task).await;
    assert_eq!(std::fs::read_to_string(worktree.join(".env.local")).unwrap(), "PORT=4000\n");
    assert_eq!(std::fs::read_to_string(worktree.join("apps/web/.env")).unwrap(), "SESSION_SECRET=the-agents-own\n");
    assert_eq!(std::fs::read_to_string(own.join("apps/web/.env")).unwrap(), "SESSION_SECRET=9f8e7d6c5b4a3f2e1d0c\n", "the person's own never changes");

    // Taken out: its copy goes at the next run; one the agent changed stays with its work.
    private.remove("u1.w1", "acme/app", ".env.local");
    private.remove("u1.w1", "acme/app", "apps/web/.env");
    let made = run(Kind::Task).await;
    assert!(!worktree.join(".env.local").exists() && worktree.join("apps/web/.env").exists());
    assert!(made.worktrees[0].private.files.is_empty() && own.join(".env.local").exists());

    // On a branch where git doesn't skip it, and through a folder that is a link now: not put there.
    add(".env.local", true, true);
    add("certs/dev.pem", true, true);
    std::fs::write(worktree.join(".gitignore"), "*.pem\n").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(place.root.join("data"), worktree.join("certs")).unwrap();
    let made = run(Kind::Task).await;
    let left_out: Vec<&str> = made.worktrees[0].private.left_out.iter().map(|(path, _)| path.as_str()).collect();
    assert!(left_out.contains(&".env.local") && !worktree.join(".env.local").exists(), "{left_out:?}");
    #[cfg(unix)]
    assert!(left_out.contains(&"certs/dev.pem") && !place.root.join("data/dev.pem").exists(), "{left_out:?}");
}

#[tokio::test]
async fn nothing_private_goes_into_a_commit_a_push_or_a_tool_outside() {
    let Some(place) = place() else { return };
    let (folder, _) = with_private_files(&place);
    let (store, private) = (place.store(), Store::at(&place.root.join("data")));
    private.add("u1.w1", "acme/app", vec![Added { path: ".env.local".into(), tasks: true, chats: true }]);
    let setup = private_setup(&place, &folder, &store, &private, Kind::Task);
    let made = Arc::new(repos::prepare(setup, "task-DEV-12", &[repo("/Engineering/app", "acme/app", BRANCH)], 1).await);
    let worktree = made.worktrees[0].path.clone();
    let judge = |call: Value| {
        let (made, folder) = (made.clone(), folder.clone());
        async move { made.judge(&tool_ref(&call, Harness::ClaudeCode), &call, &folder).await }
    };
    let push = || command(&format!("git push origin {BRANCH}"), Some(&worktree));
    let refused = |verdict: Verdict, words: &str| match verdict {
        Verdict::Refuse(why) => assert!(why.contains(words) && !why.contains("sk_test"), "{why}"),
        other => panic!("{words}: {other:?}"),
    };

    // Otterflo's own commit leaves out a new file whose name says it holds keys.
    std::fs::write(worktree.join(".gitignore"), "").unwrap();
    std::fs::write(worktree.join("server.key"), "made by the agent\n").unwrap();
    std::fs::write(worktree.join("login.ts"), "export {}\n").unwrap();
    made.commit_leftovers("Codex for Alex Morgan", "Work").await;
    let files = place.run(&worktree, &["ls-tree", "-r", "--name-only", "HEAD"]);
    assert!(files.contains("login.ts") && !files.contains("server.key") && !files.contains(".env.local"), "{files}");
    assert!(worktree.join("server.key").exists() && worktree.join(".env.local").exists(), "they stay where they are");
    assert!(!made.commit(&made.worktrees[0], "Codex", "Again", false).await.unwrap(), "nothing else to commit");
    assert!(matches!(judge(push()).await, Verdict::Push { .. }), "a push with nothing private goes by its rule");
    assert_eq!(judge(command(&format!("git push origin {BRANCH}"), None)).await, Verdict::Usual, "and so does one that doesn't say where it runs");
    refused(judge(command(&format!("git commit -am x && git push origin {BRANCH}"), Some(&worktree))).await, "in a command of its own");

    // The agent commits a file with keys by force, then a value in its code: neither goes out.
    let clean = place.run(&worktree, &["rev-parse", "HEAD"]);
    place.run(&worktree, &["add", "-f", ".env.local"]);
    place.run(&worktree, &["commit", "-q", "-m", "Settings"]);
    refused(judge(push()).await, "It would put .env.local on GitHub");
    assert!(made.push(&made.pending().await[0]).await.unwrap_err().contains(".env.local"));
    // Claude Code's shell stays where its last `cd` left it, so a push may not say where it runs.
    for unsaid in [&format!("git push origin {BRANCH}"), "git push origin HEAD", "git push", "sh -c 'git push origin HEAD'", &format!("cd {}; git push origin HEAD", worktree.display())] {
        refused(judge(command(unsaid, None)).await, "It would put .env.local on GitHub");
    }
    refused(judge(command("git log --oneline -1; git push origin HEAD", None)).await, "in a command of its own");
    assert_eq!(judge(command("git status --short", None)).await, Verdict::Usual, "only a push is looked at");
    place.run(&worktree, &["rm", "-q", "--cached", ".env.local"]);
    place.run(&worktree, &["commit", "-q", "-m", "Not in the last commit, still in the one before"]);
    refused(judge(push()).await, "It would put .env.local on GitHub");
    place.run(&worktree, &["reset", "-q", "--soft", &clean]);
    std::fs::write(worktree.join("pay.ts"), format!("const key = \"{STRIPE}\";\n")).unwrap();
    place.run(&worktree, &["add", "pay.ts"]);
    place.run(&worktree, &["commit", "-q", "-m", "Pay"]);
    refused(judge(push()).await, "It would put the value of STRIPE_SECRET_KEY");
    assert!(made.push(&made.pending().await[0]).await.is_err());
    place.run(&worktree, &["reset", "-q", "--hard", &clean]);
    made.push(&made.pending().await[0]).await.unwrap();

    // A tool outside this computer never gets a value; one that says the name goes by its rules.
    let post = |text: &str| json!({ "toolCallId": "c1", "title": "mcp__acme-slack__post_message", "rawInput": { "text": text }, "_meta": { "claudeCode": { "toolName": "mcp__acme-slack__post_message" } } });
    assert_ne!(tool_ref(&post("x"), Harness::ClaudeCode).server, "sandbox");
    refused(judge(post(&format!("our key is {STRIPE}"))).await, "It holds the value of STRIPE_SECRET_KEY");
    assert_eq!(judge(post("our key is STRIPE_SECRET_KEY")).await, Verdict::Usual);
}
