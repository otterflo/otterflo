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

/// What the agent is told about its checkouts, after its instruction.
pub fn instruction_notes(instruction: &str, checkouts: &[Checkout], person: &str) -> String {
    if checkouts.is_empty() {
        return instruction.to_string();
    }
    let mut lines = vec![String::new(), "GitHub repos in this folder:".to_string()];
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
    lines.push(format!(
        "When you finish, Otterflo commits what you left uncommitted, pushes the branch (asking {person} first) and opens a pull request. You may push sooner with git push: pushes go to that branch only, and each one asks {person} first, so it may wait a few minutes."
    ));
    format!("{}\n{}", instruction.trim_end(), lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn tells_the_agent_where_each_repo_is_and_that_pushes_ask() {
        let mut sparse = checkout("");
        sparse.sparse = true;
        let text = instruction_notes(
            "Work on DEV-12.",
            &[checkout("projects/app"), sparse],
            "Alex Morgan",
        );
        assert!(
            text.starts_with("Work on DEV-12.\n\nGitHub repos in this folder:"),
            "{text}"
        );
        assert!(text.contains("acme/app is checked out at projects/app, on its own branch otterflo/DEV-12-fix-login (from main)"));
        assert!(text.contains("checked out at the folder itself"));
        assert!(text.contains("git sparse-checkout add"));
        assert!(text.contains("asking Alex Morgan first"));
        assert_eq!(instruction_notes("Same.", &[], "Alex Morgan"), "Same.");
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
