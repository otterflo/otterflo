//! Whether a command an agent asks to run is a `git push`, read from its words
//! (contracts/github.md, "On a Mac": `git push …`, `git -C <dir> push …`), and what it pushes from
//! where. Conservative: only a plain `git push` (with `cd <dir> &&` before it, if any) is read; a
//! command with anything else in it (a pipe, a `;`, a variable, a quote left open, another command
//! chained, a global option that could send the push elsewhere) is not a push here, and follows
//! the rule `shell` as any other command does.
//!
//! `git_calls` reads a command loosely instead, for every git command in it: where each runs and
//! what it does, to tell when one would commit or push in a worktree that has no branch yet, or
//! make or switch branches there. It never allows anything.

use std::path::{Path, PathBuf};

/// A `git push` as its words say it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushCommand {
    /// Where it runs: the command's folder, with `cd` and `-C` applied. None when that can't be
    /// told (a relative folder with no folder to start from).
    pub dir: Option<PathBuf>,
    /// `origin`, another remote's name, or an address. None when it names none.
    pub remote: Option<String>,
    /// What it pushes, as written (`otterflo/DEV-12-fix`, `HEAD`, `+HEAD:refs/heads/x`).
    pub refspecs: Vec<String>,
    /// It pushes more than branches it names, or removes something: `--all`, `--branches`,
    /// `--mirror`, `--tags`, `--follow-tags`, `--delete`, `-d`, `--prune`.
    pub beyond_branches: bool,
    /// It may rewrite what it pushes to: `-f`, `--force`, `--force-with-lease`,
    /// `--force-if-includes`, or a refspec that starts with `+`. Whether it does depends on the
    /// branch on GitHub (`repos::RunRepos::judge`).
    pub forces: bool,
}

/// Options of `git push` that let it rewrite a branch.
const FORCE_OPTIONS: [&str; 4] = ["-f", "--force", "--force-with-lease", "--force-if-includes"];

/// Options of `git push` that change nothing about what it pushes.
const PLAIN_OPTIONS: [&str; 21] = [
    "-q",
    "--quiet",
    "-v",
    "--verbose",
    "--progress",
    "--no-progress",
    "--no-verify",
    "--verify",
    "-u",
    "--set-upstream",
    "-f",
    "--force",
    "--force-with-lease",
    "--no-force-with-lease",
    "--force-if-includes",
    "--no-force-if-includes",
    "--porcelain",
    "-n",
    "--dry-run",
    "--atomic",
    "--no-atomic",
];

/// Options of `git push` that push more than the branches named, or remove something.
const BEYOND_OPTIONS: [&str; 8] = ["--all", "--branches", "--mirror", "--tags", "--follow-tags", "--delete", "-d", "--prune"];

/// Reads `command`, run in `cwd` (when known), as a `git push`. None: it isn't one, or its words
/// don't say clearly enough.
pub fn parse(command: &str, cwd: Option<&Path>) -> Option<PushCommand> {
    let segments = split(command)?;
    let (last, before) = segments.split_last()?;
    let mut dir = cwd.map(Path::to_path_buf);
    for segment in before {
        match segment.as_slice() {
            [cd, to] if cd == "cd" => dir = step(dir, to),
            _ => return None,
        }
    }
    let (program, args) = last.split_first()?;
    if program != "git" && !program.ends_with("/git") {
        return None;
    }
    // git's own options, before the command.
    let mut at = 0;
    loop {
        let arg = args.get(at)?;
        match arg.as_str() {
            "-C" => {
                dir = step(dir, args.get(at + 1)?);
                at += 2;
            }
            "--no-pager" | "-P" => at += 1,
            "push" => {
                at += 1;
                break;
            }
            // `-c`, `--git-dir`, `--work-tree`, `--exec-path` and the rest can send it elsewhere.
            _ => return None,
        }
    }
    let mut push = PushCommand { dir, remote: None, refspecs: Vec::new(), beyond_branches: false, forces: false };
    let mut positional = Vec::new();
    let mut only_positional = false;
    let mut rest = args[at..].iter();
    while let Some(arg) = rest.next() {
        if only_positional || !arg.starts_with('-') || arg == "-" {
            positional.push(arg.clone());
            continue;
        }
        if arg == "--" {
            only_positional = true;
            continue;
        }
        let name = arg.split_once('=').map_or(arg.as_str(), |(name, _)| name);
        push.forces |= FORCE_OPTIONS.contains(&name);
        if BEYOND_OPTIONS.contains(&name) {
            push.beyond_branches = true;
        } else if name == "-o" || name == "--push-option" {
            if !arg.contains('=') {
                rest.next()?;
            }
        } else if PLAIN_OPTIONS.contains(&name) {
        } else if !arg.starts_with("--") && arg[1..].chars().all(|flag| "qvufnd".contains(flag)) {
            // Short flags together (`-fu`).
            push.beyond_branches |= arg.contains('d');
            push.forces |= arg.contains('f');
        } else {
            // `--repo`, `--recurse-submodules`, `--signed` and the rest: not read here.
            return None;
        }
    }
    let mut positional = positional.into_iter();
    push.remote = positional.next();
    push.refspecs = positional.collect();
    push.forces |= push.refspecs.iter().any(|refspec| refspec.starts_with('+'));
    Some(push)
}

