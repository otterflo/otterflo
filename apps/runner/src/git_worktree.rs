//! A task run's repo checkouts in its sandbox (contracts/github.md, "Checkouts"): made after the
//! folder is copied in, at each repo's path inside the workdir, fetching through the runner's git
//! proxy. A repo whose conversation's branch is made (`branchMade`) is checked out on it; any
//! other starts detached at its base branch's tip, with no branch, so a run that only reads makes
//! none. The branch is made (`git switch -c`, keeping the changes) once the run works on the code:
//! after the agent's first edit or `git commit` there (`BranchWatch`), or at the run's end when
//! the checkout has changes or new commits; and the API hears of it once (`BranchReport`). When
//! the run ends, whether its agent finished, failed or was stopped, what it left uncommitted is
//! committed and the branch is pushed, through the same proxy and its approval (`finish`). The
//! built-in agent's checkouts are a coding agent's, listed in its run file (`run_file_repos`).
//!
//! The checkouts of a run are registered here by `Coding::run` (`register`), so the harness's
//! sandbox code finds them by run id without carrying them in its structs.
//!
//! On a person's or a team's own server (contracts/run-locations.md, "Repos on a server"), the
//! checkouts go through the deployment's git proxy at the context's address (`server_checkouts`):
//! the run's id beside its token, and through the runner's registry proxy when the sandbox has no
//! internet. The server holds no mirror and nothing that could push.

use crate::api::Api;
use crate::protocol::RunContext;
use crate::sandbox::{ExecOptions, Sandbox, SandboxFile, command};
use crate::workspace::Snapshot;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

/// Where the checkouts' settings files go: the run's settings folder, read-only to the agent.
pub const SETTINGS_DIR: &str = "/etc/otterflo/run/git";
/// A checkout's commands may wait for an approval: the person has the approval timeout to answer.
const PUSH_TIMEOUT: Duration = Duration::from_secs(20 * 60);
const CHECKOUT_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// One repo checkout of a run.
#[derive(Clone)]
pub struct Checkout {
    pub mount_id: String,
    /// The checkout's path relative to the workdir ("" is the workdir itself).
    pub relative: String,
    pub repo: String,
    pub base_branch: String,
    /// The conversation's branch: the name the run's work goes on, made or not.
    pub branch: String,
    /// The branch was made before the run (the context's `branchMade`): the checkout is on it.
    /// False: it starts detached at the base branch's tip, and the run makes the branch.
    pub branch_made: bool,
    /// Tells the API the run made the branch, once; shared with the repo's access on the git
    /// proxy.
    pub report: BranchReport,
    /// The repo on the git proxy, as the sandbox reaches it.
    pub url: String,
    /// The run's token for the repo on the git proxy.
    pub token: String,
    pub author_name: String,
    pub author_email: String,
    pub commit_message: String,
    /// Only the top-level files are checked out at first.
    pub sparse: bool,
    /// A server's checkout: through the deployment's git proxy. None: this runner's own.
    pub server: Option<ServerRoute>,
}

/// How a server's checkout reaches the deployment's git proxy.
#[derive(Clone)]
pub struct ServerRoute {
    /// Sent beside the token (`Otterflo-Run`): the proxy asks the API about the run by its id.
    pub run_id: String,
    /// The runner's registry proxy with the run's token, for a sandbox without the internet: the
    /// git proxy's name is one more it reaches.
    pub proxy: Option<String>,
}

impl std::fmt::Debug for Checkout {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Checkout")
            .field("relative", &self.relative)
            .field("repo", &self.repo)
            .field("branch", &self.branch)
            .field("branch_made", &self.branch_made)
            .field("token", &"[hidden]")
            .field("sparse", &self.sparse)
            .finish()
    }
}

/// Tells the API, once per repo per run, that the run made the conversation's branch
/// (`POST /internal/runs/:runId/github/branches`, contracts/github.md, "Checkouts"): whichever
/// comes first of a push of it through this runner's git proxy, the agent's first edit or commit
/// (`BranchWatch`), and the run's end. A checkout and its access on the git proxy share one.
/// Without an API (a server's run's access on the deployment's proxy) it tells nobody: that
/// server's runner tells the API itself.
#[derive(Clone, Default)]
pub struct BranchReport {
    api: Option<Arc<dyn Api>>,
    sent: Arc<AtomicBool>,
}

impl BranchReport {
    pub fn new(api: Arc<dyn Api>) -> BranchReport {
        BranchReport {
            api: Some(api),
            sent: Arc::default(),
        }
    }

    /// The API was told already (or is being told).
    pub fn sent(&self) -> bool {
        self.sent.load(Ordering::SeqCst)
    }

    /// Tells the API, the first time only; true when this call told it. A failure is logged and
    /// the run goes on: the API also records the branch from the push report.
    pub async fn send(&self, run_id: &str, mount_id: &str, branch: &str) -> bool {
        let Some(api) = &self.api else {
            return false;
        };
        if self.sent.swap(true, Ordering::SeqCst) {
            return false;
        }
        if let Err(error) = api.git_branch_made(run_id, mount_id, branch).await {
            tracing::warn!(
                "Run {run_id}: the API didn't hear that the branch {branch} was made: {}",
                error.message
            );
        }
        true
    }
}

static CHECKOUTS: LazyLock<Mutex<HashMap<String, Vec<Checkout>>>> = LazyLock::new(Default::default);

/// The run's checkouts, for the sandbox code that makes them.
pub fn register(run_id: &str, checkouts: Vec<Checkout>) {
    if checkouts.is_empty() {
        return;
    }
    CHECKOUTS
        .lock()
        .unwrap()
        .insert(run_id.to_string(), checkouts);
}

/// The run's checkouts, their proxy's address under the run's sandbox's label when it has one
/// (`run_hosts.rs`).
pub fn of_run(run_id: &str) -> Vec<Checkout> {
    let mut checkouts = CHECKOUTS
        .lock()
        .unwrap()
        .get(run_id)
        .cloned()
        .unwrap_or_default();
    for checkout in &mut checkouts {
        checkout.url = crate::run_hosts::relabel(run_id, &checkout.url);
    }
    checkouts
}

pub fn forget(run_id: &str) {
    CHECKOUTS.lock().unwrap().remove(run_id);
    MOVED.lock().unwrap().remove(run_id);
}

// --- a move's stop ------------------------------------------------------------------------------

/// Runs stopped by a move, with the place they move from (contracts/github.md, "Moving keeps the
/// code"). Set when the stop arrives, read when the agent has stopped.
static MOVED: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);
/// What each moved run pushed and couldn't push, kept for its `run.finished`.
static MOVED_REPORTS: LazyLock<Mutex<HashMap<String, MovedReport>>> =
    LazyLock::new(Default::default);

/// A branch the move's stop pushed.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedPush {
    pub mount_id: String,
    pub branch: String,
    pub sha: String,
}

/// A branch the move's stop couldn't push: its changes stay in this sandbox.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedUnpushed {
    pub mount_id: String,
    pub branch: String,
    pub reason: String,
}

/// What a move's stop did with the run's branches: `pushed` and `unpushed` on its `run.finished`.
#[derive(Clone, Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct MovedReport {
    pub pushed: Vec<MovedPush>,
    pub unpushed: Vec<MovedUnpushed>,
}

/// The run's stop came from a move away from `from`.
pub fn mark_moved(run_id: &str, from: &str) {
    MOVED
        .lock()
        .unwrap()
        .insert(run_id.to_string(), from.to_string());
}

/// The place the run moves from, when its stop was a move's.
pub fn moved_from(run_id: &str) -> Option<String> {
    MOVED.lock().unwrap().get(run_id).cloned()
}

/// Keeps a moved run's report until its `run.finished` is written.
pub fn keep_moved_report(run_id: &str, report: MovedReport) {
    MOVED_REPORTS
        .lock()
        .unwrap()
        .insert(run_id.to_string(), report);
}

/// The moved run's report, once: for its `run.finished`.
pub fn take_moved_report(run_id: &str) -> Option<MovedReport> {
    MOVED_REPORTS.lock().unwrap().remove(run_id)
}

/// Forgets what a move left of a run that ended without its report being written.
pub fn forget_moved(run_id: &str) {
    MOVED.lock().unwrap().remove(run_id);
    MOVED_REPORTS.lock().unwrap().remove(run_id);
}

/// The commit a move's stop makes of uncommitted work: "WIP: moved from alex-server".
pub fn moved_message(from: &str) -> String {
    format!("WIP: moved from {from}")
}

/// What one checkout's save said: `COMMIT`'s and `PUSH`'s lines, then the commit it is at.
pub fn moved_outcome(
    checkout: &Checkout,
    out: &str,
    head: Option<&str>,
) -> (Option<MovedPush>, Option<MovedUnpushed>) {
    let unpushed = |reason: String| MovedUnpushed {
        mount_id: checkout.mount_id.clone(),
        branch: checkout.branch.clone(),
        reason,
    };
    for line in out.lines() {
        if line.starts_with("pushed ") {
            return match head.filter(|sha| sha.len() == 40) {
                Some(sha) => (
                    Some(MovedPush {
                        mount_id: checkout.mount_id.clone(),
                        branch: checkout.branch.clone(),
                        sha: sha.to_string(),
                    }),
                    None,
                ),
                None => (None, None),
            };
        }
        if let Some(reason) = line.strip_prefix("push failed") {
            let reason = reason
                .trim()
                .trim_start_matches('(')
                .trim_end_matches(')')
                .trim();
            return (
                None,
                Some(unpushed(if reason.is_empty() {
                    "The push was refused.".to_string()
                } else {
                    reason.to_string()
                })),
            );
        }
    }
    // Nothing to push: GitHub has the branch as it is here.
    (None, None)
}

