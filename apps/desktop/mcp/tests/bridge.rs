//! The bridge against a small fake of the workspace's Streamable HTTP address and a fake of the
//! app's socket: JSON and SSE answers, a `202`, a `401` then a new token, the session id and the
//! protocol version carried, a held call that doesn't hold the others, the app's refusals, the app
//! started late, and tokens asked again before they end.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use otterflo_mcp::bridge::{self, Options};
use otterflo_mcp::{Args, Grant, NOT_RUNNING_MESSAGE, SIGNED_OUT, SIGNED_OUT_MESSAGE, TokenAnswer, TokenRequest, now_secs};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use otterflo_mcp::local::{Endpoint, Listener};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

// --- the fake app -------------------------------------------------------------------------------

#[derive(Default)]
struct FakeApp {
    asked: Mutex<Vec<TokenRequest>>,
}

/// Answers each ask with the next of `answers` (the last one again once they run out).
fn fake_app(endpoint: &Endpoint, answers: Vec<TokenAnswer>) -> Arc<FakeApp> {
    let app = Arc::new(FakeApp::default());
    let mut listener = Listener::bind(endpoint).unwrap();
    let me = app.clone();
    tokio::spawn(async move {
        loop {
            let Ok(stream) = listener.accept().await else { return };
            let (read, mut write) = tokio::io::split(stream);
            let mut line = String::new();
            BufReader::new(read).read_line(&mut line).await.unwrap();
            let request: TokenRequest = serde_json::from_str(line.trim()).unwrap();
            let answer = {
                let mut asked = me.asked.lock().unwrap();
                asked.push(request);
                answers[(asked.len() - 1).min(answers.len() - 1)].clone()
            };
            let mut out = serde_json::to_vec(&answer).unwrap();
            out.push(b'\n');
            write.write_all(&out).await.unwrap();
        }
    });
    app
}

fn token(url: &str, access_token: &str, lasts: u64) -> TokenAnswer {
    TokenAnswer::token(&Grant { url: url.into(), access_token: access_token.into(), expires_at: now_secs() + lasts })
}

// --- the fake server ----------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Seen {
    method: String,
    authorization: String,
    accept: String,
    session: Option<String>,
    protocol: Option<String>,
    body: Value,
}

#[derive(Default)]
struct FakeServer {
    seen: Mutex<Vec<Seen>>,
}

impl FakeServer {
    fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }

    fn rpc(&self, method: &str) -> Option<Seen> {
        self.seen().into_iter().find(|seen| seen.body.get("method").and_then(Value::as_str) == Some(method))
    }
}

async fn read_request(stream: &mut TcpStream) -> Option<(String, Vec<(String, String)>, Vec<u8>)> {
    let mut buffer = Vec::new();
    let mut byte = [0u8; 1];
    while !buffer.ends_with(b"\r\n\r\n") {
        if stream.read(&mut byte).await.ok()? == 0 {
            return None;
        }
        buffer.push(byte[0]);
    }
    let head = String::from_utf8(buffer).ok()?;
    let mut lines = head.split("\r\n");
    let method = lines.next()?.split(' ').next()?.to_string();
    let headers: Vec<(String, String)> = lines.filter_map(|line| line.split_once(':')).map(|(name, value)| (name.trim().to_lowercase(), value.trim().to_string())).collect();
    let length = headers.iter().find(|(name, _)| name == "content-length").and_then(|(_, value)| value.parse().ok()).unwrap_or(0);
    let mut body = vec![0u8; length];
    stream.read_exact(&mut body).await.ok()?;
    Some((method, headers, body))
}

async fn respond(stream: &mut TcpStream, status: u16, headers: &[(&str, &str)], body: &str) {
    let mut head = format!("HTTP/1.1 {status} X\r\nconnection: close\r\ncontent-length: {}\r\n", body.len());
    for (name, value) in headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
}

