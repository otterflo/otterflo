//! What an agent's run may save into an Otterflo workspace (`contracts/agent-runs.md`, step 5;
//! `contracts/workspace-view.md`, "Save-back"), in one place for every way a run saves:
//!
//! - the runner's copy mode, which copies a run's folder into its sandbox and saves what changed
//!   (`apps/runner/src/workspace.rs`);
//! - the workspace view, whose draft saves back from the sandbox (`crates/otterflo-fuse`), the
//!   default on E2B;
//! - the Mac app's runs, which edit the drive live (`apps/desktop/src-tauri`, `mac_runs`).
//!
//! The API's file tools keep the same rules in TypeScript. Both sides' tests read the cases in
//! `testdata/save-rules.json`, so neither can drift: change a rule there, here and in the API
//! together.
//!
//! - [`NEVER_SAVED`], [`is_valid_name`]: names never saved, and names storage can hold.
//! - [`hidden_for`]: names a coding agent's sandbox never gets from the workspace, nor saves.
//! - [`placement_refusal`]: a new file goes inside a team folder the workspace has.
//! - [`scope_refusal`], [`in_write_scope`]: a helper's scope, and the view's write scope.
//! - [`kept_from_runs`], [`new_project_file_note`]: files only Otterflo's own tools change.
//! - [`kept_from_agents`]: what the Mac app asks about before an agent's live edit.
//! - [`icon`]: the `icon:` line people set.
//! - [`SAVE_LIMITS`], [`Budget`]: the limits, and what is said of files past them.
//!
//! Each message here is what a run's summary shows, word for word, whichever way the run saved.
//!
//! Names compare as storage compares them, by their key (`otterflo_names::name_key`: composed,
//! upper-cased, then lower-cased), so `AGENTſ.md`, which storage takes for `AGENTS.md`, is the
//! team's AGENTS.md here too. Only the names a coding agent reads by itself compare exactly
//! ([`has_hidden_name`], [`is_agent_scratch`]): Claude Code on Linux reads `.claude`, nothing else.

pub mod icon;

/// How names compare: storage's key, re-exported for the crate's users (the desktop app).
pub use otterflo_names::{name_key, same_name};

/// The names in a path, without empty ones: `/Marketing//plan.md` is `Marketing`, `plan.md`.
fn names(path: &str) -> Vec<&str> {
    path.split('/').filter(|name| !name.is_empty()).collect()
}

// --- Names ------------------------------------------------------------------------------------

/// Names never saved back from a run, wherever they are in a path: git's folder, and build output
/// and caches nobody means to keep.
pub const NEVER_SAVED: [&str; 5] = [".git", "node_modules", ".venv", "__pycache__", ".DS_Store"];

/// Whether a path (a workspace path, or one relative to a run's folder) has a name in it that is
/// never saved ([`NEVER_SAVED`]).
pub fn never_saved(path: &str) -> bool {
    path.split('/').any(|name| NEVER_SAVED.contains(&name))
}

/// Whether storage can hold `name`: 1 to 255 bytes, without `/` or NUL, and not `.` or `..`.
pub fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains('/')
        && !name.contains('\0')
        && name.len() <= 255
}

/// Why a new file whose path has a name storage can't hold isn't saved.
pub const NAME_NOT_ALLOWED: &str = "The name is not allowed in the workspace.";

/// Names Claude Code's sandbox never gets from the workspace, nor saves, wherever they are: its
/// settings folder (hooks, permissions, commands, skills, subagents) and its MCP server list. A
/// workspace file never changes the agent's settings or its MCP servers; the runner's managed
/// settings are its only ones.
pub const CLAUDE_CODE_HIDDEN: [&str; 2] = [".claude", ".mcp.json"];

/// The names a harness's sandbox never gets from the workspace, nor saves, in copy mode and in
/// the workspace view alike: Claude Code's [`CLAUDE_CODE_HIDDEN`]; none for the others.
pub fn hidden_for(harness: &str) -> &'static [&'static str] {
    if harness == "claude-code" {
        &CLAUDE_CODE_HIDDEN
    } else {
        &[]
    }
}

