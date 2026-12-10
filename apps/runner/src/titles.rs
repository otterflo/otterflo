//! Short, plain titles for steps and approval cards, such as "Read Q4 roadmap.md" or
//! "Run npm test", and the input shown on a card with secrets removed.

use crate::rules::ToolRef;
use serde_json::{Map, Value};

const MAX_TITLE: usize = 80;

fn text(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn field<'a>(input: &'a Value, key: &str) -> Option<&'a Value> {
    input.as_object().and_then(|object| object.get(key))
}

fn field_text(input: &Value, key: &str) -> Option<String> {
    text(field(input, key))
}

/// Collapses white space, and cuts to `max` characters with an ellipsis.
pub fn clip(value: &str, max: usize) -> String {
    let single = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if single.chars().count() > max {
        let cut: String = single.chars().take(max - 1).collect();
        format!("{cut}…")
    } else {
        single
    }
}

fn first_line(value: &str) -> String {
    let line = value.split('\n').next().unwrap_or("");
    if value.contains('\n') {
        format!("{line} …")
    } else {
        line.to_string()
    }
}

/// A command as text: a string, or an argv array without a `bash -lc` style wrapper.
fn command_text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(_) => text(value),
        Value::Array(items) => {
            let parts: Option<Vec<&str>> = items.iter().map(Value::as_str).collect();
            let parts = parts?;
            let shell = parts.first().is_some_and(|p| is_shell(p))
                && parts.get(1).is_some_and(|p| *p == "-c" || *p == "-lc");
            let joined = if shell {
                parts[2..].join(" ")
            } else {
                parts.join(" ")
            };
            let trimmed = joined.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        _ => None,
    }
}

fn is_shell(program: &str) -> bool {
    let name = program
        .strip_prefix("/usr/bin/")
        .or_else(|| program.strip_prefix("/bin/"))
        .unwrap_or(program);
    matches!(name, "sh" | "bash" | "zsh")
}

/// A sandbox path relative to the workdir.
fn display(path: Option<String>, workdir: &str) -> Option<String> {
    let path = path?;
    let base = workdir.trim_end_matches('/');
    if path == base {
        return Some(".".into());
    }
    match path.strip_prefix(&format!("{base}/")) {
        Some(rest) => Some(rest.to_string()),
        None => Some(path),
    }
}

fn host(url: Option<String>) -> Option<String> {
    let url = url?;
    match reqwest::Url::parse(&url) {
        Ok(parsed) => match parsed.host_str() {
            Some(host) => Some(match parsed.port() {
                Some(port) => format!("{host}:{port}"),
                None => host.to_string(),
            }),
            None => Some(url),
        },
        Err(_) => Some(url),
    }
}

fn patch_files(patch: &str) -> Vec<String> {
    let mut files: Vec<String> = Vec::new();
    for line in patch.lines() {
        for verb in ["*** Add File: ", "*** Update File: ", "*** Delete File: "] {
            if let Some(rest) = line.strip_prefix(verb) {
                let file = rest.trim().to_string();
                if !file.is_empty() && !files.contains(&file) {
                    files.push(file);
                }
            }
        }
    }
    files
}

fn sentence(name: &str) -> String {
    let mut words = String::new();
    let mut gap = false;
    for c in name.chars() {
        if c == '_' || c == '-' {
            gap = true;
            continue;
        }
        if gap {
            words.push(' ');
            gap = false;
        }
        words.push(c);
    }
    let words = words.trim();
    let mut chars = words.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => "Use a tool".into(),
    }
}

fn quoted(value: Option<String>) -> Option<String> {
    value.map(|v| format!("\"{v}\""))
}

fn number(value: Option<&Value>) -> String {
    match value {
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    }
}

