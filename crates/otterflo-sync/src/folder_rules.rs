//! What never syncs in a workspace folder (`contracts/desktop.md`, "What never syncs in a
//! workspace folder"), on top of the "Never synced" list ([`crate::never_synced`]), which still
//! applies. Only the mirror uses these rules, and only when it is given them
//! ([`crate::Mirror::with_rules`]); the drive is unchanged. This is the only place they live.
//!
//! - Repo folders (GitHub repos mounted in the tree) and any git checkout: git owns them.
//! - Generated folders (`node_modules`, `.next`, …), build output beside its project file
//!   (`target` beside `Cargo.toml`), and virtual environments (a folder holding `pyvenv.cfg`).
//! - Whatever a `.gitignore` in a synced folder covers, as git reads it.
//! - Team folders left out on this Mac. One being left out (`leaving`) syncs until its changes
//!   here have uploaded; the mirror then leaves it out.
//!
//! Paths are storage paths (`/Development/web/src/app.ts`). Repo and left-out paths compare
//! without regard to case, as storage names do; generated names compare exactly, since tools
//! make them in lower case and a person's "Build" folder is theirs.

use std::collections::HashMap;
use std::sync::Mutex;

use ignore::Match;
use ignore::gitignore::{Gitignore, GitignoreBuilder};

/// Folders that tools generate, skipped wherever they are, by exact name.
pub const GENERATED_FOLDERS: &[&str] = &[
    "node_modules",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".turbo",
    ".parcel-cache",
    ".cache",
    "__pycache__",
    ".venv",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".tox",
    ".gradle",
    ".terraform",
    ".dart_tool",
    ".build",
    "DerivedData",
    ".expo",
    ".angular",
];

/// Version control's own folders.
pub const VERSION_CONTROL: &[&str] = &[".git", ".hg", ".svn"];

/// Build output folders, skipped only beside one of their project files, so a `dist` folder of
/// documents still syncs.
pub const BUILD_OUTPUTS: &[(&str, &[&str])] = &[
    ("target", &["Cargo.toml", "pom.xml"]),
    ("dist", &["package.json", "pyproject.toml", "setup.py"]),
    (
        "build",
        &[
            "package.json",
            "pyproject.toml",
            "setup.py",
            "build.gradle",
            "build.gradle.kts",
            "CMakeLists.txt",
        ],
    ),
    ("out", &["package.json"]),
    ("coverage", &["package.json"]),
];

/// The file that marks a Python virtual environment, whatever its folder is called.
pub const VIRTUALENV_MARKER: &str = "pyvenv.cfg";

/// The largest `.gitignore` read; a bigger one is ignored as if it weren't there.
const MAX_GITIGNORE_BYTES: usize = 1024 * 1024;

/// A workspace folder's own rules: what the app knows that the folder can't tell by itself.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FolderRules {
    /// The repo folders' paths (`/Development/web`), from the workspace's repo mounts.
    pub repos: Vec<String>,
    /// Team folders left out on this Mac (`/Support`).
    pub left_out: Vec<String>,
    /// Team folders being left out (`/Marketing`): they keep syncing until nothing in them here
    /// waits to upload, then the mirror moves them to `left_out` at the end of that pass
    /// ([`crate::MirrorReport::left_out`]), so leaving one out never strands a change.
    pub leaving: Vec<String>,
}

impl FolderRules {
    /// Leaves a team folder out: it goes on syncing until its changes here have uploaded
    /// (`leaving`), then stops. One already left out stays so.
    pub fn leave_out(&mut self, team: &str) {
        if same_folder_in(&self.left_out, team) || same_folder_in(&self.leaving, team) {
            return;
        }
        self.leaving.push(team.to_string());
    }

    /// Adds a team folder back ("Add", or Undo): it syncs again, whether it was left out or
    /// still being left out.
    pub fn add_back(&mut self, team: &str) {
        self.left_out.retain(|other| !same_folder(other, team));
        self.leaving.retain(|other| !same_folder(other, team));
    }

    /// A team folder being left out whose changes have all uploaded: it is left out now.
    /// Returns false when it wasn't being left out (it was added back meanwhile).
    pub fn finish_leaving(&mut self, team: &str) -> bool {
        if !same_folder_in(&self.leaving, team) {
            return false;
        }
        self.leaving.retain(|other| !same_folder(other, team));
        if !same_folder_in(&self.left_out, team) {
            self.left_out.push(team.to_string());
        }
        true
    }