/// A folder after `cd <to>` (or `-C <to>`): absolute replaces it, relative joins it.
fn step(dir: Option<PathBuf>, to: &str) -> Option<PathBuf> {
    let to = Path::new(to);
    if to.is_absolute() { Some(to.to_path_buf()) } else { dir.map(|dir| dir.join(to)) }
}

/// The command's words, in segments joined by `&&`. None for anything else a shell would read
/// otherwise: other operators, redirections, substitutions, variables, globs, `~`, a quote left
/// open.
fn split(command: &str) -> Option<Vec<Vec<String>>> {
    let mut segments: Vec<Vec<String>> = vec![Vec::new()];
    let mut word = String::new();
    let mut in_word = false;
    let mut chars = command.trim().chars().peekable();
    let end_word = |segments: &mut Vec<Vec<String>>, word: &mut String, in_word: &mut bool| {
        if *in_word {
            segments.last_mut().unwrap().push(std::mem::take(word));
            *in_word = false;
        }
    };
    while let Some(c) = chars.next() {
        match c {
            ' ' | '\t' => end_word(&mut segments, &mut word, &mut in_word),
            '&' => {
                if chars.next() != Some('&') {
                    return None;
                }
                end_word(&mut segments, &mut word, &mut in_word);
                if segments.last().is_some_and(Vec::is_empty) {
                    return None;
                }
                segments.push(Vec::new());
            }
            '\'' => {
                in_word = true;
                loop {
                    match chars.next()? {
                        '\'' => break,
                        other => word.push(other),
                    }
                }
            }
            '"' => {
                in_word = true;
                loop {
                    match chars.next()? {
                        '"' => break,
                        '$' | '`' | '\\' => return None,
                        other => word.push(other),
                    }
                }
            }
            '\\' => {
                let next = chars.next()?;
                if next == '\n' {
                    continue;
                }
                in_word = true;
                word.push(next);
            }
            ';' | '|' | '<' | '>' | '(' | ')' | '$' | '`' | '\n' | '\r' | '*' | '?' | '[' | '{' | '#' => return None,
            '~' if !in_word => return None,
            other => {
                in_word = true;
                word.push(other);
            }
        }
    }
    end_word(&mut segments, &mut word, &mut in_word);
    if segments.iter().any(Vec::is_empty) {
        return None;
    }
    // `NAME=value git push`: an environment that can change where it goes.
    if segments.iter().any(|segment| segment[0].contains('=')) {
        return None;
    }
    Some(segments)
}

/// A refspec's source and destination branch names, as git would read them against the branch
/// checked out (`current`). None when it removes a branch (`:x`) or names something that isn't a
/// branch by name.
pub fn branches_of(refspec: &str, current: Option<&str>) -> Option<(String, String)> {
    let refspec = refspec.strip_prefix('+').unwrap_or(refspec);
    let (source, destination) = match refspec.split_once(':') {
        Some((source, destination)) => (source, Some(destination)),
        None => (refspec, None),
    };
    if source.is_empty() {
        return None;
    }
    let name = |text: &str| -> Option<String> {
        let text = text.strip_prefix("refs/heads/").unwrap_or(text);
        if text == "HEAD" || text == "@" {
            return current.map(str::to_string);
        }
        if text.is_empty() || text.starts_with("refs/") || text.starts_with('-') {
            return None;
        }
        Some(text.to_string())
    };
    let source = name(source)?;
    let destination = match destination {
        Some(destination) if !destination.is_empty() => {
            let destination = destination.strip_prefix("refs/heads/").unwrap_or(destination);
            if destination.starts_with("refs/") || destination == "HEAD" {
                return None;
            }
            destination.to_string()
        }
        Some(_) => return None,
        None => source.clone(),
    };
    Some((source, destination))
}