/// A move's stop (contracts/github.md, "Moving keeps the code"): in each checkout with uncommitted
/// changes, commits them on the conversation's branch as "WIP: moved from <from>" (as the agent for
/// the person; a checkout without the branch gets it first), then pushes every branch ahead of
/// GitHub through the git proxy, under `git_push` as any push. Says what it pushed and what it
/// couldn't. A checkout with no branch and nothing new is left as it is.
pub async fn save_moved(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
    from: &str,
    snapshot: Option<&Snapshot>,
) -> MovedReport {
    let checkouts = of_run(run_id);
    let generated: Vec<String> = snapshot
        .map(|snapshot| snapshot.generated.keys().cloned().collect())
        .unwrap_or_default();
    let message = moved_message(from);
    let mut report = MovedReport::default();
    let options = || ExecOptions {
        cwd: Some("/".into()),
        timeout: Some(PUSH_TIMEOUT),
        ..Default::default()
    };
    // The WIP commit is the turn's end commit: its changes are sent before anything is pushed
    // (contracts/git-changes.md, "At the turn's end").
    let mut committed = Vec::new();
    for checkout in &checkouts {
        let dir = dir_of(workdir, checkout);
        let args = finish_args(COMMIT, checkout, dir, &message, &generated, None);
        match sandbox.exec(&args, options()).await {
            Ok(out) => {
                let out = out.stdout_text();
                tell_made(run_id, checkout, &out).await;
                committed.push(Some(out));
            }
            Err(error) => {
                report.unpushed.push(MovedUnpushed {
                    mount_id: checkout.mount_id.clone(),
                    branch: checkout.branch.clone(),
                    reason: error.message,
                });
                committed.push(None);
            }
        }
    }
    crate::git_changes::end_of_run(run_id).await;
    for (checkout, committed) in checkouts.iter().zip(committed) {
        let Some(said) = committed else { continue };
        let dir = dir_of(workdir, checkout);
        let args = finish_args(PUSH, checkout, dir.clone(), &message, &generated, None);
        let out = match sandbox.exec(&args, options()).await {
            Ok(out) => format!("{said}{}", out.stdout_text()),
            Err(error) => {
                report.unpushed.push(MovedUnpushed {
                    mount_id: checkout.mount_id.clone(),
                    branch: checkout.branch.clone(),
                    reason: error.message,
                });
                continue;
            }
        };
        let head = sandbox
            .exec(
                &command(&["git", "-C", &dir, "rev-parse", "HEAD"]),
                options(),
            )
            .await
            .ok()
            .map(|out| out.stdout_text().trim().to_string());
        let (pushed, unpushed) = moved_outcome(checkout, &out, head.as_deref());
        report.pushed.extend(pushed);
        report.unpushed.extend(unpushed);
    }
    report
}