/// The workspace's address: accepts only `Bearer t2`, and answers by method.
async fn fake_server() -> (String, Arc<FakeServer>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/mcp/w/w1", listener.local_addr().unwrap());
    let server = Arc::new(FakeServer::default());
    let me = server.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { return };
            let me = me.clone();
            tokio::spawn(async move {
                let Some((method, headers, body)) = read_request(&mut stream).await else { return };
                let header = |name: &str| headers.iter().find(|(key, _)| key == name).map(|(_, value)| value.clone());
                let body: Value = serde_json::from_slice(&body).unwrap_or_default();
                me.seen.lock().unwrap().push(Seen {
                    method: method.clone(),
                    authorization: header("authorization").unwrap_or_default(),
                    accept: header("accept").unwrap_or_default(),
                    session: header("mcp-session-id"),
                    protocol: header("mcp-protocol-version"),
                    body: body.clone(),
                });
                if header("authorization").as_deref() != Some("Bearer t2") {
                    return respond(&mut stream, 401, &[("www-authenticate", "Bearer")], r#"{"error":"invalid_token"}"#).await;
                }
                if method == "DELETE" {
                    return respond(&mut stream, 200, &[], "").await;
                }
                let id = body.get("id").cloned().unwrap_or(Value::Null);
                let name = body.pointer("/params/name").and_then(Value::as_str).unwrap_or("");
                match body.get("method").and_then(Value::as_str).unwrap_or("") {
                    "initialize" => {
                        // Pretty, on purpose: it must reach the agent as one line.
                        let answer = serde_json::to_string_pretty(&json!({ "jsonrpc": "2.0", "id": id, "result": { "protocolVersion": "2025-11-25", "capabilities": {}, "serverInfo": { "name": "otterflo" } } })).unwrap();
                        respond(&mut stream, 200, &[("content-type", "application/json"), ("mcp-session-id", "session-1")], &answer).await
                    }
                    "notifications/initialized" => respond(&mut stream, 202, &[], "").await,
                    "tools/list" => {
                        // Two events, the second after a pause, with no length: the stream ends it.
                        let head = "HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-type: text/event-stream\r\n\r\n";
                        let _ = stream.write_all(head.as_bytes()).await;
                        let progress = json!({ "jsonrpc": "2.0", "method": "notifications/progress", "params": { "progressToken": "p", "progress": 1 } });
                        let _ = stream.write_all(format!("event: message\ndata: {progress}\n\n").as_bytes()).await;
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        let result = json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": [{ "name": "read_file" }] } });
                        let _ = stream.write_all(format!("id: 2\nevent: message\ndata: {result}\n\n").as_bytes()).await;
                    }
                    "tools/call" if name == "broken" => respond(&mut stream, 500, &[("content-type", "application/json")], r#"{"error":{"code":"internal","message":"Something broke."}}"#).await,
                    "tools/call" => {
                        if name == "held" {
                            tokio::time::sleep(Duration::from_millis(600)).await;
                        }
                        let answer = json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": name }] } }).to_string();
                        respond(&mut stream, 200, &[("content-type", "application/json")], &answer).await
                    }
                    _ => respond(&mut stream, 400, &[], "").await,
                }
            });
        }
    });
    (url, server)
}

// --- the agent's side ---------------------------------------------------------------------------

struct Agent {
    input: Option<DuplexStream>,
    output: Lines<BufReader<DuplexStream>>,
    bridge: JoinHandle<std::io::Result<()>>,
}

impl Agent {
    fn start(endpoint: Endpoint, wait_for_app: Duration) -> Self {
        let options = Options {
            args: Args { user: "u1".into(), workspace: "w1".into(), agent: "claude-code".into(), local: None },
            cwd: "/Users/alex/Code/acme".into(),
            endpoint,
            launch: None,
            wait_for_app,
            user_agent: "otterflo-mcp-test".into(),
        };
        let (input, bridge_in) = tokio::io::duplex(1 << 16);
        let (bridge_out, output) = tokio::io::duplex(1 << 16);
        let bridge = tokio::spawn(bridge::run(options, BufReader::new(bridge_in), bridge_out));
        Self { input: Some(input), output: BufReader::new(output).lines(), bridge }
    }

