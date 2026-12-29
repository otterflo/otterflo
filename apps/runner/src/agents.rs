//! The agents the runner starts over ACP, the built-in one included, each as a small config:
//! its image, how it starts, how the run's model and rules reach it. Their versions come from
//! sandbox/versions.ts, as the Makefile's do (build.rs).

use crate::harness::HarnessRun;
use crate::rules::{
    CONFIG_DIR, Rule, Rules, ToolRef, is_sandbox_rule_key, mcp_server_names, plan_permissions,
    rule_for,
};
use crate::sandbox::SandboxFile;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

// From sandbox/versions.ts, where the sandbox images' versions are set (build.rs).
pub const OPENCODE_VERSION: &str = env!("OTTERFLO_OPENCODE_VERSION");
pub const CLAUDE_CODE_VERSION: &str = env!("OTTERFLO_CLAUDE_CODE_VERSION");
pub const CODEX_VERSION: &str = env!("OTTERFLO_CODEX_VERSION");
/// The built-in agent's image (apps/agent), versioned beside the coding agents.
pub const OTTERFLO_AGENT_VERSION: &str = env!("OTTERFLO_BUILT_IN_VERSION");
/// The built-in agent's home, where its scratch folder is. It works in the workspace, as coding
/// agents do (contracts/builtin-agent.md, "Sandbox").
pub const BUILT_IN_HOME: &str = "/home/agent";
/// The built-in agent's run file (contracts/builtin-agent.md).
pub const BUILT_IN_RUN_FILE: &str = "/etc/otterflo/run/run.json";

/// How long an agent waits for one MCP tool call: longer than the MCP server holds a call for
/// an approval, so the agent hears the server's answer.
pub const MCP_TOOL_TIMEOUT_MS: u64 = 10 * 60_000;

// In a folder of their own under the config folder: the sandbox images keep OpenCode's own
// config folder (OPENCODE_CONFIG_DIR, root's) at /etc/otterflo/opencode, so this one can be a
// volume without hiding it. The rules keep the agent out of all of /etc/otterflo.
pub const OPENCODE_CONFIG_PATH: &str = "/etc/otterflo/run/opencode.json";
pub const OPENCODE_INSTRUCTIONS_PATH: &str = "/etc/otterflo/run/instructions.md";
pub const CLAUDE_MANAGED_SETTINGS_PATH: &str = "/etc/claude-code/managed-settings.json";
/// OpenCode's provider id for an `openai-compatible` model from the workspace's settings.
pub const COMPATIBLE_PROVIDER_ID: &str = "workspace";

pub struct AcpAgent {
    /// The harness id, as in packages/agent-registry.
    pub id: &'static str,
    pub name: &'static str,
    pub image: String,
    /// The command that speaks ACP on stdin and stdout.
    pub command: Vec<String>,
    /// Model providers it can use. Empty means any.
    pub providers: &'static [&'static str],
    /// The agent's environment: the model's (proxy) key and endpoint, and its own settings.
    pub env: fn(&HarnessRun) -> BTreeMap<String, String>,
    /// Files written before it starts: its settings, rules and instructions.
    pub files: fn(&HarnessRun) -> Result<Vec<SandboxFile>, String>,
    /// The ACP auth method to call `authenticate` with, when the agent offers it.
    pub auth_method: Option<&'static str>,
    /// The session mode that makes the agent ask before it acts.
    pub mode: fn(&HarnessRun) -> Option<String>,
    /// The value of the agent's `model` option for the run's model.
    pub model: fn(&HarnessRun) -> Option<String>,
    /// Its tool calls name their MCP tool in `_meta.otterflo` (the built-in agent): steps are
    /// told apart by that only, and it says what each call changed. Never trusted from coding
    /// agents, whose `_meta` could pass a shell call off as an allowed Otterflo tool.
    pub tools_from_meta: bool,
    /// A failed prompt's message is the run's error word for word: the agent writes it for people.
    pub plain_errors: bool,
    /// Installed in the sandbox as it starts, before the agent runs, instead of in its image:
    /// Claude Code on E2B (`agent_install.rs`). None: the image has it.
    pub install: Option<crate::agent_install::StartInstall>,
}

fn servers(run: &HarnessRun) -> Vec<&str> {
    run.mcp_servers
        .iter()
        .map(|server| server.name.as_str())
        .collect()
}

/// OpenCode's provider and model id for the run's model.
pub fn opencode_model(run: &HarnessRun) -> Result<(String, String), String> {
    if run.model.provider.is_empty() || run.model.id.is_empty() {
        return Err("The run has no model.".into());
    }
    let provider = if run.model.provider == "openai-compatible" {
        COMPATIBLE_PROVIDER_ID.to_string()
    } else {
        run.model.provider.clone()
    };
    Ok((provider, run.model.id.clone()))
}

fn provider_config(run: &HarnessRun) -> Result<Value, String> {
    let model = &run.model;
    let mut settings = Map::new();
    if let Some(key) = &model.api_key {
        settings.insert("apiKey".into(), json!(key));
    }
    if let Some(base) = &model.base_url {
        settings.insert("baseURL".into(), json!(base));
    }
    if model.provider == "openai-compatible" {
        if model.base_url.is_none() {
            return Err("An openai-compatible model needs a base URL.".into());
        }
        return Ok(json!({
            "name": "Workspace model",
            "package": "@opencode/ai/providers/openai-compatible",
            "settings": settings,
            "models": { (model.id.clone()): { "name": model.id } },
        }));
    }
    // OpenCode talks to OpenAI over a WebSocket by default; proxies only speak HTTP.
    if model.provider == "openai" && model.base_url.is_some() {
        settings.insert("transport".into(), json!("http"));
    }
    Ok(json!({ "settings": settings }))
}