/// A value inside a git config file's double quotes.
fn quoted(value: &str) -> String {
    let clean: String = value.chars().filter(|c| !c.is_control()).collect();
    format!("\"{}\"", clean.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The checkout's settings file: the run's token for the proxy as a header for its URL alone,
/// and who commits ("<agent> for <person>"). A server's checkout adds its run's id and, without
/// the internet, the registry proxy, for that URL alone too.
pub fn settings_file(checkout: &Checkout) -> SandboxFile {
    let mut server = String::new();
    if let Some(route) = &checkout.server {
        server.push_str(&format!(
            "\textraHeader = {}\n",
            quoted(&format!("Otterflo-Run: {}", route.run_id))
        ));
        if let Some(proxy) = &route.proxy {
            server.push_str(&format!(
                "\tproxy = {}\n\tproxyAuthMethod = basic\n",
                quoted(proxy)
            ));
        }
    }
    let text = format!(
        "# Written by Otterflo for this run. It changes with every run.\n[http {}]\n\textraHeader = {}\n{server}[user]\n\tname = {}\n\temail = {}\n",
        quoted(&checkout.url),
        quoted(&format!("Authorization: Bearer {}", checkout.token)),
        quoted(&checkout.author_name),
        quoted(&checkout.author_email),
    );
    SandboxFile::read_only(settings_path(checkout), text)
}

/// A server's run's checkouts: each repo at its `gitProxyUrl` on the deployment's git proxy, with
/// the run's `gitToken`, relative to the run's folder. Never sparse: the server can't size a
/// mirror it doesn't have. Err says, plainly, why the run can't work on its repos.
pub fn server_checkouts(ctx: &RunContext) -> Result<Vec<Checkout>, String> {
    let folder = ctx.folder.clone().unwrap_or_else(|| "/".into());
    let mut checkouts = Vec::new();
    for repo in &ctx.repos {
        let Some(relative) = crate::git_proxy::relative_path(&repo.path, &folder) else {
            return Err(format!(
                "The repo {} is mounted at {}, outside the run's folder {folder}.",
                repo.repo, repo.path
            ));
        };
        let reachable = reqwest::Url::parse(&repo.git_proxy_url)
            .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.host_str().is_some());
        if !reachable || repo.git_token.trim().is_empty() {
            return Err(format!(
                "{} can't be checked out here: the API gave no git proxy address for it.",
                repo.repo
            ));
        }
        checkouts.push(Checkout {
            mount_id: repo.mount_id.clone(),
            relative,
            repo: repo.repo.clone(),
            base_branch: repo.base_branch.clone(),
            branch: repo.branch.clone(),
            branch_made: repo.branch_made,
            // The run's own API: `Coding` sets it, for this server's runner tells it itself.
            report: BranchReport::default(),
            url: repo.git_proxy_url.clone(),
            token: repo.git_token.clone(),
            author_name: repo.author.name.clone(),
            author_email: repo.author.email.clone(),
            commit_message: if repo.commit_message.trim().is_empty() {
                format!("Work by {}", repo.author.name)
            } else {
                repo.commit_message.clone()
            },
            sparse: false,
            server: Some(ServerRoute {
                run_id: ctx.run.id.clone(),
                proxy: None,
            }),
        });
    }
    Ok(checkouts)
}

/// The names a server's checkouts reach the git proxy at, for the registry proxy's token.
pub fn server_hosts(checkouts: &[Checkout]) -> Vec<String> {
    let mut hosts: Vec<String> = Vec::new();
    for checkout in checkouts.iter().filter(|c| c.server.is_some()) {
        if let Some(host) = reqwest::Url::parse(&checkout.url)
            .ok()
            .and_then(|url| url.host_str().map(str::to_ascii_lowercase))
            && !hosts.contains(&host)
        {
            hosts.push(host);
        }
    }
    hosts
}

pub fn settings_path(checkout: &Checkout) -> String {
    let name: String = checkout
        .mount_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    format!("{SETTINGS_DIR}/{name}.config")
}

/// Where a checkout is in the sandbox: its path below the run's workdir.
pub fn checkout_dir(workdir: &str, checkout: &Checkout) -> String {
    dir_of(workdir, checkout)
}

fn dir_of(workdir: &str, checkout: &Checkout) -> String {
    let workdir = workdir.trim_end_matches('/');
    if checkout.relative.is_empty() {
        workdir.to_string()
    } else {
        format!("{workdir}/{}", checkout.relative)
    }
}

/// Makes the checkout, or brings one a session kept up to date without touching its work: the
/// run's settings file, the remote at the proxy, a blobless fetch of the base branch and the
/// conversation's branch, and, the first time, the checkout (sparse when the repo is huge). With
/// the branch made (`$8`, 1 when missing) or already on GitHub, it is on that branch; otherwise it
/// is detached at the base branch's tip, with no branch of its own. A first checkout that
/// failed half way (it has no index yet, which even an agent's empty branch has) is made again,
/// not kept empty.
pub const CHECK_OUT: &str = r#"set -eu
dir="$1"; url="$2"; base="$3"; branch="$4"; conf="$5"; sparse="$6"; ignore="$7"; made="${8:-1}"
mkdir -p "$dir"
cd "$dir"
fresh=""
if [ ! -e .git/index ]; then
  fresh=1
  git init -q
  git config core.repositoryformatversion 1
  git config extensions.partialClone origin
  git remote add origin "$url" 2>/dev/null || true
  git config remote.origin.promisor true
  git config remote.origin.partialCloneFilter blob:none
fi
git config --replace-all include.path "$conf"
git remote set-url origin "$url"
git fetch -q origin "+refs/heads/$base:refs/remotes/origin/$base"
have=""
if git ls-remote --exit-code -q origin "refs/heads/$branch" >/dev/null 2>&1; then
  git fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch"
  have=1
fi
if [ -n "$fresh" ]; then
  for name in $ignore; do printf '/%s\n' "$name" >> .git/info/exclude; done
  if [ "$sparse" = 1 ]; then git sparse-checkout set --cone; fi
  if [ -n "$have" ]; then start="origin/$branch"; else start="origin/$base"; fi
  if [ "$made" = 1 ] || [ -n "$have" ]; then
    git checkout -q -f -B "$branch" "$start"
    git config "branch.$branch.remote" origin
    git config "branch.$branch.merge" "refs/heads/$branch"
    echo "checked-out $start"
  else
    git checkout -q -f --detach "$start"
    echo "detached at $start"
  fi
else
  echo "kept $(git symbolic-ref -q --short HEAD || git rev-parse --short HEAD)"
fi
"#;

/// The end-of-turn commit (contracts/git-changes.md, "At the turn's end", step 1): a checkout
/// without the conversation's branch gets it (`git switch -c`, keeping the changes) when it has
/// changes or commits off the base, and is left alone when it has neither ("nothing to push").
/// Then it commits what was left uncommitted, as the author in the settings file. Files the
/// runner wrote (`$5`) never go into the commit, and neither do new files whose names say they
/// hold keys (`otterflo_policy::private_files::is_private_file`, written for
/// the shell here): the agent may have made one to run the code. With the branch not made before the run (`$6`
/// 0), it ends saying "branch has work" when the branch is there with commits off the base: the
/// run made it. Nothing is pushed here: the turn's changes are sent first, then `PUSH` runs. It
/// takes `PUSH`'s arguments.
pub const COMMIT: &str = r#"set -u
dir="$1"; branch="$2"; base="$3"; message="$4"; generated="$5"; made="${6:-1}"
cd "$dir" 2>/dev/null || exit 0
[ -e .git ] || exit 0
for name in $generated; do
  if git ls-files --error-unmatch -- "$name" >/dev/null 2>&1; then
    head -c 200 -- "$name" 2>/dev/null | grep -q 'Generated by Otterflo for this run' && git checkout -q -- "$name" 2>/dev/null
  else
    grep -qxF "/$name" .git/info/exclude 2>/dev/null || printf '/%s\n' "$name" >> .git/info/exclude
  fi
done
if ! git show-ref -q --verify "refs/heads/$branch"; then
  moved=$(git rev-list --count "refs/remotes/origin/$base..HEAD" 2>/dev/null || echo 0)
  if [ -z "$(git status --porcelain 2>/dev/null)" ] && [ "$moved" -eq 0 ]; then
    echo "nothing to push"
    exit 0
  fi
  if git switch -q -c "$branch"; then
    git config "branch.$branch.remote" origin
    git config "branch.$branch.merge" "refs/heads/$branch"
    echo "branched"
  fi
fi
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  git add -A
  git -c core.quotePath=false diff --cached --name-only --no-renames --diff-filter=A |
    grep -iE '(^|/)(\.env(rc|\..+)?|\.npmrc|\.pypirc|[._]netrc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|p12|pfx|jks|keystore|ppk|key))$' |
    grep -viE '\.env(\..+)?\.(example|sample|template|dist|defaults|schema)$' |
    while IFS= read -r name; do git rm -q --cached -- ":(literal)$name" && echo "left out $name"; done
  if ! git diff --cached --quiet; then git commit -q -m "$message" && echo "committed"; fi
fi
if [ "$made" = 0 ]; then
  work=$(git rev-list --count "refs/remotes/origin/$base..refs/heads/$branch" 2>/dev/null || echo 0)
  if [ "$work" -gt 0 ]; then echo "branch has work"; fi
fi
"#;

/// The push phase, after `COMMIT` and the turn's changes: pushes the branch through the proxy
/// when it is ahead of what GitHub has. A branch left with no commits ahead of its base (every
/// turn of it dropped) isn't pushed, so no empty branch appears on GitHub. With a reason (`$7`),
/// a branch ahead of GitHub isn't pushed, and the push fails with it: a stopped run's under Ask
/// (`STOPPED_BEFORE_ANSWER`).
pub const PUSH: &str = r#"set -u
dir="$1"; branch="$2"; base="$3"; message="$4"; generated="$5"; made="${6:-1}"; refuse="${7:-}"
cd "$dir" 2>/dev/null || exit 0
[ -e .git ] || exit 0
if ! git show-ref -q --verify "refs/heads/$branch"; then
  echo "nothing to push"
  exit 0
fi
if git rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null; then
  ahead=$(git rev-list --count "refs/remotes/origin/$branch..HEAD" 2>/dev/null || echo 0)
else
  ahead=$(git rev-list --count "refs/remotes/origin/$base..HEAD" 2>/dev/null || echo 0)
fi
if [ "$ahead" -gt 0 ]; then
  if [ -n "$refuse" ]; then
    printf 'push failed (%s)\n' "$refuse"
  elif out=$(git push -q origin "HEAD:refs/heads/$branch" 2>&1); then
    echo "pushed $ahead"
  else
    printf 'push failed %s\n' "$(printf '%s' "$out" | grep -o '(.*)' | tail -n 1)"
  fi
else
  echo "nothing to push"
fi
"#;

/// At a run's start, after the drops (contracts/git-changes.md, "Kept checkouts catch up"): a kept
/// checkout whose branch moved on GitHub since its last run (Undo this turn's revert, Update
/// branch) is fast-forwarded when it has nothing GitHub doesn't and nothing uncommitted
/// (`caught-up <n>`); otherwise it is left as it is (`diverged`), and the push can't overwrite
/// GitHub anyway. A checkout on GitHub's tip says nothing.
pub const CATCH_UP: &str = r#"set -u
dir="$1"; branch="$2"; generated="$3"
cd "$dir" 2>/dev/null || exit 0
[ -e .git ] || exit 0
[ "$(git symbolic-ref -q --short HEAD)" = "$branch" ] || exit 0
git rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null || exit 0
behind=$(git rev-list --count "HEAD..refs/remotes/origin/$branch" 2>/dev/null || echo 0)
[ "$behind" -gt 0 ] || exit 0
ahead=$(git rev-list --count "refs/remotes/origin/$branch..HEAD" 2>/dev/null || echo 1)
ex=""; for name in $generated; do ex="$ex :(top,exclude)$name"; done
if [ "$ahead" -eq 0 ] && [ -z "$(git status --porcelain -- ":/" $ex)" ] && git merge -q --ff-only "refs/remotes/origin/$branch" >/dev/null 2>&1; then
  echo "caught-up $behind"
else
  echo "diverged"
fi
"#;

/// Mid-run, after the agent's edit or `git commit` (`BranchWatch`): a checkout without the
/// conversation's branch gets it (`git switch -c`, keeping the changes) once it has changes or
/// commits off the base. Says "branch has work" when the branch is there with either, whoever
/// made it. It takes no optional locks, so the agent's own git commands don't trip on it.
pub const BRANCH: &str = r#"set -u
dir="$1"; branch="$2"; base="$3"
cd "$dir" 2>/dev/null || exit 0
[ -e .git ] || exit 0
export GIT_OPTIONAL_LOCKS=0
changed=$(git status --porcelain 2>/dev/null)
if ! git show-ref -q --verify "refs/heads/$branch"; then
  moved=$(git rev-list --count "refs/remotes/origin/$base..HEAD" 2>/dev/null || echo 0)
  if [ -z "$changed" ] && [ "$moved" -eq 0 ]; then exit 0; fi
  git switch -q -c "$branch" || exit 0
  git config "branch.$branch.remote" origin
  git config "branch.$branch.merge" "refs/heads/$branch"
  echo "branched"
fi
work=$(git rev-list --count "refs/remotes/origin/$base..refs/heads/$branch" 2>/dev/null || echo 0)
if [ -n "$changed" ] || [ "$work" -gt 0 ]; then echo "branch has work"; fi
"#;

/// The line `COMMIT` and `BRANCH` end with when the run made the branch.
const HAS_WORK: &str = "branch has work";

/// `COMMIT`'s and `PUSH`'s arguments for a checkout; `refuse`: why its branch isn't pushed.
fn finish_args(
    script: &str,
    checkout: &Checkout,
    dir: String,
    message: &str,
    generated: &[String],
    refuse: Option<&str>,
) -> Vec<String> {
    let mut args = command(&["sh", "-c", script, "finish"]);
    args.extend([
        dir,
        checkout.branch.clone(),
        checkout.base_branch.clone(),
        message.to_string(),
        if checkout.relative.is_empty() {
            generated.join(" ")
        } else {
            String::new()
        },
        if checkout.branch_made { "1" } else { "0" }.to_string(),
        refuse.unwrap_or_default().to_string(),
    ]);
    args
}

/// The API hears that the run made the conversation's branch, once, when the script said so.
async fn tell_made(run_id: &str, checkout: &Checkout, out: &str) {
    if !checkout.branch_made && out.lines().any(|line| line.trim() == HAS_WORK) {
        checkout
            .report
            .send(run_id, &checkout.mount_id, &checkout.branch)
            .await;
    }
}

/// Makes the conversation's branch mid-run (contracts/github.md, "Checkouts"): after the agent's
/// edit or `git commit`, each checkout without its branch gets it once it has changes or new
/// commits (`BRANCH`), and the API hears of it. One check at a time, in the background; pokes
/// while one runs make one more.
pub struct BranchWatch {
    sandbox: Arc<dyn Sandbox>,
    run_id: String,
    workdir: String,
    busy: tokio::sync::Mutex<()>,
    queued: AtomicBool,
}

impl BranchWatch {
    /// None when every checkout of the run has its branch already.
    pub fn of_run(sandbox: Arc<dyn Sandbox>, run_id: &str, workdir: &str) -> Option<Arc<Self>> {
        (!waiting(run_id).is_empty()).then(|| {
            Arc::new(BranchWatch {
                sandbox,
                run_id: run_id.to_string(),
                workdir: workdir.to_string(),
                busy: tokio::sync::Mutex::new(()),
                queued: AtomicBool::new(false),
            })
        })
    }

    /// The agent edited files or committed: checks the checkouts again, in the background.
    pub fn poke(self: &Arc<Self>) {
        if waiting(&self.run_id).is_empty() || self.queued.swap(true, Ordering::SeqCst) {
            return;
        }
        let watch = self.clone();
        tokio::spawn(async move {
            let _one = watch.busy.lock().await;
            watch.queued.store(false, Ordering::SeqCst);
            branch_where_changed(watch.sandbox.as_ref(), &watch.run_id, &watch.workdir).await;
        });
    }
}

/// The run's checkouts still without a branch the API heard of.
fn waiting(run_id: &str) -> Vec<Checkout> {
    of_run(run_id)
        .into_iter()
        .filter(|checkout| !checkout.branch_made && !checkout.report.sent())
        .collect()
}

/// `BranchWatch`'s check: in each checkout still without its branch, makes it when it has work,
/// and tells the API. Returns the repos it told the API about.
pub async fn branch_where_changed(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
) -> Vec<String> {
    let mut told = Vec::new();
    for checkout in waiting(run_id) {
        let mut args = command(&["sh", "-c", BRANCH, "branch"]);
        args.extend([
            dir_of(workdir, &checkout),
            checkout.branch.clone(),
            checkout.base_branch.clone(),
        ]);
        let options = ExecOptions {
            cwd: Some("/".into()),
            timeout: Some(Duration::from_secs(60)),
            ..Default::default()
        };
        let Ok(done) = sandbox.exec(&args, options).await else {
            continue;
        };
        let out = done.stdout_text();
        if out.lines().any(|line| line.trim() == "branched") {
            tracing::info!(
                "Run {run_id}: made the branch {} in {}",
                checkout.branch,
                checkout.repo
            );
        }
        if out.lines().any(|line| line.trim() == HAS_WORK)
            && checkout
                .report
                .send(run_id, &checkout.mount_id, &checkout.branch)
                .await
        {
            told.push(checkout.repo.clone());
        }
    }
    told
}

/// Whether a tool call the agent finished may have changed a repo: an edit, or a shell command
/// that runs `git commit`. `rule_key` is the call's tool's rule key (`edit` for edits, writes and
/// patches; `shell` for commands).
pub fn may_branch(rule_key: &str, call: &serde_json::Value) -> bool {
    match rule_key {
        "edit" => true,
        "shell" => {
            let command = match call.pointer("/rawInput/command") {
                Some(serde_json::Value::String(text)) => text.clone(),
                Some(serde_json::Value::Array(parts)) => parts
                    .iter()
                    .filter_map(serde_json::Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" "),
                _ => call
                    .get("title")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            };
            runs_git_commit(&command)
        }
        _ => false,
    }
}

/// A command line with `git … commit` in one of its commands, such as `git -C app commit -m x`.
fn runs_git_commit(command: &str) -> bool {
    command
        .split([';', '&', '|', '\n', '(', ')', '`'])
        .any(|part| {
            let words: Vec<&str> = part
                .split(|c: char| c.is_whitespace() || matches!(c, '\'' | '"'))
                .filter(|word| !word.is_empty())
                .collect();
            words
                .iter()
                .position(|word| *word == "git" || word.ends_with("/git"))
                .is_some_and(|at| words[at + 1..].contains(&"commit"))
        })
}

/// Why a checkout failed, in one line for the person: git's first error, which the later ones
/// follow from, else the last thing it said. A sandbox provider may end what a command wrote with
/// its exit status in words, which says nothing.
fn reason_of(stderr: &str) -> &str {
    let mut said = stderr
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("exit status "));
    said.clone()
        .find(|line| line.starts_with("fatal: ") || line.starts_with("error: "))
        .or_else(|| said.next_back())
        .unwrap_or("git failed")
}

