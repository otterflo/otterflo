//! The form's Test: starts a local server, speaks MCP to it over stdio (newline-delimited JSON-RPC:
//! `initialize`, `notifications/initialized`, `tools/list` and its pages), and stops it. What it
//! says on stderr is kept, its last lines shown when it fails.

use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

/// The protocol version the Test asks for; a server answers with the one it speaks.
pub const PROTOCOL_VERSION: &str = "2025-06-18";
/// A Test gives the server this long, start to the last page of tools.
pub const TEST_FOR: Duration = Duration::from_secs(30);
/// Pages of tools read at most.
const MAX_PAGES: usize = 20;
/// The stderr kept, at most.
const STDERR_KEEP: usize = 4 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeTool {
    pub name: String,
    pub title: Option<String>,
    pub description: Option<String>,
}

/// What the Test found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub ok: bool,
    /// The name and version the server gave, when it did.
    pub server: Option<String>,
    pub tools: Vec<ProbeTool>,
    /// Why, when it failed.
    pub message: Option<String>,
    /// The end of what the server wrote on stderr, when it failed.
    pub log: Option<String>,
}

impl ProbeResult {
    fn failed(message: impl Into<String>, log: Option<String>) -> Self {
        Self { ok: false, server: None, tools: Vec::new(), message: Some(message.into()), log }
    }
}

/// Starts `launch`, lists its tools and stops it, within `within`.
pub async fn probe(launch: &otterflo_mcp::Launch, within: Duration) -> ProbeResult {
    let mut command = crate::platform::command(&launch.command);
    command.args(&launch.args).envs(&launch.env).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return ProbeResult::failed(format!("{} couldn't start: {error}", launch.command), None),
    };
    let (Some(stdin), Some(stdout), Some(mut stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return ProbeResult::failed("The server's input and output couldn't be opened.", None);
    };
    let log = tokio::spawn(async move {
        let mut kept = Vec::new();
        let mut chunk = [0u8; 1024];
        while let Ok(read) = stderr.read(&mut chunk).await {
            if read == 0 {
                break;
            }
            kept.extend_from_slice(&chunk[..read]);
            if kept.len() > STDERR_KEEP * 2 {
                kept.drain(..kept.len() - STDERR_KEEP);
            }
        }
        kept
    });
    let talked = tokio::time::timeout(within, talk(stdin, stdout)).await;
    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
    let log = tokio::time::timeout(Duration::from_secs(1), log).await.ok().and_then(Result::ok).map(|bytes| tail(&bytes)).filter(|text| !text.is_empty());
    match talked {
        Ok(Ok((server, tools))) => ProbeResult { ok: true, server, tools, message: None, log: None },
        Ok(Err(message)) => ProbeResult::failed(message, log),
        Err(_) => ProbeResult::failed("The server didn't answer in time. Check its command and arguments.", log),
    }
}

/// The last `STDERR_KEEP` bytes, from a line's start.
fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim();
    if text.len() <= STDERR_KEEP {
        return text.to_string();
    }
    let mut start = text.len() - STDERR_KEEP;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    let cut = &text[start..];
    cut.find('\n').map(|at| &cut[at + 1..]).unwrap_or(cut).to_string()
}

async fn send(stdin: &mut tokio::process::ChildStdin, message: &Value) -> Result<(), String> {
    let mut line = serde_json::to_vec(message).map_err(|error| error.to_string())?;
    line.push(b'\n');
    stdin.write_all(&line).await.map_err(|_| "The server stopped before it answered.".to_string())?;
    stdin.flush().await.map_err(|_| "The server stopped before it answered.".to_string())
}

/// Reads until the answer to `id`, answering what the server asks meanwhile (`ping`; anything
/// else is refused) and skipping its notifications and any line that isn't JSON (some servers log
/// on stdout).
async fn answer_to(
    id: i64,
    stdin: &mut tokio::process::ChildStdin,
    lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
) -> Result<Value, String> {
    loop {
        let line = lines.next_line().await.map_err(|error| error.to_string())?.ok_or_else(|| "The server stopped before it answered.".to_string())?;
        let Ok(message) = serde_json::from_str::<Value>(line.trim()) else { continue };
        if let (Some(method), Some(request)) = (message.get("method").and_then(Value::as_str), message.get("id")) {
            let reply = if method == "ping" {
                json!({ "jsonrpc": "2.0", "id": request, "result": {} })
            } else {
                json!({ "jsonrpc": "2.0", "id": request, "error": { "code": -32601, "message": "Not supported during a test." } })
            };
            send(stdin, &reply).await?;
            continue;
        }
        if message.get("id").and_then(Value::as_i64) != Some(id) {
            continue;
        }
        if let Some(error) = message.get("error") {
            let text = error.get("message").and_then(Value::as_str).unwrap_or("an error");
            return Err(format!("The server answered with an error: {text}"));
        }
        return Ok(message.get("result").cloned().unwrap_or(Value::Null));
    }
}

