//! What an agent changed in a repo, turn by turn (contracts/git-changes.md, "Capturing a turn's
//! changes (the runner)"). The checkout knows best: at a turn's start the runner notes where each
//! checkout is (`begin`, `turn_began`), and at its end, after the end-of-turn commit, it works out
//! the turn's diff, its commits and the whole branch as it stands (the "branch snapshot") in the
//! checkout, and sends them to the API (`turn_ended`, `end_of_run`), before anything is pushed.
//!
//! The same diff, with the same caps and the same collapsed files, serves the mirror's `diff` read
//! (`git_reads.rs`): `diff_set` runs over a `Shell`, the sandbox's or this machine's.
//!
//! - **What shows collapsed** comes from packages/diff/generated-files.json, embedded here and read
//!   by `@otterflo/diff` too; both test suites read packages/diff/cases/classify.json.
//! - **Drops**: a turn someone undid before it was pushed is dropped from the session's checkout at
//!   the next run's start (`apply_drops`), and the API hears how it went.
//! - Nothing here logs a patch, a path or a commit message.

use crate::api::Api;
use crate::git_worktree::Checkout;
use crate::sandbox::{ExecOptions, Sandbox, command};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

/// The lists and caps both languages read (packages/diff/generated-files.json).
const GENERATED_FILES: &str = include_str!("../../../packages/diff/generated-files.json");

/// A git command in the checkout takes at most this long.
const SHELL_TIMEOUT: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Caps {
    /// One file's patch over this many bytes: counts only, `too_large`.
    pub file_patch_bytes: u64,
    /// One file's patch over this many changed lines: counts only, `too_large`.
    pub file_changed_lines: u64,
    /// All patches of one repo together, smallest kept first; the rest `total_cap`.
    pub total_patch_bytes: u64,
    /// Files listed; the rest are `moreFiles`.
    pub files: usize,
    /// Commits listed; `commitCount` says how many there were.
    pub commits: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub lock_files: Vec<String>,
    pub generated_globs: Vec<String>,
    pub minified_line_chars: u64,
    pub caps: Caps,
}

pub static RULES: LazyLock<Rules> = LazyLock::new(|| {
    serde_json::from_str(GENERATED_FILES).expect("packages/diff/generated-files.json is valid")
});

/// One whole file's patch for the mirror's `diff` with a `path`: no caps but this.
pub const WHOLE_FILE_BYTES: u64 = 4 * 1024 * 1024;

// --- which files show collapsed ------------------------------------------------------------------

/// A glob of `generatedGlobs` against a repo-relative path, as git's attributes read it: `*` and
/// `?` stay inside one folder, `**/` is any folders (none included), a trailing `/**` everything
/// inside.
pub fn glob_matches(glob: &str, path: &str) -> bool {
    fn go(glob: &[u8], path: &[u8]) -> bool {
        match glob {
            [] => path.is_empty(),
            [b'*', b'*', b'/', rest @ ..] => {
                // No folders, or any number of whole folders.
                if go(rest, path) {
                    return true;
                }
                path.iter()
                    .enumerate()
                    .filter(|(_, c)| **c == b'/')
                    .any(|(at, _)| go(rest, &path[at + 1..]))
            }
            [b'*', b'*'] => true,
            [b'*', rest @ ..] => (0..=path.len())
                .take_while(|&at| at == 0 || path[at - 1] != b'/')
                .any(|at| go(rest, &path[at..])),
            [b'?', rest @ ..] => matches!(path, [c, tail @ ..] if *c != b'/' && go(rest, tail)),
            [c, rest @ ..] => matches!(path, [p, tail @ ..] if p == c && go(rest, tail)),
        }
    }
    go(glob.as_bytes(), path.as_bytes())
}

/// Whether a file shows collapsed, by its name and its added lines (`classify` in
/// `@otterflo/diff`): `(generated, omitted)`, omitted `lock`, `generated` or none.
pub fn classify(path: &str, additions: u64, added_chars: u64) -> (bool, Option<&'static str>) {
    let name = path.rsplit('/').next().unwrap_or(path);
    if RULES.lock_files.iter().any(|lock| lock == name) {
        return (true, Some("lock"));
    }
    if RULES
        .generated_globs
        .iter()
        .any(|glob| glob_matches(glob, path))
    {
        return (true, Some("generated"));
    }
    if additions > 0 && added_chars > additions * RULES.minified_line_chars {
        return (true, Some("generated"));
    }
    (false, None)
}

// --- running git -----------------------------------------------------------------------------------

/// What one script said.
#[derive(Debug, Default)]
pub struct Ran {
    pub code: i64,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

impl Ran {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

/// Where the scripts run: a sandbox (a run's checkout) or this machine (a mirror).
#[async_trait]
pub trait Shell: Send + Sync {
    /// `sh -c script` with `args` as `$1`… and `stdin`.
    async fn run(
        &self,
        script: &str,
        args: &[String],
        stdin: Option<Vec<u8>>,
    ) -> Result<Ran, String>;
}

/// A run's sandbox, as the runner's own commands run there.
pub struct SandboxShell<'a>(pub &'a dyn Sandbox);

#[async_trait]
impl Shell for SandboxShell<'_> {
    async fn run(
        &self,
        script: &str,
        args: &[String],
        stdin: Option<Vec<u8>>,
    ) -> Result<Ran, String> {
        let mut argv = command(&["sh", "-c", script, "git-changes"]);
        argv.extend(args.iter().cloned());
        let done = self
            .0
            .exec(
                &argv,
                ExecOptions {
                    cwd: Some("/".into()),
                    timeout: Some(SHELL_TIMEOUT),
                    stdin,
                    ..Default::default()
                },
            )
            .await
            .map_err(|error| error.message)?;
        if done.truncated {
            return Err("git's output was too long".into());
        }
        Ok(Ran {
            code: done.exit_code,
            stdout: done.stdout,
            stderr: done.stderr,
        })
    }
}

/// This machine, with the mirrors' clean git environment (`git_mirror::git_env`).
pub struct HostShell {
    pub home: PathBuf,
}

#[async_trait]
impl Shell for HostShell {
    async fn run(
        &self,
        script: &str,
        args: &[String],
        stdin: Option<Vec<u8>>,
    ) -> Result<Ran, String> {
        use tokio::io::AsyncWriteExt;
        let mut child = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(script)
            .arg("git-changes")
            .args(args)
            .current_dir(&self.home)
            .env_clear()
            .env(
                "PATH",
                std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into()),
            )
            .env("TMPDIR", std::env::temp_dir())
            .envs(crate::git_mirror::git_env(&self.home, None))
            .stdin(if stdin.is_some() {
                std::process::Stdio::piped()
            } else {
                std::process::Stdio::null()
            })
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| format!("sh can't run on this runner ({error})"))?;
        if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
            tokio::spawn(async move {
                let _ = pipe.write_all(&bytes).await;
            });
        }
        let out = tokio::time::timeout(SHELL_TIMEOUT, child.wait_with_output())
            .await
            .map_err(|_| "git took too long".to_string())?
            .map_err(|error| format!("git failed to run ({error})"))?;
        Ok(Ran {
            code: out.status.code().unwrap_or(-1) as i64,
            stdout: out.stdout,
            stderr: crate::git_mirror::redact(&String::from_utf8_lossy(&out.stderr)),
        })
    }
}

// --- one diff, capped ------------------------------------------------------------------------------

/// One file of a diff, as the TurnChangesReport and the mirror's `diff` send it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: &'static str,
    pub additions: u64,
    pub deletions: u64,
    pub binary: bool,
    pub generated: bool,
    pub omitted: Option<&'static str>,
    pub old_sha: Option<String>,
    pub new_sha: Option<String>,
    pub mode: Option<Mode>,
    /// Git's own text for this file, from its `diff --git` line; None when `omitted`.
    pub patch: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Mode {
    pub old: Option<String>,
    pub new: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct MoreFiles {
    pub count: u64,
    pub additions: u64,
    pub deletions: u64,
}

/// A diff's files, at most `Caps::files` of them by path, and the totals with the rest.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSet {
    pub files: Vec<ChangedFile>,
    pub more_files: MoreFiles,
    pub additions: u64,
    pub deletions: u64,
}

/// How `diff_set` reads a diff.
#[derive(Clone, Debug)]
pub struct DiffOptions {
    pub max_files: usize,
    /// The caps and the collapsed files apply. False: one whole file (the mirror's `path`),
    /// up to `WHOLE_FILE_BYTES`.
    pub caps: bool,
    /// Only this file (a literal path).
    pub path: Option<String>,
    /// Read `.gitattributes` from this tree-ish (a bare mirror); None: the checkout's own.
    pub attr_source: Option<String>,
}

impl Default for DiffOptions {
    fn default() -> Self {
        DiffOptions {
            max_files: RULES.caps.files,
            caps: true,
            path: None,
            attr_source: None,
        }
    }
}

/// `git diff --raw` and `--numstat`, NUL-separated, from `$2` to `$3` in `$1` (`$4`: one path).
const DIFF_META: &str = r#"set -u
dir="$1"; from="$2"; to="$3"; what="$4"; one="${5:-}"
cd "$dir" || exit 3
export GIT_OPTIONAL_LOCKS=0
if [ -n "$one" ]; then
  exec git -c core.quotePath=false diff "--$what" -z -M --no-abbrev --no-ext-diff --no-textconv "$from" "$to" -- ":(literal)$one"
fi
exec git -c core.quotePath=false diff "--$what" -z -M --no-abbrev --no-ext-diff --no-textconv "$from" "$to"
"#;

/// Git's patch for the diff, cut into one file per `diff --git` in a temporary folder; prints the
/// folder, then for each file `<n> <bytes> <changed lines> <added characters>`.
const DIFF_SPLIT: &str = r#"set -u
dir="$1"; from="$2"; to="$3"; one="${4:-}"
cd "$dir" || exit 3
export GIT_OPTIONAL_LOCKS=0 LC_ALL=C
tmp=$(mktemp -d "${TMPDIR:-/tmp}/otterflo-diff.XXXXXX") || exit 4
echo "tmp $tmp"
if [ -n "$one" ]; then set -- -- ":(literal)$one"; else set --; fi
git diff -M --full-index --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ --unified=3 "$from" "$to" "$@" | awk -v tmp="$tmp" '
/^diff --git / { if (out != "") close(out); n++; out = tmp "/" n ".patch"; hunk = 0; bytes[n] = 0; changed[n] = 0; chars[n] = 0 }
n == 0 { next }
{ print > out; bytes[n] += length($0) + 1 }
/^@@ / { hunk = 1; next }
hunk == 1 && /^\+/ { changed[n]++; chars[n] += length($0) - 1; next }
hunk == 1 && /^-/ { changed[n]++ }
END { if (out != "") close(out); for (i = 1; i <= n; i++) printf "%d %d %d %d\n", i, bytes[i], changed[i], chars[i] }
'
"#;

