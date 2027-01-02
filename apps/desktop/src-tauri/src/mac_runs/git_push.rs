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
//!
//! **Windows** ([`Dialect::Windows`], the app's there): an agent's command line may be Git Bash's,
//! PowerShell's or cmd's, and names folders as Windows does. A backslash is part of a path, never
//! an escape (`C:\Users\alex\acme`, `"C:\My Code\app"`); drive letters, `\\server\share`,
//! forward and mixed separators and Git Bash's `/c/Users/…` are read as one place; `cd /d`,
//! `chdir`, `pushd`, `Set-Location` (`-Path`, `-LiteralPath`), `sl` and `Push-Location` move the
//! folder; `git.exe`, `Git`, a full path to it and PowerShell's call operator (`& git …`) are git.
//! cmd's `%VAR%` and `^`, and PowerShell's `$` and backtick, make a command unclear (the shell
//! rule). A drive-relative folder (`C:app`, `\app`) is a place that can't be told.

use std::path::{Path, PathBuf};

/// How a command line is written: a Unix shell's (macOS, Linux), or what an agent on Windows writes
/// (Git Bash, PowerShell or cmd).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Posix,
    Windows,
}

impl Dialect {
    /// This computer's.
    pub fn native() -> Self {
        if cfg!(windows) { Dialect::Windows } else { Dialect::Posix }
    }

    /// Whether `word` runs git: `git`, or a path ending in it; on Windows also `git.exe`, in any
    /// letter case, after `\` too.
    fn is_git(self, word: &str) -> bool {
        match self {
            Dialect::Posix => word == "git" || word.ends_with("/git"),
            Dialect::Windows => {
                let word = word.to_ascii_lowercase();
                let word = word.strip_suffix(".exe").unwrap_or(&word);
                word == "git" || word.ends_with("/git") || word.ends_with("\\git")
            }
        }
    }

    /// The folder a segment moves to, when it is a change of folder: `cd <dir>` (and `pushd`);
    /// on Windows also `cd /d`, `chdir`, `Set-Location`, `sl` and `Push-Location`, with `-Path` or
    /// `-LiteralPath`. `Some(None)` for a change to a place that can't be read (`cd`, `cd -`).
    fn change_of_folder(self, words: &[String]) -> Option<Option<&str>> {
        let (program, rest) = words.split_first()?;
        let program = if self == Dialect::Windows { program.to_ascii_lowercase() } else { program.clone() };
        let moves = match self {
            Dialect::Posix => matches!(program.as_str(), "cd" | "pushd"),
            Dialect::Windows => matches!(program.as_str(), "cd" | "chdir" | "pushd" | "set-location" | "sl" | "push-location"),
        };
        if !moves {
            return None;
        }
        let mut rest = rest.iter().map(String::as_str).peekable();
        if self == Dialect::Windows {
            while let Some(flag) = rest.peek().map(|flag| flag.to_ascii_lowercase()) {
                if matches!(flag.as_str(), "/d" | "-path" | "-literalpath") {
                    rest.next();
                } else {
                    break;
                }
            }
        }
        let to = rest.next();
        if rest.next().is_some() {
            return Some(None);
        }
        // A variable (`$HOME`, `$env:TEMP`, `%USERPROFILE%`) is a place that can't be read.
        let variable = |to: &str| to.contains('$') || (self == Dialect::Windows && to.contains('%'));
        Some(to.filter(|to| *to != "-" && !to.starts_with('~') && !variable(to)))
    }
}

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
    /// Its folder is sure: every change of folder before it is joined with `&&`. After `cd x; git
    /// push` (PowerShell's usual form), a `cd` that fails leaves the push in the folder before: such
    /// a push is still read, to refuse what it pushes, but never let go without the shell rule.
    pub folder_sure: bool,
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
    parse_as(command, cwd, Dialect::native())
}