    /// Whether a team folder is being left out.
    pub fn is_leaving(&self, team: &str) -> bool {
        same_folder_in(&self.leaving, team)
    }

    /// Whether a team folder is left out.
    pub fn is_left_out(&self, team: &str) -> bool {
        same_folder_in(&self.left_out, team)
    }
}

/// Folder paths compare without case and without a trailing `/`, as storage names do.
fn same_folder(a: &str, b: &str) -> bool {
    a.trim_end_matches('/')
        .eq_ignore_ascii_case(b.trim_end_matches('/'))
}

fn same_folder_in(list: &[String], folder: &str) -> bool {
    list.iter().any(|other| same_folder(other, folder))
}

/// Why a path never syncs in a workspace folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Skip {
    /// In a repo folder, or the repo folder itself.
    Repo,
    /// In a git checkout that isn't a repo folder, or version control's own folder.
    Checkout,
    /// A generated folder, or in one.
    Generated,
    /// Build output beside its project file, or in it.
    BuildOutput,
    /// A virtual environment, or in one.
    Virtualenv,
    /// A `.gitignore` covers it.
    GitIgnored,
    /// In a team folder left out on this Mac.
    LeftOut,
}

/// What the rules need to see of the folder (and of Otterflo, for what isn't here yet).
pub trait Look {
    /// Whether something is at `path` (a storage path), here or in Otterflo.
    fn exists(&self, path: &str) -> bool;
    /// The text of the `.gitignore` directly in the folder at `folder` (`/` for the root), if
    /// there is one here.
    fn gitignore(&self, folder: &str) -> Option<String>;
}

/// The rules for one pass: [`FolderRules`] and what [`Look`] sees, with the answers kept, so a
/// pass asks the disk once per folder. Make a new one for each pass. (The answers sit behind
/// mutexes so a pass can hold it across `.await`s on any thread.)
pub struct Checker<'a, L: Look> {
    rules: &'a FolderRules,
    look: L,
    ignores: Mutex<HashMap<String, Option<Gitignore>>>,
    folders: Mutex<HashMap<String, Option<Skip>>>,
}

impl<'a, L: Look> Checker<'a, L> {
    pub fn new(rules: &'a FolderRules, look: L) -> Self {
        Self {
            rules,
            look,
            ignores: Mutex::default(),
            folders: Mutex::default(),
        }
    }

    pub fn look(&self) -> &L {
        &self.look
    }

    /// Why `path` never syncs, or `None` when it syncs (as far as these rules go: the "Never
    /// synced" list is checked apart). `is_folder` says what `path` itself is.
    pub fn skip(&self, path: &str, is_folder: bool) -> Option<Skip> {
        let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
        if parts.is_empty() {
            return None;
        }
        let lower = format!("/{}", parts.join("/")).to_lowercase();
        if self.rules.repos.iter().any(|repo| inside(&lower, repo)) {
            return Some(Skip::Repo);
        }
        if self.rules.left_out.iter().any(|team| inside(&lower, team)) {
            return Some(Skip::LeftOut);
        }
        // Every folder above it, then the path itself when it is a folder.
        for depth in 1..parts.len() {
            if let Some(skip) = self.folder(&parts[..depth]) {
                return Some(skip);
            }
        }
        if is_folder {
            self.folder(&parts)
        } else {
            self.ignored(&parts, false).then_some(Skip::GitIgnored)
        }
    }

    /// Whether `path` is a folder that never syncs because of what it is (not where it is).
    fn folder(&self, parts: &[&str]) -> Option<Skip> {
        let path = format!("/{}", parts.join("/"));
        if let Some(known) = lock(&self.folders).get(&path) {
            return *known;
        }
        let verdict = self.judge_folder(parts, &path);
        lock(&self.folders).insert(path, verdict);
        verdict
    }