/// The patches `$2`… from the folder `$1`, each after `otterflo-patch <n> <bytes>`; then the
/// folder goes.
const DIFF_TAKE: &str = r#"set -u
tmp="$1"; shift
case "$tmp" in */otterflo-diff.*) ;; *) exit 3 ;; esac
for n in "$@"; do
  size=$(wc -c < "$tmp/$n.patch" | tr -d ' ')
  printf 'otterflo-patch %s %s\n' "$n" "$size"
  cat "$tmp/$n.patch"
done
rm -rf "$tmp"
"#;

/// `.gitattributes`' `linguist-generated` and `diff` for the paths on stdin (NUL-separated).
const DIFF_ATTRS: &str = r#"set -u
dir="$1"; source="${2:-}"
cd "$dir" || exit 3
export GIT_OPTIONAL_LOCKS=0
if [ -n "$source" ]; then
  exec git check-attr -z --stdin "--source=$source" linguist-generated diff
fi
exec git check-attr -z --stdin linguist-generated diff
"#;

/// One file as `--raw` and `--numstat` say, in git's order.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Entry {
    status: &'static str,
    path: String,
    old_path: Option<String>,
    old_mode: Option<String>,
    new_mode: Option<String>,
    old_sha: Option<String>,
    new_sha: Option<String>,
    binary: bool,
    additions: u64,
    deletions: u64,
}

/// One file's patch in the split folder.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Split {
    bytes: u64,
    changed: u64,
    added_chars: u64,
}

fn non_zero(value: &str) -> Option<String> {
    (!value.is_empty() && !value.bytes().all(|b| b == b'0')).then(|| value.to_string())
}

/// `git diff --raw -z`: `:<old mode> <new mode> <old sha> <new sha> <status>\0<path>\0`, and a
/// second path for renames and copies.
fn parse_raw(out: &[u8]) -> Vec<Entry> {
    let mut fields = out
        .split(|b| *b == 0)
        .map(|f| String::from_utf8_lossy(f).into_owned());
    let mut entries = Vec::new();
    while let Some(head) = fields.next() {
        let Some(head) = head.strip_prefix(':') else {
            continue;
        };
        let parts: Vec<&str> = head.split(' ').collect();
        let [old_mode, new_mode, old_sha, new_sha, status] = parts[..] else {
            continue;
        };
        let letter = status.chars().next().unwrap_or('M');
        let Some(first) = fields.next() else { break };
        let (path, old_path, status) = match letter {
            'R' | 'C' => {
                let Some(second) = fields.next() else { break };
                (
                    second,
                    Some(first),
                    if letter == 'R' { "renamed" } else { "copied" },
                )
            }
            'A' => (first, None, "added"),
            'D' => (first, None, "deleted"),
            _ => (first, None, "modified"),
        };
        entries.push(Entry {
            status,
            path,
            old_path,
            old_mode: non_zero(old_mode),
            new_mode: non_zero(new_mode),
            old_sha: non_zero(old_sha),
            new_sha: non_zero(new_sha),
            binary: false,
            additions: 0,
            deletions: 0,
        });
    }
    entries
}

/// `git diff --numstat -z`, in the same order as `--raw`: `(binary, additions, deletions)`.
fn parse_numstat(out: &[u8]) -> Vec<(bool, u64, u64)> {
    let mut stats = Vec::new();
    let mut rest = out;
    while !rest.is_empty() {
        // <added>\t<deleted>\t<path>\0, or for a rename <added>\t<deleted>\t\0<old>\0<new>\0
        let Some(tab) = rest.iter().position(|b| *b == b'\t') else {
            break;
        };
        let added = String::from_utf8_lossy(&rest[..tab]).into_owned();
        rest = &rest[tab + 1..];
        let Some(tab) = rest.iter().position(|b| *b == b'\t') else {
            break;
        };
        let deleted = String::from_utf8_lossy(&rest[..tab]).into_owned();
        rest = &rest[tab + 1..];
        let names = if rest.first() == Some(&0) {
            rest = &rest[1..];
            2
        } else {
            1
        };
        for _ in 0..names {
            match rest.iter().position(|b| *b == 0) {
                Some(end) => rest = &rest[end + 1..],
                None => rest = &[],
            }
        }
        let binary = added == "-" || deleted == "-";
        stats.push((
            binary,
            added.parse().unwrap_or(0),
            deleted.parse().unwrap_or(0),
        ));
    }
    stats
}

/// `git check-attr -z`: the paths `.gitattributes` marks generated (`linguist-generated`) or not
/// to diff (`-diff`).
fn parse_attrs(out: &[u8]) -> std::collections::HashSet<String> {
    let fields: Vec<String> = out
        .split(|b| *b == 0)
        .map(|f| String::from_utf8_lossy(f).into_owned())
        .collect();
    let mut generated = std::collections::HashSet::new();
    for triple in fields.chunks(3) {
        let [path, attr, value] = triple else {
            continue;
        };
        let marks = match attr.as_str() {
            "linguist-generated" => value == "set" || value == "true",
            "diff" => value == "unset",
            _ => false,
        };
        if marks {
            generated.insert(path.clone());
        }
    }
    generated
}

/// What `diff_set` does with each file: its fields, and which patches it takes.
#[derive(Debug, PartialEq, Eq)]
struct Plan {
    /// The listed files without patches yet, and each one's split index (1-based).
    files: Vec<(ChangedFile, usize)>,
    /// Split indexes to take.
    take: Vec<usize>,
    more: MoreFiles,
    additions: u64,
    deletions: u64,
}

/// The caps (contracts/git-changes.md, "What is sent"): files by path, at most `max_files`;
/// binary, lock and generated files and patches over the per-file caps collapsed; then patches
/// kept smallest first while all of them stay under the total cap.
fn plan(
    entries: &[Entry],
    splits: &[Split],
    attrs: &std::collections::HashSet<String>,
    options: &DiffOptions,
) -> Plan {
    let caps = &RULES.caps;
    let mut order: Vec<usize> = (0..entries.len()).collect();
    order.sort_by(|a, b| entries[*a].path.cmp(&entries[*b].path));
    let mut plan = Plan {
        files: Vec::new(),
        take: Vec::new(),
        more: MoreFiles::default(),
        additions: 0,
        deletions: 0,
    };
    let mut candidates: Vec<(usize, u64)> = Vec::new();
    for (listed, index) in order.into_iter().enumerate() {
        let entry = &entries[index];
        plan.additions += entry.additions;
        plan.deletions += entry.deletions;
        if listed >= options.max_files {
            plan.more.count += 1;
            plan.more.additions += entry.additions;
            plan.more.deletions += entry.deletions;
            continue;
        }
        let split = splits.get(index).copied();
        let (named, named_omitted) = classify(
            &entry.path,
            entry.additions,
            split.map_or(0, |s| s.added_chars),
        );
        let by_attr = attrs.contains(&entry.path);
        let generated = named || by_attr;
        let omitted = if entry.binary {
            Some("binary")
        } else if split.is_none() {
            // Git's patch didn't line up with its listing: counts only.
            Some("too_large")
        } else if !options.caps {
            (split.unwrap().bytes > WHOLE_FILE_BYTES).then_some("too_large")
        } else if let Some(omitted) = named_omitted {
            Some(omitted)
        } else if by_attr {
            Some("generated")
        } else {
            let split = split.unwrap();
            (split.bytes > caps.file_patch_bytes
                || entry.additions + entry.deletions > caps.file_changed_lines
                || split.changed > caps.file_changed_lines)
                .then_some("too_large")
        };
        let mode = (entry.old_mode != entry.new_mode).then(|| Mode {
            old: entry.old_mode.clone(),
            new: entry.new_mode.clone(),
        });
        if omitted.is_none() {
            candidates.push((index + 1, split.map_or(0, |s| s.bytes)));
        }
        plan.files.push((
            ChangedFile {
                path: entry.path.clone(),
                old_path: entry.old_path.clone(),
                status: entry.status,
                additions: if entry.binary { 0 } else { entry.additions },
                deletions: if entry.binary { 0 } else { entry.deletions },
                binary: entry.binary,
                generated,
                omitted,
                old_sha: entry.old_sha.clone(),
                new_sha: entry.new_sha.clone(),
                mode,
                patch: None,
            },
            index + 1,
        ));
    }
    // Smallest patch first, until the next would pass the total.
    candidates.sort_by_key(|(index, bytes)| (*bytes, *index));
    let mut total = 0u64;
    let mut over = false;
    for (index, bytes) in candidates {
        if options.caps && (over || total + bytes > caps.total_patch_bytes) {
            over = true;
            if let Some((file, _)) = plan.files.iter_mut().find(|(_, i)| *i == index) {
                file.omitted = Some("total_cap");
            }
            continue;
        }
        total += bytes;
        plan.take.push(index);
    }
    plan.take.sort_unstable();
    plan
}

/// Reads `otterflo-patch <n> <bytes>` blocks.
fn parse_taken(out: &[u8]) -> HashMap<usize, String> {
    let mut patches = HashMap::new();
    let mut rest = out;
    while let Some(end) = rest.iter().position(|b| *b == b'\n') {
        let header = String::from_utf8_lossy(&rest[..end]).into_owned();
        rest = &rest[end + 1..];
        let mut parts = header.split(' ');
        let (Some("otterflo-patch"), Some(n), Some(size)) =
            (parts.next(), parts.next(), parts.next())
        else {
            break;
        };
        let (Ok(n), Ok(size)) = (n.parse::<usize>(), size.parse::<usize>()) else {
            break;
        };
        let size = size.min(rest.len());
        patches.insert(n, String::from_utf8_lossy(&rest[..size]).into_owned());
        rest = &rest[size..];
    }
    patches
}