/// Makes the run's checkouts after the folder was copied in, and tells save-back to leave them
/// alone. An error fails the run: the agent would work on nothing.
pub async fn check_out(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
    snapshot: Option<&mut Snapshot>,
) -> Result<(), String> {
    let checkouts = of_run(run_id);
    if checkouts.is_empty() {
        return Ok(());
    }
    sandbox
        .write_files(checkouts.iter().map(settings_file).collect())
        .await
        .map_err(|error| {
            format!(
                "The repos' settings could not be written: {}",
                error.message
            )
        })?;
    let generated: Vec<String> = snapshot
        .as_ref()
        .map(|snapshot| snapshot.generated.keys().cloned().collect())
        .unwrap_or_default();
    if let Some(snapshot) = snapshot {
        snapshot.git_paths = checkouts.iter().map(|c| c.relative.clone()).collect();
        // Anything storage held inside a repo folder isn't the agent's to save: git owns it.
        let git_paths = snapshot.git_paths.clone();
        snapshot
            .files
            .retain(|relative, _| !crate::workspace::in_git_path(relative, &git_paths));
    }
    for checkout in &checkouts {
        // Files the runner wrote at the workdir's top, for a repo checked out there.
        let ignore = if checkout.relative.is_empty() {
            generated.join(" ")
        } else {
            String::new()
        };
        let dir = dir_of(workdir, checkout);
        let mut args = command(&["sh", "-c", CHECK_OUT, "check-out"]);
        args.extend([
            dir.clone(),
            checkout.url.clone(),
            checkout.base_branch.clone(),
            checkout.branch.clone(),
            settings_path(checkout),
            if checkout.sparse {
                "1".into()
            } else {
                "0".into()
            },
            ignore,
            if checkout.branch_made {
                "1".into()
            } else {
                "0".into()
            },
        ]);
        let done = sandbox
            .exec(
                &args,
                ExecOptions {
                    cwd: Some("/".into()),
                    timeout: Some(CHECKOUT_TIMEOUT),
                    ..Default::default()
                },
            )
            .await
            .map_err(|error| {
                format!(
                    "{} could not be checked out: {}",
                    checkout.repo, error.message
                )
            })?;
        if done.exit_code != 0 {
            let why = crate::git_mirror::redact(done.stderr.trim());
            tracing::warn!(
                "Run {run_id}: {} could not be checked out (exit {}): {why}",
                checkout.repo,
                done.exit_code
            );
            return Err(format!(
                "{} could not be checked out at {}: {}",
                checkout.repo,
                if checkout.relative.is_empty() {
                    "the run's folder"
                } else {
                    &checkout.relative
                },
                reason_of(&why)
            ));
        }
        tracing::info!(
            "Run {run_id}: {} at {} ({})",
            checkout.repo,
            checkout.relative,
            done.stdout_text().trim()
        );
    }
    Ok(())
}

/// The run's end: with `push` (`pushes_at_end`), its leftover work is committed and its branch
/// pushed (which asks the person, as every push does), the branch made first where the checkout
/// had none; a checkout with no branch and nothing new is left alone. With `refuse` (a stopped
/// run's under Ask, `refuses_at_end`), the work is committed but nothing is pushed, and nobody is
/// asked. The API hears of each branch the run made, once, and of each push from the git proxy,
/// as for any push. Returns notes for the run's summary.
pub async fn finish(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
    push: bool,
    refuse: Option<&str>,
    snapshot: Option<&Snapshot>,
) -> Vec<String> {
    let checkouts = of_run(run_id);
    if checkouts.is_empty() || !push {
        return Vec::new();
    }
    let generated: Vec<String> = snapshot
        .map(|snapshot| snapshot.generated.keys().cloned().collect())
        .unwrap_or_default();
    let options = || ExecOptions {
        cwd: Some("/".into()),
        timeout: Some(PUSH_TIMEOUT),
        ..Default::default()
    };
    let mut notes = Vec::new();
    // The commit phase, then the turn's changes, then the push phase (contracts/git-changes.md,
    // "At the turn's end"): G1 shows the changes while a push card waits.
    let mut committed = Vec::new();
    for checkout in &checkouts {
        let args = finish_args(
            COMMIT,
            checkout,
            dir_of(workdir, checkout),
            &checkout.commit_message,
            &generated,
            refuse,
        );
        match sandbox.exec(&args, options()).await {
            Ok(out) => {
                tell_made(run_id, checkout, &out.stdout_text()).await;
                committed.push(true);
            }
            Err(error) => {
                notes.push(format!(
                    "{}'s branch was not pushed: {}",
                    checkout.repo, error.message
                ));
                committed.push(false);
            }
        }
    }
    crate::git_changes::end_of_run(run_id).await;
    for (checkout, committed) in checkouts.iter().zip(committed) {
        if !committed {
            continue;
        }
        let args = finish_args(
            PUSH,
            checkout,
            dir_of(workdir, checkout),
            &checkout.commit_message,
            &generated,
            refuse,
        );
        let out = match sandbox.exec(&args, options()).await {
            Ok(out) => out.stdout_text(),
            Err(error) => {
                notes.push(format!(
                    "{}'s branch was not pushed: {}",
                    checkout.repo, error.message
                ));
                continue;
            }
        };
        for line in out.lines() {
            if let Some(reason) = line.strip_prefix("push failed") {
                let reason = reason.trim().trim_start_matches('(').trim_end_matches(')');
                notes.push(if reason.is_empty() {
                    format!(
                        "The branch {} was not pushed to {}.",
                        checkout.branch, checkout.repo
                    )
                } else {
                    format!(
                        "The branch {} was not pushed to {}: {reason}.",
                        checkout.branch, checkout.repo
                    )
                });
            }
        }
    }
    notes
}

/// The end-of-turn commit of a turn that isn't the run's last (contracts/git-changes.md, "At the
/// turn's end", step 1): a lead's turn that parks, or one `turn-ended` answers with the next
/// prompt. The commit stays local: nothing is pushed until the run's end.
pub async fn commit_turn(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
    checkouts: &[Checkout],
    generated: &[String],
) {
    for checkout in checkouts {
        let args = finish_args(
            COMMIT,
            checkout,
            dir_of(workdir, checkout),
            &checkout.commit_message,
            generated,
            None,
        );
        let options = ExecOptions {
            cwd: Some("/".into()),
            timeout: Some(PUSH_TIMEOUT),
            ..Default::default()
        };
        match sandbox.exec(&args, options).await {
            Ok(out) => tell_made(run_id, checkout, &out.stdout_text()).await,
            Err(error) => tracing::warn!(
                "Run {run_id}: the turn's work in {} wasn't committed: {}",
                checkout.repo,
                error.message
            ),
        }
    }
}

/// At a run's start, after the drops: each kept checkout whose branch moved on GitHub since its
/// last run catches up when it can (`CATCH_UP`). Returns what the agent is told.
pub async fn catch_up(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
    generated: &[String],
) -> Vec<String> {
    let mut notes = Vec::new();
    for checkout in of_run(run_id) {
        let mut args = command(&["sh", "-c", CATCH_UP, "catch-up"]);
        args.extend([
            dir_of(workdir, &checkout),
            checkout.branch.clone(),
            if checkout.relative.is_empty() {
                generated.join(" ")
            } else {
                String::new()
            },
        ]);
        let options = ExecOptions {
            cwd: Some("/".into()),
            timeout: Some(Duration::from_secs(60)),
            ..Default::default()
        };
        let Ok(done) = sandbox.exec(&args, options).await else {
            continue;
        };
        notes.extend(catch_up_note(&checkout.repo, &done.stdout_text()));
    }
    notes
}

/// What the agent is told of a branch `CATCH_UP` found moved.
pub fn catch_up_note(repo: &str, out: &str) -> Option<String> {
    let line = out.lines().next()?.trim();
    if let Some(count) = line.strip_prefix("caught-up ") {
        let count: u64 = count.trim().parse().unwrap_or(1);
        let commits = if count == 1 {
            "1 new commit".to_string()
        } else {
            format!("{count} new commits")
        };
        return Some(format!(
            "{repo}'s branch moved on GitHub since your last run ({commits}); your checkout has them."
        ));
    }
    (line == "diverged").then(|| {
        format!(
            "{repo}'s branch moved on GitHub since your last run. Run `git pull --rebase` before you push."
        )
    })
}

/// Whether a run's end commits and pushes its leftover work in its checkouts (contracts/github.md,
/// "Checkouts"): whether its agent finished, failed or was stopped, so a task's draft pull request
/// has the work. Never once the checkouts weren't made (nothing of the agent's is there), never
/// for a lead that parks (its checkouts stay in its session's sandbox for its next turn), and
/// never on a move's stop, which saves as "WIP: moved from <place>" itself (`save_moved`).
pub fn pushes_at_end(checked_out: bool, parked: bool, moved: bool) -> bool {
    checked_out && !parked && !moved
}

/// Why a stopped run's leftover push doesn't go under Ask: nobody can be asked any more. The git
/// proxy refuses a stopped run's push in the same words, and so does the API for a server's run
/// someone stopped (`refused: "stopped"`, contracts/github.md, "Checkouts").
pub const STOPPED_BEFORE_ANSWER: &str = "the run stopped before anyone answered";

/// Whether a run's end refuses its leftover push before it is put to anyone (contracts/github.md,
/// "Checkouts"): the run was stopped, whatever stopped it (a person, a budget, its time, the
/// runner's shutdown), and its push would ask (`git_push` Ask now). The git proxy refuses such a
/// push on this runner by itself, but a server's run's push goes to the deployment's git proxy,
/// whose API knows only a person's stop: without this, a run its budget stopped would wait there
/// on a card for a run that is over.
pub fn refuses_at_end(stopped: bool, push_rule: crate::rules::Rule) -> Option<&'static str> {
    (stopped && push_rule == crate::rules::Rule::Ask).then_some(STOPPED_BEFORE_ANSWER)
}