    fn judge_folder(&self, parts: &[&str], path: &str) -> Option<Skip> {
        let name = *parts.last()?;
        if VERSION_CONTROL.contains(&name) {
            return Some(Skip::Checkout);
        }
        if GENERATED_FOLDERS.contains(&name) {
            return Some(Skip::Generated);
        }
        let parent = parent_of(path);
        if let Some((_, projects)) = BUILD_OUTPUTS.iter().find(|(output, _)| *output == name)
            && projects
                .iter()
                .any(|project| self.look.exists(&join(parent, project)))
        {
            return Some(Skip::BuildOutput);
        }
        // A team folder can be a checkout too: then it doesn't sync here at all.
        if self.look.exists(&join(path, ".git")) {
            return Some(Skip::Checkout);
        }
        if self.look.exists(&join(path, VIRTUALENV_MARKER)) {
            return Some(Skip::Virtualenv);
        }
        self.ignored(parts, true).then_some(Skip::GitIgnored)
    }

    /// Whether the `.gitignore` files above `parts` cover it: the deepest file that says
    /// anything about it decides. (Folders above it were checked already: nothing comes back
    /// from inside an ignored folder, as in git.)
    fn ignored(&self, parts: &[&str], is_folder: bool) -> bool {
        for depth in (0..parts.len()).rev() {
            let folder = format!("/{}", parts[..depth].join("/"));
            let Some(ignore) = self.gitignore(&folder) else {
                continue;
            };
            let relative = parts[depth..].join("/");
            match ignore.matched(&relative, is_folder) {
                Match::Ignore(_) => return true,
                Match::Whitelist(_) => return false,
                Match::None => {}
            }
        }
        false
    }

    fn gitignore(&self, folder: &str) -> Option<Gitignore> {
        if let Some(known) = lock(&self.ignores).get(folder) {
            return known.clone();
        }
        let parsed = self
            .look
            .gitignore(folder)
            .filter(|text| text.len() <= MAX_GITIGNORE_BYTES)
            .and_then(|text| parse_gitignore(&text));
        lock(&self.ignores).insert(folder.to_string(), parsed.clone());
        parsed
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Whether `path` never syncs by its name and place alone, without looking at the disk: in a repo
/// folder, a team folder left out, a generated or version control folder, or the app's own files
/// at the top (`CLAUDE.md`, `AGENTS.md`, `.otterflo`). A running folder's watcher uses it to
/// skip passes for changes no pass would sync (a build in a repo, `npm install`).
pub fn skipped_by_name(rules: &FolderRules, path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    let Some(first) = parts.first() else {
        return false;
    };
    let lower = format!("/{}", parts.join("/")).to_lowercase();
    rules
        .repos
        .iter()
        .chain(&rules.left_out)
        .any(|folder| inside(&lower, folder))
        || parts
            .iter()
            .any(|part| GENERATED_FOLDERS.contains(part) || VERSION_CONTROL.contains(part))
        || first.eq_ignore_ascii_case(".otterflo")
        || (parts.len() == 1
            && (first.eq_ignore_ascii_case("CLAUDE.md") || first.eq_ignore_ascii_case("AGENTS.md")))
}

/// A `.gitignore`'s patterns, case-insensitive as git is on a Mac (`core.ignorecase`). Lines
/// git would reject are skipped; a file with no patterns is none.
fn parse_gitignore(text: &str) -> Option<Gitignore> {
    let mut builder = GitignoreBuilder::new("/");
    builder.case_insensitive(true).ok()?;
    for line in text.lines() {
        let _ = builder.add_line(None, line);
    }
    let ignore = builder.build().ok()?;
    (!ignore.is_empty()).then_some(ignore)
}

/// Whether the lower-case `path` is `folder` or inside it.
fn inside(path: &str, folder: &str) -> bool {
    let folder = folder.trim_end_matches('/').to_lowercase();
    if folder.is_empty() {
        return false;
    }
    path == folder
        || path
            .strip_prefix(folder.as_str())
            .is_some_and(|rest| rest.starts_with('/'))
}

fn parent_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(0) | None => "/",
        Some(at) => &path[..at],
    }
}