/// The diff from `from` to `to` (commits or trees) in the repo at `dir`, capped as a turn's
/// report is (contracts/git-changes.md, "What is sent").
pub async fn diff_set(
    shell: &dyn Shell,
    dir: &str,
    from: &str,
    to: &str,
    options: &DiffOptions,
) -> Result<DiffSet, String> {
    let one = options.path.clone().unwrap_or_default();
    let meta = |what: &str| {
        vec![
            dir.to_string(),
            from.to_string(),
            to.to_string(),
            what.to_string(),
            one.clone(),
        ]
    };
    let raw = shell.run(DIFF_META, &meta("raw"), None).await?;
    if raw.code != 0 {
        return Err(format!("git diff failed: {}", last_line(&raw.stderr)));
    }
    let mut entries = parse_raw(&raw.stdout);
    let numstat = shell.run(DIFF_META, &meta("numstat"), None).await?;
    let stats = parse_numstat(&numstat.stdout);
    if stats.len() == entries.len() {
        for (entry, (binary, additions, deletions)) in entries.iter_mut().zip(stats) {
            entry.binary = binary;
            entry.additions = additions;
            entry.deletions = deletions;
        }
    }
    if entries.is_empty() {
        return Ok(DiffSet::default());
    }
    let split = shell
        .run(
            DIFF_SPLIT,
            &[dir.to_string(), from.to_string(), to.to_string(), one],
            None,
        )
        .await?;
    let text = split.text();
    let mut lines = text.lines();
    let tmp = lines
        .next()
        .and_then(|line| line.strip_prefix("tmp "))
        .map(str::to_string);
    let mut splits: Vec<Split> = lines
        .filter_map(|line| {
            let numbers: Vec<u64> = line
                .split_whitespace()
                .filter_map(|n| n.parse().ok())
                .collect();
            match numbers[..] {
                [_, bytes, changed, added_chars] => Some(Split {
                    bytes,
                    changed,
                    added_chars,
                }),
                _ => None,
            }
        })
        .collect();
    if split.code != 0 || splits.len() != entries.len() {
        // Without patches that line up with the listing, every file is counts only.
        splits.clear();
    }
    let attrs = {
        let mut paths = Vec::new();
        for entry in &entries {
            paths.extend_from_slice(entry.path.as_bytes());
            paths.push(0);
        }
        let source = options.attr_source.clone().unwrap_or_default();
        match shell
            .run(DIFF_ATTRS, &[dir.to_string(), source], Some(paths))
            .await
        {
            Ok(out) if out.code == 0 => parse_attrs(&out.stdout),
            _ => Default::default(),
        }
    };
    let plan = plan(&entries, &splits, &attrs, options);
    let mut patches = HashMap::new();
    if let Some(tmp) = &tmp {
        let mut args = vec![tmp.clone()];
        args.extend(plan.take.iter().map(usize::to_string));
        let taken = shell.run(DIFF_TAKE, &args, None).await?;
        patches = parse_taken(&taken.stdout);
    }
    let files = plan
        .files
        .into_iter()
        .map(|(mut file, index)| {
            if file.omitted.is_none() {
                file.patch = patches.remove(&index);
                if file.patch.is_none() {
                    file.omitted = Some("too_large");
                }
            }
            file
        })
        .collect();
    Ok(DiffSet {
        files,
        more_files: plan.more,
        additions: plan.additions,
        deletions: plan.deletions,
    })
}

fn last_line(text: &str) -> &str {
    text.trim().lines().last().unwrap_or("git failed")
}

// --- commits -------------------------------------------------------------------------------------

/// One commit of a turn.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct TurnCommit {
    pub sha: String,
    pub subject: String,
    pub author: String,
    pub date: String,
}

/// The last `max` commits of `from..to`, oldest first.
const COMMITS: &str = r#"set -u
dir="$1"; from="$2"; to="$3"; max="$4"
cd "$dir" || exit 3
export GIT_OPTIONAL_LOCKS=0
exec git -c core.quotePath=false log -z -n "$max" --format='%H%x1f%s%x1f%an%x1f%aI' "$from..$to" --
"#;

async fn commits(
    shell: &dyn Shell,
    dir: &str,
    from: &str,
    to: &str,
    max: usize,
) -> Vec<TurnCommit> {
    let args = [
        dir.to_string(),
        from.to_string(),
        to.to_string(),
        max.to_string(),
    ];
    let Ok(out) = shell.run(COMMITS, &args, None).await else {
        return Vec::new();
    };
    let mut commits: Vec<TurnCommit> = out
        .stdout
        .split(|b| *b == 0)
        .filter(|record| !record.is_empty())
        .filter_map(|record| {
            let text = String::from_utf8_lossy(record).into_owned();
            let parts: Vec<&str> = text.trim_start_matches('\n').split('\x1f').collect();
            let [sha, subject, author, date] = parts[..] else {
                return None;
            };
            Some(TurnCommit {
                sha: sha.to_string(),
                subject: subject.to_string(),
                author: author.to_string(),
                date: date.to_string(),
            })
        })
        .collect();
    commits.reverse();
    commits
}

// --- a turn's start and end ----------------------------------------------------------------------

/// Where a checkout was when a turn started.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnStart {
    /// `HEAD`'s commit.
    pub sha: String,
    /// Nothing uncommitted (the runner's own files left out).
    pub clean: bool,
    /// The commit that holds what was uncommitted, at `refs/otterflo/turns/<run>/<turn>/start`,
    /// when it wasn't clean.
    pub commit: Option<String>,
}

impl TurnStart {
    /// What the turn's diff starts from.
    pub fn from(&self) -> &str {
        self.commit.as_deref().unwrap_or(&self.sha)
    }
}

/// A tree of the working tree as `git add -A` would stage it, without the runner's own files
/// (`$generated`), from a temporary index: used by `TURN_START` and `TURN_END`.
const WORKING_TREE: &str = r#"
working_tree() {
  idx=$(mktemp "${TMPDIR:-/tmp}/otterflo-index.XXXXXX") || return 1
  real=$(git rev-parse --git-path index)
  if [ -f "$real" ]; then cp "$real" "$idx"; else rm -f "$idx"; GIT_INDEX_FILE="$idx" git read-tree HEAD; fi
  GIT_INDEX_FILE="$idx" git add -A -- ":/" $ex 2>/dev/null
  GIT_INDEX_FILE="$idx" git write-tree
  rm -f "$idx"
}
"#;

/// At a turn's start: `clean <sha>` or `dirty <sha> <commit>`, the commit holding the working
/// tree, parent `HEAD`, kept at `$2`.
fn turn_start_script() -> String {
    format!(
        r#"set -u
dir="$1"; ref="$2"; generated="$3"
cd "$dir" 2>/dev/null || exit 3
[ -e .git ] || exit 3
export GIT_OPTIONAL_LOCKS=0
head=$(git rev-parse --verify -q HEAD) || exit 4
ex=""; for name in $generated; do ex="$ex :(top,exclude)$name"; done
{WORKING_TREE}
if [ -z "$(git status --porcelain --untracked-files=all -- ":/" $ex)" ]; then echo "clean $head"; exit 0; fi
tree=$(working_tree) || exit 5
commit=$(git -c user.name=Otterflo -c user.email=agents@otterflo.invalid commit-tree "$tree" -p "$head" -m "Where an Otterflo turn started") || exit 5
git update-ref "$ref" "$commit" || exit 5
echo "dirty $head $commit"
"#
    )
}

/// At a turn's end, after the end-of-turn commit: `head`, `clean`, the end (`HEAD`, or a tree of
/// the working tree when something stayed uncommitted), whether anything changed since `$2`, the
/// turn's commit count (`-` when `HEAD` isn't after the start: a rebase) and the merge base with
/// the base branch.
fn turn_end_script() -> String {
    format!(
        r#"set -u
dir="$1"; from="$2"; start="$3"; base="$4"; generated="$5"
cd "$dir" 2>/dev/null || exit 3
[ -e .git ] || exit 3
export GIT_OPTIONAL_LOCKS=0
head=$(git rev-parse --verify -q HEAD) || exit 4
ex=""; for name in $generated; do ex="$ex :(top,exclude)$name"; done
{WORKING_TREE}
if [ -z "$(git status --porcelain --untracked-files=all -- ":/" $ex)" ]; then
  clean=1; end="$head"; tree=$(git rev-parse "$head^{{tree}}")
else
  clean=0; tree=$(working_tree) || exit 5; end="$tree"
fi
echo "head $head"
echo "clean $clean"
echo "end $end"
echo "tree $tree"
echo "starttree $(git rev-parse "$from^{{tree}}")"
if git merge-base --is-ancestor "$start" "$head" 2>/dev/null; then
  echo "commits $(git rev-list --count "$start..$head")"
else
  echo "commits -"
fi
mb=$(git merge-base "refs/remotes/origin/$base" "$head" 2>/dev/null) && echo "mergebase $mb"
exit 0
"#
    )
}

/// What `turn_end_script` said.
#[derive(Debug, Default, PartialEq, Eq)]
struct TurnEnd {
    head: String,
    clean: bool,
    end: String,
    tree: String,
    start_tree: String,
    /// None: `HEAD` isn't after the start.
    commits: Option<u64>,
    merge_base: Option<String>,
}

fn parse_turn_end(out: &str) -> TurnEnd {
    let mut end = TurnEnd::default();
    for line in out.lines() {
        let Some((key, value)) = line.split_once(' ') else {
            continue;
        };
        let value = value.trim().to_string();
        match key {
            "head" => end.head = value,
            "clean" => end.clean = value == "1",
            "end" => end.end = value,
            "tree" => end.tree = value,
            "starttree" => end.start_tree = value,
            "commits" => end.commits = value.parse().ok(),
            "mergebase" => end.merge_base = Some(value),
            _ => {}
        }
    }
    end
}

/// Notes where a checkout is as a turn starts.
pub async fn turn_start(
    shell: &dyn Shell,
    dir: &str,
    run_id: &str,
    turn: u64,
    generated: &[String],
) -> Result<TurnStart, String> {
    let reference = format!("refs/otterflo/turns/{run_id}/{turn}/start");
    let out = shell
        .run(
            &turn_start_script(),
            &[dir.to_string(), reference, generated.join(" ")],
            None,
        )
        .await?;
    if out.code != 0 {
        return Err(format!(
            "the turn's start wasn't noted: {}",
            last_line(&out.stderr)
        ));
    }
    let text = out.text();
    let words: Vec<&str> = text.split_whitespace().collect();
    match words[..] {
        ["clean", sha] => Ok(TurnStart {
            sha: sha.into(),
            clean: true,
            commit: None,
        }),
        ["dirty", sha, commit] => Ok(TurnStart {
            sha: sha.into(),
            clean: false,
            commit: Some(commit.into()),
        }),
        _ => Err("the turn's start wasn't noted".into()),
    }
}

/// One checkout's facts for its report.
pub struct Captured {
    /// The TurnChangesReport.
    pub report: Value,
    /// What the checkout's end was (`HEAD` and its tree), so the same end isn't sent twice.
    pub end_key: String,
}