    async fn send(&mut self, message: Value) {
        let line = format!("{message}\n");
        self.input.as_mut().unwrap().write_all(line.as_bytes()).await.unwrap();
    }

    async fn line(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(10), self.output.next_line()).await.expect("a line in time").unwrap().expect("a line");
        assert!(!line.contains('\n'));
        serde_json::from_str(&line).unwrap()
    }

    /// Closes stdin and waits for the bridge to end; whatever else it wrote.
    async fn close(mut self) -> Vec<String> {
        drop(self.input.take());
        tokio::time::timeout(Duration::from_secs(10), self.bridge).await.expect("ends in time").unwrap().unwrap();
        let mut rest = Vec::new();
        while let Ok(Some(line)) = self.output.next_line().await {
            rest.push(line);
        }
        rest
    }
}

fn socket_in(dir: &tempfile::TempDir) -> Endpoint {
    Endpoint::in_dir(dir.path(), otterflo_mcp::ENDPOINT)
}

async fn eventually(mut check: impl FnMut() -> bool) {
    for _ in 0..200 {
        if check() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("not in time");
}

#[tokio::test]
async fn bridges_an_agent_to_the_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let (url, server) = fake_server().await;
    // The first token is turned down: the bridge asks for a new one and sends the message again.
    let app = fake_app(&socket_in(&dir), vec![token(&url, "t1", 600), token(&url, "t2", 600)]);
    let mut agent = Agent::start(socket_in(&dir), Duration::from_secs(1));

    agent.send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": "claude-code" } } })).await;
    let answer = agent.line().await;
    assert_eq!(answer["id"], 1);
    assert_eq!(answer["result"]["protocolVersion"], "2025-11-25");
    let asked = app.asked.lock().unwrap().clone();
    assert_eq!(asked.iter().map(|request| request.refresh).collect::<Vec<_>>(), [false, true], "asked once, then once more after the 401");
    assert_eq!((asked[0].user_id.as_str(), asked[0].workspace_id.as_str(), asked[0].agent.as_str(), asked[0].cwd.as_str()), ("u1", "w1", "claude-code", "/Users/alex/Code/acme"));
    let initialize: Vec<Seen> = server.seen().into_iter().filter(|seen| seen.body["method"] == "initialize").collect();
    assert_eq!(initialize.iter().map(|seen| seen.authorization.as_str()).collect::<Vec<_>>(), ["Bearer t1", "Bearer t2"]);
    assert_eq!(initialize[1].accept, "application/json, text/event-stream");
    assert_eq!(initialize[1].body["params"]["clientInfo"]["name"], "claude-code", "the body passes through");
    assert_eq!((initialize[1].session.as_deref(), initialize[1].protocol.as_deref()), (None, None));

    // A notification: 202, nothing written. It carries the session and the protocol version.
    agent.send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await;
    eventually(|| server.rpc("notifications/initialized").is_some()).await;
    let initialized = server.rpc("notifications/initialized").unwrap();
    assert_eq!((initialized.session.as_deref(), initialized.protocol.as_deref()), (Some("session-1"), Some("2025-11-25")));

    // An SSE answer: each event's data, one line each, in order.
    agent.send(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).await;
    assert_eq!(agent.line().await["method"], "notifications/progress");
    assert_eq!(agent.line().await["result"]["tools"][0]["name"], "read_file");

    // A held call doesn't hold the next one.
    agent.send(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "held" } })).await;
    agent.send(json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "quick" } })).await;
    assert_eq!(agent.line().await["id"], 4);
    assert_eq!(agent.line().await["id"], 3);

    // The server's own sentence, as a JSON-RPC error.
    agent.send(json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "broken" } })).await;
    assert_eq!(agent.line().await, json!({ "jsonrpc": "2.0", "id": 5, "error": { "code": -32000, "message": "Something broke." } }));

    // stdin's end: the session is deleted, and the bridge ends.
    assert!(agent.close().await.is_empty());
    let delete = server.seen().into_iter().find(|seen| seen.method == "DELETE").expect("the session deleted");
    assert_eq!((delete.session.as_deref(), delete.authorization.as_str()), (Some("session-1"), "Bearer t2"));
    assert_eq!(app.asked.lock().unwrap().len(), 2, "the token was kept for every other message");
}