fn join(folder: &str, name: &str) -> String {
    if folder == "/" || folder.is_empty() {
        format!("/{name}")
    } else {
        format!("{folder}/{name}")
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};

    use super::*;

    /// A folder made of paths: files and `.gitignore` texts.
    #[derive(Default)]
    struct Tree {
        paths: HashSet<String>,
        gitignores: HashMap<String, String>,
    }

    impl Tree {
        fn with(paths: &[&str]) -> Self {
            Self {
                paths: paths.iter().map(|path| path.to_lowercase()).collect(),
                gitignores: HashMap::new(),
            }
        }
        fn ignore(mut self, folder: &str, text: &str) -> Self {
            self.gitignores.insert(folder.to_string(), text.to_string());
            self
        }
    }

    impl Look for Tree {
        fn exists(&self, path: &str) -> bool {
            self.paths.contains(&path.to_lowercase())
        }
        fn gitignore(&self, folder: &str) -> Option<String> {
            self.gitignores.get(folder).cloned()
        }
    }

    fn rules() -> FolderRules {
        FolderRules {
            repos: vec!["/Development/web".into(), "/Development/Mobile".into()],
            left_out: vec!["/Support".into()],
            leaving: vec!["/Marketing".into()],
        }
    }

    #[test]
    fn repo_folders_and_everything_in_them_never_sync() {
        let rules = rules();
        let check = Checker::new(&rules, Tree::default());
        assert_eq!(check.skip("/Development/web", true), Some(Skip::Repo));
        assert_eq!(
            check.skip("/Development/web/src/app.ts", false),
            Some(Skip::Repo)
        );
        assert_eq!(
            check.skip("/development/WEB/README.md", false),
            Some(Skip::Repo)
        );
        assert_eq!(check.skip("/Development/mobile/a", false), Some(Skip::Repo));
        // Beside a repo, and a name that only starts like one, sync.
        assert_eq!(check.skip("/Development/website/index.md", false), None);
        assert_eq!(check.skip("/Development/Tasks/DEV-1.md", false), None);
        assert_eq!(check.skip("/Development", true), None);
    }

    #[test]
    fn left_out_team_folders_never_sync() {
        let rules = rules();
        let check = Checker::new(&rules, Tree::default());
        assert_eq!(check.skip("/Support", true), Some(Skip::LeftOut));
        assert_eq!(
            check.skip("/support/tickets/1.md", false),
            Some(Skip::LeftOut)
        );
        assert_eq!(check.skip("/Supporters/a.md", false), None);
    }

    #[test]
    fn a_team_folder_being_left_out_syncs_until_it_is_left_out() {
        let mut rules = rules();
        {
            let check = Checker::new(&rules, Tree::default());
            assert_eq!(check.skip("/Marketing/plan.md", false), None);
            assert!(!skipped_by_name(&rules, "/Marketing/plan.md"));
        }
        assert!(rules.is_leaving("/marketing/"));
        assert!(rules.finish_leaving("/MARKETING"));
        assert!(rules.leaving.is_empty());
        assert!(rules.is_left_out("/Marketing"));
        assert!(!rules.finish_leaving("/Marketing"), "only once");
        let check = Checker::new(&rules, Tree::default());
        assert_eq!(check.skip("/Marketing/plan.md", false), Some(Skip::LeftOut));
    }

    #[test]
    fn leaving_out_and_adding_back() {
        let mut rules = FolderRules::default();
        rules.leave_out("/General");
        rules.leave_out("/general");
        assert_eq!(rules.leaving, ["/General"], "once, whatever the case");
        // Added back before its changes uploaded: it never leaves.
        rules.add_back("/GENERAL");
        assert!(rules.leaving.is_empty());
        assert!(!rules.finish_leaving("/General"));
        assert!(rules.left_out.is_empty());
        // One left out already stays so; Add brings it back.
        rules.left_out.push("/Support".into());
        rules.leave_out("/Support");
        assert!(rules.leaving.is_empty());
        rules.add_back("/Support/");
        assert!(rules.left_out.is_empty());
    }

    #[test]
    fn generated_folders_never_sync_by_exact_name() {
        let rules = FolderRules::default();
        let check = Checker::new(&rules, Tree::default());
        for path in [
            "/Development/site/node_modules/react/index.js",
            "/Development/site/.next/cache/x",
            "/Development/tool/__pycache__/a.pyc",
            "/Development/tool/.venv/bin/python",
            "/Marketing/.cache/thumbs/1.png",
            "/Development/ios/DerivedData/Build/x",
        ] {
            assert!(
                check.skip(path, false).is_some(),
                "{path} should never sync"
            );
        }
        assert_eq!(
            check.skip("/Development/site/node_modules", true),
            Some(Skip::Generated)
        );
        // Only folders, and only these exact names.
        assert_eq!(check.skip("/Development/site/node_modules.md", false), None);
        assert_eq!(check.skip("/Marketing/Node_Modules/notes.md", false), None);
        assert_eq!(check.skip("/Marketing/next/plan.md", false), None);
    }

    #[test]
    fn version_control_folders_and_checkouts_never_sync() {
        let rules = FolderRules::default();
        let tree = Tree::with(&["/Development/scripts/.git", "/Marketing/site/.git"]);
        let check = Checker::new(&rules, tree);
        assert_eq!(
            check.skip("/Development/scripts", true),
            Some(Skip::Checkout)
        );
        assert_eq!(
            check.skip("/Development/scripts/deploy.sh", false),
            Some(Skip::Checkout)
        );
        assert_eq!(
            check.skip("/Development/scripts/.git/HEAD", false),
            Some(Skip::Checkout)
        );
        assert_eq!(
            check.skip("/Marketing/notes/.hg/store", false),
            Some(Skip::Checkout)
        );
        assert_eq!(check.skip("/Development/other/a.md", false), None);
        // A whole team folder that is a checkout.
        let tree = Tree::with(&["/Marketing/.git"]);
        let check = Checker::new(&rules, tree);
        assert_eq!(
            check.skip("/Marketing/plan.md", false),
            Some(Skip::Checkout)
        );
    }

    #[test]
    fn build_output_needs_its_project_file_beside_it() {
        let rules = FolderRules::default();
        let tree = Tree::with(&[
            "/Development/engine/Cargo.toml",
            "/Development/site/package.json",
            "/Development/py/pyproject.toml",
        ]);
        let check = Checker::new(&rules, tree);
        assert_eq!(
            check.skip("/Development/engine/target/debug/x", false),
            Some(Skip::BuildOutput)
        );
        assert_eq!(
            check.skip("/Development/site/dist/index.html", false),
            Some(Skip::BuildOutput)
        );
        assert_eq!(
            check.skip("/Development/site/build", true),
            Some(Skip::BuildOutput)
        );
        assert_eq!(
            check.skip("/Development/site/coverage/lcov.info", false),
            Some(Skip::BuildOutput)
        );
        assert_eq!(
            check.skip("/Development/py/dist/py-1.0.tar.gz", false),
            Some(Skip::BuildOutput)
        );
        // No project file beside it: a folder of documents.
        assert_eq!(check.skip("/Marketing/dist/flyer.pdf", false), None);
        assert_eq!(check.skip("/Marketing/target/accounts.md", false), None);
        assert_eq!(
            check.skip("/Development/py/target/x", false),
            None,
            "target needs Cargo.toml"
        );
    }

    #[test]
    fn virtualenvs_are_found_by_their_marker() {
        let rules = FolderRules::default();
        let tree = Tree::with(&["/Development/tool/env/pyvenv.cfg"]);
        let check = Checker::new(&rules, tree);
        assert_eq!(
            check.skip("/Development/tool/env/lib/site.py", false),
            Some(Skip::Virtualenv)
        );
        assert_eq!(check.skip("/Development/tool/main.py", false), None);
    }

    #[test]
    fn gitignore_covers_what_git_would() {
        let rules = FolderRules::default();
        let tree = Tree::default()
            .ignore(
                "/Development/site",
                "# build\n*.log\n/local/\nsecrets.json\ntmp/\n!keep.log\ndocs/**/draft-*\n",
            )
            .ignore("/Development", "*.bak\n");
        let check = Checker::new(&rules, tree);
        let ignored = |path: &str, folder: bool| check.skip(path, folder) == Some(Skip::GitIgnored);
        assert!(ignored("/Development/site/server.log", false));
        assert!(
            ignored("/Development/site/sub/deep/app.LOG", false),
            "case-insensitive, any depth"
        );
        assert!(!ignored("/Development/site/keep.log", false), "re-included");
        assert!(ignored("/Development/site/local", true));
        assert!(ignored("/Development/site/local/a.md", false));
        assert!(
            !ignored("/Development/site/sub/local/a.md", false),
            "anchored to its folder"
        );
        assert!(ignored("/Development/site/config/secrets.json", false));
        assert!(
            ignored("/Development/site/a/tmp/x.md", false),
            "folder pattern at any depth"
        );
        assert!(
            !ignored("/Development/site/tmp", false),
            "a file named like a folder pattern"
        );
        assert!(ignored("/Development/site/docs/a/b/draft-1.md", false));
        assert!(!ignored("/Development/site/docs/final.md", false));
        // The shallower file applies below, and the deeper one only in its folder.
        assert!(ignored("/Development/site/old.bak", false));
        assert!(!ignored("/Development/other/server.log", false));
        assert!(!ignored("/Marketing/server.log", false));
    }

    #[test]
    fn the_deepest_gitignore_decides_but_never_reopens_an_ignored_folder() {
        let rules = FolderRules::default();
        let tree = Tree::default()
            .ignore("/Development", "*.csv\nvendor/\n")
            .ignore("/Development/site", "!data.csv\n")
            .ignore("/Development/site/vendor", "!keep.md\n");
        let check = Checker::new(&rules, tree);
        assert_eq!(check.skip("/Development/site/data.csv", false), None);
        assert_eq!(
            check.skip("/Development/site/other.csv", false),
            Some(Skip::GitIgnored)
        );
        assert_eq!(
            check.skip("/Development/site/vendor/keep.md", false),
            Some(Skip::GitIgnored)
        );
    }

    #[test]
    fn a_root_gitignore_is_this_macs_own_and_applies_everywhere() {
        let rules = FolderRules::default();
        let tree = Tree::default().ignore("/", "*.psd\n");
        let check = Checker::new(&rules, tree);
        assert_eq!(
            check.skip("/Marketing/hero.psd", false),
            Some(Skip::GitIgnored)
        );
        assert_eq!(check.skip("/Marketing/hero.png", false), None);
    }

    #[test]
    fn empty_and_odd_inputs() {
        let rules = FolderRules {
            repos: vec!["".into(), "/".into()],
            left_out: vec![],
            leaving: vec![],
        };
        let check = Checker::new(
            &rules,
            Tree::default().ignore("/Marketing", "# nothing\n\n"),
        );
        assert_eq!(check.skip("/", true), None);
        assert_eq!(check.skip("", true), None);
        assert_eq!(
            check.skip("/Marketing/a.md", false),
            None,
            "an empty repo path matches nothing"
        );
        assert_eq!(
            check.skip("//Marketing//node_modules//x", false),
            Some(Skip::Generated)
        );
    }

    #[test]
    fn names_alone_tell_what_a_watcher_can_skip() {
        let rules = rules();
        for path in [
            "/Development/web/src/app.ts",
            "/Development/Web",
            "/Support/a.md",
            "/Marketing/site/node_modules/x/index.js",
            "/Marketing/notes/.git/index",
            "/.otterflo/MAP.md",
            // A run's worktrees on this Mac (contracts/github.md, "On a Mac").
            "/.otterflo/worktrees/task-DEV-12/Engineering/app/src/app.ts",
            "/.otterflo/worktrees",
            "/CLAUDE.md",
            "/agents.md",
        ] {
            assert!(skipped_by_name(&rules, path), "{path}");
        }
        for path in [
            "/Marketing/plan.md",
            "/Marketing",
            "/Marketing/CLAUDE.md",
            "/",
            "",
        ] {
            assert!(!skipped_by_name(&rules, path), "{path}");
        }
    }

    #[test]
    fn answers_are_kept_for_the_pass() {
        struct Counting(std::sync::atomic::AtomicUsize);
        impl Look for &Counting {
            fn exists(&self, _: &str) -> bool {
                self.0.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                false
            }
            fn gitignore(&self, _: &str) -> Option<String> {
                None
            }
        }
        let counting = Counting(std::sync::atomic::AtomicUsize::new(0));
        let rules = FolderRules::default();
        let check = Checker::new(&rules, &counting);
        check.skip("/Marketing/a/b/c.md", false);
        let first = counting.0.load(std::sync::atomic::Ordering::Relaxed);
        check.skip("/Marketing/a/b/d.md", false);
        assert_eq!(
            counting.0.load(std::sync::atomic::Ordering::Relaxed),
            first,
            "the folders above were judged once"
        );
    }
}
