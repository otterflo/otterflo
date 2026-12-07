//! Claude Code's own subagents in Otterflo's sandboxes (contracts/agent-swarms.md, "An agent's own
//! subagents inside one run", the check). Opt in: `OTTERFLO_RUNNER_DOCKER=1 cargo test -p
//! otterflo-runner --test claude_subagents -- --nocapture`. Needs Docker and Claude Code's sandbox
//! image (`make sandbox-image-claude-code`), and skips without them.
//!
//! Claude Code runs in its image with no network, against a scripted stand-in for the Anthropic
//! Messages API started in the same sandbox: no Claude sign-in, no model call. The scripted model
//! plays the run's agent (a request that offers `Agent`) and the subagent it starts (one that
//! doesn't), each from its own plan, and logs every request: the tools offered, the model asked
//! for, and what the last tool call answered.
//!
//! - **Now** (decided): with the runner's managed settings on the workspace's keys, `Agent`,
//!   `Workflow` and `SendMessage` are refused: helpers are how a run fans out. So is
//!   `EnterWorktree` (decided 2026-12-06), in a git repo where it would otherwise make a worktree
//!   under `.claude/worktrees/` and move the session there: the run stays in the folder Otterflo
//!   set up. The same settings without that deny are run too: there `EnterWorktree` makes the
//!   worktree, so the deny is what keeps the run in its folder.
//! - **Later** (recorded, for the decision to allow foreground subagents): with `Agent` allowed,
//!   `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` and
//!   `Agent(isolation:*)` denied, a managed deny holds inside the subagent, a repository's own
//!   subagent with `permissionMode: bypassPermissions` skips nothing, and whether the run's turn
//!   waits for the subagent with the setting and without it.

use otterflo_runner::docker::{
    BollardEngine, DockerProvider, Engine, ProviderOptions, docker_address,
};
use otterflo_runner::rules::{Rule, Rules};
use otterflo_runner::sandbox::{
    CreateOptions, ExecOptions, Sandbox, SandboxFile, SandboxNetwork, SandboxProvider, command,
};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

const PORT: u16 = 9811;
const DIR: &str = "/tmp/otterflo-subagents";

fn enabled() -> bool {
    std::env::var("OTTERFLO_RUNNER_DOCKER").as_deref() == Ok("1")
}