pub fn step_title(tool: &ToolRef, input: &Value, workdir: &str) -> String {
    let path = || {
        display(
            field_text(input, "path")
                .or_else(|| field_text(input, "filePath"))
                .or_else(|| field_text(input, "file_path"))
                .or_else(|| field_text(input, "file"))
                .or_else(|| field_text(input, "notebook_path")),
            workdir,
        )
    };
    if tool.server == "sandbox" {
        let title = match tool.name.as_str() {
            "shell" => Some(format!(
                "Run {}",
                first_line(
                    &command_text(field(input, "command")).unwrap_or_else(|| "a command".into())
                )
            )),
            "read" => Some(format!(
                "Read {}",
                path().unwrap_or_else(|| "a file".into())
            )),
            "edit" => Some(format!(
                "Edit {}",
                path().unwrap_or_else(|| "a file".into())
            )),
            "write" => Some(format!(
                "Write {}",
                path().unwrap_or_else(|| "a file".into())
            )),
            "patch" => {
                let patch = field_text(input, "patchText")
                    .or_else(|| field_text(input, "patch"))
                    .unwrap_or_default();
                let files = patch_files(&patch);
                return match files.len() {
                    1 => clip(
                        &format!(
                            "Change {}",
                            display(Some(files[0].clone()), workdir).unwrap_or_default()
                        ),
                        MAX_TITLE,
                    ),
                    0 => "Change files".into(),
                    n => format!("Change {n} files"),
                };
            }
            "glob" => Some(format!(
                "Find files matching {}",
                field_text(input, "pattern").unwrap_or_else(|| "a pattern".into())
            )),
            "grep" => Some(format!(
                "Search files for \"{}\"",
                field_text(input, "pattern").unwrap_or_default()
            )),
            "webfetch" => Some(format!(
                "Fetch {}",
                host(field_text(input, "url")).unwrap_or_else(|| "a web page".into())
            )),
            "websearch" => Some(format!(
                "Search the web for \"{}\"",
                field_text(input, "query").unwrap_or_default()
            )),
            "skill" => {
                return match field_text(input, "id").or_else(|| field_text(input, "name")) {
                    Some(id) => clip(&format!("Use the {id} skill"), MAX_TITLE),
                    None => "Use a skill".into(),
                };
            }
            "external_directory" => return "Use files outside the project folder".into(),
            _ => None,
        };
        if let Some(title) = title {
            return clip(&title, MAX_TITLE);
        }
    }
    if tool.server == "otterflo" {
        let workspace_path = field_text(input, "path");
        let title = match tool.name.as_str() {
            "list_files" => Some(format!(
                "List {}",
                match workspace_path {
                    Some(path) if path != "/" => path,
                    _ => "the team folders".into(),
                }
            )),
            "read_file" => Some(format!(
                "Read {}",
                workspace_path.unwrap_or_else(|| "a workspace file".into())
            )),
            "write_file" => Some(format!(
                "Save {}",
                workspace_path.unwrap_or_else(|| "a workspace file".into())
            )),
            "search_files" => Some(format!(
                "Search the workspace for \"{}\"",
                field_text(input, "query").unwrap_or_default()
            )),
            "list_versions" => Some(format!(
                "See versions of {}",
                workspace_path.unwrap_or_else(|| "a file".into())
            )),
            // contracts/workspace-map.md.
            "workspace_map" => Some(match workspace_path {
                Some(path) if path != "/" => format!("Map {path}"),
                _ => "Map the workspace".into(),
            }),
            "describe_folder" => Some(format!(
                "Describe {}",
                workspace_path.unwrap_or_else(|| "a folder".into())
            )),
            // contracts/documents.md.
            "read_document" => Some(format!(
                "Read {}",
                workspace_path.unwrap_or_else(|| "a document".into())
            )),
            "convert_document" => Some(format!(
                "Save {}",
                field_text(input, "outputPath").unwrap_or_else(|| "a document".into())
            )),
            // The built-in agent's copies between the workspace and its sandbox
            // (contracts/builtin-agent.md, "Files in and out"): the workspace path is the one named.
            "fetch_file" => Some(format!(
                "Copy {} into the sandbox",
                field_text(input, "from").unwrap_or_else(|| "a workspace file".into())
            )),
            "save_file" => Some(format!(
                "Save {}",
                field_text(input, "to").unwrap_or_else(|| "a workspace file".into())
            )),
            "restore_version" => Some(
                format!(
                    "Restore {} to version {}",
                    workspace_path.unwrap_or_else(|| "a file".into()),
                    number(field(input, "version"))
                )
                .trim()
                .to_string(),
            ),
            _ => None,
        };
        if let Some(title) = title {
            return clip(&title, MAX_TITLE);
        }
    }
    let subject = field_text(input, "path").or_else(|| {
        quoted(
            field_text(input, "title")
                .or_else(|| field_text(input, "name"))
                .or_else(|| field_text(input, "query")),
        )
    });
    let base = sentence(&tool.name);
    let place = if tool.server == "otterflo" || tool.server == "opencode" {
        String::new()
    } else {
        format!(" on {}", tool.server)
    };
    let subject = subject.map(|s| format!(" {s}")).unwrap_or_default();
    clip(&format!("{base}{subject}{place}"), MAX_TITLE)
}