/// A turn's changes in one checkout (contracts/git-changes.md, "At the turn's end", steps 2 and
/// 3): None when it changed nothing (the same tree, and no commits).
pub async fn capture(
    shell: &dyn Shell,
    dir: &str,
    checkout: &Checkout,
    start: &TurnStart,
    generated: &[String],
) -> Result<Option<Captured>, String> {
    let out = shell
        .run(
            &turn_end_script(),
            &[
                dir.to_string(),
                start.from().to_string(),
                start.sha.clone(),
                checkout.base_branch.clone(),
                generated.join(" "),
            ],
            None,
        )
        .await?;
    if out.code != 0 {
        return Err(format!(
            "the turn's end wasn't read: {}",
            last_line(&out.stderr)
        ));
    }
    let end = parse_turn_end(&out.text());
    if end.head.is_empty() || end.end.is_empty() {
        return Err("the turn's end wasn't read".into());
    }
    let committed = end.head != start.sha;
    if end.tree == end.start_tree && !committed {
        return Ok(None);
    }
    let turn = diff_set(shell, dir, start.from(), &end.end, &DiffOptions::default()).await?;
    let (commit_list, commit_count) = match end.commits {
        Some(count) if count > 0 => (
            commits(shell, dir, &start.sha, &end.head, RULES.caps.commits).await,
            count,
        ),
        _ => (Vec::new(), 0),
    };
    let snapshot = match &end.merge_base {
        Some(merge_base) => {
            let whole = diff_set(shell, dir, merge_base, &end.end, &DiffOptions::default()).await?;
            json!({
                "mergeBase": merge_base,
                "files": whole.files,
                "moreFiles": whole.more_files,
                "additions": whole.additions,
                "deletions": whole.deletions,
            })
        }
        None => Value::Null,
    };
    let report = json!({
        "mountId": checkout.mount_id,
        "branch": checkout.branch,
        "baseBranch": checkout.base_branch,
        "startSha": start.sha,
        "endSha": end.head,
        "startClean": start.clean,
        "endClean": end.clean,
        "commits": commit_list,
        "commitCount": commit_count,
        "files": turn.files,
        "moreFiles": turn.more_files,
        "additions": turn.additions,
        "deletions": turn.deletions,
        "snapshot": snapshot,
    });
    Ok(Some(Captured {
        report,
        end_key: format!("{}:{}", end.head, end.tree),
    }))
}

// --- a run's turns ---------------------------------------------------------------------------------

/// A run whose checkouts' turns are captured: what its turns started from, and where.
struct RunTurns {
    api: Arc<dyn Api>,
    /// The turn going now.
    turn: u64,
    /// The person the run works for, for what its agent is told.
    person: String,
    repos: HashMap<String, crate::protocol::RepoTurns>,
    /// The run's sandbox and workdir, from its start (`begin`); the runner's own files.
    at: Option<(Arc<dyn Sandbox>, String, Vec<String>)>,
    /// By mount: where the turn going now started.
    starts: HashMap<String, TurnStart>,
    /// By mount: the turn and end last sent.
    sent: HashMap<String, (u64, String)>,
}

type Registered = Arc<tokio::sync::Mutex<RunTurns>>;

static RUNS: LazyLock<Mutex<HashMap<String, Registered>>> = LazyLock::new(Default::default);
/// What each run's agent is told about its checkouts before it starts.
static NOTES: LazyLock<Mutex<HashMap<String, Vec<String>>>> = LazyLock::new(Default::default);

fn registered(run_id: &str) -> Option<Registered> {
    RUNS.lock().unwrap().get(run_id).cloned()
}

/// A run's turns are captured from now on, when the API asked for any of its repos'
/// (`repos[].changes`) or has turns for it to drop. `first`: the claim's first turn.
pub fn register(
    run_id: &str,
    repos: &HashMap<String, crate::protocol::RepoTurns>,
    person: &str,
    api: Arc<dyn Api>,
    first: u64,
) {
    if repos.is_empty() {
        return;
    }
    RUNS.lock().unwrap().insert(
        run_id.to_string(),
        Arc::new(tokio::sync::Mutex::new(RunTurns {
            api,
            turn: first.max(1),
            person: person.to_string(),
            repos: repos.clone(),
            at: None,
            starts: HashMap::new(),
            sent: HashMap::new(),
        })),
    );
}

pub fn forget(run_id: &str) {
    RUNS.lock().unwrap().remove(run_id);
    NOTES.lock().unwrap().remove(run_id);
}

/// The checkouts whose turns the API keeps.
fn kept(state: &RunTurns, run_id: &str) -> Vec<Checkout> {
    crate::git_worktree::of_run(run_id)
        .into_iter()
        .filter(|checkout| {
            state
                .repos
                .get(&checkout.mount_id)
                .is_some_and(|repo| repo.changes)
        })
        .collect()
}

/// The checkouts are made and their dependencies restored: where each one is now is where the
/// claim's first turn starts.
pub async fn begin(sandbox: Arc<dyn Sandbox>, run_id: &str, workdir: &str, generated: Vec<String>) {
    let Some(run) = registered(run_id) else {
        return;
    };
    let mut state = run.lock().await;
    state.at = Some((sandbox, workdir.to_string(), generated));
    let turn = state.turn;
    note_starts(&mut state, run_id, turn).await;
}

async fn note_starts(state: &mut RunTurns, run_id: &str, turn: u64) {
    let Some((sandbox, workdir, generated)) = state.at.clone() else {
        return;
    };
    let shell = SandboxShell(sandbox.as_ref());
    state.starts.clear();
    for checkout in kept(state, run_id) {
        let dir = crate::git_worktree::checkout_dir(&workdir, &checkout);
        let own = own_files(&checkout, &generated);
        match turn_start(&shell, &dir, run_id, turn, &own).await {
            Ok(start) => {
                state.starts.insert(checkout.mount_id.clone(), start);
            }
            Err(message) => {
                tracing::warn!("Run {run_id}: {}'s turn {turn}: {message}", checkout.repo)
            }
        }
    }
}

/// The runner's own files at the workdir's top: only a checkout there has them.
fn own_files(checkout: &Checkout, generated: &[String]) -> Vec<String> {
    if checkout.relative.is_empty() {
        generated.to_vec()
    } else {
        Vec::new()
    }
}

/// A turn `turn-ended` answered with the next prompt starts now.
pub async fn turn_began(run_id: &str, turn: u64) {
    let Some(run) = registered(run_id) else {
        return;
    };
    let mut state = run.lock().await;
    state.turn = turn;
    note_starts(&mut state, run_id, turn).await;
}

/// A lead's or a helper's turn ended, before `turn-ended` asks what's next: its work is committed
/// in each kept checkout (locally: nothing is pushed until the run's end), and its changes are
/// sent.
pub async fn turn_ended(run_id: &str, turn: u64) {
    let Some(run) = registered(run_id) else {
        return;
    };
    let state = run.lock().await;
    let Some((sandbox, workdir, generated)) = state.at.clone() else {
        return;
    };
    let checkouts = kept(&state, run_id);
    drop(state);
    crate::git_worktree::commit_turn(sandbox.as_ref(), run_id, &workdir, &checkouts, &generated)
        .await;
    send(run_id, turn).await;
}

/// The run's end, after the end-of-turn commit and before the push: the last turn's changes.
pub async fn end_of_run(run_id: &str) {
    let Some(run) = registered(run_id) else {
        return;
    };
    let turn = run.lock().await.turn;
    send(run_id, turn).await;
}

/// Captures and sends the turn's changes in each kept checkout that changed.
async fn send(run_id: &str, turn: u64) {
    let Some(run) = registered(run_id) else {
        return;
    };
    let mut state = run.lock().await;
    let Some((sandbox, workdir, generated)) = state.at.clone() else {
        return;
    };
    let shell = SandboxShell(sandbox.as_ref());
    for checkout in kept(&state, run_id) {
        let Some(start) = state.starts.get(&checkout.mount_id).cloned() else {
            continue;
        };
        let dir = crate::git_worktree::checkout_dir(&workdir, &checkout);
        let own = own_files(&checkout, &generated);
        let captured = match capture(&shell, &dir, &checkout, &start, &own).await {
            Ok(Some(captured)) => captured,
            Ok(None) => continue,
            Err(message) => {
                tracing::warn!(
                    "Run {run_id}: turn {turn}'s changes in {} weren't read: {message}",
                    checkout.repo
                );
                continue;
            }
        };
        let last = (turn, captured.end_key.clone());
        if state.sent.get(&checkout.mount_id) == Some(&last) {
            continue;
        }
        match state
            .api
            .git_turn_changes(run_id, turn, &captured.report)
            .await
        {
            Ok(()) => {
                tracing::info!(
                    "Run {run_id}: sent turn {turn}'s changes in {} ({} files)",
                    checkout.repo,
                    captured.report["files"].as_array().map_or(0, Vec::len)
                );
                state.sent.insert(checkout.mount_id.clone(), last);
            }
            Err(error) => tracing::warn!(
                "Run {run_id}: turn {turn}'s changes in {} weren't recorded: {}",
                checkout.repo,
                error.message
            ),
        }
    }
}

// --- drops ---------------------------------------------------------------------------------------

/// Drops one turn from a checkout (contracts/git-changes.md, "Drop (not pushed)"). Says `moot`
/// (the checkout doesn't hold the turn), `done <sha>` or `conflict` then the files.
pub const DROP: &str = r#"set -u
dir="$1"; start="$2"; end="$3"; message="$4"; startref="$5"; generated="$6"
cd "$dir" 2>/dev/null || { echo moot; exit 0; }
[ -e .git ] || { echo moot; exit 0; }
git cat-file -e "$end^{commit}" 2>/dev/null || { echo moot; exit 0; }
git cat-file -e "$start^{commit}" 2>/dev/null || { echo moot; exit 0; }
git merge-base --is-ancestor "$end" HEAD 2>/dev/null || { echo moot; exit 0; }
from="$start"
git rev-parse -q --verify "$startref^{commit}" >/dev/null 2>&1 && from="$startref"
ex=""; for name in $generated; do ex="$ex :(top,exclude)$name"; done
head=$(git rev-parse HEAD)
dirty=$(git status --porcelain --untracked-files=no -- ":/" $ex)
if [ -n "$dirty" ]; then
  echo conflict
  git status --porcelain --untracked-files=no -z -- ":/" $ex | tr '\0' '\n' | cut -c4-
  exit 0