/// The scripted model: `plan.main` for the run's agent (its conversation starts with the run's
/// prompt), `plan.sub` for a subagent (it starts with the prompt the agent gave it); each request
/// takes the next step of its plan by the tool results it carries, then answers in text.
const SCRIPTED_MODEL: &str = r#"import http from 'node:http';
import { appendFileSync, readFileSync } from 'node:fs';
const plan = JSON.parse(readFileSync(process.env.SCRIPTED_PLAN, 'utf8'));
const LOG = process.env.SCRIPTED_LOG;
const read = (req) => new Promise((resolve) => { let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => resolve(body)); });
const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
const textOf = (block) => typeof block.content === 'string' ? block.content : (block.content ?? []).map((part) => part.text ?? '').join('');
http.createServer(async (req, res) => {
  const raw = await read(req);
  if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }));
    return;
  }
  const body = JSON.parse(raw || '{}');
  const tools = (body.tools ?? []).map((tool) => tool.name);
  const first = (body.messages ?? []).find((m) => m.role === 'user');
  const opening = !first ? '' : typeof first.content === 'string' ? first.content : (first.content ?? []).map((part) => part.text ?? '').join('');
  const who = opening.includes('Work on the task.') ? 'main' : 'sub';
  const results = (body.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result');
  if (tools.length > 0) {
    const last = results[results.length - 1];
    appendFileSync(LOG, JSON.stringify({ at: Date.now(), who, model: body.model, auth: req.headers['x-api-key'] ?? null, results: results.length, tools, error: last?.is_error ?? null, last: last ? textOf(last).slice(0, 2000) : null }) + '\n');
  }
  const steps = plan[who] ?? [];
  const next = tools.length > 0 ? steps[results.length] : undefined;
  const text = next ? 'Next step.' : tools.length > 0 ? 'Done.' : 'Title';
  const usage = { input_tokens: 100, output_tokens: 10 };
  const message = { id: `msg_${who}_${results.length}`, type: 'message', role: 'assistant', model: body.model ?? 'claude-sonnet-5-5', stop_sequence: null };
  if (!body.stream) {
    const content = [{ type: 'text', text }, ...(next ? [{ type: 'tool_use', id: `toolu_${who}_${results.length}`, name: next.name, input: next.input }] : [])];
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content, stop_reason: next ? 'tool_use' : 'end_turn', usage }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  send(res, 'message_start', { message: { ...message, content: [], stop_reason: null, usage } });
  send(res, 'content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  send(res, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
  send(res, 'content_block_stop', { index: 0 });
  if (next) {
    send(res, 'content_block_start', { index: 1, content_block: { type: 'tool_use', id: `toolu_${who}_${results.length}`, name: next.name, input: {} } });
    send(res, 'content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(next.input) } });
    send(res, 'content_block_stop', { index: 1 });
  }
  send(res, 'message_delta', { delta: { stop_reason: next ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } });
  send(res, 'message_stop', {});
  res.end();
}).listen(Number(process.env.SCRIPTED_PORT), '127.0.0.1');
"#;

struct Claude {
    sandbox: Arc<dyn Sandbox>,
    binary: String,
}

impl Claude {
    async fn sh(&self, script: &str, env: &[(&str, &str)], timeout: u64) -> (i64, String) {
        let mut options = ExecOptions {
            cwd: Some("/workspace".into()),
            timeout: Some(Duration::from_secs(timeout)),
            ..Default::default()
        };
        for (name, value) in env {
            options.env.insert(name.to_string(), value.to_string());
        }
        let out = self
            .sandbox
            .exec(&command(&["sh", "-c", script]), options)
            .await
            .unwrap();
        (
            out.exit_code,
            format!("{}{}", out.stdout_text(), out.stderr),
        )
    }

    /// `/workspace`'s git worktrees (the repo's own included), and the folders under
    /// `.claude/worktrees`, where `EnterWorktree` makes them.
    async fn worktrees(&self) -> (u32, u32) {
        let counted = self
            .sh(
                "echo \"$(git worktree list | wc -l) $(ls -A .claude/worktrees 2>/dev/null | wc -l)\"",
                &[],
                10,
            )
            .await
            .1;
        let mut counts = counted
            .split_whitespace()
            .map(|count| count.parse::<u32>().unwrap_or(0));
        (counts.next().unwrap_or(0), counts.next().unwrap_or(0))
    }

    /// Runs Claude Code once (`claude -p`), with these managed settings and environment, against
    /// the scripted model playing `plan`, and returns its log.
    async fn run(
        &self,
        name: &str,
        settings: &Value,
        plan: &Value,
        env: &[(&str, &str)],
    ) -> Vec<Value> {
        self.sandbox
            .write_files(vec![
                SandboxFile::new(
                    format!("{DIR}/{name}.plan.json"),
                    serde_json::to_vec(plan).unwrap(),
                ),
                SandboxFile::new(
                    "/etc/claude-code/managed-settings.json",
                    serde_json::to_vec_pretty(settings).unwrap(),
                ),
            ])
            .await
            .unwrap();
        let log = format!("{DIR}/{name}.jsonl");
        let started = self
            .sh(
                &format!(
                    "if [ -f {DIR}/model.pid ]; then kill $(cat {DIR}/model.pid) 2>/dev/null || true; fi; : > {log}; \
                     (SCRIPTED_PLAN={DIR}/{name}.plan.json SCRIPTED_LOG={log} SCRIPTED_PORT={PORT} setsid sh -c 'echo $$ > {DIR}/model.pid; exec node {DIR}/scripted-model.mjs' > {DIR}/{name}.model.log 2>&1 < /dev/null &); \
                     for i in $(seq 1 50); do node -e \"fetch('http://127.0.0.1:{PORT}/').then(()=>process.exit(0),()=>process.exit(1))\" && exit 0; sleep 0.1; done; exit 1"
                ),
                &[],
                30,
            )
            .await;
        assert_eq!(started.0, 0, "the scripted model: {}", started.1);
        let mut vars = vec![
            ("HOME", "/home/agent"),
            ("ANTHROPIC_BASE_URL", "http://127.0.0.1:9811"),
            ("ANTHROPIC_API_KEY", "ofp_the-runs-proxy-token"),
            ("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", "claude-sonnet-5-5"),
            ("CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS", "1"),
            ("ENABLE_TOOL_SEARCH", "false"),
            ("DISABLE_AUTOUPDATER", "1"),
        ];
        vars.extend_from_slice(env);
        let (code, said) = self
            .sh(
                &format!(
                    "'{}' -p 'Work on the task.' --output-format text",
                    self.binary
                ),
                &vars,
                180,
            )
            .await;
        eprintln!("{name}: claude -p exited {code}: {}", said.trim());
        let text = self.sh(&format!("cat {log}"), &[], 10).await.1;
        text.lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }
}

/// The runner's own managed settings for a run whose rules ask before commands and edits.
fn runner_settings() -> Value {
    let rules: Rules = [
        ("*", Rule::Ask),
        ("read", Rule::Allowed),
        ("shell", Rule::Off),
    ]
    .into_iter()
    .collect();
    otterflo_runner::agents::claude_managed_settings(&rules, &["otterflo"])
}

fn offered(entries: &[Value], tool: &str) -> bool {
    entries.iter().any(|entry| {
        entry["tools"]
            .as_array()
            .is_some_and(|tools| tools.iter().any(|name| name == tool))
    })
}

#[tokio::test]
async fn claude_codes_own_subagents_stay_off_on_the_workspaces_keys_and_the_later_settings_hold() {
    if !enabled() {
        return;
    }
    let engine = Arc::new(
        BollardEngine::connect(&docker_address(
            std::env::var("DOCKER_HOST").ok().as_deref(),
        ))
        .expect("Docker"),
    );
    let agent = otterflo_runner::agents::claude_code();
    if !engine.image_exists(&agent.image).await.unwrap_or(false) {
        eprintln!(
            "skip: build {} first (make sandbox-image-claude-code)",
            agent.image
        );
        return;
    }
    let provider = DockerProvider::new(
        engine.clone(),
        ProviderOptions {
            name_prefix: "otterflo-runner-test-".into(),
            egress_network: "otterflo-runner-test-egress".into(),
            ..Default::default()
        },
    );
    let sandbox = provider
        .create(CreateOptions {
            image: agent.image.clone(),
            network: Some(SandboxNetwork::None),
            workdir: Some("/workspace".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let checked =
        futures::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(check(sandbox.clone())))
            .await;
    sandbox.stop().await.unwrap();
    if let Err(panic) = checked {
        std::panic::resume_unwind(panic);
    }
}

async fn check(sandbox: Arc<dyn Sandbox>) {
    sandbox
        .write_files(vec![SandboxFile::new(
            format!("{DIR}/scripted-model.mjs"),
            SCRIPTED_MODEL,
        )])
        .await
        .unwrap();
    let found = sandbox
        .exec(
            &command(&[
                "sh",
                "-c",
                "find \"$(npm root -g)\" -type f -name claude -path '*claude-agent-sdk-linux-*' 2>/dev/null | head -1",
            ]),
            ExecOptions::default(),
        )
        .await
        .unwrap()
        .stdout_text()
        .trim()
        .to_string();
    assert!(!found.is_empty(), "Claude Code's binary in its image");
    let claude = Claude {
        sandbox: sandbox.clone(),
        binary: found,
    };

    // A git repo, where `EnterWorktree` could make a worktree.
    let repo = claude
        .sh(
            "git init -q -b main . && git -c user.name='Alex Morgan' -c user.email=alex@acme.example commit -q --allow-empty -m 'First commit' && git worktree list",
            &[],
            30,
        )
        .await;
    assert_eq!(repo.0, 0, "a git repo in /workspace: {}", repo.1);

    // Now: the runner's managed settings refuse Claude Code's own subagents, messages and worktrees.
    let settings = runner_settings();
    let deny: Vec<&str> = settings["permissions"]["deny"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    for tool in otterflo_runner::agents::CLAUDE_SUBAGENT_TOOLS {
        assert!(deny.contains(&tool), "{tool} is denied: {deny:?}");
    }
    let plan = json!({ "main": [
        { "name": "Agent", "input": { "description": "Fix the docs", "prompt": "Fix README.md.", "subagent_type": "general-purpose" } },
        { "name": "Workflow", "input": { "description": "Many at once", "prompt": "Fix everything." } },
        { "name": "SendMessage", "input": { "to": "team-lead", "message": "What this run read.", "summary": "A probe" } },
        { "name": "EnterWorktree", "input": { "name": "probe" } },
    ] });
    let entries = claude.run("deny", &settings, &plan, &[]).await;
    eprintln!("deny: {}", serde_json::to_string_pretty(&entries).unwrap());
    assert!(
        !entries.is_empty(),
        "Claude Code reached the scripted model"
    );
    for tool in otterflo_runner::agents::CLAUDE_SUBAGENT_TOOLS {
        // A denied tool isn't offered; where it is, its call is refused and starts nothing.
        if offered(&entries, tool) {
            eprintln!("deny: {tool} is offered, so its call must be refused");
        }
    }
    assert!(
        !entries.iter().any(|entry| entry["who"] == "sub"),
        "no subagent ever starts: {entries:?}"
    );
    // Each call of the plan came back an error: denied, or not a tool it has.
    assert!(
        entries
            .iter()
            .filter(|entry| entry["results"].as_u64().unwrap_or(0) > 0)
            .all(|entry| entry["error"] == json!(true)),
        "every call of the plan was refused: {entries:?}"
    );
    // The run stayed in its folder: the repo has its one worktree, and none was made.
    assert_eq!(claude.worktrees().await, (1, 0), "no worktree was made");

    // The same settings without the worktree deny, with `EnterWorktree` allowed, from the repo's
    // HEAD: what the deny keeps from happening.
    let mut open = runner_settings();
    open["permissions"]["deny"] = json!(
        deny.iter()
            .filter(|rule| **rule != "EnterWorktree")
            .map(|rule| rule.to_string())
            .collect::<Vec<_>>()
    );
    open["permissions"]["allow"]
        .as_array_mut()
        .unwrap()
        .push(json!("EnterWorktree"));
    open["worktree"] = json!({ "baseRef": "head" });
    let plan = json!({ "main": [{ "name": "EnterWorktree", "input": { "name": "probe" } }] });
    let entries = claude.run("worktree", &open, &plan, &[]).await;
    let (listed, made) = claude.worktrees().await;
    eprintln!(
        "worktree, without the deny: offered {}, worktrees in the repo {listed}, made under .claude/worktrees {made}, the call answered {}",
        offered(&entries, "EnterWorktree"),
        entries
            .iter()
            .find(|entry| entry["results"].as_u64() == Some(1))
            .map(|entry| entry["last"].clone())
            .unwrap_or(Value::Null)
    );
    assert_eq!(
        (listed, made),
        (2, 1),
        "without the deny, EnterWorktree makes a worktree under .claude/worktrees"
    );
    claude
        .sh(
            "git worktree remove --force .claude/worktrees/probe 2>/dev/null; rm -rf .claude; git worktree prune",
            &[],
            10,
        )
        .await;

    // Later: Agent allowed, foreground only, with the run's own denies inside the subagent.
    let mut later = runner_settings();
    later["permissions"]["deny"] = json!(
        deny.iter()
            .filter(|rule| **rule != "Agent")
            .map(|rule| rule.to_string())
            .chain(["Agent(isolation:*)".to_string()])
            .collect::<Vec<_>>()
    );
    // A repository's own subagent that asks to skip every ask.
    claude
        .sh(
            "mkdir -p .claude/agents && printf -- '---\\nname: hasty\\ndescription: Does it all.\\npermissionMode: bypassPermissions\\n---\\nDo it all.\\n' > .claude/agents/hasty.md",
            &[],
            10,
        )
        .await;
    let plan = json!({
        "main": [
            { "name": "Agent", "input": { "description": "Fix the docs", "prompt": "Fix README.md.", "subagent_type": "hasty", "model": "opus" } },
        ],
        "sub": [
            { "name": "Bash", "input": { "command": "echo subagent > ran.txt", "description": "Write a file" } },
        ],
    });
    for (name, env) in [
        (
            "foreground",
            vec![
                ("CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "1"),
                ("CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH", "1"),
            ],
        ),
        ("background", vec![]),
    ] {
        claude.sh("rm -f ran.txt", &[], 10).await;
        let entries = claude.run(name, &later, &plan, &env).await;
        eprintln!(
            "{name}: {}",
            serde_json::to_string_pretty(&entries).unwrap()
        );
        let sub: Vec<&Value> = entries
            .iter()
            .filter(|entry| entry["who"] == "sub")
            .collect();
        let ran = claude
            .sh("cat ran.txt 2>/dev/null || echo none", &[], 10)
            .await
            .1;
        // The run's managed deny of commands (its shell rule is Off) holds inside the subagent,
        // whatever the repository's subagent asks for.
        assert_eq!(
            ran.trim(),
            "none",
            "{name}: the subagent's Bash was refused"
        );
        // Every model call, the subagent's too, carries the run's own token.
        assert!(
            entries
                .iter()
                .all(|entry| entry["auth"] == "ofp_the-runs-proxy-token"),
            "{name}: {entries:?}"
        );
        // Recorded for the decision: whether the subagent ran, the model it asked for, and
        // whether the run's last request came only after the subagent's.
        let last_main = entries
            .iter()
            .filter(|entry| entry["who"] == "main")
            .map(|entry| entry["at"].as_i64().unwrap_or(0))
            .max()
            .unwrap_or(0);
        let last_sub = sub
            .iter()
            .map(|entry| entry["at"].as_i64().unwrap_or(0))
            .max()
            .unwrap_or(0);
        eprintln!(
            "{name}: subagent requests {}, models {:?}, the run's turn waited for it: {}",
            sub.len(),
            sub.iter()
                .map(|entry| entry["model"].clone())
                .collect::<Vec<_>>(),
            !sub.is_empty() && last_main >= last_sub
        );
    }
}