/// One plain sentence for an approval card.
pub fn approval_details(tool: &ToolRef, input: &Value) -> String {
    if tool.server == "sandbox" {
        let details = match tool.name.as_str() {
            "shell" => Some("It runs in the run's sandbox, which has a copy of the project's files.".to_string()),
            "edit" | "write" | "patch" => {
                Some("It changes the sandbox's copy. Changed files are saved to the workspace when the run ends.".to_string())
            }
            "read" | "glob" | "grep" => Some("It reads the sandbox's copy of the project's files.".to_string()),
            "webfetch" => Some(format!("It downloads {} from the internet.", field_text(input, "url").unwrap_or_else(|| "a page".into()))),
            "websearch" => Some("It sends the search to a web search service.".to_string()),
            "skill" => Some("It loads the skill's instructions.".to_string()),
            "external_directory" => Some("It reaches files in the sandbox outside the project folder.".to_string()),
            _ => None,
        };
        if let Some(details) = details {
            return details;
        }
    }
    if tool.server == "otterflo" {
        let path = field_text(input, "path");
        return match tool.name.as_str() {
            "write_file" => format!(
                "It saves a new version of {} in the workspace.",
                path.unwrap_or_else(|| "the file".into())
            ),
            "restore_version" => {
                format!(
                    "It rewinds {} in the workspace to an earlier version.",
                    path.unwrap_or_else(|| "the file".into())
                )
            }
            "read_file" => format!(
                "It reads {} from the workspace.",
                path.unwrap_or_else(|| "a file".into())
            ),
            "convert_document" => format!(
                "It saves {} in the workspace, made from {}.",
                field_text(input, "outputPath").unwrap_or_else(|| "a document".into()),
                path.unwrap_or_else(|| "a file".into())
            ),
            _ => "It works in the workspace as the person who started the run.".into(),
        };
    }
    if tool.server == "agent" || tool.server == "opencode" {
        return format!("It uses the agent's {} tool in the sandbox.", tool.name);
    }
    format!("It calls {} on {}.", tool.name, tool.server)
}

/// The summary for a step that finished.
pub fn success_summary(tool: &ToolRef, metadata: &Value) -> String {
    if tool.server == "sandbox"
        && tool.name == "shell"
        && let Some(exit) = field(metadata, "exit").and_then(Value::as_f64)
        && exit != 0.0
    {
        return format!(
            "Exited with code {}",
            field(metadata, "exit")
                .map(|v| v.to_string())
                .unwrap_or_default()
        );
    }
    "Done".into()
}