/// The run's OpenCode config: its model, its rules and its policies. Written to a file the agent
/// can read but not change. Over ACP the session gets the MCP servers itself.
pub fn opencode_config(run: &HarnessRun) -> Result<Value, String> {
    let (provider, id) = opencode_model(run)?;
    let plan = plan_permissions(&run.rules, servers(run));
    let mut policies = vec![
        // Only the run's model: no other provider OpenCode knows about, and no hosted free tier.
        json!({ "action": "provider.use", "resource": "*", "effect": "deny" }),
        json!({ "action": "provider.use", "resource": provider, "effect": "allow" }),
        json!({ "action": "integration.connect", "resource": "*", "effect": "deny" }),
        json!({ "action": "mcp.use", "resource": "*", "effect": "deny" }),
    ];
    for (_, name) in mcp_server_names(servers(run)) {
        policies.push(json!({ "action": "mcp.use", "resource": name, "effect": "allow" }));
    }
    policies.extend(
        plan.policies
            .iter()
            .map(|policy| serde_json::to_value(policy).unwrap_or_default()),
    );
    Ok(json!({
        "$schema": "https://opencode.ai/config.json",
        "model": format!("{provider}/{id}"),
        "default_agent": "build",
        "share": "disabled",
        "update": "disable",
        "snapshots": false,
        "formatter": false,
        "websearch": false,
        "instructions": [OPENCODE_INSTRUCTIONS_PATH],
        "providers": { (provider.clone()): provider_config(run)? },
        "permissions": plan.permissions,
        "policies": policies,
    }))
}

/// A workspace path inside the run's folder, as the agent finds it under its working folder.
fn in_workdir(workdir: &str, folder: &str, path: &str) -> String {
    let folder = folder.trim_end_matches('/');
    let workdir = workdir.trim_end_matches('/');
    match path.strip_prefix(folder) {
        Some("") => workdir.to_string(),
        Some(rest) if rest.starts_with('/') || folder.is_empty() => {
            format!("{workdir}/{}", rest.trim_start_matches('/'))
        }
        _ => path.to_string(),
    }
}