/// The run's checkouts as the built-in agent's run file lists them (contracts/builtin-agent.md,
/// "Run file", `sandbox.repos`): where each is in its sandbox, as `check_out` makes it, which
/// repo, its branch and base, and the run's push rule. Never a token, the git proxy's address or
/// the author: those are in the checkout's settings file.
pub fn run_file_repos(
    checkouts: &[Checkout],
    workdir: &str,
    push: crate::rules::Rule,
) -> Vec<serde_json::Value> {
    checkouts
        .iter()
        .map(|checkout| {
            serde_json::json!({
                "path": dir_of(workdir, checkout),
                "repo": checkout.repo,
                "branch": checkout.branch,
                "base": checkout.base_branch,
                "branchMade": checkout.branch_made,
                "sparse": checkout.sparse,
                "pushRule": push,
            })
        })
        .collect()
}

/// What the run is, for what its agent is told about its repos.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RepoRun<'a> {
    /// The person the run works for.
    pub person: &'a str,
    /// A chat's run: nothing opens a pull request when it ends (contracts/github.md, "Chats").
    pub chat: bool,
    /// The run's rule for `git_push`: a planning run's once its plan is approved.
    pub push: crate::rules::Rule,
}

impl<'a> RepoRun<'a> {
    /// The run's own facts from its context.
    pub fn of(ctx: &'a RunContext) -> Self {
        Self {
            person: &ctx.person.name,
            chat: ctx.run.kind == "chat",
            push: crate::rules::rule_for(
                &crate::rules::ToolRef::sandbox(
                    crate::git_proxy::GIT_PUSH,
                    crate::git_proxy::GIT_PUSH,
                ),
                ctx.rules_after_plan(),
            ),
        }
    }
}

/// What the agent is told about its repos' dependencies: nothing installs them before it starts
/// (contracts/agent-runs.md, "Dependency caches").
const DEPENDENCIES_NOTE: &str = "Their dependencies may not be installed. Reading and editing code doesn't need them: install them only when you have to run, build or test it, the way the repo says (its .otterflo/setup file or README, or its lockfile, such as pnpm install --frozen-lockfile).";