pub fn failure_summary(error: &Value) -> String {
    if field(error, "type").and_then(Value::as_str) == Some("aborted") {
        return "Stopped".into();
    }
    match field_text(error, "message") {
        Some(message) => clip(&first_line(&message), 200),
        None => "Failed".into(),
    }
}

fn hides(key: &str) -> bool {
    let lower = key.to_lowercase();
    [
        "token",
        "secret",
        "password",
        "passwd",
        "authorization",
        "cookie",
        "credential",
    ]
    .iter()
    .any(|word| lower.contains(word))
        || [
            "apikey",
            "api-key",
            "api_key",
            "privatekey",
            "private-key",
            "private_key",
        ]
        .iter()
        .any(|word| lower.contains(word))
}

/// A copy of a tool's input for an approval card: secrets hidden and long text cut.
pub fn safe_input(input: &Value) -> Value {
    safe(input, 0)
}

fn safe(input: &Value, depth: usize) -> Value {
    const MAX_STRING: usize = 2_000;
    if depth > 6 {
        return Value::String("…".into());
    }
    match input {
        Value::String(s) => {
            let count = s.chars().count();
            if count > MAX_STRING {
                let head: String = s.chars().take(MAX_STRING).collect();
                Value::String(format!("{head}… ({} more characters)", count - MAX_STRING))
            } else {
                input.clone()
            }
        }
        Value::Array(items) => Value::Array(
            items
                .iter()
                .take(100)
                .map(|item| safe(item, depth + 1))
                .collect(),
        ),
        Value::Object(object) => Value::Object(
            object
                .iter()
                .map(|(key, value)| {
                    (
                        key.clone(),
                        if hides(key) {
                            Value::String("[hidden]".into())
                        } else {
                            safe(value, depth + 1)
                        },
                    )
                })
                .collect(),
        ),
        _ => input.clone(),
    }
}

fn removes(key: &str) -> bool {
    let lower = key.to_lowercase();
    [
        "pass",
        "secret",
        "token",
        "authorization",
        "cookie",
        "credential",
    ]
    .iter()
    .any(|word| lower.contains(word))
        || [
            "apikey",
            "api_key",
            "api-key",
            "privatekey",
            "private_key",
            "private-key",
        ]
        .iter()
        .any(|word| lower.contains(word))
}

/// The input stored with an approval card: secrets removed and long values cut short.
pub fn redact_input(input: &Value) -> Map<String, Value> {
    let cleaned = redact(input, 0);
    match cleaned {
        Value::Object(object) => object,
        Value::Null if input.is_null() => Map::new(),
        other => {
            let mut map = Map::new();
            map.insert("value".into(), other);
            map
        }
    }
}

