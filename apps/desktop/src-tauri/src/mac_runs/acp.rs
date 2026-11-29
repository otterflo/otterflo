//! A small ACP client (Agent Client Protocol, JSON-RPC 2.0, one message a line) over a child
//! process's stdio: requests to the agent and their answers, the agent's own requests
//! (`session/request_permission`) and notifications (`session/update`). The runner's client
//! (apps/runner/src/acp.rs) does the same in a sandbox; this one talks to Claude Code's ACP
//! adapter on the person's own Mac.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use super::signal::Signal;

pub const PROTOCOL_VERSION: u64 = 1;
/// What Antigravity answers `initialize` with, in ACP version 1's shape all the same
/// (`agentInfo`, `agentCapabilities`): it is spoken to as version 1.
pub const ANTIGRAVITY_PROTOCOL_VERSION: u64 = 2;
/// The longest line read from the agent: a longer one is dropped.
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
pub const METHOD_NOT_FOUND: i64 = -32601;
pub const INTERNAL_ERROR: i64 = -32603;
/// What Claude Code's adapter answers when nobody is signed in to Claude Code.
pub const AUTH_REQUIRED: i64 = -32000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AcpError {
    pub code: i64,
    pub message: String,
    /// The error's `data`, as the agent sent it: Claude Code's adapter puts `errorKind` there
    /// (`rate_limit`, with the plan limit's `rateLimit`; contracts/desktop.md, "Plan limits"), or
    /// `details`.
    pub data: Option<Value>,
}

impl AcpError {
    pub fn new(code: i64, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), data: None }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(INTERNAL_ERROR, message)
    }
}

/// What the agent asks of this side, and tells it.
#[async_trait]
pub trait Handler: Send + Sync {
    async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError>;
    fn notification(&self, method: &str, params: Value);
    /// A line on the agent's output that isn't JSON: `agy` prints its sign-in link that way.
    fn text_line(&self, _line: &str) {}
}

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, AcpError>>>>;

pub struct Connection {
    out: mpsc::UnboundedSender<String>,
    pending: Pending,
    next: AtomicU64,
    closed: Signal,
    reason: Mutex<Option<String>>,
}