/// What the agent is told about its checkouts, after its instruction.
pub fn instruction_notes(instruction: &str, checkouts: &[Checkout], run: RepoRun) -> String {
    use crate::rules::Rule;
    if checkouts.is_empty() {
        return instruction.to_string();
    }
    let person = run.person;
    let heading = if run.chat {
        "GitHub repos for this chat:"
    } else {
        "GitHub repos in this folder:"
    };
    let mut lines = vec![String::new(), heading.to_string()];
    for checkout in checkouts {
        let at = if checkout.relative.is_empty() {
            "the folder itself".to_string()
        } else {
            checkout.relative.clone()
        };
        // A branch not made yet: the repo starts on its base, and Otterflo makes the branch once
        // the run works on the code (contracts/github.md, "Checkouts").
        let on = if checkout.branch_made {
            format!(
                "on its own branch {} (from {})",
                checkout.branch, checkout.base_branch
            )
        } else {
            format!(
                "on {}. Your work there goes on the conversation's branch {}: Otterflo makes it when you first edit or commit there, or at the end, or you can run git switch -c {} before your first commit",
                checkout.base_branch, checkout.branch, checkout.branch
            )
        };
        lines.push(format!(
            "- {} is checked out at {at}, {on}. Git owns the files there: Otterflo doesn't save them as versions, so commit your changes on that branch.{}",
            checkout.repo,
            if checkout.sparse {
                " It is a large repo, so only its top-level files are checked out: add the folders you need with git sparse-checkout add <folder>."
            } else {
                ""
            }
        ));
    }
    lines.push(DEPENDENCIES_NOTE.to_string());
    let pushes = match run.push {
        Rule::Ask => format!(" (asking {person} first)"),
        _ => String::new(),
    };
    let end = if run.chat {
        format!(
            "When you finish, Otterflo commits what you left uncommitted and pushes the branch{pushes}. Nothing opens a pull request on its own: when the work is ready, or when asked, open one with open_pull_request."
        )
    } else {
        format!(
            "When you finish, Otterflo commits what you left uncommitted, pushes the branch{pushes} and opens a pull request."
        )
    };
    lines.push(match run.push {
        Rule::Allowed => format!(
            "{end} You may push sooner with git push: pushes go to that branch only, and {person} reviews them at the pull request."
        ),
        Rule::Ask => format!(
            "{end} You may push sooner with git push: pushes go to that branch only, and each one asks {person} first, so it may wait a few minutes."
        ),
        Rule::Off => format!(
            "Pushes are turned off for you: commit your work on the branch, and {person} pushes it."
        ),
    });
    format!("{}\n{}", instruction.trim_end(), lines.join("\n"))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A sandbox whose commands run on this machine, in the folder they name: for the scripts'
    /// real git against scratch repos.
    fn host_sandbox(workdir: &str) -> std::sync::Arc<crate::sandbox::testing::FakeSandbox> {
        let sandbox = crate::sandbox::testing::FakeSandbox::new(workdir);
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, options| {
            let out = std::process::Command::new(&command[0])
                .args(&command[1..])
                .current_dir(options.cwd.as_deref().unwrap_or("/"))
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap();
            Some(crate::sandbox::ExecResult {
                exit_code: out.status.code().unwrap_or(-1) as i64,
                stdout: out.stdout,
                stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
                truncated: false,
            })
        }));
        sandbox
    }

    /// contracts/github.md, "Moving keeps the code": a move's stop commits what is uncommitted as
    /// "WIP: moved from <place>", as the agent for the person, pushes each branch ahead of GitHub,
    /// and says what it pushed and what it couldn't; a checkout with nothing new reports nothing.
    #[tokio::test]
    async fn a_moves_stop_commits_wip_pushes_the_branch_and_says_what_it_could_not_push() {
        use crate::git_mirror::tests::{TempDir, sh};
        let dir = TempDir::new("moved");
        let root = dir.0.clone();
        let branch = "otterflo/DEV-12-fix-login";
        // Two repos on "GitHub"; the second refuses every push once seeded.
        sh(
            &root,
            "git init -q --bare -b main app.git && git init -q --bare -b main lib.git",
        )
        .await;
        for (name, repo) in [("app", "app.git"), ("lib", "lib.git"), ("docs", "app.git")] {
            sh(
                &root,
                &format!(
                    "git init -q -b main seed-{name} && cd seed-{name} && printf 'one\\n' > a.txt && git add -A && git -c user.name=Sam -c user.email=sam@acme.example commit -q -m First && git push -q -f ../{repo} main:main"
                ),
            )
            .await;
        }
        // The run's checkouts in its workdir, on the task's branch, authored as the agent for the person.
        let workdir = root.join("workspace");
        std::fs::create_dir_all(&workdir).unwrap();
        for (name, repo) in [("app", "app.git"), ("lib", "lib.git"), ("docs", "app.git")] {
            sh(
                &workdir,
                &format!(
                    "git clone -q {} {name} && cd {name} && git checkout -q -b {branch} && git config user.name 'Claude Code for Alex Morgan' && git config user.email agents@otterflo.invalid",
                    root.join(repo).display()
                ),
            )
            .await;
        }
        sh(&root, "printf '#!/bin/sh\\necho protected >&2\\nexit 1\\n' > lib.git/hooks/pre-receive && chmod +x lib.git/hooks/pre-receive").await;
        std::fs::write(workdir.join("app/a.txt"), "one, changed\n").unwrap();
        std::fs::write(workdir.join("lib/a.txt"), "one, changed\n").unwrap();
        let mounts = [
            ("app", "4c1f8f4e-1111-4000-8000-000000000001"),
            ("lib", "4c1f8f4e-1111-4000-8000-000000000002"),
            ("docs", "4c1f8f4e-1111-4000-8000-000000000003"),
        ];
        let run = "run-moved";
        register(
            run,
            mounts
                .iter()
                .map(|(name, mount)| Checkout {
                    mount_id: (*mount).into(),
                    relative: (*name).into(),
                    ..checkout(name)
                })
                .collect(),
        );
        mark_moved(run, "alex-server");
        assert_eq!(moved_from(run).as_deref(), Some("alex-server"));

        let sandbox = host_sandbox(workdir.to_str().unwrap());
        let report = save_moved(
            sandbox.as_ref(),
            run,
            workdir.to_str().unwrap(),
            "alex-server",
            None,
        )
        .await;

        // acme/app: committed as the agent for the person, and on GitHub now.
        let tip = sh(
            &root.join("app.git"),
            &format!("git rev-parse refs/heads/{branch}"),
        )
        .await;
        assert_eq!(
            report.pushed,
            vec![MovedPush {
                mount_id: mounts[0].1.into(),
                branch: branch.into(),
                sha: tip.clone(),
            }]
        );
        assert_eq!(
            sh(
                &root.join("app.git"),
                &format!("git log -1 --format='%an <%ae>|%s' {tip}")
            )
            .await,
            "Claude Code for Alex Morgan <agents@otterflo.invalid>|WIP: moved from alex-server"
        );
        // acme/lib: committed, but GitHub refused it, so it stays here.
        assert_eq!(report.unpushed.len(), 1);
        assert_eq!(report.unpushed[0].mount_id, mounts[1].1);
        assert_eq!(report.unpushed[0].branch, branch);
        assert!(
            report.unpushed[0]
                .reason
                .contains("pre-receive hook declined"),
            "{:?}",
            report.unpushed
        );
        assert_eq!(
            sh(&workdir.join("lib"), "git log -1 --format=%s").await,
            "WIP: moved from alex-server"
        );
        // The docs checkout had nothing new: nothing to push, nothing to say.
        assert!(
            report
                .pushed
                .iter()
                .map(|push| &push.mount_id)
                .chain(report.unpushed.iter().map(|entry| &entry.mount_id))
                .all(|mount| mount != mounts[2].1)
        );

        // The report waits for run.finished, once; forgetting the run forgets the move.
        keep_moved_report(run, report.clone());
        assert_eq!(take_moved_report(run), Some(report));
        assert_eq!(take_moved_report(run), None);
        forget(run);
        assert_eq!(moved_from(run), None);
    }

    /// The API as far as made branches go: what it heard, by (run, mount, branch).
    #[derive(Default)]
    pub(crate) struct HeardBranches(Mutex<Vec<(String, String, String)>>);

    #[async_trait::async_trait]
    impl Api for HeardBranches {
        async fn context(&self, _run_id: &str) -> Result<RunContext, crate::api::ApiError> {
            unreachable!()
        }
        async fn storage_token(
            &self,
            _run_id: &str,
        ) -> Result<crate::api::StorageToken, crate::api::ApiError> {
            unreachable!()
        }
        async fn expire_approval(
            &self,
            _run_id: &str,
            _approval_id: &str,
        ) -> Result<crate::api::ExpiredApproval, crate::api::ApiError> {
            unreachable!()
        }
        async fn git_branch_made(
            &self,
            run_id: &str,
            mount_id: &str,
            branch: &str,
        ) -> Result<(), crate::api::ApiError> {
            self.0
                .lock()
                .unwrap()
                .push((run_id.into(), mount_id.into(), branch.into()));
            Ok(())
        }
    }

    impl HeardBranches {
        pub(crate) fn heard(&self) -> Vec<(String, String, String)> {
            self.0.lock().unwrap().clone()
        }
    }

    /// "GitHub" (a bare repo with `main`), and a run's checkout of it at `app`, as `check_out`
    /// makes it, through the scripts' real git. It reaches the bare repo directly: the git proxy's
    /// part is in `tests/git_proxy.rs`.
    struct Scratch {
        _dir: crate::git_mirror::tests::TempDir,
        upstream: std::path::PathBuf,
        workdir: String,
        repo: std::path::PathBuf,
        sandbox: Arc<crate::sandbox::testing::FakeSandbox>,
        api: Arc<HeardBranches>,
        run: String,
    }

    const MOUNT: &str = "4c1f8f4e-1111-4000-8000-000000000001";
    const BRANCH: &str = "otterflo/DEV-12-fix-login";

    async fn checked_out(label: &str, made: bool) -> (Scratch, String) {
        use crate::git_mirror::tests::{TempDir, sh};
        let dir = TempDir::new(label);
        let root = dir.0.clone();
        sh(&root, "git init -q --bare -b main app.git && git init -q -b main seed && cd seed && printf 'one\\n' > a.txt && git add -A && git commit -q -m First && git push -q ../app.git main").await;
        let workdir = root.join("workspace");
        std::fs::create_dir_all(&workdir).unwrap();
        let api = Arc::new(HeardBranches::default());
        let run = format!("run-{label}-{}", uuid::Uuid::new_v4());
        register(
            &run,
            vec![Checkout {
                relative: "app".into(),
                url: root.join("app.git").display().to_string(),
                branch_made: made,
                report: BranchReport::new(api.clone()),
                ..checkout("app")
            }],
        );
        let sandbox = host_sandbox(workdir.to_str().unwrap());
        check_out(sandbox.as_ref(), &run, workdir.to_str().unwrap(), None)
            .await
            .unwrap();
        let repo = workdir.join("app");
        // As the run's settings file says it: the agent for the person commits.
        sh(&repo, "git config user.name 'Claude Code for Alex Morgan' && git config user.email agents@otterflo.invalid").await;
        let head = sh(&repo, "git rev-parse --abbrev-ref HEAD").await;
        (
            Scratch {
                _dir: dir,
                upstream: root.join("app.git"),
                workdir: workdir.display().to_string(),
                repo,
                sandbox,
                api,
                run,
            },
            head,
        )
    }

    #[test]
    fn says_what_git_said_not_the_exit_status() {
        // E2B ends a failed command's stderr with "exit status 128".
        assert_eq!(
            reason_of(
                "fatal: Unable to create temporary file: Permission denied\nfatal: fetch-pack: invalid index-pack output\nexit status 128"
            ),
            "fatal: Unable to create temporary file: Permission denied"
        );
        assert_eq!(reason_of("one\ntwo\nexit status 1"), "two");
        assert_eq!(
            reason_of("fatal: couldn't find remote ref\n"),
            "fatal: couldn't find remote ref"
        );
        assert_eq!(reason_of("exit status 128"), "git failed");
        assert_eq!(reason_of(""), "git failed");
    }

    /// A first checkout that failed at the fetch left a `.git` with nothing in it: the session's
    /// next run makes the checkout, instead of keeping an empty one.
    #[tokio::test]
    async fn a_checkout_that_failed_half_way_is_made_by_the_next_run() {
        use crate::git_mirror::tests::sh;
        let (scratch, _) = checked_out("half-made", false).await;
        sh(
            &scratch.repo,
            &format!(
                "rm -rf .git a.txt && git init -q && git remote add origin '{}'",
                scratch.upstream.display()
            ),
        )
        .await;
        check_out(
            scratch.sandbox.as_ref(),
            &scratch.run,
            &scratch.workdir,
            None,
        )
        .await
        .unwrap();
        assert_eq!(
            sh(
                &scratch.repo,
                "cat a.txt && git rev-parse --abbrev-ref HEAD"
            )
            .await,
            "one\nHEAD"
        );
        // Made, it is kept with its work, on a branch of the agent's with no commit yet too.
        sh(&scratch.repo, "printf 'two\\n' > a.txt").await;
        check_out(
            scratch.sandbox.as_ref(),
            &scratch.run,
            &scratch.workdir,
            None,
        )
        .await
        .unwrap();
        assert_eq!(sh(&scratch.repo, "cat a.txt").await, "two");
        sh(&scratch.repo, "git checkout -q --orphan fresh-start").await;
        check_out(
            scratch.sandbox.as_ref(),
            &scratch.run,
            &scratch.workdir,
            None,
        )
        .await
        .unwrap();
        assert_eq!(
            sh(&scratch.repo, "cat a.txt && git symbolic-ref --short HEAD").await,
            "two\nfresh-start"
        );
    }

    impl Scratch {
        /// The local branches in the checkout.
        async fn branches(&self) -> String {
            crate::git_mirror::tests::sh(
                &self.repo,
                "git for-each-ref --format='%(refname)' refs/heads",
            )
            .await
        }

        async fn upstream_has(&self, branch: &str) -> bool {
            crate::git_mirror::tests::sh(
                &self.upstream,
                &format!("git for-each-ref --format='%(refname)' refs/heads/{branch}"),
            )
            .await
                == format!("refs/heads/{branch}")
        }

        async fn finish(&self) -> Vec<String> {
            finish(
                self.sandbox.as_ref(),
                &self.run,
                &self.workdir,
                true,
                None,
                None,
            )
            .await
        }

        fn heard(&self) -> Vec<(String, String, String)> {
            self.api.heard()
        }
    }

    /// contracts/github.md, "Checkouts": without its branch made, a repo starts detached at its
    /// base's tip with no branch at all, and a run that only reads leaves it so: nothing to
    /// commit, push or tell.
    #[tokio::test]
    async fn without_its_branch_made_a_checkout_starts_detached_and_a_run_that_only_reads_makes_none()
     {
        use crate::git_mirror::tests::sh;
        let (s, head) = checked_out("detached", false).await;
        assert_eq!(head, "HEAD", "detached");
        assert_eq!(s.branches().await, "", "no branch of its own");
        assert_eq!(
            sh(&s.repo, "git rev-parse HEAD").await,
            sh(&s.upstream, "git rev-parse main").await,
            "at the base's tip"
        );
        assert_eq!(
            std::fs::read_to_string(s.repo.join("a.txt")).unwrap(),
            "one\n"
        );

        // Mid-run, nothing changed: no branch.
        assert!(
            branch_where_changed(s.sandbox.as_ref(), &s.run, &s.workdir)
                .await
                .is_empty()
        );
        // The run's end, nothing changed: no branch, no commit, no push, nothing told.
        assert!(s.finish().await.is_empty());
        assert_eq!(s.branches().await, "");
        assert!(!s.upstream_has(BRANCH).await);
        assert!(s.heard().is_empty());
        assert_eq!(sh(&s.repo, "git rev-parse --abbrev-ref HEAD").await, "HEAD");
        forget(&s.run);
    }

    /// contracts/github.md, "Checkouts": at the run's end, a checkout with changes gets the
    /// conversation's branch, keeping them; they are committed and pushed as always, and the API
    /// hears of the branch once.
    #[tokio::test]
    async fn the_runs_end_makes_the_branch_where_there_is_work_and_tells_the_api_once() {
        use crate::git_mirror::tests::sh;
        let (s, _) = checked_out("end", false).await;
        std::fs::write(s.repo.join("a.txt"), "one, fixed\n").unwrap();
        assert!(s.finish().await.is_empty());
        assert_eq!(sh(&s.repo, "git rev-parse --abbrev-ref HEAD").await, BRANCH);
        assert_eq!(
            sh(
                &s.upstream,
                &format!("git log -1 --format='%an|%s' refs/heads/{BRANCH}")
            )
            .await,
            "Claude Code for Alex Morgan|DEV-12 Fix login"
        );
        assert_eq!(
            sh(&s.repo, &format!("git config branch.{BRANCH}.merge")).await,
            format!("refs/heads/{BRANCH}")
        );
        assert_eq!(
            s.heard(),
            [(s.run.clone(), MOUNT.to_string(), BRANCH.to_string())]
        );
        // More work, a later end in the same run: pushed, and the API isn't told again.
        std::fs::write(s.repo.join("b.txt"), "two\n").unwrap();
        assert!(s.finish().await.is_empty());
        assert_eq!(
            sh(
                &s.upstream,
                &format!("git rev-list --count refs/heads/{BRANCH}")
            )
            .await,
            "3"
        );
        assert_eq!(s.heard().len(), 1);
        forget(&s.run);
    }

    /// A run that committed on the detached HEAD: its end makes the branch at those commits.
    #[tokio::test]
    async fn the_runs_end_makes_the_branch_at_commits_made_on_the_detached_head() {
        use crate::git_mirror::tests::sh;
        let (s, _) = checked_out("commits", false).await;
        sh(
            &s.repo,
            "printf 'x\\n' > x.txt && git add -A && git commit -q -m 'Add x'",
        )
        .await;
        let tip = sh(&s.repo, "git rev-parse HEAD").await;
        assert!(s.finish().await.is_empty());
        assert_eq!(
            sh(&s.upstream, &format!("git rev-parse refs/heads/{BRANCH}")).await,
            tip
        );
        assert_eq!(s.heard().len(), 1);
        forget(&s.run);
    }

    /// Files that hold keys, which the agent may have made to run the code, stay out of the run's
    /// own commit, by the same names the desktop app goes by.
    #[tokio::test]
    async fn the_runs_end_leaves_new_files_that_hold_keys_out_of_its_commit() {
        use crate::git_mirror::tests::sh;
        use otterflo_policy::private_files::is_private_file;
        let (s, _) = checked_out("keys", false).await;
        let names = [
            ".env",
            ".env.local",
            ".ENV.Production",
            ".envrc",
            ".env.example",
            ".env.local.sample",
            ".environment",
            "apps/web/.env",
            "certs/dev key.pem",
            "certs/dev.crt",
            "server.key",
            "keys.ts",
            "id_ed25519",
            "id_ed25519.pub",
            ".npmrc",
            "über/.netrc",
            "x.txt",
        ];
        for name in names {
            let file = s.repo.join(name);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "made by the agent\n").unwrap();
        }
        assert!(s.finish().await.is_empty());
        let tree = sh(
            &s.repo,
            "git -c core.quotePath=false ls-tree -r --name-only HEAD",
        )
        .await;
        for name in names {
            assert_eq!(
                tree.lines().any(|line| line == name),
                !is_private_file(name),
                "{name}: {tree}"
            );
            assert!(s.repo.join(name).exists(), "{name} stays for the next run");
        }
        assert!(s.upstream_has(BRANCH).await);
        forget(&s.run);
    }

    /// contracts/github.md, "Checkouts": the agent's first edit or `git commit` makes the branch
    /// mid-run, keeping the changes, and the API hears of it then, once; the run's end tells it no
    /// more.
    #[tokio::test]
    async fn an_edit_mid_run_makes_the_branch_and_tells_the_api_once() {
        use crate::git_mirror::tests::sh;
        let (s, _) = checked_out("mid-run", false).await;
        let watch = BranchWatch::of_run(s.sandbox.clone(), &s.run, &s.workdir);
        assert!(watch.is_some(), "a checkout waits for its branch");
        std::fs::write(s.repo.join("a.txt"), "one, edited\n").unwrap();
        assert_eq!(
            branch_where_changed(s.sandbox.as_ref(), &s.run, &s.workdir).await,
            ["acme/app"]
        );
        assert_eq!(sh(&s.repo, "git rev-parse --abbrev-ref HEAD").await, BRANCH);
        assert_eq!(
            sh(&s.repo, "git status --porcelain").await,
            "M a.txt",
            "the change is kept, uncommitted"
        );
        assert_eq!(s.heard().len(), 1);
        // Nothing waits any more: no check runs, and none is needed.
        assert!(BranchWatch::of_run(s.sandbox.clone(), &s.run, &s.workdir).is_none());
        assert!(
            branch_where_changed(s.sandbox.as_ref(), &s.run, &s.workdir)
                .await
                .is_empty()
        );
        // The run's end commits and pushes it, as any branch's, and tells the API nothing new.
        assert!(s.finish().await.is_empty());
        assert!(s.upstream_has(BRANCH).await);
        assert_eq!(s.heard().len(), 1);
        forget(&s.run);
    }

    /// A branch the agent made itself (`git switch -c`), as it is told it may: its first edit
    /// there tells the API, and the branch stays as the agent made it.
    #[tokio::test]
    async fn a_branch_the_agent_made_itself_is_told_once_it_has_work() {
        use crate::git_mirror::tests::sh;
        let (s, _) = checked_out("agent-made", false).await;
        sh(&s.repo, &format!("git switch -q -c {BRANCH}")).await;
        assert!(
            branch_where_changed(s.sandbox.as_ref(), &s.run, &s.workdir)
                .await
                .is_empty()
        );
        sh(
            &s.repo,
            "printf 'y\\n' > y.txt && git add -A && git commit -q -m 'Add y'",
        )
        .await;
        assert_eq!(
            branch_where_changed(s.sandbox.as_ref(), &s.run, &s.workdir).await,
            ["acme/app"]
        );
        assert_eq!(s.heard().len(), 1);
        forget(&s.run);
    }

    /// A branch made before the run (`branchMade` true, or missing): checked out on it, as before,
    /// and nothing tells the API it was made.
    #[tokio::test]
    async fn with_its_branch_made_a_checkout_is_on_it_as_before_and_tells_nothing() {
        let (s, head) = checked_out("made", true).await;
        assert_eq!(head, BRANCH);
        assert_eq!(s.branches().await, format!("refs/heads/{BRANCH}"));
        assert!(BranchWatch::of_run(s.sandbox.clone(), &s.run, &s.workdir).is_none());
        std::fs::write(s.repo.join("a.txt"), "one, fixed\n").unwrap();
        assert!(
            branch_where_changed(s.sandbox.as_ref(), &s.run, &s.workdir)
                .await
                .is_empty()
        );
        assert!(s.finish().await.is_empty());
        assert!(s.upstream_has(BRANCH).await);
        assert!(s.heard().is_empty());
        forget(&s.run);
    }

    #[test]
    fn an_edit_or_a_git_commit_may_make_the_branch_and_nothing_else_does() {
        use serde_json::json;
        assert!(may_branch(
            "edit",
            &json!({ "rawInput": { "file_path": "/workspace/app/a.ts" } })
        ));
        for command in [
            "git commit -m 'Fix the login'",
            "cd app && git add -A && git commit -qm x",
            "git -C app commit --amend --no-edit",
            "/usr/bin/git -c user.name=x commit -m y",
        ] {
            assert!(
                may_branch("shell", &json!({ "rawInput": { "command": command } })),
                "{command}"
            );
        }
        assert!(may_branch(
            "shell",
            &json!({ "rawInput": { "command": ["bash", "-lc", "git commit -m x"] } })
        ));
        assert!(may_branch("shell", &json!({ "title": "git commit -m x" })));
        for command in [
            "git status",
            "git log -1 && echo commit",
            "npm test",
            "git commit-tree x",
        ] {
            assert!(
                !may_branch("shell", &json!({ "rawInput": { "command": command } })),
                "{command}"
            );
        }
        assert!(!may_branch(
            "read",
            &json!({ "rawInput": { "file_path": "/workspace/app/a.ts" } })
        ));
    }

    #[test]
    fn reads_what_each_checkouts_save_said() {
        let app = checkout("app");
        let sha = "a".repeat(40);
        assert_eq!(
            moved_outcome(&app, "committed\npushed 2\n", Some(&sha))
                .0
                .unwrap()
                .sha,
            sha
        );
        assert_eq!(
            moved_outcome(&app, "nothing to push\n", Some(&sha)),
            (None, None)
        );
        let (_, refused) = moved_outcome(
            &app,
            "committed\npush failed (pushes to GitHub are turned off)\n",
            Some(&sha),
        );
        assert_eq!(refused.unwrap().reason, "pushes to GitHub are turned off");
        assert_eq!(
            moved_outcome(&app, "push failed\n", None).1.unwrap().reason,
            "The push was refused."
        );
        assert_eq!(
            moved_message("Alex's MacBook Pro"),
            "WIP: moved from Alex's MacBook Pro"
        );
    }

    pub(crate) fn checkout(relative: &str) -> Checkout {
        Checkout {
            mount_id: "4c1f8f4e-1111-4000-8000-000000000001".into(),
            relative: relative.into(),
            repo: "acme/app".into(),
            base_branch: "main".into(),
            branch: "otterflo/DEV-12-fix-login".into(),
            branch_made: true,
            report: BranchReport::default(),
            url: "http://models.otterflo.internal:4311/acme/app.git".into(),
            token: "ofg_secret".into(),
            author_name: "Claude Code for Alex \"AM\" Morgan".into(),
            author_email: "agents@otterflo.invalid".into(),
            commit_message: "DEV-12 Fix login".into(),
            sparse: false,
            server: None,
        }
    }

    /// contracts/builtin-agent.md, "Run file": the built-in agent's `sandbox.repos` name each
    /// checkout where `check_out` makes it (the workdir, or a folder below it), its branch, base,
    /// whether the branch is made, sparse, and the run's push rule; never a token, the proxy or
    /// the author.
    #[test]
    fn lists_the_checkouts_for_the_built_in_agent_where_they_are_made() {
        use crate::rules::Rule;
        let sparse = Checkout {
            mount_id: "4c1f8f4e-1111-4000-8000-000000000002".into(),
            repo: "acme/monorepo".into(),
            branch_made: false,
            sparse: true,
            ..checkout("Engineering/monorepo")
        };
        let checkouts = [checkout("app"), sparse.clone()];
        // A task's copy in /workspace: below the workdir, as check_out makes them.
        let repos = run_file_repos(&checkouts, "/workspace/", Rule::Allowed);
        assert_eq!(
            repos,
            [
                serde_json::json!({ "path": "/workspace/app", "repo": "acme/app", "branch": "otterflo/DEV-12-fix-login",
                                    "base": "main", "branchMade": true, "sparse": false, "pushRule": "allowed" }),
                serde_json::json!({ "path": "/workspace/Engineering/monorepo", "repo": "acme/monorepo", "branch": "otterflo/DEV-12-fix-login",
                                    "base": "main", "branchMade": false, "sparse": true, "pushRule": "allowed" }),
            ]
        );
        for (index, checkout) in checkouts.iter().enumerate() {
            assert_eq!(
                repos[index]["path"].as_str().unwrap(),
                dir_of("/workspace/", checkout)
            );
        }
        // In the view, under the run's folder; a repo at the folder itself is the workdir.
        let view = run_file_repos(
            &[checkout("api"), checkout("")],
            "/workspace/Engineering",
            Rule::Ask,
        );
        assert_eq!(view[0]["path"], "/workspace/Engineering/api");
        assert_eq!(view[1]["path"], "/workspace/Engineering");
        assert_eq!(view[0]["pushRule"], "ask");
        assert_eq!(
            run_file_repos(&[checkout("app")], "/workspace", Rule::Off)[0]["pushRule"],
            "off"
        );
        let text = serde_json::Value::Array(repos).to_string();
        for hidden in [
            "ofg_secret",
            "models.otterflo.internal",
            "agents@otterflo.invalid",
            "Morgan",
        ] {
            assert!(!text.contains(hidden), "{hidden} in {text}");
        }
        assert!(run_file_repos(&[], "/workspace", Rule::Allowed).is_empty());
    }

    /// contracts/github.md, "Checkouts": the leftover work is pushed when the agent finished,
    /// failed or was stopped; not once the checkouts weren't made, for a lead that parks, or on a
    /// move's stop, which saves its own way.
    #[test]
    fn pushes_at_the_end_however_the_run_ended_but_for_a_park_or_a_move() {
        assert!(pushes_at_end(true, false, false));
        assert!(!pushes_at_end(false, false, false), "never checked out");
        assert!(!pushes_at_end(true, true, false), "a parked lead");
        assert!(!pushes_at_end(true, false, true), "a move's stop");
    }

    /// contracts/github.md, "Checkouts": a stopped run can't ask, whatever stopped it, so its
    /// push under Ask is refused before anyone is asked; under Allowed it goes, and Off is the
    /// proxy's own refusal.
    #[test]
    fn a_stopped_runs_end_refuses_only_a_push_that_would_ask() {
        use crate::rules::Rule;
        assert_eq!(refuses_at_end(true, Rule::Ask), Some(STOPPED_BEFORE_ANSWER));
        assert_eq!(refuses_at_end(true, Rule::Allowed), None);
        assert_eq!(refuses_at_end(true, Rule::Off), None);
        assert_eq!(refuses_at_end(false, Rule::Ask), None);
    }

    #[test]
    fn writes_the_token_for_the_proxys_repo_url_only_and_the_author_as_agent_for_person() {
        let file = settings_file(&checkout("projects/app"));
        assert_eq!(
            file.path,
            "/etc/otterflo/run/git/4c1f8f4e-1111-4000-8000-000000000001.config"
        );
        assert!(file.read_only);
        let text = String::from_utf8(file.content).unwrap();
        assert!(
            text.contains("[http \"http://models.otterflo.internal:4311/acme/app.git\"]"),
            "{text}"
        );
        assert!(
            text.contains("extraHeader = \"Authorization: Bearer ofg_secret\""),
            "{text}"
        );
        assert!(
            text.contains("name = \"Claude Code for Alex \\\"AM\\\" Morgan\""),
            "{text}"
        );
        assert!(!format!("{:?}", checkout("x")).contains("ofg_secret"));
    }

    /// A server's checkout (contracts/run-locations.md, "Repos on a server"): the run's id beside
    /// its token and, without the internet, the registry proxy, for the git proxy's URL alone.
    #[test]
    fn a_servers_checkout_goes_to_the_deployments_proxy_with_its_run_and_through_the_registry_proxy()
     {
        let ctx = RunContext::parse(
            serde_json::json!({
                "run": { "id": "6a1b2c3d-0000-4000-8000-000000000001", "workspaceId": "ws-1", "agent": { "id": "claude-code", "name": "Claude Code", "harness": "claude-code" }, "status": "queued" },
                "instruction": "Work on DEV-12.",
                "model": { "provider": "anthropic", "id": "m" },
                "mcp": { "url": "http://mcp", "token": "ofr_x" },
                "rules": {},
                "budget": { "maxCostCents": 100, "maxMinutes": 30 },
                "person": { "userId": "u1", "name": "Alex Morgan" },
                "workspace": { "id": "ws-1", "name": "Acme" },
                "folder": "/Engineering",
                "repos": [{
                    "mountId": "4c1f8f4e-1111-4000-8000-000000000001", "path": "/Engineering/projects/app", "repo": "acme/app",
                    "baseBranch": "main", "branch": "otterflo/DEV-12-fix-login",
                    "gitProxyUrl": "https://git.otterflo.example/acme/app.git", "gitToken": "ofg_secret",
                    "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" },
                    "commitMessage": "",
                }],
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        let mut checkouts = server_checkouts(&ctx).unwrap();
        assert_eq!(checkouts.len(), 1);
        assert_eq!(checkouts[0].relative, "projects/app");
        assert_eq!(
            checkouts[0].url,
            "https://git.otterflo.example/acme/app.git"
        );
        assert_eq!(
            checkouts[0].commit_message,
            "Work by Claude Code for Alex Morgan"
        );
        assert!(!checkouts[0].sparse);
        // No `branchMade`: made, as from an API that made a branch for every repo.
        assert!(checkouts[0].branch_made);
        let mut unmade = ctx.clone();
        unmade.repos[0] = serde_json::from_value(serde_json::json!({
            "mountId": "4c1f8f4e-1111-4000-8000-000000000001", "path": "/Engineering/projects/app", "repo": "acme/app",
            "baseBranch": "main", "branch": "otterflo/DEV-12-fix-login", "branchMade": false,
            "gitProxyUrl": "https://git.otterflo.example/acme/app.git", "gitToken": "ofg_secret",
            "author": { "name": "Claude Code for Alex Morgan", "email": "agents@otterflo.invalid" },
        }))
        .unwrap();
        assert!(!server_checkouts(&unmade).unwrap()[0].branch_made);
        assert_eq!(server_hosts(&checkouts), ["git.otterflo.example"]);
        // With the internet: the run's id beside the token, and no proxy.
        let text = String::from_utf8(settings_file(&checkouts[0]).content).unwrap();
        assert!(
            text.contains("[http \"https://git.otterflo.example/acme/app.git\"]\n\textraHeader = \"Authorization: Bearer ofg_secret\"\n\textraHeader = \"Otterflo-Run: 6a1b2c3d-0000-4000-8000-000000000001\"\n[user]"),
            "{text}"
        );
        // Without it: the registry proxy, for that URL alone, its credentials sent at once.
        checkouts[0].server.as_mut().unwrap().proxy =
            Some("http://otterflo:ofi_x@models.otterflo.internal:4313".into());
        let text = String::from_utf8(settings_file(&checkouts[0]).content).unwrap();
        assert!(
            text.contains("\tproxy = \"http://otterflo:ofi_x@models.otterflo.internal:4313\"\n\tproxyAuthMethod = basic\n[user]"),
            "{text}"
        );
        // This runner's own checkouts say neither.
        let own = String::from_utf8(settings_file(&checkout("x")).content).unwrap();
        assert!(
            !own.contains("Otterflo-Run") && !own.contains("proxy"),
            "{own}"
        );
        assert!(server_hosts(&[checkout("x")]).is_empty());
        // A repo outside the run's folder, or without an address, fails the run, plainly.
        let mut outside = ctx.clone();
        outside.repos[0].path = "/Marketing/app".into();
        assert_eq!(
            server_checkouts(&outside).err().unwrap(),
            "The repo acme/app is mounted at /Marketing/app, outside the run's folder /Engineering."
        );
        let mut nowhere = ctx.clone();
        nowhere.repos[0].git_proxy_url = String::new();
        assert_eq!(
            server_checkouts(&nowhere).err().unwrap(),
            "acme/app can't be checked out here: the API gave no git proxy address for it."
        );
    }

    fn task_run(push: crate::rules::Rule) -> RepoRun<'static> {
        RepoRun {
            person: "Alex Morgan",
            chat: false,
            push,
        }
    }

    #[test]
    fn tells_the_agent_where_each_repo_is_and_that_pushes_ask() {
        use crate::rules::Rule;
        let mut sparse = checkout("");
        sparse.sparse = true;
        let text = instruction_notes(
            "Work on DEV-12.",
            &[checkout("projects/app"), sparse],
            task_run(Rule::Ask),
        );
        assert!(
            text.starts_with("Work on DEV-12.\n\nGitHub repos in this folder:"),
            "{text}"
        );
        assert!(text.contains("acme/app is checked out at projects/app, on its own branch otterflo/DEV-12-fix-login (from main)"));
        assert!(text.contains("checked out at the folder itself"));
        assert!(text.contains("git sparse-checkout add"));
        assert!(
            text.contains("\nTheir dependencies may not be installed."),
            "{text}"
        );
        assert!(text.contains("asking Alex Morgan first"));
        assert!(text.contains("and opens a pull request."));
        assert_eq!(
            instruction_notes("Same.", &[], task_run(Rule::Ask)),
            "Same."
        );
    }

    /// contracts/github.md, "Checkouts": a repo whose branch isn't made yet starts on its base;
    /// the agent's work goes on the conversation's branch, which Otterflo makes, or the agent.
    #[test]
    fn tells_the_agent_a_repo_starts_on_its_base_until_its_branch_is_made() {
        use crate::rules::Rule;
        let mut unmade = checkout("projects/app");
        unmade.branch_made = false;
        let text = instruction_notes(
            "Where is the task for social media?",
            &[unmade, checkout("lib")],
            RepoRun {
                person: "Alex Morgan",
                chat: true,
                push: Rule::Allowed,
            },
        );
        assert!(
            text.contains("- acme/app is checked out at projects/app, on main. Your work there goes on the conversation's branch otterflo/DEV-12-fix-login: Otterflo makes it when you first edit or commit there, or at the end, or you can run git switch -c otterflo/DEV-12-fix-login before your first commit. Git owns the files there: Otterflo doesn't save them as versions, so commit your changes on that branch."),
            "{text}"
        );
        // A repo whose branch is made reads as before.
        assert!(
            text.contains("- acme/app is checked out at lib, on its own branch otterflo/DEV-12-fix-login (from main). Git owns the files there"),
            "{text}"
        );
    }

    #[test]
    fn says_pushes_go_without_asking_by_default_and_a_chat_opens_its_own_pull_request() {
        use crate::rules::Rule;
        let task = instruction_notes(
            "Work on DEV-12.",
            &[checkout("projects/app")],
            task_run(Rule::Allowed),
        );
        assert!(!task.contains("asking"), "{task}");
        assert!(task.contains("pushes the branch and opens a pull request."));
        assert!(task.contains("Alex Morgan reviews them at the pull request."));

        let chat = instruction_notes(
            "Tidy the styles.",
            &[checkout("Engineering/app")],
            RepoRun {
                person: "Alex Morgan",
                chat: true,
                push: Rule::Allowed,
            },
        );
        assert!(
            chat.starts_with("Tidy the styles.\n\nGitHub repos for this chat:"),
            "{chat}"
        );
        assert!(chat.contains("pushes the branch. Nothing opens a pull request on its own"));
        assert!(chat.contains("open_pull_request"));
        assert!(!chat.contains("and opens a pull request"), "{chat}");

        let off = instruction_notes("Go.", &[checkout("x")], task_run(Rule::Off));
        assert!(off.contains("Pushes are turned off for you"), "{off}");
    }

    #[test]
    fn reads_the_run_kind_and_push_rule_from_the_context() {
        use crate::rules::Rule;
        let mut ctx: RunContext = RunContext::parse(
            serde_json::json!({
                "run": { "id": "r", "workspaceId": "w", "kind": "chat", "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
                "instruction": "Go.",
                "model": { "provider": "anthropic", "id": "m", "apiKey": "k" },
                "mcp": { "url": "http://mcp", "token": "ofr_x" },
                "rules": {},
                "budget": { "maxCostCents": 100, "maxMinutes": 30 },
                "person": { "userId": "u1", "name": "Alex Morgan" },
                "workspace": { "id": "w", "name": "Acme" },
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        let run = RepoRun::of(&ctx);
        assert!(run.chat);
        assert_eq!(run.push, Rule::Allowed);
        ctx.rules = crate::rules::rules(&[("git_push", Rule::Ask)]);
        assert_eq!(RepoRun::of(&ctx).push, Rule::Ask);
    }

    #[test]
    fn keeps_a_runs_checkouts_until_it_forgets_them() {
        register("run-a", vec![checkout("x")]);
        register("run-b", Vec::new());
        assert_eq!(of_run("run-a").len(), 1);
        assert!(of_run("run-b").is_empty());
        forget("run-a");
        assert!(of_run("run-a").is_empty());
    }
}