async fn talk(mut stdin: tokio::process::ChildStdin, stdout: tokio::process::ChildStdout) -> Result<(Option<String>, Vec<ProbeTool>), String> {
    let mut lines = BufReader::new(stdout).lines();
    let initialize = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": { "name": "Otterflo", "version": env!("CARGO_PKG_VERSION") }
        }
    });
    send(&mut stdin, &initialize).await?;
    let started = answer_to(1, &mut stdin, &mut lines).await?;
    let server = started.get("serverInfo").and_then(|info| {
        let name = info.get("name").and_then(Value::as_str)?;
        Some(match info.get("version").and_then(Value::as_str) {
            Some(version) if !version.is_empty() => format!("{name} {version}"),
            _ => name.to_string(),
        })
    });
    send(&mut stdin, &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await?;
    let mut tools = Vec::new();
    let mut cursor: Option<String> = None;
    for page in 0..MAX_PAGES {
        let id = 2 + page as i64;
        let params = match &cursor {
            Some(cursor) => json!({ "cursor": cursor }),
            None => json!({}),
        };
        send(&mut stdin, &json!({ "jsonrpc": "2.0", "id": id, "method": "tools/list", "params": params })).await?;
        let listed = answer_to(id, &mut stdin, &mut lines).await?;
        for tool in listed.get("tools").and_then(Value::as_array).into_iter().flatten() {
            let Some(name) = tool.get("name").and_then(Value::as_str) else { continue };
            let text = |key: &str| tool.get(key).and_then(Value::as_str).map(str::to_string);
            let title = text("title").or_else(|| tool.pointer("/annotations/title").and_then(Value::as_str).map(str::to_string));
            tools.push(ProbeTool { name: name.to_string(), title, description: text("description") });
        }
        cursor = listed.get("nextCursor").and_then(Value::as_str).filter(|next| !next.is_empty()).map(str::to_string);
        if cursor.is_none() {
            break;
        }
    }
    Ok((server, tools))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    /// A shell script as the server: `body` reads the asks and prints the answers.
    fn server(dir: &std::path::Path, body: &str) -> otterflo_mcp::Launch {
        let path = dir.join("fake-mcp.sh");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        crate::platform::set_mode(&path, 0o755).unwrap();
        otterflo_mcp::Launch { command: path.display().to_string(), args: Vec::new(), env: BTreeMap::from([("PATH".to_string(), "/usr/bin:/bin".to_string())]) }
    }

    #[tokio::test]
    async fn lists_a_servers_tools_across_pages() {
        let dir = tempfile::tempdir().unwrap();
        let launch = server(
            dir.path(),
            r#"read ask
echo 'starting up'
echo '{"jsonrpc":"2.0","method":"notifications/message","params":{}}'
echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"acme","version":"1.2.0"}}}'
read initialized
read list
echo '{"jsonrpc":"2.0","id":"s1","method":"ping"}'
read pong
echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"search_contacts","description":"Find contacts."}],"nextCursor":"p2"}}'
read list2
echo '{"jsonrpc":"2.0","id":3,"result":{"tools":[{"name":"get_deal","title":"Get a deal"}]}}'
read end"#,
        );
        let result = probe(&launch, Duration::from_secs(10)).await;
        assert!(result.ok, "{result:?}");
        assert_eq!(result.server.as_deref(), Some("acme 1.2.0"));
        assert_eq!(
            result.tools,
            [
                ProbeTool { name: "search_contacts".into(), title: None, description: Some("Find contacts.".into()) },
                ProbeTool { name: "get_deal".into(), title: Some("Get a deal".into()), description: None },
            ]
        );
    }

    #[tokio::test]
    async fn says_why_with_the_end_of_its_log() {
        let dir = tempfile::tempdir().unwrap();
        let launch = server(dir.path(), "echo 'ACME_TOKEN is missing' >&2\nexit 1");
        let result = probe(&launch, Duration::from_secs(10)).await;
        assert!(!result.ok);
        assert_eq!(result.message.as_deref(), Some("The server stopped before it answered."));
        assert_eq!(result.log.as_deref(), Some("ACME_TOKEN is missing"));

        let silent = server(dir.path(), "sleep 5");
        let result = probe(&silent, Duration::from_millis(300)).await;
        assert_eq!(result.message.as_deref(), Some("The server didn't answer in time. Check its command and arguments."));

        let refused = server(dir.path(), r#"read ask
echo '{"jsonrpc":"2.0","id":1,"error":{"code":-32600,"message":"Unsupported protocol version"}}'"#);
        assert_eq!(probe(&refused, Duration::from_secs(10)).await.message.as_deref(), Some("The server answered with an error: Unsupported protocol version"));

        let missing = otterflo_mcp::Launch { command: dir.path().join("nope").display().to_string(), args: Vec::new(), env: BTreeMap::new() };
        assert!(probe(&missing, Duration::from_secs(1)).await.message.unwrap().contains("couldn't start"));
    }

    #[test]
    fn keeps_the_end_of_a_long_log_from_a_lines_start() {
        let long = format!("{}\nlast line", "x".repeat(STDERR_KEEP * 2));
        assert_eq!(tail(long.as_bytes()), "last line");
        assert_eq!(tail(b"  short\n"), "short");
    }
}