/// [`parse`], for a command line written in `dialect`.
pub fn parse_as(command: &str, cwd: Option<&Path>, dialect: Dialect) -> Option<PushCommand> {
    let (segments, loose) = split(command, dialect)?;
    let (last, before) = segments.split_last()?;
    let mut dir = cwd.map(Path::to_path_buf);
    for segment in before {
        match dialect.change_of_folder(segment) {
            Some(Some(to)) => dir = step(dir, to, dialect),
            _ => return None,
        }
    }
    let (program, args) = last.split_first()?;
    if !dialect.is_git(program) {
        return None;
    }
    // git's own options, before the command.
    let mut at = 0;
    loop {
        let arg = args.get(at)?;
        match arg.as_str() {
            "-C" => {
                dir = step(dir, args.get(at + 1)?, dialect);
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
    let mut push = PushCommand { dir, remote: None, refspecs: Vec::new(), beyond_branches: false, forces: false, folder_sure: !loose };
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

/// A folder after `cd <to>` (or `-C <to>`): absolute replaces it, relative joins it. On Windows,
/// read as Windows reads it, whatever computer this runs on: `C:\x` and `C:/x`, `\\server\x`,
/// Git Bash's `/c/x`; a folder relative to a drive (`C:x`, `\x`, or `/x` outside Git Bash's drive
/// form) can't be told. Its separators come out as `\`.
fn step(dir: Option<PathBuf>, to: &str, dialect: Dialect) -> Option<PathBuf> {
    if dialect == Dialect::Posix {
        let to = Path::new(to);
        return if to.starts_with("/") { Some(to.to_path_buf()) } else { dir.map(|dir| dir.join(to)) };
    }
    let to = to.replace('/', "\\");
    let bytes = to.as_bytes();
    let drive = |at: usize| bytes.get(at).is_some_and(u8::is_ascii_alphabetic);
    // Git Bash: `\c\…` (written `/c/…`) is drive C.
    if bytes.first() == Some(&b'\\') && drive(1) && matches!(bytes.get(2), None | Some(b'\\')) {
        let rest = to.get(2..).unwrap_or_default();
        return Some(PathBuf::from(format!("{}:\\{}", (bytes[1] as char).to_ascii_uppercase(), rest.trim_start_matches('\\'))));
    }
    if drive(0) && bytes.get(1) == Some(&b':') {
        return (bytes.get(2) == Some(&b'\\')).then(|| PathBuf::from(to.clone()));
    }
    if to.starts_with("\\\\") {
        return Some(PathBuf::from(to));
    }
    if to.starts_with('\\') {
        return None;
    }
    let dir = dir?.display().to_string();
    Some(PathBuf::from(format!("{}\\{}", dir.trim_end_matches(['\\', '/']), to)))
}

/// The command's words, in segments joined by `&&` (or `;`: then the second value is true). None
/// for anything else a shell would read otherwise: other operators, redirections, substitutions,
/// variables, globs, `~`, a quote left open. On Windows, PowerShell's call operator (`& git …`) at
/// the start of a segment is passed over.
fn split(command: &str, dialect: Dialect) -> Option<(Vec<Vec<String>>, bool)> {
    let windows = dialect == Dialect::Windows;
    let mut loose = false;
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
            '&' if windows && !in_word && segments.last().is_some_and(Vec::is_empty) && chars.peek() == Some(&' ') => {}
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
            ';' => {
                end_word(&mut segments, &mut word, &mut in_word);
                if segments.last().is_some_and(Vec::is_empty) {
                    return None;
                }
                loose = true;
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
                        // A path's own backslash, on Windows; cmd's variables and escapes are unclear.
                        '\\' if windows => word.push('\\'),
                        '%' | '^' if windows => return None,
                        '$' | '`' | '\\' => return None,
                        other => word.push(other),
                    }
                }
            }
            '\\' if windows => {
                in_word = true;
                word.push('\\');
            }
            '%' | '^' if windows => return None,
            '\\' => {
                let next = chars.next()?;
                if next == '\n' {
                    continue;
                }
                in_word = true;
                word.push(next);
            }
            '|' | '<' | '>' | '(' | ')' | '$' | '`' | '\n' | '\r' | '*' | '?' | '[' | '{' | '#' => return None,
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
    Some((segments, loose))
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

/// Whether a command line may push, wherever it runs and however it is written: a `git push` read
/// loosely, or `git` and `push` in its words (`sh -c "git push"`). It may say so of a command that
/// doesn't, never the other way round for one that names both.
pub fn may_push(command: &str) -> bool {
    let lower = command.to_ascii_lowercase();
    lower.contains("git") && lower.contains("push")
}

/// Every git command a command line runs, read loosely: its words split at `&&`, `||`, `;`, `|`,
/// `&`, redirections, parentheses and new lines, with quotes read; `cd <dir>` moves the folder of
/// the commands after it, and `-C <dir>` the folder of its own. Assignments before a command
/// (`NAME=value git …`) are passed over.
pub fn git_calls(command: &str, cwd: Option<&Path>) -> Vec<GitCall> {
    git_calls_as(command, cwd, Dialect::native())
}

/// [`git_calls`], for a command line written in `dialect`.
pub fn git_calls_as(command: &str, cwd: Option<&Path>, dialect: Dialect) -> Vec<GitCall> {
    let mut calls = Vec::new();
    let mut dir = cwd.map(Path::to_path_buf);
    for segment in loose_split(command, dialect) {
        let words: Vec<String> = segment.iter().skip_while(|word| word.contains('=') && !word.starts_with('-')).cloned().collect();
        if let Some(to) = dialect.change_of_folder(&words) {
            dir = to.and_then(|to| step(dir, to, dialect));
            continue;
        }
        let mut words = words.iter();
        let Some(program) = words.next() else { continue };
        if !dialect.is_git(program) {
            continue;
        }
        let mut here = dir.clone();
        let mut subcommand = None;
        while let Some(word) = words.next() {
            match word.as_str() {
                "-C" => here = words.next().and_then(|to| step(here, to, dialect)),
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
fn loose_split(command: &str, dialect: Dialect) -> Vec<Vec<String>> {
    let windows = dialect == Dialect::Windows;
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
                        '\\' if windows => word.push('\\'),
                        '\\' => word.extend(chars.next()),
                        other => word.push(other),
                    }
                }
            }
            '\\' if windows => {
                in_word = true;
                word.push('\\');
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

    // Each dialect is read the same on every computer: these run on macOS, Linux and Windows.
    use Dialect::{Posix, Windows};

    fn parse(command: &str, cwd: Option<&Path>) -> Option<PushCommand> {
        parse_as(command, cwd, Posix)
    }

    fn git_calls(command: &str, cwd: Option<&Path>) -> Vec<GitCall> {
        git_calls_as(command, cwd, Posix)
    }

    fn push(dir: Option<&str>, remote: Option<&str>, refspecs: &[&str], beyond: bool) -> Option<PushCommand> {
        Some(PushCommand {
            dir: dir.map(PathBuf::from),
            remote: remote.map(str::to_string),
            refspecs: refspecs.iter().map(|refspec| refspec.to_string()).collect(),
            beyond_branches: beyond,
            forces: false,
            folder_sure: true,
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

    #[test]
    fn a_command_that_names_git_and_push_may_push() {
        for command in ["git push", "cd app && GIT_TRACE=1 git -C x push origin HEAD", "sh -c \"git push\"", "echo y | git.exe Push"] {
            assert!(may_push(command), "{command}");
        }
        for command in ["git status", "git commit -m Work", "npm run build", "echo push"] {
            assert!(!may_push(command), "{command}");
        }
    }

    #[test]
    fn a_push_after_a_semicolon_is_read_but_its_folder_isnt_sure() {
        let read = parse("cd /w/web; git push origin b", None).unwrap();
        assert_eq!((read.dir.as_deref(), read.folder_sure), (Some(Path::new("/w/web")), false));
        assert!(parse("cd /w/web && git push origin b", None).unwrap().folder_sure);
        assert_eq!(parse("git push origin b;", None), None);
        assert_eq!(parse("pushd /w/web && git push origin b", None), push(Some("/w/web"), Some("origin"), &["b"], false));
    }

    fn win(command: &str, cwd: Option<&str>) -> Option<PushCommand> {
        parse_as(command, cwd.map(Path::new), Windows)
    }

    fn win_push(dir: &str, refspecs: &[&str], sure: bool) -> Option<PushCommand> {
        push(Some(dir), Some("origin"), refspecs, false).map(|push| PushCommand { folder_sure: sure, ..push })
    }

    #[test]
    fn reads_windows_folders_as_windows_does() {
        let wt = r"C:\Users\alex\acme\.otterflo\worktrees\chat-1\Engineering\app";
        // Backslashes are the path's own, in plain, double-quoted and single-quoted words.
        assert_eq!(win(&format!(r"cd {wt} && git push origin b"), None), win_push(wt, &["b"], true));
        assert_eq!(win(&format!(r#"cd "{wt}" && git push origin b"#), None), win_push(wt, &["b"], true));
        assert_eq!(win(&format!(r"git -C '{wt}' push origin b"), None), win_push(wt, &["b"], true));
        // Forward and mixed separators, and Git Bash's drive form, are the same place.
        assert_eq!(win("git -C C:/Users/alex/acme/app push origin b", None), win_push(r"C:\Users\alex\acme\app", &["b"], true));
        assert_eq!(win(r"git -C C:\Users/alex\acme/app push origin b", None), win_push(r"C:\Users\alex\acme\app", &["b"], true));
        assert_eq!(win("cd /c/Users/alex/acme/app && git push origin b", None), win_push(r"C:\Users\alex\acme\app", &["b"], true));
        assert_eq!(win(r"git -C \\server\share\app push origin b", None), win_push(r"\\server\share\app", &["b"], true));
        // Relative to the run's folder, and to a `cd` before.
        assert_eq!(win(r"git -C sub\dir push origin b", Some(r"C:\w\app")), win_push(r"C:\w\app\sub\dir", &["b"], true));
        assert_eq!(win(r"cd C:\w && git -C app push origin b", None), win_push(r"C:\w\app", &["b"], true));
        // A drive-relative folder can't be told.
        assert_eq!(win(r"git -C C:app push origin b", Some(r"C:\w")).unwrap().dir, None);
        assert_eq!(win(r"git -C \app push origin b", Some(r"C:\w")).unwrap().dir, None);
    }

    #[test]
    fn reads_powershell_and_cmd_forms_of_a_push() {
        let wt = r"C:\w\app";
        // cmd: `cd /d`, `chdir`, `pushd`.
        assert_eq!(win(r"cd /d C:\w\app && git push origin b", None), win_push(wt, &["b"], true));
        assert_eq!(win(r"chdir C:\w\app && git push origin b", None), win_push(wt, &["b"], true));
        assert_eq!(win(r"pushd C:\w\app && git push origin b", None), win_push(wt, &["b"], true));
        // PowerShell: `Set-Location` (any case, with -Path or -LiteralPath), `sl`, `Push-Location`,
        // `;` between (read, but the folder isn't sure), and the call operator.
        assert_eq!(win(r"Set-Location C:\w\app; git push origin b", None), win_push(wt, &["b"], false));
        assert_eq!(win(r"set-location -LiteralPath 'C:\w\app'; git push origin b", None), win_push(wt, &["b"], false));
        assert_eq!(win(r"sl -Path C:\w\app && git push origin b", None), win_push(wt, &["b"], true));
        assert_eq!(win(r"Push-Location C:\w\app && git push origin b", None), win_push(wt, &["b"], true));
        assert_eq!(win(r"& git -C C:\w\app push origin b", None), win_push(wt, &["b"], true));
        // git.exe, any letter case, by its full path.
        assert_eq!(win(r"git.exe -C C:\w\app push origin b", None), win_push(wt, &["b"], true));
        assert_eq!(win(r"GIT -C C:\w\app push origin b", None), win_push(wt, &["b"], true));
        assert_eq!(win(r#"& "C:\Program Files\Git\cmd\git.exe" -C C:\w\app push origin b"#, None), win_push(wt, &["b"], true));
        // Variables and escapes of cmd and PowerShell: unclear, the shell rule.
        for command in [
            r"cd %USERPROFILE%\app && git push origin b",
            r"git push origin ^main",
            r"cd $env:USERPROFILE\app; git push origin b",
            r#"git push origin "$branch""#,
            "git push origin `main",
            r"git -C C:\w\app push origin b | Out-Null",
            r"git -C C:\w\app push origin b; Remove-Item x",
        ] {
            assert_eq!(win(command, None), None, "{command}");
        }
    }

    #[test]
    fn reads_windows_git_commands_loosely() {
        let calls = |command: &str| git_calls_as(command, Some(Path::new(r"C:\w\app")), Windows);
        assert_eq!(calls(r"cd C:\w\web; git switch -c foo"), vec![call(Some(r"C:\w\web"), "switch", &["-c", "foo"])]);
        assert_eq!(calls(r#"Set-Location -Path "C:\w\web"; git.exe checkout -b foo"#), vec![call(Some(r"C:\w\web"), "checkout", &["-b", "foo"])]);
        assert_eq!(calls(r"cd /d C:\w\web & git branch foo"), vec![call(Some(r"C:\w\web"), "branch", &["foo"])]);
        assert_eq!(calls(r#"& "C:\Program Files\Git\cmd\git.exe" -C sub commit -m "x""#), vec![call(Some(r"C:\w\app\sub"), "commit", &["-m", "x"])]);
        assert_eq!(calls("git -C C:/w/web/sub log -1"), vec![call(Some(r"C:\w\web\sub"), "log", &["-1"])]);
        // A folder that can't be read leaves the commands after it nowhere.
        assert_eq!(calls(r"cd $env:TEMP; git switch x"), vec![call(None, "switch", &["x"])]);
        assert!(calls("npm test; Write-Output git commit").is_empty());
        assert!(calls(r"cd C:\w\web; git switch -c foo")[0].makes_branches());
        assert!(calls(r"git.exe push origin b")[0].commits());
    }
}