/// `git branch` options that list, show, delete or set up branches: with one, it makes none.
const BRANCH_LOOKS: [&str; 19] = [
    "delete",
    "list",
    "all",
    "remotes",
    "show-current",
    "verbose",
    "contains",
    "no-contains",
    "merged",
    "no-merged",
    "points-at",
    "format",
    "sort",
    "column",
    "no-column",
    "set-upstream-to",
    "unset-upstream",
    "edit-description",
    "help",
];

/// One git command in a command line, read loosely.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitCall {
    /// Where it runs: the command's folder, with `cd` and `-C` applied. None when that can't be told.
    pub dir: Option<PathBuf>,
    /// `commit`, `switch`, `branch`…
    pub subcommand: String,
    /// The subcommand's words.
    pub args: Vec<String>,
}

impl GitCall {
    /// It would commit or push: `commit`, `push`, `merge`, `rebase`, `cherry-pick`, `am`, `revert`.
    pub fn commits(&self) -> bool {
        matches!(self.subcommand.as_str(), "commit" | "push" | "merge" | "rebase" | "cherry-pick" | "am" | "revert")
    }

    /// It makes or switches branches: any `git switch`, `git checkout -b|-B|--orphan`, and
    /// `git branch` with a new name (made, forced, renamed or copied). Listing, showing and
    /// deleting branches are not.
    pub fn makes_branches(&self) -> bool {
        let options = self.args.iter().take_while(|arg| *arg != "--");
        let is_short = |arg: &str| arg.starts_with('-') && !arg.starts_with("--");
        match self.subcommand.as_str() {
            "switch" => true,
            "checkout" => options.into_iter().any(|arg| arg == "--orphan" || arg.starts_with("--orphan=") || (is_short(arg) && arg.contains(['b', 'B']))),
            "branch" => {
                let mut named = false;
                for arg in options {
                    if let Some(long) = arg.strip_prefix("--") {
                        let name = long.split_once('=').map_or(long, |(name, _)| name);
                        if ["move", "copy", "force"].contains(&name) {
                            return true;
                        }
                        if BRANCH_LOOKS.contains(&name) {
                            return false;
                        }
                    } else if let Some(short) = arg.strip_prefix('-').filter(|short| !short.is_empty()) {
                        if short.contains(['d', 'D', 'l', 'a', 'r', 'v', 'u', 'h']) {
                            return false;
                        }
                        if short.contains(['m', 'M', 'c', 'C', 'f']) {
                            return true;
                        }
                    } else {
                        named = true;
                    }
                }
                named
            }
            _ => false,
        }
    }
}

/// Every git command a command line runs, read loosely: its words split at `&&`, `||`, `;`, `|`,
/// `&`, redirections, parentheses and new lines, with quotes read; `cd <dir>` moves the folder of
/// the commands after it, and `-C <dir>` the folder of its own. Assignments before a command
/// (`NAME=value git …`) are passed over.
pub fn git_calls(command: &str, cwd: Option<&Path>) -> Vec<GitCall> {
    let mut calls = Vec::new();
    let mut dir = cwd.map(Path::to_path_buf);
    for segment in loose_split(command) {
        let mut words = segment.iter().skip_while(|word| word.contains('=') && !word.starts_with('-'));
        let Some(program) = words.next() else { continue };
        if program == "cd" {
            dir = match words.next() {
                Some(to) if to != "-" && !to.starts_with('~') => step(dir, to),
                _ => None,
            };
            continue;
        }
        if program != "git" && !program.ends_with("/git") {
            continue;
        }
        let mut here = dir.clone();
        let mut subcommand = None;
        while let Some(word) = words.next() {
            match word.as_str() {
                "-C" => here = words.next().and_then(|to| step(here, to)),
                "-c" | "--git-dir" | "--work-tree" | "--namespace" | "--config-env" | "--exec-path" => {
                    words.next();
                }
                option if option.starts_with('-') => {}
                name => {
                    subcommand = Some(name.to_string());
                    break;
                }
            }
        }
        if let Some(subcommand) = subcommand {
            calls.push(GitCall { dir: here, subcommand, args: words.cloned().collect() });
        }
    }
    calls
}