/// Whether a path (a workspace path, or one relative to a run's folder) has one of `hidden` in
/// it, names compared exactly, as the workspace view compares them.
pub fn has_hidden_name<S: AsRef<str>>(path: &str, hidden: &[S]) -> bool {
    path.split('/')
        .any(|name| hidden.iter().any(|hidden| hidden.as_ref() == name))
}

/// Why a file a run changed or made under a hidden name isn't saved: said, so the person sees
/// it, unless it is one Claude Code writes for itself ([`is_agent_scratch`]).
pub const HIDDEN_NOT_SAVED: &str = "A run never saves Claude Code's settings or MCP servers to the workspace: they stay in its sandbox.";

/// Whether a path (a workspace path, or one relative to a run's folder) is a file Claude Code
/// writes for itself in a project, never worth a note: its local settings
/// (`.claude/settings.local.json`) and its worktrees (`.claude/worktrees/`).
pub fn is_agent_scratch(path: &str) -> bool {
    let names = names(path);
    names.windows(2).any(|pair| {
        pair[0] == ".claude" && (pair[1] == "settings.local.json" || pair[1] == "worktrees")
    })
}

// --- Where a new file goes --------------------------------------------------------------------

/// Why a new file at the top of the workspace isn't saved.
pub const FILES_GO_IN_A_TEAM: &str = "Files go inside a team folder.";
/// Why a new file in a team folder the workspace doesn't have isn't saved.
pub const NO_NEW_TEAMS: &str = "A run can not create new team folders.";

/// Why a run can't save a new file at `path` (a workspace path): at the top of the workspace, or
/// in a team folder the workspace doesn't have (`team_exists`: whether it has the path's first
/// folder). A run never makes a team folder. None: it may.
pub fn placement_refusal(path: &str, team_exists: bool) -> Option<&'static str> {
    if names(path).len() < 2 {
        Some(FILES_GO_IN_A_TEAM)
    } else if !team_exists {
        Some(NO_NEW_TEAMS)
    } else {
        None
    }
}

// --- Scopes -----------------------------------------------------------------------------------

/// Why a helper's change outside its scope isn't saved (`contracts/agent-swarms.md`, "Scope";
/// `contracts/workspace-view.md`, "Write scope").
pub const OUTSIDE_SCOPE: &str = "outside this helper's scope";
/// Why a helper's change to a file it shares with other helpers isn't saved: those change only
/// through `write_file` with `baseVersion`.
pub const SHARED_FILE: &str =
    "shared with other helpers: change it with write_file and baseVersion";

/// Whether `path` is `root` or inside it, names compared as storage compares them. A root of ""
/// or "/" holds every path.
fn at_or_inside(path: &str, root: &str) -> bool {
    let root = root.trim_end_matches('/');
    if root.is_empty() {
        return true;
    }
    let (path, root) = (name_key(path), name_key(root));
    path == root
        || path
            .strip_prefix(root.as_str())
            .is_some_and(|rest| rest.starts_with('/'))
}

/// Whether a helper may save `path` (a workspace path) from its copy: at or inside one of its
/// `write` paths, names compared as storage compares them, since an agent may spell a name
/// otherwise in its sandbox. Otherwise why not: one of its `shared` paths, or outside.
pub fn scope_refusal(write: &[String], shared: &[String], path: &str) -> Option<&'static str> {
    if write.iter().any(|root| at_or_inside(path, root)) {
        return None;
    }
    if shared.iter().any(|root| at_or_inside(path, root)) {
        return Some(SHARED_FILE);
    }
    Some(OUTSIDE_SCOPE)
}

/// Whether the workspace view lets `path` change, when its changes are held to `scope` (view
/// paths; empty: wherever the token writes), names compared as storage compares them: a folder
/// the view shows in another spelling is the same folder to storage.
pub fn in_write_scope(scope: &[String], path: &str) -> bool {
    scope.is_empty() || scope.iter().any(|root| at_or_inside(path, root))
}

// --- Files only Otterflo's own tools change ---------------------------------------------------

