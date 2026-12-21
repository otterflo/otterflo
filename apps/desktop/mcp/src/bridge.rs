//! The bridge (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac", "The helper"):
//! newline-delimited JSON-RPC from the agent, each message `POST`ed on its own to the workspace's
//! Streamable HTTP address with a token the app gave, and every answer written back one line each.
//!
//! - Each message is sent on its own task, so a call held for an approval never holds the others.
//!   One task writes the output, so lines never interleave.
//! - The token is asked from the app before the first message and kept in memory; it is asked
//!   again 60 seconds before it ends, and once more when the server answers `401` (that message is
//!   then sent once more). Never written anywhere, never printed.
//! - `Mcp-Session-Id` once the server gave one, `MCP-Protocol-Version` once `initialize` answered;
//!   both are known before the answer is written, so the agent's next message carries them.
//! - A message with an `id` that can't be sent is answered with a JSON-RPC error (`-32000`) and the
//!   app's or the server's sentence. The input's end ends the bridge, with a `DELETE` of the session.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use tokio::task::JoinSet;

use crate::local::{self, Endpoint};
use crate::sse::SseParser;
use crate::{Args, Grant, MAX_LINE, NOT_RUNNING_MESSAGE, TokenAnswer, TokenRequest, VERSION, now_secs};

/// How long the app has to answer one ask (it may call the API first).
const ASK_FOR: Duration = Duration::from_secs(30);
/// How often the socket is tried while the app starts.
const POLL_EVERY: Duration = Duration::from_millis(200);
/// The session's `DELETE` at the end, at most.
const DELETE_FOR: Duration = Duration::from_secs(3);
/// The JSON-RPC error code for a message that couldn't be sent.
pub const SEND_ERROR: i64 = -32000;

/// How the bridge runs. `main` gives the real ones; tests give a temporary socket and no launch.
#[derive(Debug, Clone)]
pub struct Options {
    pub args: Args,
    /// Where the agent started the helper (sent to the app, for its log).
    pub cwd: String,
    /// The app's: `~/Library/Application Support/Otterflo/mcp.sock` on a Mac (`otterflo_hook::Endpoint`).
    pub endpoint: Endpoint,
    /// The command that starts the app when its socket isn't there (`open -g -b <id>`), or none.
    pub launch: Option<Vec<String>>,
    /// How long to wait for the socket after starting the app.
    pub wait_for_app: Duration,
    pub user_agent: String,
}

struct Bridge {
    options: Options,
    http: reqwest::Client,
    grant: tokio::sync::Mutex<Option<Grant>>,
    session: Mutex<Option<String>>,
    protocol: Mutex<Option<String>>,
    out: mpsc::UnboundedSender<String>,
}

/// Runs until `input` ends. Errors are only the input's own.
pub async fn run<R, W>(options: Options, input: R, output: W) -> std::io::Result<()>
where
    R: AsyncBufRead + Unpin,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let http = reqwest::Client::builder()
        .user_agent(options.user_agent.clone())
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(std::io::Error::other)?;
    let (out, lines_out) = mpsc::unbounded_channel();
    let writer = tokio::spawn(write_lines(output, lines_out));
    let bridge = Arc::new(Bridge { options, http, grant: tokio::sync::Mutex::new(None), session: Mutex::new(None), protocol: Mutex::new(None), out });

    // The first token is asked for now, so the agent's `initialize` waits as little as it can.
    let early = bridge.clone();
    let mut tasks = JoinSet::new();
    tasks.spawn(async move {
        if let Err(message) = early.grant(None).await {
            eprintln!("otterflo-mcp: {message}");
        }
    });

    let mut lines = input.lines();
    let ended = loop {
        match lines.next_line().await {
            Ok(Some(line)) => {
                while tasks.try_join_next().is_some() {}
                if line.trim().is_empty() {
                    continue;
                }
                tasks.spawn(bridge.clone().handle(line));
            }
            Ok(None) => break Ok(()),
            Err(error) => break Err(error),
        }
    };

    bridge.end_session().await;
    tasks.abort_all();
    while tasks.join_next().await.is_some() {}
    drop(bridge);
    let _ = writer.await;
    ended
}

async fn write_lines<W: AsyncWrite + Unpin>(mut output: W, mut lines: mpsc::UnboundedReceiver<String>) {
    while let Some(line) = lines.recv().await {
        let mut bytes = line.into_bytes();
        bytes.push(b'\n');
        if output.write_all(&bytes).await.is_err() || output.flush().await.is_err() {
            return;
        }
    }
}

/// The ids of the requests in a message (a batch's too): the ones that need an answer.
fn request_ids(message: &Value) -> Vec<Value> {
    let one = |value: &Value| value.get("method").is_some().then(|| value.get("id").cloned()).flatten().filter(|id| !id.is_null());
    match message {
        Value::Array(items) => items.iter().filter_map(one).collect(),
        other => one(other).into_iter().collect(),
    }
}