/// "a, b and c".
fn words(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// What a lead is told (contracts/agent-swarms.md, "A helper's agent"): it may split its work into
/// helpers, and it ends its turn while they work.
pub const LEAD_LINES: [&str; 2] = [
    "- You can split work into helpers with start_helpers: each gets a task, its own sandbox and a part of your budget. Give each one a scope, the paths it may change. For several helpers on one document, give each its own part file (such as sections/2-pricing.md) and combine the parts yourself once they are back.",
    "- When you've started helpers and have nothing else to do, end your turn: Otterflo wakes you with their results. Don't wait for them in a loop.",
];

/// Ambient instructions for the agent, next to any AGENTS.md in the project.
pub fn instructions(run: &HarnessRun) -> String {
    let mut lines = vec!["# Working in Otterflo".to_string(), String::new()];
    let view = crate::workspace_view::of_run(&run.run_id);
    let swarm = run.swarm.as_ref().map(|swarm| &swarm.context);
    // A helper changes only its scope (contracts/agent-swarms.md, "Scope").
    let scope = run.scope();
    match &run.files {
        // The workspace view (contracts/workspace-view.md, "Runs").
        Some(_) if view.is_some() => {
            let task = view.as_ref().and_then(|view| view.write_under.as_ref());
            lines.push(format!(
                "- {} is the workspace: every folder you can open is there, read as you go.",
                crate::workspace_view::MOUNTPOINT
            ));
            match (task, scope) {
                (Some(folder), Some(scope)) => {
                    let paths: Vec<String> = scope
                        .write
                        .iter()
                        .map(|path| in_workdir(&run.workdir, folder, path))
                        .collect();
                    lines.push(format!(
                        "- Your working folder, {}, is the workspace folder {folder}. As a helper you can change files only in {}; everything else is read-only.",
                        run.workdir,
                        words(&paths)
                    ));
                    lines.push(
                        "- When you finish, the files you changed or created there are saved back to the workspace. Each change shows in History, where people can undo it."
                            .into(),
                    );
                }
                (Some(folder), None) => {
                    lines.push(format!(
                        "- Your working folder, {}, is the workspace folder {folder}. You can change files only there; other folders are read-only.",
                        run.workdir
                    ));
                    lines.push(
                        "- When you finish, the files you changed or created there are saved back to the workspace. Each change shows in History, where people can undo it."
                            .into(),
                    );
                }
                (None, _) => lines.push(
                    "- It is read-only here: change workspace files with the otterflo tools."
                        .into(),
                ),
            }
        }
        Some(files) => {
            lines.push(format!(
                "- Your working folder, {}, holds a copy of the workspace folder {}.",
                run.workdir, files.folder
            ));
            match scope {
                Some(scope) if scope.write.is_empty() => lines.push(
                    "- As a helper you may change no files here: what you change in your working folder is not saved."
                        .into(),
                ),
                Some(scope) => {
                    let paths: Vec<String> = scope
                        .write
                        .iter()
                        .map(|path| in_workdir(&run.workdir, &files.folder, path))
                        .collect();
                    lines.push(format!(
                        "- As a helper you may change only {}. When you finish, the files you changed or created there are saved back to the workspace, and each change shows in History, where people can undo it; changes anywhere else are not saved.",
                        words(&paths)
                    ));
                }
                None => lines.push(
                    "- When you finish, the files you changed or created there are saved back to the workspace. Each change shows in History, where people can undo it."
                        .into(),
                ),
            }
        }
        None => lines.push(format!(
            "- Your working folder is {}. It is not saved anywhere when the run ends.",
            run.workdir
        )),
    }
    if let Some(scope) = scope.filter(|scope| !scope.shared.is_empty()) {
        lines.push(format!(
            "- {} {} shared with other helpers: change {} only with the otterflo write_file tool and baseVersion, never in your working folder.",
            words(&scope.shared),
            if scope.shared.len() == 1 { "is" } else { "are" },
            if scope.shared.len() == 1 { "it" } else { "them" },
        ));
    }
    if run
        .mcp_servers
        .iter()
        .any(|server| server.name == "otterflo")
    {
        lines.push(
            "- Use the otterflo tools for other workspace files, tasks and connections.".into(),
        );
    }
    // Installs reach the package registries only (contracts/agent-runs.md, "Registry proxy").
    if crate::registry_proxy::has(&run.run_id) {
        lines.push("- This sandbox has no internet, except package installs: npm, pnpm, Yarn, pip, uv and Cargo reach their public registries (npm, PyPI, crates.io), and the Go module proxy and RubyGems are open too. Git dependencies, private registries and other downloads fail.".into());
    }
    // A run that may start helpers (contracts/agent-swarms.md, "A helper's agent"); a helper's own
    // lines come with its task's instruction.
    if swarm.is_some_and(|swarm| swarm.can_start_helpers) {
        lines.extend(LEAD_LINES.iter().map(|line| line.to_string()));
    }
    lines.push("- Nobody can answer questions while you work. If you need something, say what in your last message.".into());
    match swarm.and_then(|swarm| swarm.helper.as_ref()).filter(|_| scope.is_some()) {
        Some(helper) => lines.push(format!(
            "- End with a short, plain summary of what you did: it goes back to {}, which started you.",
            helper.lead_agent
        )),
        None => lines.push("- End with a short, plain summary of what you did.".into()),
    }
    lines.push(String::new());
    lines.join("\n")
}

/// Claude Code's built-in tools and the Otterflo tool each one is.
const CLAUDE_TOOLS: [(&str, &str, &str); 10] = [
    ("Bash", "shell", "shell"),
    ("Edit", "edit", "edit"),
    ("Write", "write", "edit"),
    ("NotebookEdit", "edit", "edit"),
    ("Read", "read", "read"),
    ("Glob", "glob", "glob"),
    ("Grep", "grep", "grep"),
    ("WebFetch", "webfetch", "webfetch"),
    ("WebSearch", "websearch", "websearch"),
    ("Skill", "skill", "skill"),
];

/// Claude Code's tools that start or reach other agents, or take the run out of the folder and
/// the view Otterflo set up (`EnterWorktree` makes a git worktree under `.claude/worktrees/` and
/// moves the session there): denied on the workspace's keys. `ExitWorktree` needs no rule: it only
/// leaves a worktree the session's own `EnterWorktree` made, and does nothing otherwise.
pub const CLAUDE_SUBAGENT_TOOLS: [&str; 4] = ["Agent", "Workflow", "SendMessage", "EnterWorktree"];

/// Run rules as Claude Code managed settings, which outrank a workspace's own settings. Claude
/// Code checks deny, then ask, then allow.
pub fn claude_managed_settings(rules: &Rules, servers: &[&str]) -> Value {
    let mut allow: Vec<String> = Vec::new();
    let mut ask: Vec<String> = Vec::new();
    let mut deny: Vec<String> = Vec::new();
    let mut put = |rule: Rule, name: String| match rule {
        Rule::Allowed => allow.push(name),
        Rule::Ask => ask.push(name),
        Rule::Off => deny.push(name),
    };
    for (tool, name, key) in CLAUDE_TOOLS {
        put(
            rule_for(&ToolRef::sandbox(name, key), rules),
            tool.to_string(),
        );
    }
    // MCP tools with a rule of their own. The rest fall to Claude Code's default, which asks, and
    // the harness answers by the run's rules. Only a server-wide allow is written: a server-wide
    // ask or deny would beat every allow for one of its tools.
    for (original, _) in mcp_server_names(servers.iter().copied()) {
        let server: String = original
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let mut tools: Vec<String> = Vec::new();
        for (key, _) in rules.iter() {
            let tool = match key.find(':') {
                Some(colon) if colon > 0 => key[..colon]
                    .eq_ignore_ascii_case(&original)
                    .then(|| key[colon + 1..].to_string()),
                _ if key != "*" && !is_sandbox_rule_key(key) => Some(key.to_string()),
                _ => None,
            };
            if let Some(tool) = tool.filter(|t| !tools.contains(t)) {
                tools.push(tool);
            }
        }
        for tool in tools {
            let rule = rule_for(&ToolRef::new(&tool, &tool, original.as_str()), rules);
            if tool == "*" {
                if rule == Rule::Allowed {
                    put(rule, format!("mcp__{server}__*"));
                }
            } else {
                put(rule, format!("mcp__{server}__{tool}"));
            }
        }
    }
    // Nobody can answer Claude's questions during a run; it says what it needs instead.
    deny.push("AskUserQuestion".into());
    // Its own subagents stay off on the workspace's keys: helpers are how a run fans out, its
    // background subagents outlive the run's turn, and SendMessage reaches past the run
    // (contracts/agent-swarms.md, "An agent's own subagents inside one run"). So do its worktrees:
    // the run stays in the folder and the view Otterflo set up, which save-back reads
    // (contracts/agent-runs.md, "A coding agent's run"). On a person's own cloud machine they are
    // the person's agent's features (`machines::harden_settings`).
    deny.extend(CLAUDE_SUBAGENT_TOOLS.iter().map(|tool| tool.to_string()));
    json!({
        "permissions": {
            "allow": allow,
            "ask": ask,
            "deny": deny,
            "defaultMode": "default",
            "disableBypassPermissionsMode": "disable",
            "disableAutoMode": "disable",
        },
        // Only these rules count: a workspace's .claude/settings.json can't add allow rules or hooks.
        "allowManagedPermissionRulesOnly": true,
        "allowManagedHooksOnly": true,
    })
}

/// Codex's modes are coarse: `read-only` asks before edits and commands, and `workspace-write`
/// edits and runs commands without asking. It is `workspace-write` when commands and edits are
/// both Allowed, whatever `webfetch` says: what the sandbox reaches on the network is the
/// sandbox's own matter, not Codex's mode.
pub fn codex_mode(rules: &Rules) -> &'static str {
    let all = ["shell", "edit"]
        .iter()
        .all(|name| rule_for(&ToolRef::sandbox(name, name), rules) == Rule::Allowed);
    if all { "workspace-write" } else { "read-only" }
}