fi
if [ "$head" = "$(git rev-parse "$end^{commit}")" ]; then
  added=$(git diff --name-only -z --diff-filter=A "$from" "$end" | tr '\0' '\n')
  git reset -q --hard "$from" || exit 5
  if [ "$from" != "$start" ]; then git reset -q "$start" || exit 5; fi
  printf '%s\n' "$added" | while IFS= read -r name; do
    [ -n "$name" ] && [ -e "$name" ] && ! git ls-files --error-unmatch -- ":(literal)$name" >/dev/null 2>&1 && rm -f -- "$name"
  done
  echo "done $(git rev-parse HEAD)"
  exit 0
fi
if git diff --binary "$from" "$end" | git apply --3way --index -R >/dev/null 2>&1; then
  if git diff --cached --quiet; then echo "done $head"; exit 0; fi
  git commit -q -m "$message" || { git reset -q --hard "$head"; echo conflict; exit 0; }
  echo "done $(git rev-parse HEAD)"
  exit 0
fi
files=$(git diff --name-only --diff-filter=U)
[ -n "$files" ] || files=$(git diff --name-only "$from" "$end")
git reset -q --hard "$head"
echo conflict
printf '%s\n' "$files"
"#;

/// What a drop came to, as the API hears it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Dropped {
    Done(String),
    Conflict(Vec<String>),
    Moot,
    Failed(String),
}

fn parse_drop(out: &str) -> Dropped {
    let mut lines = out.lines();
    match lines.next().map(str::trim) {
        Some("moot") => Dropped::Moot,
        Some(line) if line.starts_with("done ") => Dropped::Done(line[5..].trim().to_string()),
        Some("conflict") => Dropped::Conflict(
            lines
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .take(50)
                .map(str::to_string)
                .collect(),
        ),
        _ => Dropped::Failed("The checkout couldn't be read.".into()),
    }
}

/// Drops one turn from a checkout.
pub async fn drop_turn(
    shell: &dyn Shell,
    dir: &str,
    drop: &crate::protocol::TurnDrop,
    generated: &[String],
) -> Dropped {
    let reference = format!("refs/otterflo/turns/{}/{}/start", drop.run_id, drop.turn);
    let message = format!("Undo: {}", drop.title.trim());
    let args = [
        dir.to_string(),
        drop.start_sha.clone(),
        drop.end_sha.clone(),
        message,
        reference,
        generated.join(" "),
    ];
    match shell.run(DROP, &args, None).await {
        Ok(out) if out.code == 0 => parse_drop(&out.text()),
        Ok(out) => Dropped::Failed(last_line(&out.stderr).to_string()),
        Err(message) => Dropped::Failed(message),
    }
}

/// The turns undone before they were pushed, dropped from the run's checkouts after they are made
/// and before anything else, oldest first; the API hears each result, and the agent is told.
pub async fn apply_drops(sandbox: &dyn Sandbox, run_id: &str, workdir: &str, generated: &[String]) {
    let Some(run) = registered(run_id) else {
        return;
    };
    let state = run.lock().await;
    let shell = SandboxShell(sandbox);
    let mut notes = Vec::new();
    for checkout in crate::git_worktree::of_run(run_id) {
        let Some(repo) = state.repos.get(&checkout.mount_id).cloned() else {
            continue;
        };
        let mut drops = repo.drops.clone();
        drops.sort_by_key(|drop| drop.turn);
        let dir = crate::git_worktree::checkout_dir(workdir, &checkout);
        let own = own_files(&checkout, generated);
        for drop in &drops {
            let dropped = drop_turn(&shell, &dir, drop, &own).await;
            let title = short_title(&drop.title);
            let body = match &dropped {
                Dropped::Done(sha) => {
                    notes.push(format!(
                        "{} undid your changes from \"{title}\" in {}: they're gone from your checkout.",
                        state.person, checkout.repo
                    ));
                    json!({ "state": "done", "sha": sha })
                }
                Dropped::Conflict(files) => {
                    notes.push(format!(
                        "{} undid your changes from \"{title}\" in {}, but they couldn't be undone: later changes touch the same lines in {}. Leave them unless asked.",
                        state.person,
                        checkout.repo,
                        files_text(files)
                    ));
                    json!({ "state": "conflict", "files": files })
                }
                Dropped::Moot => json!({ "state": "moot" }),
                Dropped::Failed(message) => json!({ "state": "failed", "message": message }),
            };
            tracing::info!(
                "Run {run_id}: undo {} in {}: {}",
                drop.undo_id,
                checkout.repo,
                body["state"].as_str().unwrap_or("")
            );
            if let Err(error) = state
                .api
                .git_undo_reported(run_id, &drop.undo_id, &body)
                .await
            {
                tracing::warn!(
                    "Run {run_id}: the API didn't hear undo {}: {}",
                    drop.undo_id,
                    error.message
                );
            }
        }
    }
    drop(state);
    add_notes(run_id, notes);
}

/// A turn's title as the agent is told it: its first words, at most 60 characters.
fn short_title(title: &str) -> String {
    let title = title.trim();
    if title.chars().count() <= 60 {
        return title.to_string();
    }
    let cut: String = title.chars().take(59).collect();
    format!("{}…", cut.trim_end())
}

fn files_text(files: &[String]) -> String {
    match files {
        [] => "its files".to_string(),
        [one] => one.clone(),
        [first, second] => format!("{first} and {second}"),
        [first, second, rest @ ..] => format!("{first}, {second} and {} more", rest.len()),
    }
}

/// Adds what the agent is told before it starts: turns dropped, branches that moved on GitHub.
pub fn add_notes(run_id: &str, notes: Vec<String>) {
    if notes.is_empty() {
        return;
    }
    NOTES
        .lock()
        .unwrap()
        .entry(run_id.to_string())
        .or_default()
        .extend(notes);
}

/// What the agent is told about its checkouts before it starts: the turns dropped from them and
/// branches that moved on GitHub since its last run. Taken once.
pub fn take_notes(run_id: &str) -> Vec<String> {
    NOTES.lock().unwrap().remove(run_id).unwrap_or_default()
}