/// A command line's words in segments, split at any shell operator. Quotes are read; nothing is
/// expanded.
fn loose_split(command: &str) -> Vec<Vec<String>> {
    let mut segments: Vec<Vec<String>> = vec![Vec::new()];
    let mut word = String::new();
    let mut in_word = false;
    let mut chars = command.chars();
    let end_word = |segments: &mut Vec<Vec<String>>, word: &mut String, in_word: &mut bool| {
        if *in_word {
            segments.last_mut().unwrap().push(std::mem::take(word));
            *in_word = false;
        }
    };
    while let Some(c) = chars.next() {
        match c {
            ' ' | '\t' => end_word(&mut segments, &mut word, &mut in_word),
            '&' | '|' | ';' | '<' | '>' | '(' | ')' | '\n' | '\r' => {
                end_word(&mut segments, &mut word, &mut in_word);
                if !segments.last().is_some_and(Vec::is_empty) {
                    segments.push(Vec::new());
                }
            }
            '\'' => {
                in_word = true;
                for next in chars.by_ref() {
                    if next == '\'' {
                        break;
                    }
                    word.push(next);
                }
            }
            '"' => {
                in_word = true;
                while let Some(next) = chars.next() {
                    match next {
                        '"' => break,
                        '\\' => word.extend(chars.next()),
                        other => word.push(other),
                    }
                }
            }
            '\\' => {
                if let Some(next) = chars.next().filter(|next| *next != '\n') {
                    in_word = true;
                    word.push(next);
                }
            }
            other => {
                in_word = true;
                word.push(other);
            }
        }
    }
    end_word(&mut segments, &mut word, &mut in_word);
    segments.retain(|segment| !segment.is_empty());
    segments
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push(dir: Option<&str>, remote: Option<&str>, refspecs: &[&str], beyond: bool) -> Option<PushCommand> {
        Some(PushCommand {
            dir: dir.map(PathBuf::from),
            remote: remote.map(str::to_string),
            refspecs: refspecs.iter().map(|refspec| refspec.to_string()).collect(),
            beyond_branches: beyond,
            forces: false,
        })
    }

    fn forced(push: Option<PushCommand>) -> Option<PushCommand> {
        push.map(|push| PushCommand { forces: true, ..push })
    }

    #[test]
    fn reads_plain_pushes_and_where_they_run() {
        let cwd = Some(Path::new("/w/app"));
        assert_eq!(parse("git push origin otterflo/DEV-12-fix", cwd), push(Some("/w/app"), Some("origin"), &["otterflo/DEV-12-fix"], false));
        assert_eq!(parse("git push -u origin HEAD", cwd), push(Some("/w/app"), Some("origin"), &["HEAD"], false));
        assert_eq!(parse("git -C /w/web push --force-with-lease origin HEAD:refs/heads/b", None), forced(push(Some("/w/web"), Some("origin"), &["HEAD:refs/heads/b"], false)));
        assert_eq!(parse("git -C sub push origin b", cwd), push(Some("/w/app/sub"), Some("origin"), &["b"], false));
        assert_eq!(parse("git -C sub push origin b", None), push(None, Some("origin"), &["b"], false));
        assert_eq!(parse("cd /w/web && git push origin b", None), push(Some("/w/web"), Some("origin"), &["b"], false));
        assert_eq!(parse("cd '/w/my web' && /usr/bin/git --no-pager push -q origin b", None), push(Some("/w/my web"), Some("origin"), &["b"], false));
        assert_eq!(parse("git push", cwd), push(Some("/w/app"), None, &[], false));
        assert_eq!(parse("git push -fu origin +b", cwd), forced(push(Some("/w/app"), Some("origin"), &["+b"], false)));
        assert_eq!(parse("git push -o ci.skip origin b", cwd), push(Some("/w/app"), Some("origin"), &["b"], false));
    }

    #[test]
    fn knows_a_push_that_may_rewrite_the_branch() {
        let cwd = Some(Path::new("/w/app"));
        for command in [
            "git push -f origin b",
            "git push --force origin b",
            "git push --force-with-lease origin b",
            "git push --force-with-lease=b:abc origin b",
            "git push --force-if-includes origin b",
            "git push -uf origin b",
            "git push origin +b",
            "git push origin +HEAD:refs/heads/b",
        ] {
            assert!(parse(command, cwd).unwrap().forces, "{command}");
        }
        for command in ["git push origin b", "git push -u origin HEAD", "git push --no-force-with-lease origin b"] {
            assert!(!parse(command, cwd).unwrap().forces, "{command}");
        }
    }

    #[test]
    fn knows_a_push_of_more_than_branches() {
        let cwd = Some(Path::new("/w/app"));
        for command in ["git push --tags", "git push --all origin", "git push origin --delete b", "git push -d origin b", "git push --mirror", "git push --follow-tags origin b"] {
            assert!(parse(command, cwd).unwrap().beyond_branches, "{command}");
        }
    }

    #[test]
    fn leaves_anything_unclear_to_the_shell_rule() {
        let cwd = Some(Path::new("/w/app"));
        for command in [
            "git status",
            "git commit -m x && git push origin b",
            "git push origin b; rm -rf /",
            "git push origin b | cat",
            "git push origin $BRANCH",
            "git push origin \"$(git branch --show-current)\"",
            "git -c remote.origin.url=x push origin b",
            "git --git-dir=/x push origin b",
            "GIT_DIR=/x git push origin b",
            "git push --repo=x b",
            "git push --recurse-submodules=on-demand origin b",
            "cd ~/x && git push origin b",
            "git push 'origin b",
            "git push origin b > /dev/null",
            "git push origin b &",
            "git push origin b\nrm x",
            "npm test",
            "",
        ] {
            assert_eq!(parse(command, cwd), None, "{command}");
        }
    }

    #[test]
    fn reads_refspecs_as_branch_names() {
        let current = Some("otterflo/DEV-12-fix");
        assert_eq!(branches_of("otterflo/DEV-12-fix", None), Some(("otterflo/DEV-12-fix".into(), "otterflo/DEV-12-fix".into())));
        assert_eq!(branches_of("HEAD", current), Some(("otterflo/DEV-12-fix".into(), "otterflo/DEV-12-fix".into())));
        assert_eq!(branches_of("+HEAD:refs/heads/main", current), Some(("otterflo/DEV-12-fix".into(), "main".into())));
        assert_eq!(branches_of("refs/heads/x:x", None), Some(("x".into(), "x".into())));
        assert_eq!(branches_of("HEAD", None), None, "detached");
        assert_eq!(branches_of(":x", current), None, "a delete");
        assert_eq!(branches_of("v1:refs/tags/v1", current), None);
        assert_eq!(branches_of("x:", current), None);
    }

    fn call(dir: Option<&str>, subcommand: &str, args: &[&str]) -> GitCall {
        GitCall { dir: dir.map(PathBuf::from), subcommand: subcommand.into(), args: args.iter().map(|arg| arg.to_string()).collect() }
    }

    #[test]
    fn reads_every_git_command_in_a_command_line_loosely() {
        let cwd = Some(Path::new("/w/app"));
        assert_eq!(
            git_calls("git add -A && git commit -m \"Fix the \\\"login\\\" page\" && git push origin b", cwd),
            vec![call(Some("/w/app"), "add", &["-A"]), call(Some("/w/app"), "commit", &["-m", "Fix the \"login\" page"]), call(Some("/w/app"), "push", &["origin", "b"])]
        );
        assert_eq!(
            git_calls("cd /w/web; npm test | tee out.txt; git -C sub --no-pager -c core.pager=cat log -1 > /dev/null 2>&1", None),
            vec![call(Some("/w/web/sub"), "log", &["-1"])]
        );
        assert_eq!(git_calls("GIT_EDITOR=true git rebase --continue", cwd), vec![call(Some("/w/app"), "rebase", &["--continue"])]);
        assert_eq!(git_calls("(cd ~/x && /usr/bin/git switch -c x)", cwd), vec![call(None, "switch", &["-c", "x"])]);
        assert_eq!(git_calls("git -C relative status", None), vec![call(None, "status", &[])]);
        assert!(git_calls("npm test && echo git commit", cwd).is_empty());
        assert!(git_calls("", cwd).is_empty());
    }

    #[test]
    fn knows_commands_that_commit_or_make_branches() {
        let read = |command: &str| git_calls(command, None).remove(0);
        for command in ["git commit -m x", "git push origin b", "git merge origin/main", "git rebase main", "git cherry-pick abc", "git am x.patch", "git revert HEAD"] {
            assert!(read(command).commits(), "{command}");
        }
        for command in ["git status", "git add -A", "git fetch", "git log", "git diff", "git stash"] {
            assert!(!read(command).commits(), "{command}");
        }
        for command in [
            "git switch -c foo",
            "git switch main",
            "git switch --detach",
            "git checkout -b foo",
            "git checkout -B foo origin/foo",
            "git checkout -qb foo",
            "git checkout --orphan foo",
            "git branch foo",
            "git branch foo origin/main",
            "git branch --track foo origin/foo",
            "git branch -f foo",
            "git branch -m new-name",
            "git branch --copy a b",
        ] {
            assert!(read(command).makes_branches(), "{command}");
        }
        for command in [
            "git branch",
            "git branch --show-current",
            "git branch -a",
            "git branch -vv",
            "git branch --list 'otterflo/*'",
            "git branch -d old",
            "git branch -D old",
            "git branch --merged main",
            "git branch -u origin/x",
            "git checkout -- README.md",
            "git checkout README.md",
            "git checkout -p",
            "git commit -m branch",
        ] {
            assert!(!read(command).makes_branches(), "{command}");
        }
    }
}