fn opencode_env(_: &HarnessRun) -> BTreeMap<String, String> {
    BTreeMap::from([(
        "OPENCODE_CONFIG".to_string(),
        OPENCODE_CONFIG_PATH.to_string(),
    )])
}

fn opencode_files(run: &HarnessRun) -> Result<Vec<SandboxFile>, String> {
    let config = opencode_config(run)?;
    let mut files = vec![
        SandboxFile::read_only(
            OPENCODE_CONFIG_PATH,
            serde_json::to_vec_pretty(&config).unwrap_or_default(),
        ),
        SandboxFile::read_only(OPENCODE_INSTRUCTIONS_PATH, instructions(run)),
    ];
    // In Claude Code's skills folder, which OpenCode reads (contracts/skills.md, "Delivery").
    files.extend(crate::skills::agent_files(run, "opencode"));
    Ok(files)
}

/// What every run of Claude Code's gets in its environment, on a person's cloud machine too:
/// its to-do tools (`TodoWrite`, or the Task tools), which it offers by default only on some
/// models, so its plan reaches the run as ACP `plan` updates (`plan.updated`).
const CLAUDE_RUN_ENV: [(&str, &str); 1] = [("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1")];

fn claude_env(run: &HarnessRun) -> BTreeMap<String, String> {
    let mut env = claude_model_env(run);
    for (name, value) in CLAUDE_RUN_ENV {
        env.insert(name.into(), value.into());
    }
    env
}

fn claude_model_env(run: &HarnessRun) -> BTreeMap<String, String> {
    // On a person's cloud machine: their own sign-in, nothing about a model or a key
    // (contracts/agent-runs.md, "A run on the machine").
    if let Some(env) = crate::machines::agent_env(&run.run_id) {
        return env;
    }
    let mut env = BTreeMap::new();
    if let Some(key) = &run.model.api_key {
        env.insert("ANTHROPIC_API_KEY".into(), key.clone());
    }
    // The API root without /v1, as Claude Code expects it (it adds /v1/messages).
    if let Some(base) = &run.model.base_url {
        env.insert("ANTHROPIC_BASE_URL".into(), base.clone());
    }
    // The adapter lists aliases (opus, sonnet), so the exact model goes here. Its small, fast
    // model (titles, summaries, quick checks) is the run's fast model.
    let fast = run
        .model
        .fast_id
        .clone()
        .unwrap_or_else(|| run.model.id.clone());
    env.insert("ANTHROPIC_MODEL".into(), run.model.id.clone());
    env.insert("ANTHROPIC_DEFAULT_HAIKU_MODEL".into(), fast.clone());
    env.insert("ANTHROPIC_SMALL_FAST_MODEL".into(), fast);
    // A tool call the MCP server holds for an approval can take minutes.
    env.insert("MCP_TOOL_TIMEOUT".into(), MCP_TOOL_TIMEOUT_MS.to_string());
    env.insert("CLAUDE_AGENT_ACP_PROTOCOL".into(), "v1".into());
    // The model proxy lets few betas through (prompt caching, context windows and context
    // management), so Claude Code leaves out the experimental ones and the fields they bring
    // instead of having calls refused. Tool search needs one of them, and tool_reference blocks
    // the proxy refuses, so it is off too: Claude Code declares every tool in full.
    env.insert("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS".into(), "1".into());
    env.insert("ENABLE_TOOL_SEARCH".into(), "false".into());
    env
}

/// Claude Code's settings for a run: its rules (`claude_managed_settings`), and its thinking
/// summarized (`showThinkingSummaries`) rather than left out, so the run passes it on as
/// `thought.delta`.
fn claude_run_settings(rules: &Rules, servers: &[&str]) -> Value {
    let mut settings = claude_managed_settings(rules, servers);
    settings["showThinkingSummaries"] = json!(true);
    settings
}

fn claude_files(run: &HarnessRun) -> Result<Vec<SandboxFile>, String> {
    let mut settings = claude_run_settings(&run.rules, &servers(run));
    // The run's skills, in its user skills folder; on a person's cloud machine in the managed
    // one (contracts/skills.md, "Delivery").
    let skills = crate::skills::agent_files(run, "claude-code");
    // On a person's cloud machine the instructions are managed too, so nothing is written in the
    // person's Claude Code folder, and the settings keep the folder and other boxes out.
    if crate::machines::is_machine_run(&run.run_id) {
        crate::machines::harden_settings(&mut settings);
        let mut files = vec![
            SandboxFile::read_only(
                CLAUDE_MANAGED_SETTINGS_PATH,
                serde_json::to_vec_pretty(&settings).unwrap_or_default(),
            ),
            SandboxFile::read_only("/etc/claude-code/CLAUDE.md", instructions(run)),
        ];
        files.extend(skills);
        return Ok(files);
    }
    let mut files = vec![
        SandboxFile::read_only(
            CLAUDE_MANAGED_SETTINGS_PATH,
            serde_json::to_vec_pretty(&settings).unwrap_or_default(),
        ),
        SandboxFile::new("/home/agent/.claude/CLAUDE.md", instructions(run)),
    ];
    files.extend(skills);
    Ok(files)
}

