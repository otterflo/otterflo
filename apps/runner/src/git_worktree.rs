//! A task run's repo checkouts in its sandbox (contracts/github.md, "Checkouts"): made after the
//! folder is copied in, at each repo's path inside the workdir, on the task's branch, fetching
//! through the runner's git proxy. When the agent finished, what it left uncommitted is
//! committed and the branch is pushed, through the same proxy and its approval.
//!
//! The checkouts of a run are registered here by `Coding::run` (`register`), so the harness's
//! sandbox code finds them by run id without carrying them in its structs.
//!
//! On a person's or a team's own server (contracts/run-locations.md, "Repos on a server"), the
//! checkouts go through the deployment's git proxy at the context's address (`server_checkouts`):
//! the run's id beside its token, and through the runner's registry proxy when the sandbox has no
//! internet. The server holds no mirror and nothing that could push.

use crate::protocol::RunContext;
use crate::sandbox::{ExecOptions, Sandbox, SandboxFile, command};
use crate::workspace::Snapshot;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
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
    pub branch: String,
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
            .field("token", &"[hidden]")
            .field("sparse", &self.sparse)
            .finish()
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

/// What one checkout's save said: `FINISH`'s lines, then the commit it is at.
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
/// the person), then pushes every branch ahead of GitHub through the git proxy, under `git_push` as
/// any push. Says what it pushed and what it couldn't.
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
    for checkout in &checkouts {
        let dir = dir_of(workdir, checkout);
        let mut args = command(&["sh", "-c", FINISH, "finish"]);
        args.extend([
            dir.clone(),
            checkout.branch.clone(),
            checkout.base_branch.clone(),
            message.clone(),
            if checkout.relative.is_empty() {
                generated.join(" ")
            } else {
                String::new()
            },
        ]);
        let options = || ExecOptions {
            cwd: Some("/".into()),
            timeout: Some(PUSH_TIMEOUT),
            ..Default::default()
        };
        let out = match sandbox.exec(&args, options()).await {
            Ok(out) => out.stdout_text(),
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

fn dir_of(workdir: &str, checkout: &Checkout) -> String {
    let workdir = workdir.trim_end_matches('/');
    if checkout.relative.is_empty() {
        workdir.to_string()
    } else {
        format!("{workdir}/{}", checkout.relative)
    }
}

/// Makes the checkout, or brings one a session kept up to date without touching its work: the
/// run's settings file, the remote at the proxy, a blobless fetch of the base branch and the task's
/// branch, and, the first time, the task's branch checked out (sparse when the repo is huge).
pub const CHECK_OUT: &str = r#"set -eu
dir="$1"; url="$2"; base="$3"; branch="$4"; conf="$5"; sparse="$6"; ignore="$7"
mkdir -p "$dir"
cd "$dir"
fresh=""
if [ ! -e .git ]; then
  fresh=1
  git init -q
  git config core.repositoryformatversion 1
  git config extensions.partialClone origin
  git remote add origin "$url"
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
  git checkout -q -f -B "$branch" "$start"
  git config "branch.$branch.remote" origin
  git config "branch.$branch.merge" "refs/heads/$branch"
  echo "checked-out $start"
else
  echo "kept $(git symbolic-ref -q --short HEAD || git rev-parse --short HEAD)"
fi
"#;

/// At the end of a run that finished: commits what was left uncommitted, as the author in the
/// settings file, then pushes the branch through the proxy when it is ahead of what GitHub has.
/// Files the runner wrote (`$5`) never go into the commit.
pub const FINISH: &str = r#"set -u
dir="$1"; branch="$2"; base="$3"; message="$4"; generated="$5"
cd "$dir" 2>/dev/null || exit 0
[ -e .git ] || exit 0
for name in $generated; do
  if git ls-files --error-unmatch -- "$name" >/dev/null 2>&1; then
    head -c 200 -- "$name" 2>/dev/null | grep -q 'Generated by Otterflo for this run' && git checkout -q -- "$name" 2>/dev/null
  else
    grep -qxF "/$name" .git/info/exclude 2>/dev/null || printf '/%s\n' "$name" >> .git/info/exclude
  fi
done
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  git add -A && git commit -q -m "$message" && echo "committed"
fi
if git rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null; then
  ahead=$(git rev-list --count "refs/remotes/origin/$branch..HEAD" 2>/dev/null || echo 0)
else
  ahead=$(git rev-list --count "refs/remotes/origin/$base..HEAD" 2>/dev/null || echo 0)
fi
[ "$ahead" -gt 0 ] || { echo "nothing to push"; exit 0; }
if out=$(git push -q origin "HEAD:refs/heads/$branch" 2>&1); then
  echo "pushed $ahead"
else
  printf 'push failed %s\n' "$(printf '%s' "$out" | grep -o '(.*)' | tail -n 1)"
fi
"#;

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
            return Err(format!(
                "{} could not be checked out at {}: {}",
                checkout.repo,
                if checkout.relative.is_empty() {
                    "the run's folder"
                } else {
                    &checkout.relative
                },
                why.lines().last().unwrap_or("git failed")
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

/// The run's end: when the agent finished, its leftover work is committed and its branch pushed
/// (which asks the person, as every push does). Returns notes for the run's summary.
pub async fn finish(
    sandbox: &dyn Sandbox,
    run_id: &str,
    workdir: &str,
    finished: bool,
    snapshot: Option<&Snapshot>,
) -> Vec<String> {
    let checkouts = of_run(run_id);
    if checkouts.is_empty() || !finished {
        return Vec::new();
    }
    let generated: Vec<String> = snapshot
        .map(|snapshot| snapshot.generated.keys().cloned().collect())
        .unwrap_or_default();
    let mut notes = Vec::new();
    for checkout in &checkouts {
        let mut args = command(&["sh", "-c", FINISH, "finish"]);
        args.extend([
            dir_of(workdir, checkout),
            checkout.branch.clone(),
            checkout.base_branch.clone(),
            checkout.commit_message.clone(),
            if checkout.relative.is_empty() {
                generated.join(" ")
            } else {
                String::new()
            },
        ]);
        let done = sandbox
            .exec(
                &args,
                ExecOptions {
                    cwd: Some("/".into()),
                    timeout: Some(PUSH_TIMEOUT),
                    ..Default::default()
                },
            )
            .await;
        let out = match done {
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

/// What the run is, for what its agent is told about its repos.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RepoRun<'a> {
    /// The person the run works for.
    pub person: &'a str,
    /// A chat's run: nothing opens a pull request when it ends (contracts/github.md, "Chats").
    pub chat: bool,
    /// The run's rule for `git_push`.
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
                &ctx.rules,
            ),
        }
    }
}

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
        lines.push(format!(
            "- {} is checked out at {at}, on its own branch {} (from {}). Git owns the files there: Otterflo doesn't save them as versions, so commit your changes on that branch.{}",
            checkout.repo,
            checkout.branch,
            checkout.base_branch,
            if checkout.sparse {
                " It is a large repo, so only its top-level files are checked out: add the folders you need with git sparse-checkout add <folder>."
            } else {
                ""
            }
        ));
    }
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
mod tests {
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

    fn checkout(relative: &str) -> Checkout {
        Checkout {
            mount_id: "4c1f8f4e-1111-4000-8000-000000000001".into(),
            relative: relative.into(),
            repo: "acme/app".into(),
            base_branch: "main".into(),
            branch: "otterflo/DEV-12-fix-login".into(),
            url: "http://models.otterflo.internal:4311/acme/app.git".into(),
            token: "ofg_secret".into(),
            author_name: "Claude Code for Alex \"AM\" Morgan".into(),
            author_email: "agents@otterflo.invalid".into(),
            commit_message: "DEV-12 Fix login".into(),
            sparse: false,
            server: None,
        }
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
        assert!(text.contains("asking Alex Morgan first"));
        assert!(text.contains("and opens a pull request."));
        assert_eq!(
            instruction_notes("Same.", &[], task_run(Rule::Ask)),
            "Same."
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
