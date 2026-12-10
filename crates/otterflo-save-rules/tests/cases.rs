//! The shared cases (`testdata/save-rules.json`), against the rules themselves, composed in the
//! order every save-back applies them: names never saved, then the files only Otterflo's own
//! tools change, then where a new file may go, then the icon line. The runner's copy mode and the
//! workspace view run the same cases end to end, the desktop app runs each case's edit through
//! its own check (`mac_runs/run.rs`), and the API's tests check its own file tools with them.

use std::collections::BTreeMap;

use otterflo_save_rules::{
    AGENT_FOLDERS, CLAUDE_CODE_HIDDEN, HIDDEN_NOT_SAVED, NAME_NOT_ALLOWED, NEVER_SAVED,
    has_hidden_name, hidden_for, icon, is_agent_scratch, is_valid_name, kept_from_runs,
    never_saved, new_project_file_note, placement_refusal, same_name,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cases {
    names: Names,
    workspace: BTreeMap<String, String>,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Names {
    never_saved: Vec<String>,
    agent_folders: Vec<String>,
    claude_code_hidden: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    path: String,
    before: Option<String>,
    after: Option<String>,
    run: Run,
    claude_code: Option<Run>,
}

#[derive(Deserialize, Debug, Default, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Run {
    saved: Option<String>,
    #[serde(default)]
    icon_kept: bool,
    skipped: Option<String>,
    #[serde(default)]
    deleted: bool,
    #[serde(default)]
    ignored: bool,
}

fn cases() -> Cases {
    serde_json::from_str(include_str!("../testdata/save-rules.json")).unwrap()
}

/// The folder a workspace path is in.
fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

fn team_of(path: &str) -> &str {
    path.split('/').find(|name| !name.is_empty()).unwrap_or("")
}

#[test]
fn the_name_lists_are_the_cases() {
    let names = cases().names;
    assert_eq!(names.never_saved, NEVER_SAVED);
    assert_eq!(names.agent_folders, AGENT_FOLDERS);
    assert_eq!(names.claude_code_hidden, CLAUDE_CODE_HIDDEN);
    assert_eq!(hidden_for("claude-code"), CLAUDE_CODE_HIDDEN);
}

#[test]
fn decides_each_case_as_every_save_back_does() {
    let Cases {
        workspace, cases, ..
    } = cases();
    assert!(cases.len() >= 30, "{} cases", cases.len());
    // The workspace before the run, and the run's copy after its changes.
    // Each case is its own file to storage: no two share a name key.
    let mut keys = std::collections::HashSet::new();
    for case in &cases {
        assert!(
            keys.insert(otterflo_save_rules::name_key(&case.path)),
            "{} is another case's file to storage",
            case.path
        );
    }
    let mut before = workspace.clone();
    for case in &cases {
        if let Some(text) = &case.before {
            assert!(
                before.insert(case.path.clone(), text.clone()).is_none(),
                "{} twice",
                case.path
            );
        }
    }
    let mut after = before.clone();
    for case in &cases {
        match &case.after {
            Some(text) => after.insert(case.path.clone(), text.clone()),
            None => after.remove(&case.path),
        };
    }
    // As storage compares names: by their key.
    let has = |files: &BTreeMap<String, String>, path: &str| {
        files.keys().any(|file| same_name(file, path))
    };
    let holds_project = |folder: &str| {
        let marker = format!("{folder}/project.md");
        has(&before, &marker) || has(&after, &marker)
    };

    for case in &cases {
        let path = case.path.as_str();
        let new = case.before.is_none();
        let decided = if never_saved(path) {
            Run::ignored()
        } else if let Some(note) = kept_from_runs(path, holds_project) {
            Run::skipped(note)
        } else if case.after.is_none() {
            Run::deleted()
        } else if new
            && path
                .split('/')
                .filter(|name| !name.is_empty())
                .any(|name| !is_valid_name(name))
        {
            Run::skipped(NAME_NOT_ALLOWED.into())
        } else if let Some(why) = new
            .then(|| {
                let team = format!("/{}/", team_of(path));
                placement_refusal(path, before.keys().any(|file| file.starts_with(&team)))
            })
            .flatten()
        {
            Run::skipped(why.into())
        } else if let Some(note) = new
            .then(|| {
                let memory = format!("{}/MEMORY.md", folder_of(path));
                new_project_file_note(path, has(&before, &memory))
            })
            .flatten()
        {
            Run::skipped(note)
        } else {
            let after = case.after.clone().unwrap();
            let kept = icon::holds_icon_line(path)
                .then(|| {
                    icon::keep_icon(case.before.as_deref().map(str::as_bytes), after.as_bytes())
                })
                .flatten();
            Run {
                icon_kept: kept.is_some(),
                saved: Some(kept.map_or(after, |bytes| String::from_utf8(bytes).unwrap())),
                ..Run::default()
            }
        };
        // A Claude Code run, in either mode, never gets or saves the names it hides, and says so
        // but for its own files; the rest goes as for any run.
        let for_claude = if !has_hidden_name(path, hidden_for("claude-code")) {
            decided.clone()
        } else if is_agent_scratch(path) {
            Run::ignored()
        } else {
            Run::skipped(HIDDEN_NOT_SAVED.into())
        };
        assert_eq!(decided, case.run, "{path}");
        assert_eq!(
            Some(for_claude),
            case.claude_code.clone().or(Some(case.run.clone())),
            "{path}, from Claude Code"
        );
    }
}

impl Run {
    fn ignored() -> Self {
        Run {
            ignored: true,
            ..Run::default()
        }
    }

    fn deleted() -> Self {
        Run {
            deleted: true,
            ..Run::default()
        }
    }

    fn skipped(why: String) -> Self {
        Run {
            skipped: Some(why),
            ..Run::default()
        }
    }
}