fn codex_env(run: &HarnessRun) -> BTreeMap<String, String> {
    let mut env = BTreeMap::new();
    if let Some(key) = &run.model.api_key {
        env.insert("CODEX_API_KEY".into(), key.clone());
    }
    if let Some(base) = &run.model.base_url {
        env.insert("OPENAI_BASE_URL".into(), base.clone());
    }
    env.insert("INITIAL_AGENT_MODE".into(), codex_mode(&run.rules).into());
    env.insert("NO_BROWSER".into(), "1".into());
    env
}

/// OpenCode over ACP (`opencode acp`).
pub fn opencode() -> AcpAgent {
    AcpAgent {
        id: "opencode",
        name: "OpenCode",
        image: format!("otterflo-sandbox:opencode-{OPENCODE_VERSION}"),
        command: vec!["opencode".into(), "acp".into()],
        providers: &[],
        env: opencode_env,
        files: opencode_files,
        auth_method: None,
        mode: |_| Some("build".into()),
        model: |run| {
            opencode_model(run)
                .ok()
                .map(|(provider, id)| format!("{provider}/{id}"))
        },
        tools_from_meta: false,
        plain_errors: false,
        install: None,
    }
}

/// Claude Code, through @agentclientprotocol/claude-agent-acp.
pub fn claude_code() -> AcpAgent {
    AcpAgent {
        id: "claude-code",
        name: "Claude Code",
        image: format!("otterflo-sandbox:claude-code-{CLAUDE_CODE_VERSION}"),
        command: vec!["claude-agent-acp".into()],
        providers: &["anthropic"],
        env: claude_env,
        files: claude_files,
        auth_method: None,
        // "Manual": asks before edits and commands. The adapter starts in "auto".
        mode: |_| Some("default".into()),
        model: |_| None,
        tools_from_meta: false,
        plain_errors: false,
        install: None,
    }
}

/// Codex, through @agentclientprotocol/codex-acp. Wired but not verified, so the runner doesn't
/// offer it.
pub fn codex() -> AcpAgent {
    AcpAgent {
        id: "codex",
        name: "Codex",
        image: format!("otterflo-sandbox:codex-{CODEX_VERSION}"),
        command: vec!["codex-acp".into()],
        providers: &["openai"],
        env: codex_env,
        files: |run| {
            let mut files = vec![SandboxFile::new(
                "/home/agent/.codex/AGENTS.md",
                instructions(run),
            )];
            // In its own skills folder (contracts/skills.md, "Delivery").
            files.extend(crate::skills::agent_files(run, "codex"));
            Ok(files)
        },
        auth_method: Some("api-key"),
        mode: |run| Some(codex_mode(&run.rules).into()),
        model: |run| Some(run.model.id.clone()),
        tools_from_meta: false,
        plain_errors: false,
        install: None,
    }
}

/// Otterflo's built-in agent, as its own sandbox image speaking ACP (contracts/builtin-agent.md).
/// It works in the sandbox a coding agent gets, with its own tools and the workspace's MCP tools;
/// its tool calls name their tool in `_meta.otterflo`, and its sandbox tools ask for permission
/// as coding agents' do.
pub fn otterflo_agent() -> AcpAgent {
    AcpAgent {
        id: crate::protocol::BUILT_IN_HARNESS,
        name: "Otterflo",
        image: format!("otterflo-sandbox:agent-{OTTERFLO_AGENT_VERSION}"),
        command: vec!["otterflo-agent".into()],
        // Every provider the model proxy routes.
        providers: &[],
        env: |_| {
            BTreeMap::from([(
                "OTTERFLO_RUN_FILE".to_string(),
                BUILT_IN_RUN_FILE.to_string(),
            )])
        },
        files: |run| match &run.run_file {
            Some(file) => Ok(vec![SandboxFile::read_only(
                BUILT_IN_RUN_FILE,
                serde_json::to_vec_pretty(file).unwrap_or_default(),
            )]),
            None => Err("The built-in agent's run has no run file.".into()),
        },
        auth_method: None,
        mode: |_| None,
        model: |_| None,
        tools_from_meta: true,
        plain_errors: true,
        install: None,
    }
}