fn is_initialize(message: &Value) -> bool {
    message.get("method").and_then(Value::as_str) == Some("initialize")
}

/// A JSON-RPC error answer, one line.
pub fn error_line(id: &Value, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": SEND_ERROR, "message": message } }).to_string()
}

/// The sentence in an error body: a JSON-RPC error's, the API's `{ error: { message } }`, or its status.
fn server_message(status: u16, body: &[u8]) -> String {
    let value: Value = serde_json::from_slice(body).unwrap_or_default();
    let message = value
        .pointer("/error/message")
        .or_else(|| value.get("message"))
        .or_else(|| value.get("error").filter(|error| error.is_string()))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|message| !message.is_empty());
    match message {
        Some(message) => message.to_string(),
        None => format!("Otterflo answered {status}. Try again."),
    }
}

impl Bridge {
    fn write(&self, line: String) {
        let _ = self.out.send(line);
    }

    /// The token to use: the one kept while it is fresh, else a new one from the app. `refused` is
    /// a token the server just turned down: a new one is asked unless another message already did.
    async fn grant(&self, refused: Option<&str>) -> Result<Grant, String> {
        let mut held = self.grant.lock().await;
        if let Some(grant) = held.as_ref()
            && refused != Some(grant.access_token.as_str())
            && grant.fresh_at(now_secs())
        {
            return Ok(grant.clone());
        }
        let grant = self.ask_app(refused.is_some()).await?;
        *held = Some(grant.clone());
        Ok(grant)
    }

    /// One line asked on the app's socket, one answered. The app started first when it isn't running.
    async fn ask_app(&self, refresh: bool) -> Result<Grant, String> {
        let request = TokenRequest {
            v: VERSION,
            user_id: self.options.args.user.clone(),
            workspace_id: self.options.args.workspace.clone(),
            agent: self.options.args.agent.clone(),
            cwd: self.options.cwd.clone(),
            refresh,
            local: None,
        };
        ask(&self.options, &request).await?.into_grant()
    }

    /// One message from the agent: sent, and its answers written; an error answer when it couldn't be.
    async fn handle(self: Arc<Self>, line: String) {
        let message: Value = match serde_json::from_str(&line) {
            Ok(message) => message,
            Err(error) => {
                eprintln!("otterflo-mcp: a line that isn't JSON was skipped: {error}");
                return;
            }
        };
        let ids = request_ids(&message);
        if let Err(text) = self.send(line, &ids, is_initialize(&message)).await {
            eprintln!("otterflo-mcp: {text}");
            for id in &ids {
                self.write(error_line(id, &text));
            }
        }
    }

    async fn send(&self, body: String, ids: &[Value], initialize: bool) -> Result<(), String> {
        let mut refused: Option<String> = None;
        loop {
            let grant = self.grant(refused.as_deref()).await?;
            let mut request = self
                .http
                .post(&grant.url)
                .bearer_auth(&grant.access_token)
                .header("accept", "application/json, text/event-stream")
                .header("content-type", "application/json")
                .body(body.clone());
            if let Some(session) = self.session.lock().unwrap().clone() {
                request = request.header("mcp-session-id", session);
            }
            if let Some(version) = self.protocol.lock().unwrap().clone() {
                request = request.header("mcp-protocol-version", version);
            }
            let response = request.send().await.map_err(|error| format!("Otterflo couldn't be reached: {}", error.without_url()))?;
            if let Some(session) = response.headers().get("mcp-session-id").and_then(|value| value.to_str().ok()) {
                *self.session.lock().unwrap() = Some(session.to_string());
            }
            if response.status().as_u16() == 401 && refused.is_none() {
                refused = Some(grant.access_token);
                continue;
            }
            return self.answer(response, ids, initialize).await;
        }
    }