fn redact(value: &Value, depth: usize) -> Value {
    const MAX_STRING: usize = 2_000;
    const MAX_ITEMS: usize = 50;
    match value {
        Value::String(s) => {
            let count = s.chars().count();
            if count > MAX_STRING {
                let head: String = s.chars().take(MAX_STRING).collect();
                Value::String(format!("{head}… ({count} characters in all)"))
            } else {
                value.clone()
            }
        }
        Value::Array(_) | Value::Object(_) if depth >= 6 => Value::String("…".into()),
        Value::Array(items) => {
            let mut out: Vec<Value> = items
                .iter()
                .take(MAX_ITEMS)
                .map(|item| redact(item, depth + 1))
                .collect();
            if items.len() > MAX_ITEMS {
                out.push(Value::String(format!("… {} more", items.len() - MAX_ITEMS)));
            }
            Value::Array(out)
        }
        Value::Object(object) => Value::Object(
            object
                .iter()
                .map(|(key, item)| {
                    (
                        key.clone(),
                        if removes(key) {
                            Value::String("[removed]".into())
                        } else {
                            redact(item, depth + 1)
                        },
                    )
                })
                .collect(),
        ),
        _ => value.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::tool_ref;
    use serde_json::json;

    const SERVERS: [&str; 2] = ["otterflo", "github"];

    fn title(name: &str, input: Value) -> String {
        step_title(&tool_ref(name, SERVERS), &input, "/workspace")
    }

    #[test]
    fn gives_short_plain_titles_for_sandbox_tools() {
        assert_eq!(
            title("read", json!({ "path": "/workspace/Q4 roadmap.md" })),
            "Read Q4 roadmap.md"
        );
        assert_eq!(
            title(
                "shell",
                json!({ "command": "npm test", "description": "Run the tests" })
            ),
            "Run npm test"
        );
        assert_eq!(
            title("shell", json!({ "command": "cd app &&\nnpm run build" })),
            "Run cd app && …"
        );
        assert_eq!(
            title("shell", json!({ "command": ["bash", "-lc", "npm test"] })),
            "Run npm test"
        );
        assert_eq!(
            title("edit", json!({ "path": "/workspace/src/app.ts" })),
            "Edit src/app.ts"
        );
        assert_eq!(
            title("write", json!({ "path": "/tmp/out.txt" })),
            "Write /tmp/out.txt"
        );
        assert_eq!(
            title("glob", json!({ "pattern": "**/*.md" })),
            "Find files matching **/*.md"
        );
        assert_eq!(
            title("grep", json!({ "pattern": "TODO" })),
            "Search files for \"TODO\""
        );
        assert_eq!(
            title(
                "webfetch",
                json!({ "url": "https://example.com/docs/page" })
            ),
            "Fetch example.com"
        );
        assert_eq!(
            title(
                "patch",
                json!({ "patchText": "*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: src/b.ts\n*** End Patch" })
            ),
            "Change 2 files"
        );
        assert_eq!(
            title("skill", json!({ "id": "release-notes" })),
            "Use the release-notes skill"
        );
    }

    #[test]
    fn gives_titles_for_the_otterflo_tools() {
        assert_eq!(
            title(
                "otterflo_read_file",
                json!({ "path": "/Marketing/plan.md" })
            ),
            "Read /Marketing/plan.md"
        );
        assert_eq!(
            title(
                "otterflo_write_file",
                json!({ "path": "/Marketing/plan.md", "content": "…" })
            ),
            "Save /Marketing/plan.md"
        );
        assert_eq!(
            title("otterflo_list_files", json!({})),
            "List the team folders"
        );
        // The built-in agent's copies name the workspace file, never the sandbox's.
        assert_eq!(
            title(
                "otterflo_fetch_file",
                json!({ "from": "/Finance/q4.csv", "to": "/home/agent/scratch/q4.csv" })
            ),
            "Copy /Finance/q4.csv into the sandbox"
        );
        assert_eq!(
            title(
                "otterflo_save_file",
                json!({ "from": "/home/agent/scratch/chart.png", "to": "/Finance/chart.png" })
            ),
            "Save /Finance/chart.png"
        );
        assert_eq!(
            title("otterflo_workspace_map", json!({})),
            "Map the workspace"
        );
        assert_eq!(
            title(
                "otterflo_workspace_map",
                json!({ "path": "/Marketing", "depth": 2 })
            ),
            "Map /Marketing"
        );
        assert_eq!(
            title(
                "otterflo_describe_folder",
                json!({ "path": "/Marketing/Spring launch" })
            ),
            "Describe /Marketing/Spring launch"
        );
        assert_eq!(
            title(
                "otterflo_read_document",
                json!({ "path": "/Finance/Q4 budget.xlsx", "sheet": "Summary" })
            ),
            "Read /Finance/Q4 budget.xlsx"
        );
        assert_eq!(
            title(
                "otterflo_convert_document",
                json!({ "path": "/Finance/update.md", "to": "docx", "outputPath": "/Finance/update.docx" })
            ),
            "Save /Finance/update.docx"
        );
        assert_eq!(
            title(
                "otterflo_restore_version",
                json!({ "path": "/Marketing/plan.md", "version": 3 })
            ),
            "Restore /Marketing/plan.md to version 3"
        );
    }

    #[test]
    fn falls_back_to_the_tool_name_in_plain_words() {
        assert_eq!(
            title(
                "otterflo_create_task",
                json!({ "title": "Draft launch emails" })
            ),
            "Create task \"Draft launch emails\""
        );
        assert_eq!(
            title("github_create_issue", json!({ "title": "Fix login" })),
            "Create issue \"Fix login\" on github"
        );
    }

    #[test]
    fn keeps_titles_short() {
        assert_eq!(
            title(
                "shell",
                json!({ "command": format!("echo {}", "x".repeat(200)) })
            )
            .chars()
            .count(),
            80
        );
    }

    #[test]
    fn explains_what_the_tool_does_in_one_sentence() {
        assert_eq!(
            approval_details(
                &tool_ref("shell", SERVERS),
                &json!({ "command": "npm test" })
            ),
            "It runs in the run's sandbox, which has a copy of the project's files."
        );
        assert_eq!(
            approval_details(
                &tool_ref("otterflo_write_file", SERVERS),
                &json!({ "path": "/Marketing/plan.md" })
            ),
            "It saves a new version of /Marketing/plan.md in the workspace."
        );
        assert_eq!(
            approval_details(&tool_ref("github_create_issue", SERVERS), &json!({})),
            "It calls create_issue on github."
        );
    }

    #[test]
    fn says_how_a_step_ended() {
        assert_eq!(
            success_summary(&tool_ref("shell", SERVERS), &json!({ "exit": 0 })),
            "Done"
        );
        assert_eq!(
            success_summary(&tool_ref("shell", SERVERS), &json!({ "exit": 2 })),
            "Exited with code 2"
        );
        assert_eq!(
            success_summary(&tool_ref("read", SERVERS), &json!({})),
            "Done"
        );
        assert_eq!(
            failure_summary(&json!({ "type": "aborted", "message": "Step interrupted" })),
            "Stopped"
        );
        assert_eq!(
            failure_summary(
                &json!({ "type": "tool.execution", "message": "File not found\nat line 3" })
            ),
            "File not found …"
        );
    }

    #[test]
    fn hides_secrets_and_cuts_long_text_on_cards() {
        let input = safe_input(&json!({
            "path": "/a.md",
            "content": "x".repeat(2_100),
            "headers": { "Authorization": "Bearer abc", "X-Api-Key": "k" },
            "nested": [{ "password": "p", "token": "t", "name": "ok" }],
        }));
        assert_eq!(input["path"], "/a.md");
        assert!(
            input["content"]
                .as_str()
                .unwrap()
                .ends_with("… (100 more characters)")
        );
        assert_eq!(
            input["headers"],
            json!({ "Authorization": "[hidden]", "X-Api-Key": "[hidden]" })
        );
        assert_eq!(
            input["nested"],
            json!([{ "password": "[hidden]", "token": "[hidden]", "name": "ok" }])
        );
    }

    #[test]
    fn removes_secrets_and_cuts_long_values_for_the_api() {
        let list: Vec<i32> = (0..60).collect();
        let input = redact_input(&json!({
            "path": "/a.md",
            "apiKey": "sk-1",
            "nested": { "password": "p", "ok": 1 },
            "content": "x".repeat(3000),
            "list": list,
        }));
        assert_eq!(input["apiKey"], "[removed]");
        assert_eq!(input["nested"], json!({ "password": "[removed]", "ok": 1 }));
        assert!(
            input["content"]
                .as_str()
                .unwrap()
                .ends_with("… (3000 characters in all)")
        );
        assert_eq!(input["list"].as_array().unwrap().len(), 51);
        assert_eq!(
            Value::Object(redact_input(&json!("just text"))),
            json!({ "value": "just text" })
        );
        assert_eq!(Value::Object(redact_input(&Value::Null)), json!({}));
    }
}