#[tokio::test]
async fn says_why_when_the_app_turns_it_down() {
    let dir = tempfile::tempdir().unwrap();
    let (_, server) = fake_server().await;
    fake_app(&socket_in(&dir), vec![TokenAnswer::refused(SIGNED_OUT, SIGNED_OUT_MESSAGE)]);
    let mut agent = Agent::start(socket_in(&dir), Duration::from_secs(1));
    agent.send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await;
    agent.send(json!({ "jsonrpc": "2.0", "id": "a", "method": "initialize", "params": {} })).await;
    assert_eq!(agent.line().await, json!({ "jsonrpc": "2.0", "id": "a", "error": { "code": -32000, "message": SIGNED_OUT_MESSAGE } }));
    assert!(agent.close().await.is_empty(), "the notification gets no answer");
    assert!(server.seen().is_empty(), "nothing reached the server");
}

#[tokio::test]
async fn waits_for_the_app_to_start() {
    let dir = tempfile::tempdir().unwrap();
    let (url, _) = fake_server().await;

    // Never there.
    let mut agent = Agent::start(socket_in(&dir), Duration::from_millis(300));
    agent.send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} })).await;
    assert_eq!(agent.line().await["error"]["message"], NOT_RUNNING_MESSAGE);
    agent.close().await;

    // There after a moment.
    let mut agent = Agent::start(socket_in(&dir), Duration::from_secs(5));
    tokio::time::sleep(Duration::from_millis(400)).await;
    fake_app(&socket_in(&dir), vec![token(&url, "t2", 600)]);
    agent.send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} })).await;
    assert_eq!(agent.line().await["result"]["protocolVersion"], "2025-11-25");
    agent.close().await;
}

#[tokio::test]
async fn asks_again_a_minute_before_the_token_ends() {
    let dir = tempfile::tempdir().unwrap();
    let (url, _) = fake_server().await;
    // 30 seconds left: inside the minute, so every message asks again.
    let app = fake_app(&socket_in(&dir), vec![token(&url, "t2", 30)]);
    let mut agent = Agent::start(socket_in(&dir), Duration::from_secs(1));
    for id in 1..=2 {
        agent.send(json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": { "name": "quick" } })).await;
        assert_eq!(agent.line().await["id"], id);
    }
    agent.close().await;
    assert_eq!(app.asked.lock().unwrap().len(), 3, "the first ask, then one for each message");
}

#[tokio::test]
async fn a_local_server_is_asked_for_on_the_same_socket() {
    let dir = tempfile::tempdir().unwrap();
    let launch = otterflo_mcp::Launch { command: "/usr/local/bin/acme-mcp".into(), args: vec!["--stdio".into()], env: Default::default() };
    let app = fake_app(&socket_in(&dir), vec![TokenAnswer::launch(launch.clone())]);
    let options = Options {
        args: Args { user: "u1".into(), workspace: "w1".into(), agent: "claude-code".into(), local: Some("s1".into()) },
        cwd: "/Users/alex/Code/acme".into(),
        endpoint: socket_in(&dir),
        launch: None,
        wait_for_app: Duration::from_secs(1),
        user_agent: "otterflo-mcp-test".into(),
    };
    assert_eq!(otterflo_mcp::launch::resolve(&options).await.unwrap(), launch);
    let asked = app.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 1);
    assert_eq!((asked[0].local.as_deref(), asked[0].agent.as_str()), (Some("s1"), "claude-code"));

    // Refused: the app's sentence.
    let dir = tempfile::tempdir().unwrap();
    fake_app(&socket_in(&dir), vec![TokenAnswer::refused(otterflo_mcp::NOT_CONNECTED, "Acme tools is off on this computer.")]);
    let options = Options { endpoint: socket_in(&dir), ..options };
    assert_eq!(otterflo_mcp::launch::resolve(&options).await.unwrap_err(), "Acme tools is off on this computer.");
}