/// Why a team folder's own AGENTS.md isn't saved from a run.
pub const TEAM_INSTRUCTIONS_NOT_SAVED: &str = "A team's AGENTS.md changes through update_instructions or Settings › Agents, so a run's change to it isn't saved.";
/// Why a team folder's own CLAUDE.md isn't saved from a run.
pub const TEAM_CLAUDE_MD_NOT_SAVED: &str = "A team's CLAUDE.md is instructions Claude Code follows in every run in the team, so a run's change to it isn't saved. A team's instructions change through update_instructions or Settings › Agents.";
/// Why a team folder's own CLAUDE.local.md isn't saved from a run.
pub const TEAM_CLAUDE_LOCAL_MD_NOT_SAVED: &str = "A team's CLAUDE.local.md is instructions Claude Code follows in every run in the team, so a run's change to it isn't saved. A team's instructions change through update_instructions or Settings › Agents.";

/// Whether `path` (a workspace path) is a team folder's own AGENTS.md, `/Marketing/AGENTS.md`, in
/// any spelling storage takes for it (`agents.md`, `AGENTſ.md`): the team's instructions for every later run, which change only through
/// Otterflo (`contracts/agents-anywhere.md`, "Instructions").
pub fn is_team_instructions(path: &str) -> bool {
    matches!(names(path).as_slice(), [_, name] if same_name(name, "AGENTS.md"))
}

/// Whether `path` (a workspace path) is a team folder's own CLAUDE.md or CLAUDE.local.md,
/// `/Marketing/CLAUDE.md`, in any spelling storage takes for it: Claude Code reads both as instructions in every
/// run in the team, so they are kept as a team's AGENTS.md is.
pub fn is_team_claude_md(path: &str) -> bool {
    matches!(names(path).as_slice(), [_, name]
        if same_name(name, "CLAUDE.md") || same_name(name, "CLAUDE.local.md"))
}

/// What a run's save-back says of a team folder's own instructions file (its AGENTS.md, or its
/// CLAUDE.md or CLAUDE.local.md). None for any other file.
pub fn team_file_note(path: &str) -> Option<&'static str> {
    if is_team_instructions(path) {
        Some(TEAM_INSTRUCTIONS_NOT_SAVED)
    } else if !is_team_claude_md(path) {
        None
    } else if name_key(path).ends_with(".local.md") {
        Some(TEAM_CLAUDE_LOCAL_MD_NOT_SAVED)
    } else {
        Some(TEAM_CLAUDE_MD_NOT_SAVED)
    }
}

/// Whether a file's name is MEMORY.md, in any spelling storage takes for it.
pub fn is_memory_file_name(name: &str) -> bool {
    same_name(name, "MEMORY.md")
}

/// What a run's save-back says of a memory file (`contracts/memory.md`, "Agents and the files"):
/// a top folder's MEMORY.md (a team's, or a person's own), or one beside a project's project.md
/// (`holds_project` says whether a folder, as a workspace path, holds one). Agents change
/// memories only through remember. None for any other file.
pub fn memory_file_note(path: &str, holds_project: impl Fn(&str) -> bool) -> Option<String> {
    let names = names(path);
    let (name, folders) = names.split_last()?;
    if !is_memory_file_name(name) || folders.is_empty() {
        return None;
    }
    let place = if folders.len() == 1 {
        folders[0]
    } else if holds_project(&format!("/{}", folders.join("/"))) {
        folders[folders.len() - 1]
    } else {
        return None;
    };
    Some(format!(
        "{path} is what Otterflo remembers for {place}. Suggest a change with remember: a run's change to it isn't saved."
    ))
}

/// Why a run's save-back keeps the file at `path` (a workspace path) as the workspace has it,
/// whether the run changed it, made it or deleted it: a team's own AGENTS.md or CLAUDE.md, or a
/// memory file (`holds_project` says whether a folder holds a project.md, in the workspace or
/// the run's own copy). None for any other file.
pub fn kept_from_runs(path: &str, holds_project: impl Fn(&str) -> bool) -> Option<String> {
    if let Some(note) = team_file_note(path) {
        return Some(note.into());
    }
    memory_file_note(path, holds_project)
}