    /// The server's answer to one message, written out.
    async fn answer(&self, mut response: reqwest::Response, ids: &[Value], initialize: bool) -> Result<(), String> {
        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            let body = response.bytes().await.unwrap_or_default();
            return Err(server_message(status, &body));
        }
        if status == 202 || status == 204 {
            return Ok(());
        }
        let stream = response.headers().get("content-type").and_then(|value| value.to_str().ok()).is_some_and(|kind| kind.starts_with("text/event-stream"));
        let mut answered: Vec<Value> = Vec::new();
        if stream {
            let mut parser = SseParser::default();
            loop {
                match response.chunk().await {
                    Ok(Some(bytes)) => {
                        for data in parser.feed(&bytes) {
                            self.emit(&data, initialize, &mut answered);
                        }
                    }
                    Ok(None) => break,
                    Err(error) => {
                        eprintln!("otterflo-mcp: the answer's stream broke: {}", error.without_url());
                        break;
                    }
                }
            }
        } else {
            let body = response.bytes().await.map_err(|error| format!("Otterflo's answer couldn't be read: {}", error.without_url()))?;
            self.emit(&String::from_utf8_lossy(&body), initialize, &mut answered);
        }
        // A request the stream never answered would leave the agent waiting.
        for id in ids.iter().filter(|id| !answered.contains(id)) {
            self.write(error_line(id, "Otterflo ended the answer before it was complete. Try again."));
        }
        Ok(())
    }

    /// One message from the server, to the agent as one line. `initialize`'s answer sets the
    /// protocol version before the agent sees it.
    fn emit(&self, data: &str, initialize: bool, answered: &mut Vec<Value>) {
        let data = data.trim();
        if data.is_empty() {
            return;
        }
        if let Ok(value) = serde_json::from_str::<Value>(data) {
            let items = match &value {
                Value::Array(items) => items.iter().collect(),
                other => vec![other],
            };
            for item in items {
                if item.get("method").is_none()
                    && let Some(id) = item.get("id")
                {
                    answered.push(id.clone());
                }
                if initialize && let Some(version) = item.pointer("/result/protocolVersion").and_then(Value::as_str) {
                    *self.protocol.lock().unwrap() = Some(version.to_string());
                }
            }
        }
        // Unchanged but for line breaks, which valid JSON only has between its tokens.
        self.write(data.replace(['\r', '\n'], " "));
    }

    /// The input ended: the session goes, when there is one. Best effort.
    async fn end_session(&self) {
        let Some(session) = self.session.lock().unwrap().clone() else { return };
        let Some(grant) = self.grant.lock().await.clone() else { return };
        let request = self.http.delete(&grant.url).bearer_auth(&grant.access_token).header("mcp-session-id", session).timeout(DELETE_FOR);
        if let Err(error) = request.send().await {
            eprintln!("otterflo-mcp: the session couldn't be ended: {}", error.without_url());
        }
    }
}

/// One line asked on the app's socket, one answered (`launch` asks the same way). The app is
/// started first when it isn't running.
pub async fn ask(options: &Options, request: &TokenRequest) -> Result<TokenAnswer, String> {
    let stream = match local::connect(&options.endpoint).await {
        Ok(stream) => stream,
        Err(error) if local::app_missing(&error) => start_app(options).await?,
        Err(error) => return Err(format!("Otterflo couldn't be reached on this computer: {error}")),
    };
    let answer = tokio::time::timeout(ASK_FOR, exchange(stream, request)).await.map_err(|_| "Otterflo didn't answer in time. Try again.".to_string())?;
    answer.map_err(|error| format!("Otterflo couldn't be asked for access: {error}"))
}

/// Opens the app in the background and waits for its socket.
async fn start_app(options: &Options) -> Result<local::Stream, String> {
    if let Some((program, args)) = options.launch.as_ref().and_then(|launch| launch.split_first()) {
        eprintln!("otterflo-mcp: starting Otterflo");
        let started = tokio::process::Command::new(program).args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).status().await;
        if let Err(error) = started {
            eprintln!("otterflo-mcp: {program}: {error}");
        }
    }
    let deadline = tokio::time::Instant::now() + options.wait_for_app;
    loop {
        if let Ok(stream) = local::connect(&options.endpoint).await {
            return Ok(stream);
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(NOT_RUNNING_MESSAGE.into());
        }
        tokio::time::sleep(POLL_EVERY).await;
    }
}

/// One line written, one read.
async fn exchange<S: AsyncRead + AsyncWrite + Unpin>(stream: S, request: &TokenRequest) -> std::io::Result<TokenAnswer> {
    let (read, mut write) = tokio::io::split(stream);
    let mut line = serde_json::to_vec(request)?;
    line.push(b'\n');
    write.write_all(&line).await?;
    let mut answer = String::new();
    BufReader::new(read.take(MAX_LINE as u64)).read_line(&mut answer).await?;
    serde_json::from_str(answer.trim()).map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_only_requests() {
        assert_eq!(request_ids(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })), [json!(1)]);
        assert!(request_ids(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_empty());
        // The agent's answer to the server's own request (an elicitation) needs none.
        assert!(request_ids(&json!({ "jsonrpc": "2.0", "id": "e1", "result": {} })).is_empty());
        assert_eq!(request_ids(&json!([{ "id": "a", "method": "x" }, { "method": "y" }])), [json!("a")]);
    }

    #[test]
    fn says_the_servers_sentence() {
        assert_eq!(server_message(403, br#"{"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"This connection was revoked."}}"#), "This connection was revoked.");
        assert_eq!(server_message(429, br#"{"error":{"code":"rate_limited","message":"Too many requests."}}"#), "Too many requests.");
        assert_eq!(server_message(502, b"<html>bad gateway</html>"), "Otterflo answered 502. Try again.");
        let line: Value = serde_json::from_str(&error_line(&json!(7), "No.")).unwrap();
        assert_eq!(line, json!({ "jsonrpc": "2.0", "id": 7, "error": { "code": -32000, "message": "No." } }));
    }
}