impl Connection {
    /// Reads the agent's stdout and writes its stdin until either side ends.
    pub fn start<R, W>(reader: R, mut writer: W, handler: Arc<dyn Handler>) -> Arc<Connection>
    where
        R: AsyncRead + Unpin + Send + 'static,
        W: AsyncWrite + Unpin + Send + 'static,
    {
        let (out, mut lines) = mpsc::unbounded_channel::<String>();
        let connection = Arc::new(Connection {
            out,
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            closed: Signal::new(),
            reason: Mutex::new(None),
        });

        let writing = connection.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    line = lines.recv() => {
                        let Some(line) = line else { break };
                        let sent = async {
                            writer.write_all(line.as_bytes()).await?;
                            writer.write_all(b"\n").await?;
                            writer.flush().await
                        };
                        if sent.await.is_err() {
                            writing.close("Claude Code's adapter stopped reading.");
                            break;
                        }
                    }
                    _ = writing.closed.wait() => break,
                }
            }
            let _ = writer.shutdown().await;
        });

        let reading = connection.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(reader);
            let mut line = Vec::new();
            loop {
                line.clear();
                let read = tokio::select! {
                    read = reader.read_until(b'\n', &mut line) => read,
                    _ = reading.closed.wait() => break,
                };
                match read {
                    Ok(0) | Err(_) => break,
                    Ok(_) if line.len() > MAX_LINE_BYTES => tracing::warn!("ACP: dropped a line longer than {MAX_LINE_BYTES} bytes"),
                    Ok(_) => reading.receive(&String::from_utf8_lossy(&line), &handler),
                }
            }
            reading.close("Claude Code's adapter closed the connection.");
        });
        connection
    }

    pub fn is_closed(&self) -> bool {
        self.closed.is_set()
    }

    pub async fn wait_closed(&self) {
        self.closed.wait().await
    }

    pub fn reason(&self) -> String {
        self.reason.lock().unwrap().clone().unwrap_or_else(|| "The connection to Claude Code closed.".into())
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError> {
        if self.is_closed() {
            return Err(AcpError::internal(self.reason()));
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (answer, answered) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, answer);
        let _ = self.out.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string());
        tokio::select! {
            result = answered => result.unwrap_or_else(|_| Err(AcpError::internal(self.reason()))),
            _ = self.closed.wait() => Err(AcpError::internal(self.reason())),
        }
    }

    pub fn notify(&self, method: &str, params: Value) {
        if !self.is_closed() {
            let _ = self.out.send(json!({ "jsonrpc": "2.0", "method": method, "params": params }).to_string());
        }
    }

    /// Fails every request still waiting, and stops reading and writing.
    pub fn close(&self, reason: &str) {
        {
            let mut current = self.reason.lock().unwrap();
            if current.is_some() {
                return;
            }
            *current = Some(reason.to_string());
        }
        for (_, waiting) in self.pending.lock().unwrap().drain() {
            let _ = waiting.send(Err(AcpError::internal(reason)));
        }
        self.closed.fire();
    }

    fn receive(self: &Arc<Self>, line: &str, handler: &Arc<dyn Handler>) {
        let line = line.trim();
        if line.is_empty() {
            return;
        }
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            tracing::debug!("ACP: a line that is not JSON");
            handler.text_line(line);
            return;
        };
        let method = message.get("method").and_then(Value::as_str).map(str::to_string);
        let id = message.get("id").filter(|id| !id.is_null()).cloned();
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        match (method, id) {
            (Some(method), Some(id)) => {
                let connection = self.clone();
                let handler = handler.clone();
                tokio::spawn(async move {
                    let answer = handler.request(&method, params).await;
                    if connection.is_closed() {
                        return;
                    }
                    let message = match answer {
                        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
                        Err(error) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": error.code, "message": error.message } }),
                    };
                    let _ = connection.out.send(message.to_string());
                });
            }
            (Some(method), None) => handler.notification(&method, params),
            (None, Some(id)) => {
                let Some(id) = id.as_u64() else { return };
                let Some(waiting) = self.pending.lock().unwrap().remove(&id) else { return };
                let result = match message.get("error") {
                    Some(error) if !error.is_null() => Err(AcpError {
                        code: error.get("code").and_then(Value::as_i64).unwrap_or(INTERNAL_ERROR),
                        message: error.get("message").and_then(Value::as_str).unwrap_or("Claude Code answered with an error.").to_string(),
                        data: error.get("data").filter(|data| !data.is_null()).cloned(),
                    }),
                    _ => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                };
                let _ = waiting.send(result);
            }
            (None, None) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    use super::*;

    #[derive(Default)]
    struct Noted(Mutex<Vec<(String, Value)>>);

    #[async_trait]
    impl Handler for Noted {
        async fn request(&self, method: &str, params: Value) -> Result<Value, AcpError> {
            if method == "session/request_permission" {
                return Ok(json!({ "outcome": { "outcome": "selected", "optionId": params["options"][0]["optionId"] } }));
            }
            Err(AcpError::new(METHOD_NOT_FOUND, format!("No {method}.")))
        }
        fn notification(&self, method: &str, params: Value) {
            self.0.lock().unwrap().push((method.to_string(), params));
        }
    }

    #[tokio::test]
    async fn answers_requests_both_ways_and_fails_waiting_ones_when_the_agent_hangs_up() {
        let (client_side, agent_side) = tokio::io::duplex(64 * 1024);
        let (client_read, client_write) = tokio::io::split(client_side);
        let (agent_read, mut agent_write) = tokio::io::split(agent_side);
        let noted = Arc::new(Noted::default());
        let connection = Connection::start(client_read, client_write, noted.clone());

        let asking = connection.clone();
        let initialize = tokio::spawn(async move { asking.request("initialize", json!({ "protocolVersion": 1 })).await });
        let mut agent_lines = BufReader::new(agent_read).lines();
        let sent: Value = serde_json::from_str(&agent_lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!((sent["method"].as_str(), sent["id"].as_u64()), (Some("initialize"), Some(1)));
        // A notification, the agent's own request, a line that isn't JSON, then the answer.
        let script = [
            json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update": { "sessionUpdate": "agent_message_chunk" } } }).to_string(),
            json!({ "jsonrpc": "2.0", "id": 7, "method": "session/request_permission", "params": { "options": [{ "optionId": "yes", "kind": "allow_once" }] } }).to_string(),
            "not json".to_string(),
            json!({ "jsonrpc": "2.0", "id": 9, "method": "fs/read_text_file", "params": {} }).to_string(),
            json!({ "jsonrpc": "2.0", "id": 1, "result": { "protocolVersion": 1 } }).to_string(),
        ];
        for line in script {
            agent_write.write_all(format!("{line}\n").as_bytes()).await.unwrap();
        }
        assert_eq!(initialize.await.unwrap().unwrap()["protocolVersion"], 1);
        let mut answers = Vec::new();
        for _ in 0..2 {
            answers.push(serde_json::from_str::<Value>(&agent_lines.next_line().await.unwrap().unwrap()).unwrap());
        }
        answers.sort_by_key(|answer| answer["id"].as_u64());
        assert_eq!(answers[0]["result"]["outcome"]["optionId"], "yes");
        assert_eq!(answers[1]["error"]["code"], METHOD_NOT_FOUND);
        assert_eq!(noted.0.lock().unwrap()[0].0, "session/update");

        let asking = connection.clone();
        let prompt = tokio::spawn(async move { asking.request("session/prompt", json!({})).await });
        let _ = agent_lines.next_line().await;
        drop(agent_write);
        drop(agent_lines);
        let failed = tokio::time::timeout(Duration::from_secs(2), prompt).await.unwrap().unwrap().unwrap_err();
        assert_eq!(failed.code, INTERNAL_ERROR);
        assert!(connection.is_closed());
        assert!(connection.request("session/prompt", json!({})).await.is_err());
    }
}