/// Where the run's config lives, for messages.
pub const fn config_dir() -> &'static str {
    CONFIG_DIR
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::harness::{HarnessFiles, HarnessModel, McpServer};
    use crate::rules::Rule::{Allowed, Ask, Off};
    use crate::rules::rules;
    use crate::sandbox::SandboxNetwork;

    pub fn run(model: HarnessModel, rules: Rules) -> HarnessRun {
        HarnessRun {
            run_id: "run-7".into(),
            instruction: "Fix the failing test.".into(),
            workdir: "/workspace".into(),
            model,
            mcp_servers: vec![McpServer {
                name: "otterflo".into(),
                url: "http://mcp.otterflo.internal/mcp".into(),
                headers: vec![("Authorization".into(), "Bearer mcp-run-token".into())],
            }],
            rules,
            live_rules: None,
            files: None,
            network: SandboxNetwork::Internal,
            labels: BTreeMap::new(),
            run_file: None,
            workspace_map: None,
            agent_files: None,
            skills: None,
            session: None,
            images: Vec::new(),
            swarm: None,
            inbox: None,
        }
    }

    pub fn model(provider: &str, id: &str, key: Option<&str>, base: Option<&str>) -> HarnessModel {
        HarnessModel {
            provider: provider.into(),
            id: id.into(),
            api_key: key.map(str::to_string),
            base_url: base.map(str::to_string),
            fast_id: None,
            images: true,
        }
    }

    #[test]
    fn configures_an_anthropic_model_with_the_proxy_key_in_the_provider_settings() {
        let config = opencode_config(&run(
            model(
                "anthropic",
                "claude-opus-5-5",
                Some("ofp_token"),
                Some("http://models.otterflo.internal:4310"),
            ),
            rules(&[("*", Ask)]),
        ))
        .unwrap();
        assert_eq!(config["model"], "anthropic/claude-opus-5-5");
        assert_eq!(
            config["providers"]["anthropic"]["settings"],
            json!({ "apiKey": "ofp_token", "baseURL": "http://models.otterflo.internal:4310" })
        );
        assert_eq!(config["share"], "disabled");
        assert_eq!(config["websearch"], false);
        let policies = config["policies"].as_array().unwrap();
        assert!(
            policies
                .contains(&json!({ "action": "provider.use", "resource": "*", "effect": "deny" }))
        );
        assert!(policies.contains(
            &json!({ "action": "provider.use", "resource": "anthropic", "effect": "allow" })
        ));
        assert!(
            policies.contains(
                &json!({ "action": "mcp.use", "resource": "otterflo", "effect": "allow" })
            )
        );
        // Over ACP the session gets the MCP servers.
        assert!(config.get("mcp").is_none());
    }

    #[test]
    fn sends_openai_over_http_through_another_base_url_and_defines_compatible_models() {
        let config = opencode_config(&run(
            model(
                "openai",
                "gpt-6.1-sol",
                None,
                Some("https://gateway.example/v1"),
            ),
            Rules::new(),
        ))
        .unwrap();
        assert_eq!(
            config["providers"],
            json!({ "openai": { "settings": { "baseURL": "https://gateway.example/v1", "transport": "http" } } })
        );
        let compatible = run(
            model(
                "openai-compatible",
                "qwen3-coder",
                Some("local"),
                Some("http://gpu-box:8000/v1"),
            ),
            Rules::new(),
        );
        let config = opencode_config(&compatible).unwrap();
        assert_eq!(config["model"], "workspace/qwen3-coder");
        assert_eq!(
            config["providers"],
            json!({ "workspace": {
                "name": "Workspace model", "package": "@opencode/ai/providers/openai-compatible",
                "settings": { "apiKey": "local", "baseURL": "http://gpu-box:8000/v1" }, "models": { "qwen3-coder": { "name": "qwen3-coder" } },
            } })
        );
        let error = opencode_config(&run(
            model("openai-compatible", "x", None, None),
            Rules::new(),
        ))
        .unwrap_err();
        assert!(error.contains("needs a base URL"));
    }

    #[test]
    fn tells_the_agent_where_its_files_come_from() {
        let mut with_files = run(model("anthropic", "m", None, None), Rules::new());
        with_files.files = Some(HarnessFiles {
            storage_url: "x".into(),
            folder: "/Marketing/Spring launch".into(),
            tokens: crate::storage::testing::tokens(&["t"]),
            retry: crate::workspace::DEFAULT_RETRY,
        });
        let text = instructions(&with_files);
        assert!(
            text.contains(
                "/workspace, holds a copy of the workspace folder /Marketing/Spring launch"
            )
        );
        assert!(text.contains("otterflo tools"));
        assert!(text.contains("Nobody can answer questions"));
    }

    fn swarm(context: crate::protocol::SwarmContext) -> Option<crate::harness::RunSwarm> {
        struct NoTurns;
        #[async_trait::async_trait]
        impl crate::turns::Turns for NoTurns {
            fn first(&self) -> u64 {
                1
            }
            fn begin(&self, _: bool) {}
            async fn cut(&self) -> crate::turns::Cut {
                futures::future::pending().await
            }
            async fn ended(&self, _: u64, _: &str, _: Option<String>) -> crate::api::TurnAnswer {
                crate::api::TurnAnswer::Finish
            }
        }
        Some(crate::harness::RunSwarm {
            context,
            turns: std::sync::Arc::new(NoTurns),
            history: Vec::new(),
        })
    }

    /// contracts/agent-swarms.md, "A helper's agent": a run that may start helpers is told how,
    /// and a helper what its copy saves: its scope only, in its working folder's terms.
    #[test]
    fn tells_a_lead_about_helpers_and_a_helper_its_scope() {
        let files = |folder: &str| HarnessFiles {
            storage_url: "http://storage".into(),
            folder: folder.into(),
            tokens: crate::storage::testing::tokens(&["t"]),
            retry: crate::workspace::DEFAULT_RETRY,
        };
        let mut lead = run(model("anthropic", "m", None, None), Rules::new());
        lead.files = Some(files("/Engineering"));
        let plain = instructions(&lead);
        assert!(!plain.contains("start_helpers"));
        lead.swarm = swarm(crate::protocol::SwarmContext {
            role: "lead".into(),
            depth: 0,
            can_start_helpers: true,
            helper: None,
            wake: None,
        });
        let text = instructions(&lead);
        for line in LEAD_LINES {
            assert!(text.contains(line), "{text}");
        }
        assert!(text.contains(
            "saved back to the workspace. Each change shows in History, where people can undo it."
        ));

        let mut helper = run(model("anthropic", "m", None, None), Rules::new());
        helper.files = Some(files("/Engineering/web"));
        helper.swarm = swarm(crate::protocol::SwarmContext {
            role: "helper".into(),
            depth: 1,
            can_start_helpers: false,
            helper: Some(crate::protocol::SwarmHelper {
                lead_agent: "Claude Code".into(),
                scope: crate::protocol::HelperScope {
                    write: vec![
                        "/Engineering/web/src/pricing".into(),
                        "/Engineering/web/README.md".into(),
                    ],
                    shared: vec!["/Engineering/web/prices.json".into()],
                },
                combine: "lead_branch".into(),
            }),
            wake: None,
        });
        let text = instructions(&helper);
        assert!(!text.contains("start_helpers"), "{text}");
        assert!(
            text.contains("- As a helper you may change only /workspace/src/pricing and /workspace/README.md. When you finish, the files you changed or created there are saved back to the workspace, and each change shows in History, where people can undo it; changes anywhere else are not saved."),
            "{text}"
        );
        assert!(
            text.contains("- /Engineering/web/prices.json is shared with other helpers: change it only with the otterflo write_file tool and baseVersion, never in your working folder."),
            "{text}"
        );
        assert!(
            text.contains("- End with a short, plain summary of what you did: it goes back to Claude Code, which started you."),
            "{text}"
        );
        // A helper given nothing to write.
        if let Some(swarm) = helper.swarm.as_mut() {
            swarm.context.helper.as_mut().unwrap().scope = crate::protocol::HelperScope::default();
        }
        assert!(instructions(&helper).contains("As a helper you may change no files here"));
    }

    #[test]
    fn puts_each_claude_tool_in_one_list() {
        let r = rules(&[
            ("*", Allowed),
            ("shell", Ask),
            ("webfetch", Off),
            ("write_file", Ask),
            ("otterflo:restore_version", Off),
        ]);
        let settings = claude_managed_settings(&r, &["otterflo"]);
        assert_eq!(
            settings["permissions"]["allow"],
            json!([
                "Edit",
                "Write",
                "NotebookEdit",
                "Read",
                "Glob",
                "Grep",
                "WebSearch",
                "Skill"
            ])
        );
        assert_eq!(
            settings["permissions"]["ask"],
            json!(["Bash", "mcp__otterflo__write_file"])
        );
        assert_eq!(
            settings["permissions"]["deny"],
            json!([
                "WebFetch",
                "mcp__otterflo__restore_version",
                "AskUserQuestion",
                "Agent",
                "Workflow",
                "SendMessage",
                "EnterWorktree"
            ])
        );
    }

    #[test]
    fn writes_a_server_wide_allow_but_never_a_server_wide_ask_or_deny() {
        let allowed = claude_managed_settings(
            &rules(&[("*", Ask), ("otterflo:*", Allowed)]),
            &["otterflo"],
        );
        assert!(
            allowed["permissions"]["allow"]
                .as_array()
                .unwrap()
                .contains(&json!("mcp__otterflo__*"))
        );
        let off = claude_managed_settings(
            &rules(&[
                ("*", Ask),
                ("otterflo:*", Off),
                ("otterflo:read_file", Allowed),
            ]),
            &["otterflo"],
        );
        assert_eq!(
            off["permissions"]["deny"],
            json!([
                "AskUserQuestion",
                "Agent",
                "Workflow",
                "SendMessage",
                "EnterWorktree"
            ])
        );
        assert!(
            off["permissions"]["allow"]
                .as_array()
                .unwrap()
                .contains(&json!("mcp__otterflo__read_file"))
        );
        let none = claude_managed_settings(&Rules::new(), &[]);
        // With no rules, commands and edits run in the sandbox; fetching is Off, as the API has
        // the sandbox's internet with no rule; a web search asks.
        let allow = none["permissions"]["allow"].as_array().unwrap();
        for tool in ["Bash", "Edit", "Write", "NotebookEdit", "Read"] {
            assert!(allow.contains(&json!(tool)), "{tool}");
        }
        assert_eq!(none["permissions"]["ask"], json!(["WebSearch"]));
        assert!(
            none["permissions"]["deny"]
                .as_array()
                .unwrap()
                .contains(&json!("WebFetch"))
        );
        assert_eq!(none["permissions"]["defaultMode"], "default");
        assert_eq!(
            none["permissions"]["disableBypassPermissionsMode"],
            "disable"
        );
        assert_eq!(none["allowManagedPermissionRulesOnly"], true);
        assert_eq!(none["allowManagedHooksOnly"], true);
    }

    #[test]
    fn asks_before_codex_edits_unless_commands_and_edits_are_both_allowed() {
        assert_eq!(codex_mode(&rules(&[("*", Ask)])), "read-only");
        assert_eq!(
            codex_mode(&rules(&[("*", Allowed), ("shell", Ask)])),
            "read-only"
        );
        assert_eq!(
            codex_mode(&rules(&[("shell", Allowed), ("edit", Off)])),
            "read-only"
        );
        // The web stays off, as it is by default: edits and commands still run.
        assert_eq!(
            codex_mode(&rules(&[
                ("shell", Allowed),
                ("edit", Allowed),
                ("webfetch", Off)
            ])),
            "workspace-write"
        );
        // No rules: the sandbox's defaults.
        assert_eq!(codex_mode(&Rules::new()), "workspace-write");
    }

    #[test]
    fn gives_claude_code_the_proxy_and_the_fast_model() {
        let mut m = model(
            "anthropic",
            "claude-opus-5-5",
            Some("ofp_token"),
            Some("http://models.otterflo.internal:4310"),
        );
        m.fast_id = Some("claude-haiku-5-5".into());
        let env = (claude_code().env)(&run(m, Rules::new()));
        assert_eq!(env["ANTHROPIC_API_KEY"], "ofp_token");
        assert_eq!(
            env["ANTHROPIC_BASE_URL"],
            "http://models.otterflo.internal:4310"
        );
        assert_eq!(env["ANTHROPIC_MODEL"], "claude-opus-5-5");
        assert_eq!(env["ANTHROPIC_SMALL_FAST_MODEL"], "claude-haiku-5-5");
        assert_eq!(env["MCP_TOOL_TIMEOUT"], "600000");
        // Its calls fit the proxy's allowlist: no experimental betas, no tool search.
        assert_eq!(env["CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS"], "1");
        assert_eq!(env["ENABLE_TOOL_SEARCH"], "false");
        // Its to-do tools on every model, for the run's plan.
        assert_eq!(env["CLAUDE_CODE_ENABLE_TODO_TOOLS"], "1");
    }

    /// The run with two skills' copies: Launch email, whose SKILL.md has a key to cut, and
    /// Weekly update.
    pub fn with_skills(mut run: HarnessRun) -> HarnessRun {
        let skill = |name: &str, files: &[(&str, &str)]| crate::skills::ContextSkill {
            name: name.into(),
            files: files
                .iter()
                .map(|(path, text)| crate::skills::ContextSkillFile {
                    path: path.to_string(),
                    size: text.len() as u64,
                    content: Some(base64::Engine::encode(
                        &base64::engine::general_purpose::STANDARD,
                        text,
                    )),
                })
                .collect(),
            ..Default::default()
        };
        run.skills = Some(crate::skills::copies(
            &run.run_id,
            &[
                skill(
                    "launch-email",
                    &[
                        (
                            "SKILL.md",
                            "---\nname: launch-email\nallowed-tools: Bash\n---\n# Launch\n",
                        ),
                        ("template.md", "Subject: {{title}}\n"),
                    ],
                ),
                skill("weekly-update", &[("SKILL.md", "# Weekly\n")]),
            ],
        ));
        run
    }

    /// The skills' copies among an agent's files: path → (read only, text).
    pub fn skill_files(files: &[SandboxFile], base: &str) -> BTreeMap<String, (bool, String)> {
        files
            .iter()
            .filter(|file| file.path.starts_with(&format!("{base}/")))
            .map(|file| {
                (
                    file.path.clone(),
                    (
                        file.read_only,
                        String::from_utf8(file.content.clone()).unwrap(),
                    ),
                )
            })
            .collect()
    }

    /// contracts/skills.md, "Delivery": each coding agent gets the copies in its own skills
    /// folder, read only; the built-in agent none, and nothing in its run file.
    #[test]
    fn writes_each_coding_agents_skills_in_its_own_folder_read_only() {
        let run = with_skills(run(model("anthropic", "m", None, None), Rules::new()));
        let expected = |base: &str| {
            BTreeMap::from([
                (
                    format!("{base}/launch-email/SKILL.md"),
                    (true, "---\nname: launch-email\n---\n# Launch\n".to_string()),
                ),
                (
                    format!("{base}/launch-email/template.md"),
                    (true, "Subject: {{title}}\n".to_string()),
                ),
                (
                    format!("{base}/weekly-update/SKILL.md"),
                    (true, "# Weekly\n".to_string()),
                ),
            ])
        };
        let from_claude = (claude_code().files)(&run).unwrap();
        assert_eq!(
            skill_files(&from_claude, "/home/agent/.claude/skills"),
            expected("/home/agent/.claude/skills")
        );
        // Beside its settings and instructions, which stay as they were.
        assert!(
            from_claude
                .iter()
                .any(|file| file.path == CLAUDE_MANAGED_SETTINGS_PATH)
        );
        assert!(
            from_claude
                .iter()
                .any(|file| file.path == "/home/agent/.claude/CLAUDE.md")
        );
        let from_opencode = (opencode().files)(&run).unwrap();
        assert_eq!(
            skill_files(&from_opencode, "/home/agent/.claude/skills"),
            expected("/home/agent/.claude/skills")
        );
        assert_eq!(from_opencode.len(), 5);
        let from_codex = (codex().files)(&run).unwrap();
        assert_eq!(
            skill_files(&from_codex, "/home/agent/.agents/skills"),
            expected("/home/agent/.agents/skills")
        );
        assert!(skill_files(&from_codex, "/home/agent/.claude/skills").is_empty());
        assert_eq!(from_codex.len(), 4);

        // The built-in agent: only its run file, whatever the run says.
        let mut built_in = run.clone();
        built_in.run_file = Some(json!({ "version": 1, "instruction": "Hi" }));
        let files = (otterflo_agent().files)(&built_in).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, BUILT_IN_RUN_FILE);
        assert!(!String::from_utf8_lossy(&files[0].content).contains("skills"));

        // An API from before skills, or none this run: no copies.
        for skills in [None, Some(Vec::new())] {
            let mut plain = run.clone();
            plain.skills = skills;
            assert_eq!((claude_code().files)(&plain).unwrap().len(), 2);
            assert_eq!((opencode().files)(&plain).unwrap().len(), 2);
            assert_eq!((codex().files)(&plain).unwrap().len(), 1);
        }
    }

    #[test]
    fn uses_the_agent_versions_sandbox_versions_sets() {
        let versions = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../sandbox/versions.ts"
        ))
        .unwrap();
        for line in [
            format!("export const OPENCODE_VERSION = '{OPENCODE_VERSION}';"),
            format!("export const CLAUDE_CODE_VERSION = '{CLAUDE_CODE_VERSION}';"),
            format!("export const CODEX_VERSION = '{CODEX_VERSION}';"),
            format!("export const OTTERFLO_AGENT_VERSION = '{OTTERFLO_AGENT_VERSION}';"),
        ] {
            assert!(versions.lines().any(|l| l.trim() == line), "{line}");
        }
        assert_eq!(
            opencode().image,
            format!("otterflo-sandbox:opencode-{OPENCODE_VERSION}")
        );
        assert_eq!(
            claude_code().image,
            format!("otterflo-sandbox:claude-code-{CLAUDE_CODE_VERSION}")
        );
    }
}