/// The run's instruction with those notes after it.
pub fn instruction_with_notes(instruction: &str, run_id: &str) -> String {
    let notes = take_notes(run_id);
    if notes.is_empty() {
        return instruction.to_string();
    }
    format!("{}\n\n{}", instruction.trim_end(), notes.join("\n"))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::git_mirror::tests::{TempDir, sh};
    use std::path::Path;

    #[derive(Deserialize)]
    struct ClassifyCase {
        name: String,
        path: String,
        additions: u64,
        #[serde(rename = "addedChars", default)]
        added_chars: u64,
        expect: Expected,
    }

    #[derive(Deserialize)]
    struct Expected {
        generated: bool,
        omitted: Option<String>,
    }

    /// packages/diff/cases/classify.json: the same answers as `@otterflo/diff`'s `classify`.
    #[test]
    fn classifies_files_as_the_typescript_side_does() {
        let cases: Vec<ClassifyCase> =
            serde_json::from_str(include_str!("../../../packages/diff/cases/classify.json"))
                .unwrap();
        assert!(cases.len() > 10);
        for case in cases {
            let (generated, omitted) = classify(&case.path, case.additions, case.added_chars);
            assert_eq!(
                (generated, omitted.map(str::to_string)),
                (case.expect.generated, case.expect.omitted.clone()),
                "{}",
                case.name
            );
        }
        for lock in &RULES.lock_files {
            assert_eq!(classify(&format!("x/{lock}"), 1, 0).1, Some("lock"));
        }
    }

    #[test]
    fn matches_globs_as_git_attributes_do() {
        assert!(glob_matches("**/*.min.js", "app.min.js"));
        assert!(glob_matches("**/*.min.js", "a/b/app.min.js"));
        assert!(!glob_matches("**/*.min.js", "a/app.min.jsx"));
        assert!(glob_matches("**/__generated__/**", "__generated__/x.ts"));
        assert!(glob_matches(
            "**/__generated__/**",
            "src/__generated__/a/b.ts"
        ));
        assert!(!glob_matches(
            "**/__generated__/**",
            "src/__generated__x/b.ts"
        ));
        assert!(glob_matches("src/*.ts", "src/a.ts"));
        assert!(!glob_matches("src/*.ts", "src/a/b.ts"));
        assert!(glob_matches("a?c", "abc"));
        assert!(!glob_matches("a?c", "a/c"));
        assert_eq!(RULES.caps.total_patch_bytes, 1024 * 1024);
    }

    #[test]
    fn reads_raw_and_numstat_listings_in_git_order() {
        let raw = b":100644 100644 aaaa bbbb M\0src/a.ts\0:000000 100644 0000 cccc A\0new.txt\0:100644 100644 dddd eeee R087\0old.ts\0moved/new.ts\0:100644 000000 ffff 0000 D\0gone.txt\0";
        let entries = parse_raw(raw);
        assert_eq!(
            entries
                .iter()
                .map(|e| (e.status, e.path.as_str(), e.old_path.as_deref()))
                .collect::<Vec<_>>(),
            [
                ("modified", "src/a.ts", None),
                ("added", "new.txt", None),
                ("renamed", "moved/new.ts", Some("old.ts")),
                ("deleted", "gone.txt", None),
            ]
        );
        assert_eq!(entries[1].old_mode, None);
        assert_eq!(entries[1].old_sha, None);
        assert_eq!(entries[3].new_sha, None);
        let numstat =
            b"3\t1\tsrc/a.ts\0-\t-\tnew.txt\x001\t0\t\0old.ts\0moved/new.ts\x000\t2\tgone.txt\0";
        assert_eq!(
            parse_numstat(numstat),
            [(false, 3, 1), (true, 0, 0), (false, 1, 0), (false, 0, 2)]
        );
        assert_eq!(
            parse_attrs(b"a.ts\0linguist-generated\0set\0a.ts\0diff\0unspecified\0b.svg\0linguist-generated\0unspecified\0b.svg\0diff\0unset\0c.ts\0linguist-generated\0false\0c.ts\0diff\0set\0"),
            ["a.ts".to_string(), "b.svg".to_string()].into_iter().collect()
        );
    }

    fn entry(path: &str, additions: u64, deletions: u64) -> Entry {
        Entry {
            status: "modified",
            path: path.into(),
            old_path: None,
            old_mode: Some("100644".into()),
            new_mode: Some("100644".into()),
            old_sha: Some("a".repeat(40)),
            new_sha: Some("b".repeat(40)),
            binary: false,
            additions,
            deletions,
        }
    }

    fn split(bytes: u64, changed: u64, added_chars: u64) -> Split {
        Split {
            bytes,
            changed,
            added_chars,
        }
    }

    /// contracts/git-changes.md, "What is sent": binary, lock, generated (by name, by attribute,
    /// minified), too large (bytes or lines) and the total cap, smallest first.
    #[test]
    fn caps_what_it_sends() {
        let mut binary = entry("logo.png", 0, 0);
        binary.binary = true;
        let entries = vec![
            entry("src/big.ts", 10, 0),
            entry("src/small.ts", 2, 1),
            binary,
            entry("pnpm-lock.yaml", 40, 3),
            entry("dist/app.js.map", 1, 1),
            entry("src/schema.ts", 5, 0),
            entry("public/vendor.js", 2, 0),
            entry("src/huge.ts", 6000, 0),
            entry("src/wide.ts", 1, 0),
            entry("src/mid1.ts", 1, 0),
            entry("src/mid2.ts", 1, 0),
            entry("src/mid3.ts", 1, 0),
            entry("src/mid4.ts", 1, 0),
            entry("src/mid5.ts", 1, 0),
        ];
        let splits = vec![
            split(600 * 1024, 10, 100),
            split(300, 3, 20),
            split(80, 0, 0),
            split(4000, 43, 800),
            split(100, 2, 10),
            split(500, 5, 100),
            split(2400, 2, 2400),
            split(200 * 1024, 6000, 6000),
            split(300 * 1024, 1, 300 * 1024),
            split(240 * 1024, 1, 90),
            split(200 * 1024, 1, 90),
            split(210 * 1024, 1, 90),
            split(220 * 1024, 1, 90),
            split(230 * 1024, 1, 90),
        ];
        let attrs = ["src/schema.ts".to_string()].into_iter().collect();
        let plan = plan(&entries, &splits, &attrs, &DiffOptions::default());
        let omitted: Vec<(&str, Option<&str>, bool)> = plan
            .files
            .iter()
            .map(|(f, _)| (f.path.as_str(), f.omitted, f.generated))
            .collect();
        assert_eq!(
            omitted,
            [
                ("dist/app.js.map", Some("generated"), true),
                ("logo.png", Some("binary"), false),
                ("pnpm-lock.yaml", Some("lock"), true),
                ("public/vendor.js", Some("generated"), true),
                // Over 256 KiB.
                ("src/big.ts", Some("too_large"), false),
                // Over 5,000 changed lines.
                ("src/huge.ts", Some("too_large"), false),
                // Smallest first: 300 bytes, then 200, 210, 220 and 230 KiB fit under 1 MiB; the
                // next, 240 KiB, would pass it.
                ("src/mid1.ts", Some("total_cap"), false),
                ("src/mid2.ts", None, false),
                ("src/mid3.ts", None, false),
                ("src/mid4.ts", None, false),
                ("src/mid5.ts", None, false),
                ("src/schema.ts", Some("generated"), true),
                ("src/small.ts", None, false),
                // Minified: 300 KiB on one added line, and too large anyway.
                ("src/wide.ts", Some("generated"), true),
            ]
        );
        assert_eq!(plan.take, [2, 11, 12, 13, 14]);
        assert_eq!(plan.additions, 6066);
        assert_eq!(plan.deletions, 5);
    }

    #[test]
    fn keeps_the_first_thousand_files_by_path_and_counts_the_rest() {
        let entries: Vec<Entry> = (0..1003)
            .rev()
            .map(|n| entry(&format!("f/{n:05}.txt"), 2, 1))
            .collect();
        let splits = vec![split(10, 3, 4); 1003];
        let plan = plan(
            &entries,
            &splits,
            &Default::default(),
            &DiffOptions::default(),
        );
        assert_eq!(plan.files.len(), 1000);
        assert_eq!(plan.files[0].0.path, "f/00000.txt");
        assert_eq!(plan.files[999].0.path, "f/00999.txt");
        assert_eq!(
            plan.more,
            MoreFiles {
                count: 3,
                additions: 6,
                deletions: 3
            }
        );
        assert_eq!((plan.additions, plan.deletions), (2006, 1003));
        assert_eq!(plan.take.len(), 1000);
    }

    /// A shell on this machine for the scripts, as `HostShell`, with a fixed author.
    pub(crate) fn host() -> HostShell {
        HostShell {
            home: std::env::temp_dir(),
        }
    }

    async fn repo(dir: &Path) -> String {
        sh(dir, "git init -q --bare -b main origin.git && git clone -q origin.git app 2>/dev/null; cd app && git config user.name 'Claude Code for Alex Morgan' && git config user.email agents@otterflo.invalid && printf 'one\\ntwo\\nthree\\n' > a.txt && printf 'keep\\n' > b.txt && git add -A && git commit -qm First && git push -q origin main && git checkout -qb otterflo/chat-rate-limit").await;
        dir.join("app").display().to_string()
    }

    fn the_checkout() -> Checkout {
        Checkout {
            relative: "app".into(),
            branch: "otterflo/chat-rate-limit".into(),
            ..crate::git_worktree::tests::checkout("app")
        }
    }

    fn by_path<'a>(files: &'a Value, path: &str) -> &'a Value {
        files
            .as_array()
            .unwrap()
            .iter()
            .find(|file| file["path"] == path)
            .unwrap_or_else(|| panic!("no {path} in {files}"))
    }

    /// contracts/git-changes.md, "At the turn's end": a turn that commits and leaves edits
    /// uncommitted sends one diff from where it started, with its commits and the branch.
    #[tokio::test]
    async fn sends_one_diff_for_a_turns_commits_and_uncommitted_edits() {
        let tmp = TempDir::new("turn");
        let dir = repo(&tmp.0).await;
        let shell = host();
        let start = turn_start(&shell, &dir, "run-1", 1, &[]).await.unwrap();
        assert!(start.clean && start.commit.is_none());
        sh(Path::new(&dir), "printf 'one\\nTWO\\nthree\\n' > a.txt && git commit -qam 'Change two' && printf 'new\\n' > c.txt && printf '\\0\\1' > logo.bin && git rm -q b.txt").await;
        let captured = capture(&shell, &dir, &the_checkout(), &start, &[])
            .await
            .unwrap()
            .unwrap();
        let report = &captured.report;
        assert_eq!(report["startSha"], start.sha);
        assert_eq!(report["endClean"], false);
        assert_eq!(report["startClean"], true);
        assert_eq!(report["commitCount"], 1);
        assert_eq!(report["commits"][0]["subject"], "Change two");
        // The test's git sets the author (`sh`).
        assert_eq!(report["commits"][0]["author"], "Alex Morgan");
        assert_eq!(report["commits"][0]["sha"].as_str().unwrap().len(), 40);
        let files = &report["files"];
        assert_eq!(files.as_array().unwrap().len(), 4);
        let a = by_path(files, "a.txt");
        assert_eq!(a["status"], "modified");
        assert_eq!(
            (a["additions"].as_u64(), a["deletions"].as_u64()),
            (Some(1), Some(1))
        );
        assert!(
            a["patch"]
                .as_str()
                .unwrap()
                .starts_with("diff --git a/a.txt b/a.txt\n")
        );
        assert!(a["patch"].as_str().unwrap().contains("+TWO\n"));
        assert_eq!(a["oldSha"].as_str().unwrap().len(), 40);
        assert_eq!(by_path(files, "c.txt")["status"], "added");
        assert_eq!(by_path(files, "b.txt")["status"], "deleted");
        let logo = by_path(files, "logo.bin");
        assert_eq!(
            (logo["binary"].as_bool(), logo["omitted"].as_str()),
            (Some(true), Some("binary"))
        );
        assert!(logo["patch"].is_null());
        assert_eq!(
            (report["additions"].as_u64(), report["deletions"].as_u64()),
            (Some(2), Some(2))
        );
        // The branch snapshot: everything off main as it stands.
        assert_eq!(report["snapshot"]["mergeBase"], start.sha);
        assert_eq!(report["snapshot"]["files"].as_array().unwrap().len(), 4);
        // Nothing new since: nothing to send.
        sh(Path::new(&dir), "git add -A && git commit -qm More").await;
        let start = turn_start(&shell, &dir, "run-1", 2, &[]).await.unwrap();
        assert!(
            capture(&shell, &dir, &the_checkout(), &start, &[])
                .await
                .unwrap()
                .is_none()
        );
    }

    /// A turn that starts with uncommitted work (a stop that couldn't commit) keeps where it
    /// started as a commit at its own ref, and its diff is from there: what was uncommitted before
    /// isn't the turn's.
    #[tokio::test]
    async fn an_unclean_start_is_kept_at_its_ref_and_the_diff_starts_there() {
        let tmp = TempDir::new("unclean");
        let dir = repo(&tmp.0).await;
        let shell = host();
        sh(
            Path::new(&dir),
            "printf 'left over\\n' > left.txt && printf 'generated\\n' > AGENTS.md",
        )
        .await;
        let start = turn_start(&shell, &dir, "run-2", 3, &["AGENTS.md".into()])
            .await
            .unwrap();
        assert!(!start.clean);
        let kept = sh(
            Path::new(&dir),
            "git rev-parse refs/otterflo/turns/run-2/3/start",
        )
        .await;
        assert_eq!(start.commit.as_deref(), Some(kept.as_str()));
        assert_eq!(
            sh(
                Path::new(&dir),
                &format!("git show --name-only --format= {kept}")
            )
            .await,
            "left.txt"
        );
        sh(Path::new(&dir), "printf 'mine\\n' > mine.txt").await;
        let report = capture(&shell, &dir, &the_checkout(), &start, &["AGENTS.md".into()])
            .await
            .unwrap()
            .unwrap()
            .report;
        assert_eq!(report["startClean"], false);
        let paths: Vec<&str> = report["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["path"].as_str().unwrap())
            .collect();
        assert_eq!(paths, ["mine.txt"]);
    }

    /// A rebased turn: `HEAD` isn't after where it started, so no commits are listed, and the
    /// diff is still from the start to the end.
    #[tokio::test]
    async fn a_rebased_turn_lists_no_commits_and_its_diff_is_still_right() {
        let tmp = TempDir::new("rebased");
        let dir = repo(&tmp.0).await;
        let shell = host();
        sh(
            Path::new(&dir),
            "printf 'x\\n' > x.txt && git add -A && git commit -qm X",
        )
        .await;
        let start = turn_start(&shell, &dir, "run-3", 1, &[]).await.unwrap();
        sh(
            Path::new(&dir),
            "git reset -q --hard HEAD~1 && printf 'y\\n' > y.txt && git add -A && git commit -qm Y",
        )
        .await;
        let report = capture(&shell, &dir, &the_checkout(), &start, &[])
            .await
            .unwrap()
            .unwrap()
            .report;
        assert_eq!(report["commitCount"], 0);
        assert_eq!(report["commits"], json!([]));
        let paths: Vec<&str> = report["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["path"].as_str().unwrap())
            .collect();
        assert_eq!(paths, ["x.txt", "y.txt"]);
        assert_eq!(by_path(&report["files"], "x.txt")["status"], "deleted");
    }

    /// Lock files, files `.gitattributes` marks generated or not to diff, and globs come as
    /// counts only, through real git.
    #[tokio::test]
    async fn collapses_lock_generated_and_attribute_marked_files() {
        let tmp = TempDir::new("collapse");
        let dir = repo(&tmp.0).await;
        let shell = host();
        sh(Path::new(&dir), "printf 'api/schema.ts linguist-generated\\nassets/*.svg -diff\\n' > .gitattributes && git add -A && git commit -qm attrs").await;
        let start = turn_start(&shell, &dir, "run-4", 1, &[]).await.unwrap();
        sh(Path::new(&dir), "mkdir -p api assets dist && printf 'x\\n' > api/schema.ts && printf '<svg/>\\n' > assets/a.svg && printf 'lock\\n' > pnpm-lock.yaml && printf 'm\\n' > dist/app.min.js && printf 'ok\\n' > api/real.ts").await;
        let report = capture(&shell, &dir, &the_checkout(), &start, &[])
            .await
            .unwrap()
            .unwrap()
            .report;
        let files = &report["files"];
        for (path, omitted, additions) in [
            ("api/schema.ts", "generated", 1),
            // `-diff`: git itself shows it as binary, with no counts.
            ("assets/a.svg", "binary", 0),
            ("pnpm-lock.yaml", "lock", 1),
            ("dist/app.min.js", "generated", 1),
        ] {
            let file = by_path(files, path);
            assert_eq!(
                (
                    file["omitted"].as_str(),
                    file["generated"].as_bool(),
                    file["patch"].is_null()
                ),
                (Some(omitted), Some(true), true),
                "{path}"
            );
            assert_eq!(file["additions"], additions, "{path}");
        }
        assert!(by_path(files, "api/real.ts")["patch"].is_string());
    }

    /// A rename and a mode change alone, as git reads them.
    #[tokio::test]
    async fn reads_renames_and_mode_changes() {
        let tmp = TempDir::new("rename");
        let dir = repo(&tmp.0).await;
        let shell = host();
        let start = turn_start(&shell, &dir, "run-5", 1, &[]).await.unwrap();
        sh(
            Path::new(&dir),
            "git mv a.txt renamed.txt && chmod +x b.txt && git add -A && git commit -qm Move",
        )
        .await;
        let report = capture(&shell, &dir, &the_checkout(), &start, &[])
            .await
            .unwrap()
            .unwrap()
            .report;
        let renamed = by_path(&report["files"], "renamed.txt");
        assert_eq!(
            (renamed["status"].as_str(), renamed["oldPath"].as_str()),
            (Some("renamed"), Some("a.txt"))
        );
        let b = by_path(&report["files"], "b.txt");
        assert_eq!(b["mode"], json!({ "old": "100644", "new": "100755" }));
        assert_eq!(b["status"], "modified");
    }

    async fn turn_commit(dir: &str, file: &str, text: &str) -> String {
        sh(Path::new(dir), &format!("printf '{text}\\n' > {file} && git add -A && git commit -qm {file} && git rev-parse HEAD")).await
    }

    fn a_drop(start: &str, end: &str) -> crate::protocol::TurnDrop {
        crate::protocol::TurnDrop {
            undo_id: "u-1".into(),
            run_id: "run-6".into(),
            turn: 2,
            start_sha: start.into(),
            end_sha: end.into(),
            title: "Add a Retry-After header".into(),
        }
    }

    /// contracts/git-changes.md, "Drop (not pushed)": the last turn goes by a reset, files it
    /// added included; a turn with later commits on top is reversed in place and committed; later
    /// changes to the same lines make it a conflict and leave the checkout as it was; a checkout
    /// that never held the turn says `moot`.
    #[tokio::test]
    async fn drops_a_turn_by_reset_by_reverse_commit_as_a_conflict_or_moot() {
        let tmp = TempDir::new("drops");
        let dir = repo(&tmp.0).await;
        let shell = host();
        let start = sh(Path::new(&dir), "git rev-parse HEAD").await;
        let end = turn_commit(&dir, "added.txt", "turn").await;
        // The last turn: reset, and its new file is gone.
        let dropped = drop_turn(&shell, &dir, &a_drop(&start, &end), &[]).await;
        assert_eq!(dropped, Dropped::Done(start.clone()));
        assert!(!Path::new(&dir).join("added.txt").exists());
        // Later commits on top: reversed in place, as "Undo: <title>".
        let end = turn_commit(&dir, "added.txt", "turn").await;
        let later = turn_commit(&dir, "later.txt", "later").await;
        let Dropped::Done(sha) = drop_turn(&shell, &dir, &a_drop(&start, &end), &[]).await else {
            panic!("not done");
        };
        assert_ne!(sha, later);
        assert_eq!(
            sh(Path::new(&dir), "git log -1 --format=%s").await,
            "Undo: Add a Retry-After header"
        );
        assert!(!Path::new(&dir).join("added.txt").exists());
        assert!(Path::new(&dir).join("later.txt").exists());
        // Later changes to the same lines: a conflict, and nothing changes.
        let start = sh(Path::new(&dir), "git rev-parse HEAD").await;
        let end = turn_commit(&dir, "a.txt", "one\\nTURN\\nthree").await;
        let later = turn_commit(&dir, "a.txt", "one\\nLATER\\nthree").await;
        assert_eq!(
            drop_turn(&shell, &dir, &a_drop(&start, &end), &[]).await,
            Dropped::Conflict(vec!["a.txt".into()])
        );
        assert_eq!(sh(Path::new(&dir), "git rev-parse HEAD").await, later);
        assert_eq!(sh(Path::new(&dir), "git status --porcelain").await, "");
        // A checkout that never had the turn (a new sandbox, from GitHub): moot.
        assert_eq!(
            drop_turn(&shell, &dir, &a_drop(&start, &"f".repeat(40)), &[]).await,
            Dropped::Moot
        );
    }

    /// The API as far as turns go: each turn's report and each undo's result, in order, and
    /// whether GitHub had the branch's tip when a report came (`pushed_when`).
    #[derive(Default)]
    pub(crate) struct Heard {
        pub reports: Mutex<Vec<(String, u64, Value)>>,
        pub undos: Mutex<Vec<(String, String, Value)>>,
        /// A bare repo standing in for GitHub, and the branch: its tip when each report came.
        pub github: Mutex<Option<(std::path::PathBuf, String)>>,
        pub tips: Mutex<Vec<String>>,
    }

    #[async_trait]
    impl Api for Heard {
        async fn context(
            &self,
            _run_id: &str,
        ) -> Result<crate::protocol::RunContext, crate::api::ApiError> {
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
        async fn git_turn_changes(
            &self,
            run_id: &str,
            turn: u64,
            report: &Value,
        ) -> Result<(), crate::api::ApiError> {
            let github = self.github.lock().unwrap().clone();
            if let Some((bare, branch)) = github {
                let tip = std::process::Command::new("git")
                    .args([
                        "rev-parse",
                        "-q",
                        "--verify",
                        &format!("refs/heads/{branch}"),
                    ])
                    .current_dir(bare)
                    .output()
                    .unwrap();
                self.tips
                    .lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&tip.stdout).trim().to_string());
            }
            self.reports
                .lock()
                .unwrap()
                .push((run_id.into(), turn, report.clone()));
            Ok(())
        }
        async fn git_undo_reported(
            &self,
            run_id: &str,
            undo_id: &str,
            result: &Value,
        ) -> Result<(), crate::api::ApiError> {
            self.undos
                .lock()
                .unwrap()
                .push((run_id.into(), undo_id.into(), result.clone()));
            Ok(())
        }
    }

    /// A sandbox whose commands run on this machine, stdin included: the scripts' real git.
    pub(crate) fn host_sandbox(workdir: &str) -> Arc<crate::sandbox::testing::FakeSandbox> {
        let sandbox = crate::sandbox::testing::FakeSandbox::new(workdir);
        *sandbox.on_exec.lock().unwrap() = Some(Box::new(|command, options| {
            use std::io::Write;
            let mut child = std::process::Command::new(&command[0])
                .args(&command[1..])
                .current_dir(options.cwd.as_deref().unwrap_or("/"))
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let input = options.stdin.clone().unwrap_or_default();
            let mut pipe = child.stdin.take().unwrap();
            let writer = std::thread::spawn(move || {
                let _ = pipe.write_all(&input);
            });
            let out = child.wait_with_output().unwrap();
            writer.join().unwrap();
            Some(crate::sandbox::ExecResult {
                exit_code: out.status.code().unwrap_or(-1) as i64,
                stdout: out.stdout,
                stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
                truncated: false,
            })
        }));
        sandbox
    }

    /// A run with one checkout at `<workdir>/app`, pushing to a bare `origin.git` beside it,
    /// whose turns the API keeps.
    struct Run {
        _tmp: TempDir,
        root: std::path::PathBuf,
        workdir: String,
        dir: String,
        id: String,
        api: Arc<Heard>,
        sandbox: Arc<crate::sandbox::testing::FakeSandbox>,
    }

    impl Run {
        async fn new(label: &str, drops: Vec<crate::protocol::TurnDrop>) -> Run {
            let tmp = TempDir::new(label);
            let root = tmp.0.clone();
            let workdir = root.join("workspace");
            std::fs::create_dir_all(&workdir).unwrap();
            repo(&workdir).await;
            sh(&workdir, "mv origin.git ../origin.git && cd app && git remote set-url origin ../../origin.git && git fetch -q origin").await;
            let id = format!("run-{label}");
            let api = Arc::new(Heard::default());
            *api.github.lock().unwrap() =
                Some((root.join("origin.git"), the_checkout().branch.clone()));
            crate::git_worktree::register(&id, vec![the_checkout()]);
            let repos = HashMap::from([(
                the_checkout().mount_id.clone(),
                crate::protocol::RepoTurns {
                    changes: true,
                    drops,
                },
            )]);
            register(&id, &repos, "Alex Morgan", api.clone(), 1);
            let workdir = workdir.display().to_string();
            Run {
                dir: format!("{workdir}/app"),
                sandbox: host_sandbox(&workdir),
                _tmp: tmp,
                root,
                workdir,
                id,
                api,
            }
        }

        async fn begin(&self) {
            begin(self.sandbox.clone(), &self.id, &self.workdir, Vec::new()).await;
        }

        async fn edit(&self, script: &str) -> String {
            sh(
                Path::new(&self.dir),
                &format!("{script} && git rev-parse HEAD"),
            )
            .await
        }

        fn reports(&self) -> Vec<(u64, Value)> {
            self.api
                .reports
                .lock()
                .unwrap()
                .iter()
                .map(|(_, turn, report)| (*turn, report.clone()))
                .collect()
        }

        fn paths(report: &Value) -> Vec<String> {
            report["files"]
                .as_array()
                .unwrap()
                .iter()
                .map(|f| f["path"].as_str().unwrap().to_string())
                .collect()
        }
    }

    impl Drop for Run {
        fn drop(&mut self) {
            forget(&self.id);
            crate::git_worktree::forget(&self.id);
        }
    }

    /// contracts/git-changes.md, "At the turn's end": a lead's turn that `turn-ended` answers with
    /// the next prompt commits locally (nothing is pushed) and sends its changes; the next turn
    /// starts where it ended; the run's end commits, sends the last turn's changes before the
    /// push, then pushes.
    #[tokio::test]
    async fn each_turn_commits_and_sends_its_own_changes_before_the_push() {
        let run = Run::new("turns", Vec::new()).await;
        run.begin().await;
        run.edit("printf 'one\\nTWO\\nthree\\n' > a.txt").await;
        turn_ended(&run.id, 1).await;
        let first_end = sh(Path::new(&run.dir), "git rev-parse HEAD").await;
        assert_eq!(
            sh(Path::new(&run.dir), "git log -1 --format=%s").await,
            "DEV-12 Fix login"
        );
        assert_eq!(sh(Path::new(&run.dir), "git status --porcelain").await, "");
        // The same turn's end said twice sends once.
        turn_ended(&run.id, 1).await;
        turn_began(&run.id, 2).await;
        run.edit("printf 'new\\n' > c.txt").await;
        let pushed = crate::git_worktree::finish(
            run.sandbox.as_ref(),
            &run.id,
            &run.workdir,
            true,
            None,
            None,
        )
        .await;
        assert!(pushed.is_empty(), "{pushed:?}");
        let reports = run.reports();
        assert_eq!(reports.len(), 2, "{reports:?}");
        let (turn, first) = &reports[0];
        assert_eq!(*turn, 1);
        assert_eq!(Run::paths(first), ["a.txt"]);
        assert_eq!(first["endSha"], first_end);
        assert_eq!(first["commitCount"], 1);
        let (turn, second) = &reports[1];
        assert_eq!(*turn, 2);
        assert_eq!(second["startSha"], first_end);
        assert_eq!(Run::paths(second), ["c.txt"]);
        // The branch snapshot is the whole branch: both turns.
        let whole: Vec<&str> = second["snapshot"]["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["path"].as_str().unwrap())
            .collect();
        assert_eq!(whole, ["a.txt", "c.txt"]);
        // Neither report found the work on GitHub: each came before its push.
        assert_eq!(*run.api.tips.lock().unwrap(), ["", ""]);
        let github = sh(
            &run.root.join("origin.git"),
            &format!("git rev-parse refs/heads/{}", the_checkout().branch),
        )
        .await;
        assert_eq!(github, second["endSha"].as_str().unwrap());
    }

    /// A lead that parks commits its turn and sends its changes, and pushes nothing.
    #[tokio::test]
    async fn a_parked_leads_turn_commits_and_sends_without_a_push() {
        let run = Run::new("parked", Vec::new()).await;
        run.begin().await;
        run.edit("printf 'mine\\n' > mine.txt").await;
        turn_ended(&run.id, 1).await;
        let pushed = crate::git_worktree::finish(
            run.sandbox.as_ref(),
            &run.id,
            &run.workdir,
            false,
            None,
            None,
        )
        .await;
        assert!(pushed.is_empty());
        assert_eq!(run.reports().len(), 1);
        assert_eq!(sh(Path::new(&run.dir), "git status --porcelain").await, "");
        assert_eq!(
            sh(
                &run.root.join("origin.git"),
                "git for-each-ref --format='%(refname)' refs/heads"
            )
            .await,
            "refs/heads/main"
        );
    }

    /// A move's stop: its "WIP: moved from …" commit is the turn's end commit, and the turn's
    /// changes are sent before it is pushed.
    #[tokio::test]
    async fn a_moves_stop_sends_its_turn_after_the_wip_commit() {
        let run = Run::new("moved", Vec::new()).await;
        run.begin().await;
        run.edit("printf 'wip\\n' > wip.txt").await;
        let report = crate::git_worktree::save_moved(
            run.sandbox.as_ref(),
            &run.id,
            &run.workdir,
            "alex-server",
            None,
        )
        .await;
        assert_eq!(report.pushed.len(), 1, "{report:?}");
        let reports = run.reports();
        assert_eq!(reports.len(), 1);
        assert_eq!(
            reports[0].1["commits"][0]["subject"],
            "WIP: moved from alex-server"
        );
        assert_eq!(reports[0].1["endSha"], report.pushed[0].sha);
        assert_eq!(*run.api.tips.lock().unwrap(), [""]);
    }

    /// Drops at a run's start: the API hears each, oldest first, and the agent is told.
    #[tokio::test]
    async fn drops_turns_at_the_runs_start_and_tells_the_agent() {
        let tmp_label = "drop-start";
        let run = Run::new(tmp_label, Vec::new()).await;
        let start = sh(Path::new(&run.dir), "git rev-parse HEAD").await;
        let end = run
            .edit("printf 'turn\\n' > turn.txt && git add -A && git commit -qm Turn")
            .await;
        let drops = vec![
            crate::protocol::TurnDrop {
                undo_id: "u-2".into(),
                run_id: "run-earlier".into(),
                turn: 3,
                start_sha: start.clone(),
                end_sha: "e".repeat(40),
                title: "Something GitHub never had".into(),
            },
            crate::protocol::TurnDrop {
                undo_id: "u-1".into(),
                run_id: "run-earlier".into(),
                turn: 2,
                start_sha: start.clone(),
                end_sha: end.clone(),
                title: "Add a Retry-After header".into(),
            },
        ];
        let repos = HashMap::from([(
            the_checkout().mount_id.clone(),
            crate::protocol::RepoTurns {
                changes: true,
                drops,
            },
        )]);
        register(&run.id, &repos, "Alex Morgan", run.api.clone(), 1);
        apply_drops(run.sandbox.as_ref(), &run.id, &run.workdir, &[]).await;
        let undos: Vec<(String, Value)> = run
            .api
            .undos
            .lock()
            .unwrap()
            .iter()
            .map(|(_, id, body)| (id.clone(), body.clone()))
            .collect();
        assert_eq!(
            undos,
            [
                ("u-1".to_string(), json!({ "state": "done", "sha": start })),
                ("u-2".to_string(), json!({ "state": "moot" })),
            ]
        );
        assert!(!Path::new(&run.dir).join("turn.txt").exists());
        assert_eq!(
            take_notes(&run.id),
            [
                "Alex Morgan undid your changes from \"Add a Retry-After header\" in acme/app: they're gone from your checkout."
            ]
        );
        assert!(take_notes(&run.id).is_empty());
        assert_eq!(instruction_with_notes("Fix it.", "run-no-notes"), "Fix it.");
    }

    /// contracts/git-changes.md, "Kept checkouts catch up": a kept checkout fast-forwards to its
    /// branch on GitHub when it has nothing more and nothing uncommitted, and is told so;
    /// otherwise it stays, and is told to pull first.
    #[tokio::test]
    async fn kept_checkouts_catch_up_or_are_told_to_pull() {
        let run = Run::new("catch-up", Vec::new()).await;
        let branch = the_checkout().branch;
        sh(Path::new(&run.dir), &format!("git push -q origin HEAD:refs/heads/{branch} && git config branch.{branch}.remote origin")).await;
        // GitHub's branch moves by two commits (an undo, an update), from another clone.
        sh(&run.root, &format!("git clone -q -b {branch} origin.git other && cd other && printf 'x\\n' > x.txt && git add -A && git commit -qm X && printf 'y\\n' > y.txt && git add -A && git commit -qm Y && git push -q origin {branch}")).await;
        sh(
            Path::new(&run.dir),
            &format!("git fetch -q origin +refs/heads/{branch}:refs/remotes/origin/{branch}"),
        )
        .await;
        let notes =
            crate::git_worktree::catch_up(run.sandbox.as_ref(), &run.id, &run.workdir, &[]).await;
        assert_eq!(
            notes,
            [
                "acme/app's branch moved on GitHub since your last run (2 new commits); your checkout has them."
            ]
        );
        assert!(Path::new(&run.dir).join("y.txt").exists());
        // Again: nothing new, nothing said.
        assert!(
            crate::git_worktree::catch_up(run.sandbox.as_ref(), &run.id, &run.workdir, &[])
                .await
                .is_empty()
        );
        // Diverged: a local commit GitHub doesn't have, and GitHub moved too.
        sh(&run.root, &format!("cd other && printf 'z\\n' > z.txt && git add -A && git commit -qm Z && git push -q origin {branch}")).await;
        sh(Path::new(&run.dir), &format!("printf 'local\\n' > local.txt && git add -A && git commit -qm Local && git fetch -q origin +refs/heads/{branch}:refs/remotes/origin/{branch}")).await;
        let notes =
            crate::git_worktree::catch_up(run.sandbox.as_ref(), &run.id, &run.workdir, &[]).await;
        assert_eq!(
            notes,
            [
                "acme/app's branch moved on GitHub since your last run. Run `git pull --rebase` before you push."
            ]
        );
        assert!(!Path::new(&run.dir).join("z.txt").exists());
    }

    #[test]
    fn reads_a_drops_answer() {
        assert_eq!(parse_drop("moot\n"), Dropped::Moot);
        assert_eq!(parse_drop("done abc\n"), Dropped::Done("abc".into()));
        assert_eq!(
            parse_drop("conflict\na.ts\nb.ts\n"),
            Dropped::Conflict(vec!["a.ts".into(), "b.ts".into()])
        );
        assert!(matches!(parse_drop(""), Dropped::Failed(_)));
        assert_eq!(
            files_text(&["a".into(), "b".into(), "c".into(), "d".into()]),
            "a, b and 2 more"
        );
        assert_eq!(
            short_title("Add a Retry-After header"),
            "Add a Retry-After header"
        );
        assert_eq!(short_title(&"x".repeat(80)).chars().count(), 60);
    }
}