/// What a run's save-back says of a new project.md (the workspace has no file at `path`) in a
/// folder below a top folder that holds a MEMORY.md in the workspace (`memory_beside`): it would
/// make that MEMORY.md, written by whoever, what Otterflo remembers for a project, which loads
/// into its runs. None for any other file; a project's own project.md changes freely.
pub fn new_project_file_note(path: &str, memory_beside: bool) -> Option<String> {
    let names = names(path);
    let (name, folders) = names.split_last()?;
    if !memory_beside || folders.len() < 2 || !same_name(name, "project.md") {
        return None;
    }
    Some(format!(
        "/{} holds a MEMORY.md, so a project.md there would make it what Otterflo remembers for a project. Make the project in Otterflo: a run's new project.md there isn't saved.",
        folders.join("/")
    ))
}

// --- The Mac app's live edits -----------------------------------------------------------------

/// Folders whose files set up a coding agent: its settings, hooks, commands, skills, plugins and
/// MCP servers. Claude Code's, the Agent Skills standard's (Codex reads skills there), OpenCode's
/// and Codex's.
pub const AGENT_FOLDERS: [&str; 4] = [".claude", ".agents", ".opencode", ".codex"];

/// Otterflo's own folder: the Mac app's, at the top of its drive.
pub const OTTERFLO_FOLDER: &str = ".otterflo";

/// Whether a workspace path is in an agent's folder ([`AGENT_FOLDERS`]), in any spelling.
pub fn in_agent_folder(path: &str) -> bool {
    names(path)
        .iter()
        .any(|name| AGENT_FOLDERS.iter().any(|folder| same_name(name, folder)))
}

/// Whether an agent's own edit at a workspace path is one the Mac app never lets run unasked (its
/// runs edit the drive as their person, with no save-back after them): Otterflo's own folder at
/// the top; a team's own AGENTS.md or CLAUDE.md; any MEMORY.md; and anything in an agent's folder
/// or an `.mcp.json`, which tell an agent what to run. Git's own files are the app's to judge
/// (`repo_work::names_git`).
///
/// Wider than [`kept_from_runs`], by design. Here a match only asks, under the run's `edit` rule
/// instead of `driveEdits`; and the path is judged before the edit, when the project.md that
/// would make a MEMORY.md a project's may not be there yet. A sandbox's save-back refuses, after
/// the run, so it keeps only the files that are memory, and an ordinary MEMORY.md still saves.
pub fn kept_from_agents(path: &str) -> bool {
    let names = names(path);
    let own = names
        .first()
        .is_some_and(|first| same_name(first, OTTERFLO_FOLDER));
    let memory = names.last().is_some_and(|name| is_memory_file_name(name));
    let servers = names
        .last()
        .is_some_and(|name| same_name(name, ".mcp.json"));
    own || team_file_note(path).is_some() || memory || servers || in_agent_folder(path)
}

// --- Limits -----------------------------------------------------------------------------------

/// A run's save-back limits (`contracts/agent-runs.md`, step 5).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SaveLimits {
    /// Most files saved, changed and new together. The rest are reported as not saved.
    pub max_files: usize,
    /// Most bytes saved. Files past it are reported as not saved.
    pub max_bytes: u64,
    /// Largest file saved.
    pub max_file_bytes: u64,
}

/// The limits every run saves back within.
pub const SAVE_LIMITS: SaveLimits = SaveLimits {
    max_files: 10_000,
    max_bytes: 500 * 1024 * 1024,
    max_file_bytes: 100 * 1024 * 1024,
};

impl Default for SaveLimits {
    fn default() -> Self {
        SAVE_LIMITS
    }
}

/// Why a file larger than the largest a run saves isn't saved.
pub fn larger_than(max_file_bytes: u64) -> String {
    format!("Larger than {}.", format_bytes(max_file_bytes))
}

/// What a save-back has taken of its limits. Files are taken in the order they are saved: changed
/// ones first, then new ones, each in path order.
#[derive(Clone, Debug)]
pub struct Budget {
    limits: SaveLimits,
    files: usize,
    bytes: u64,
}

impl Budget {
    pub fn new(limits: SaveLimits) -> Self {
        Self {
            limits,
            files: 0,
            bytes: 0,
        }
    }

    /// Takes a file of `size` bytes, or says why it is past the run's limits.
    pub fn take(&mut self, size: u64) -> Result<(), String> {
        if self.files >= self.limits.max_files {
            return Err(format!(
                "Over the run's limit of {} files saved back.",
                thousands(self.limits.max_files)
            ));
        }
        if self.bytes.saturating_add(size) > self.limits.max_bytes {
            return Err(format!(
                "Over the run's limit of {} saved back.",
                format_bytes(self.limits.max_bytes)
            ));
        }
        self.files += 1;
        self.bytes += size;
        Ok(())
    }
}

/// A size as messages give it: "100 MiB", "2 KiB", "1.5 GiB".
pub fn format_bytes(bytes: u64) -> String {
    if bytes >= 1024 * 1024 * 1024 {
        format!("{:.1} GiB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
    } else if bytes >= 1024 * 1024 {
        format!("{} MiB", (bytes as f64 / 1024.0 / 1024.0).round())
    } else {
        format!("{} KiB", (bytes as f64 / 1024.0).round())
    }
}

/// 10000 as "10,000".
pub fn thousands(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, digit) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_a_team_folders_own_agents_md() {
        assert!(is_team_instructions("/Marketing/AGENTS.md"));
        assert!(is_team_instructions("/Marketing/agents.md"));
        assert!(is_team_instructions("Marketing/AGENTS.md"));
        assert!(!is_team_instructions("/AGENTS.md"));
        assert!(!is_team_instructions("/Marketing/Spring launch/AGENTS.md"));
        assert!(!is_team_instructions("/Marketing/CLAUDE.md"));
        assert!(is_team_claude_md("/Marketing/CLAUDE.md"));
        assert!(is_team_claude_md("/Marketing/claude.md"));
        assert!(!is_team_claude_md("/CLAUDE.md"));
        assert!(!is_team_claude_md("/Marketing/Spring launch/CLAUDE.md"));
        assert_eq!(
            team_file_note("/Marketing/AGENTS.md"),
            Some(TEAM_INSTRUCTIONS_NOT_SAVED)
        );
        assert_eq!(
            team_file_note("/Marketing/Claude.md"),
            Some(TEAM_CLAUDE_MD_NOT_SAVED)
        );
        assert_eq!(team_file_note("/Marketing/README.md"), None);
        assert!(is_team_claude_md("/Marketing/CLAUDE.local.md"));
        assert_eq!(
            team_file_note("/Marketing/claude.LOCAL.md"),
            Some(TEAM_CLAUDE_LOCAL_MD_NOT_SAVED)
        );
        assert_eq!(team_file_note("/Marketing/Spring/CLAUDE.local.md"), None);
    }

    #[test]
    fn names_compare_as_storage_compares_them() {
        // The long s upper-cases to S, the Kelvin sign lower-cases to k, the dotless i is an i.
        assert!(is_team_instructions("/Marketing/AGENT\u{17F}.md"));
        assert!(is_team_claude_md("/Marketing/CLAUDE.local.md"));
        assert!(icon::holds_icon_line(
            "/Marketing/tas\u{212A}s/MKT-8 Kelvin.md"
        ));
        assert!(kept_from_agents("/Marketing/.agent\u{17F}/skills/a.md"));
        assert_eq!(
            scope_refusal(
                &["/Marketing/\u{131}nterviews".to_string()],
                &[],
                "/Marketing/Interviews/notes.md"
            ),
            None
        );
        assert!(!is_team_instructions("/Marketing/AGENTZ.md"));
    }

    #[test]
    fn claude_codes_own_files_are_never_worth_a_note() {
        assert!(is_agent_scratch(".claude/settings.local.json"));
        assert!(is_agent_scratch("/Marketing/.claude/worktrees/a/README.md"));
        assert!(!is_agent_scratch("/Marketing/.claude/settings.json"));
        assert!(!is_agent_scratch("/Marketing/.mcp.json"));
    }

    #[test]
    fn claude_codes_settings_and_servers_never_come_from_the_workspace() {
        assert_eq!(hidden_for("claude-code"), [".claude", ".mcp.json"]);
        assert!(hidden_for("opencode").is_empty());
        let hidden = hidden_for("claude-code");
        assert!(has_hidden_name(".claude/settings.json", hidden));
        assert!(has_hidden_name("/Marketing/site/.mcp.json", hidden));
        // Names compare exactly, as the workspace view compares them.
        assert!(!has_hidden_name("/Marketing/.Claude/settings.json", hidden));
        assert!(!has_hidden_name("/Marketing/.claude-notes.md", hidden));
        assert!(!has_hidden_name("/Marketing/plan.md", hidden));
    }

    #[test]
    fn knows_a_memory_file() {
        let projects =
            |folder: &str| folder.eq_ignore_ascii_case("/Fernway/Projects/Spring launch");
        assert_eq!(
            memory_file_note("/Fernway/MEMORY.md", projects).as_deref(),
            Some(
                "/Fernway/MEMORY.md is what Otterflo remembers for Fernway. Suggest a change with remember: a run's change to it isn't saved."
            )
        );
        assert!(memory_file_note("/Fernway/memory.md", projects).is_some());
        assert!(
            memory_file_note("/Fernway/Projects/Spring launch/MEMORY.md", projects)
                .unwrap()
                .contains("remembers for Spring launch")
        );
        // Anywhere else it is an ordinary file.
        assert!(memory_file_note("/Fernway/Notes/MEMORY.md", projects).is_none());
        assert!(memory_file_note("/MEMORY.md", projects).is_none());
        assert!(memory_file_note("/Fernway/plan.md", projects).is_none());
        assert_eq!(
            kept_from_runs("/Fernway/AGENTS.md", projects).as_deref(),
            Some(TEAM_INSTRUCTIONS_NOT_SAVED)
        );
        assert!(kept_from_runs("/Fernway/plan.md", projects).is_none());
    }

    #[test]
    fn a_new_project_md_beside_a_memory_file_is_kept_out() {
        assert!(
            new_project_file_note("/Marketing/Research/project.md", true)
                .unwrap()
                .starts_with("/Marketing/Research holds a MEMORY.md")
        );
        assert!(new_project_file_note("/Marketing/Research/Project.MD", true).is_some());
        assert!(new_project_file_note("/Marketing/Research/project.md", false).is_none());
        // At a team folder's top, its MEMORY.md is the team's already.
        assert!(new_project_file_note("/Marketing/project.md", true).is_none());
        assert!(new_project_file_note("/Marketing/Research/plan.md", true).is_none());
    }

    #[test]
    fn a_new_file_goes_inside_a_team_folder_the_workspace_has() {
        assert_eq!(
            placement_refusal("/notes.txt", true),
            Some(FILES_GO_IN_A_TEAM)
        );
        assert_eq!(
            placement_refusal("/New team/a.md", false),
            Some(NO_NEW_TEAMS)
        );
        assert_eq!(placement_refusal("/Marketing/a.md", true), None);
    }

    #[test]
    fn names_storage_can_hold() {
        assert!(is_valid_name("plan.md"));
        assert!(is_valid_name(&"a".repeat(255)));
        for bad in ["", ".", "..", "a/b", "a\0b"] {
            assert!(!is_valid_name(bad), "{bad:?}");
        }
        assert!(!is_valid_name(&"a".repeat(256)));
        assert!(never_saved("site/node_modules/left-pad/index.js"));
        assert!(never_saved("/Marketing/.git"));
        assert!(!never_saved("/Marketing/.github/workflows/ci.yml"));
    }

    #[test]
    fn a_helper_saves_only_in_its_scope_names_compared_as_the_workspace_does() {
        let write = vec!["/Marketing/Spring launch/copy".to_string()];
        let shared = vec!["/Marketing/Spring launch/brief.md".to_string()];
        assert_eq!(
            scope_refusal(&write, &shared, "/Marketing/Spring launch/copy/hero.md"),
            None
        );
        assert_eq!(
            scope_refusal(&write, &shared, "/marketing/spring launch/COPY"),
            None
        );
        assert_eq!(
            scope_refusal(&write, &shared, "/Marketing/Spring launch/brief.md"),
            Some(SHARED_FILE)
        );
        assert_eq!(
            scope_refusal(&write, &shared, "/Marketing/Spring launch/copy-old/a.md"),
            Some(OUTSIDE_SCOPE)
        );
        assert_eq!(
            scope_refusal(&["/".to_string()], &[], "/Finance/q4.csv"),
            None
        );
        assert_eq!(
            scope_refusal(&[], &[], "/Finance/q4.csv"),
            Some(OUTSIDE_SCOPE)
        );
    }

    #[test]
    fn the_views_write_scope_holds_its_folders_and_what_is_under_them() {
        let scope = vec!["/Marketing/Spring launch".to_string()];
        assert!(in_write_scope(&scope, "/Marketing/Spring launch"));
        assert!(in_write_scope(&scope, "/Marketing/Spring launch/plan.md"));
        assert!(!in_write_scope(
            &scope,
            "/Marketing/Spring launches/plan.md"
        ));
        // A folder spelled otherwise is the same folder to storage.
        assert!(in_write_scope(&scope, "/Marketing/spring launch/plan.md"));
        assert!(in_write_scope(&scope, "/Marketing/Spring launch/plan.md"));
        assert!(!in_write_scope(&scope, "/Marketing"));
        assert!(!in_write_scope(&scope, "/Finance/budget.md"));
        assert!(in_write_scope(&[], "/Finance/budget.md"));
        assert!(in_write_scope(&["/".to_string()], "/Finance/budget.md"));
    }

    #[test]
    fn the_mac_asks_before_an_agent_changes_what_tells_agents_what_to_do() {
        for path in [
            "/Marketing/AGENTS.md",
            "/Marketing/agents.md",
            "/MEMORY.md",
            "/Development/plans/MEMORY.md",
            "/Marketing/.claude/settings.json",
            "/Marketing/.agents/skills/launch-email/SKILL.md",
            "/.opencode/plugin/notes.ts",
            "/Development/.Claude/commands/ship.md",
            "/Marketing/.codex/config.toml",
            "/.otterflo/state.json",
            "/Marketing/CLAUDE.md",
            "/Marketing/.mcp.json",
        ] {
            assert!(kept_from_agents(path), "{path}");
        }
        for path in [
            "/Development/notes.md",
            "/Development/docs/AGENTS.md",
            "/Development/docs/CLAUDE.md",
            "/Development/.github/workflows/ci.yml",
            "/Development/.otterflo/notes.md",
        ] {
            assert!(!kept_from_agents(path), "{path}");
        }
    }

    #[test]
    fn limits_and_how_their_messages_read() {
        assert_eq!(format_bytes(100 * 1024 * 1024), "100 MiB");
        assert_eq!(format_bytes(500 * 1024 * 1024), "500 MiB");
        assert_eq!(format_bytes(2048), "2 KiB");
        assert_eq!(thousands(10_000), "10,000");
        assert_eq!(thousands(999), "999");
        assert_eq!(
            larger_than(SAVE_LIMITS.max_file_bytes),
            "Larger than 100 MiB."
        );
        let mut budget = Budget::new(SaveLimits {
            max_files: 2,
            max_bytes: 2048,
            max_file_bytes: 2048,
        });
        assert_eq!(budget.take(1500), Ok(()));
        assert_eq!(
            budget.take(600),
            Err("Over the run's limit of 2 KiB saved back.".into())
        );
        assert_eq!(budget.take(548), Ok(()));
        assert_eq!(
            budget.take(0),
            Err("Over the run's limit of 2 files saved back.".into())
        );
        assert_eq!(SaveLimits::default(), SAVE_LIMITS);
    }
}
