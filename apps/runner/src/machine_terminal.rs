//! The sign-in terminal of a person's cloud machine (contracts/agent-runs.md, "Signing in"):
//! Claude Code's own `claude auth login --claudeai` in a pseudo-terminal of the machine, as the
//! agent's user, relayed to the person through the API instance holding their stream. The
//! terminal runs that command only, never a shell, for at most 10 minutes.
//!
//! **The relay keeps nothing.** The terminal's bytes go to the API instance as they come, and the
//! person's keystrokes come back the same way; neither is logged, stored or sent anywhere else.
//! Its wire, on the API instance the control entry names (`apiInstance`), with the agents service
//! token:
//!
//! - `POST <apiInstance>/internal/machines/:machineId/terminals/:terminalId/output`: a streamed
//!   body of the terminal's bytes, which ends when the terminal does;
//! - `GET <apiInstance>/internal/machines/:machineId/terminals/:terminalId/input`: a streamed
//!   answer of lines, each `{ "data": <base64 keystrokes> }`, `{ "cols", "rows" }` or
//!   `{ "close": true }`. When it ends, the terminal ends.
//!
//! When the command exits, the runner reads the account again and says so (`state`).

use crate::machines::{CLAUDE, Join, Machines, claude_env, state_body};
use crate::sandbox::{SandboxNetwork, SandboxTerminal, TerminalControl};
use base64::Engine;
use bytes::Bytes;
use futures::StreamExt;
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// The longest a sign-in terminal stays open.
pub const DEADLINE: Duration = Duration::from_secs(600);
/// The terminal's size until the person's says otherwise.
pub const SIZE: (u32, u32) = (100, 30);
/// The longest input line the relay reads.
const MAX_LINE: usize = 64 * 1024;
/// How often a terminal tries for a place on a busy machine, 2 seconds apart.
const BUSY_TRIES: u32 = 15;
const BUSY: &str = "Your cloud machine is busy. Try signing in again in a minute.";

/// How a terminal ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    /// The command exited, with its code.
    Exited(i64),
    /// The person closed it, or their stream ended.
    Closed,
    /// 10 minutes passed.
    Expired,
}

impl End {
    pub fn reason(self) -> &'static str {
        match self {
            End::Exited(_) => "exited",
            End::Closed => "closed",
            End::Expired => "expired",
        }
    }
}

fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Opens the sign-in terminal on the machine for `terminal.open`, and relays it until it ends.
pub async fn open(
    machines: Arc<Machines>,
    machine_id: &str,
    terminal_id: &str,
    api_instance: &str,
) {
    let base = api_instance.trim_end_matches('/');
    let reachable = reqwest::Url::parse(base)
        .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.host_str().is_some());
    if !safe_id(machine_id) || !safe_id(terminal_id) || !reachable {
        tracing::warn!("Machines: a terminal.open with ids or an address that can't be used");
        return;
    }
    let stop = CancellationToken::new();
    machines
        .terminals
        .lock()
        .unwrap()
        .insert(terminal_id.to_string(), stop.clone());
    let member = format!("{}|terminal:{terminal_id}", machines.owner());
    let opened = async {
        // A place beside the runs, on their network, never while the machine pauses.
        let mut tries = 0;
        let (record, network) = loop {
            let record = machines
                .store()
                .get(machine_id)
                .await
                .map_err(|e| e.to_string())?
                .ok_or(crate::machines::NO_MACHINE)?;
            let network = record.network.clone().unwrap_or_else(|| "internal".into());
            let joined = machines
                .store()
                .join(
                    machine_id,
                    &member,
                    &network,
                    machines.settings.runs + 1,
                    machines.owner(),
                )
                .await
                .map_err(|e| e.to_string())?;
            match joined {
                Join::Joined => break (record, network),
                Join::Missing => return Err(crate::machines::NO_MACHINE.to_string()),
                Join::Busy if tries >= BUSY_TRIES => return Err(BUSY.to_string()),
                Join::Busy => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            }
        };
        let sandbox = machines.sandbox(&record).await?;
        if network == "internal" {
            crate::machine_network::apply(machines.provider(), &sandbox, SandboxNetwork::Internal)
                .await?;
        }
        let mut env = claude_env();
        env.insert("TERM".into(), "xterm-256color".into());
        let terminal = sandbox
            .terminal(
                "agent",
                &crate::sandbox::command(&[CLAUDE, "auth", "login", "--claudeai"]),
                crate::machine_box::AGENT_HOME,
                &env,
                SIZE.0,
                SIZE.1,
            )
            .await
            .map_err(|e| e.message)?;
        Ok::<_, String>((sandbox, terminal))
    }
    .await;
    match opened {
        Ok((sandbox, terminal)) => {
            let url = format!("{base}/internal/machines/{machine_id}/terminals/{terminal_id}");
            let http = reqwest::Client::new();
            let end = relay(
                terminal,
                &http,
                &url,
                &machines.service_token,
                DEADLINE,
                stop,
            )
            .await;
            tracing::info!(
                "Machine {machine_id}: its sign-in terminal ended ({})",
                end.reason()
            );
            let probed = machines.probe(&sandbox).await.ok();
            machines
                .report(machine_id, state_body("ready", probed.as_ref()))
                .await;
        }
        Err(error) => {
            tracing::warn!("Machine {machine_id}: its sign-in terminal didn't open: {error}");
            machines
                .report(machine_id, serde_json::json!({ "state": "ready", "terminal": terminal_id, "error": error }))
                .await;
        }
    }
    let _ = machines
        .store()
        .leave(machine_id, &[member], chrono::Utc::now().timestamp_millis())
        .await;
    machines.terminals.lock().unwrap().remove(terminal_id);
}

/// What one input line asks for.
#[derive(Debug, PartialEq, Eq)]
enum Input {
    Keys(Vec<u8>),
    Size(u32, u32),
    Close,
    Nothing,
}

fn input_of(line: &[u8]) -> Input {
    let Ok(value) = serde_json::from_slice::<Value>(line) else {
        return Input::Nothing;
    };
    if value.get("close").and_then(Value::as_bool) == Some(true) {
        return Input::Close;
    }
    if let Some(data) = value.get("data").and_then(Value::as_str) {
        return base64::engine::general_purpose::STANDARD
            .decode(data)
            .map(Input::Keys)
            .unwrap_or(Input::Nothing);
    }
    match (
        value.get("cols").and_then(Value::as_u64),
        value.get("rows").and_then(Value::as_u64),
    ) {
        (Some(cols), Some(rows)) if (1..=1000).contains(&cols) && (1..=1000).contains(&rows) => {
            Input::Size(cols as u32, rows as u32)
        }
        _ => Input::Nothing,
    }
}

/// The person's keystrokes, size and close, from the API instance, to the terminal. Returns when
/// they close it or the stream ends.
async fn read_input(
    http: reqwest::Client,
    url: String,
    token: String,
    control: Arc<dyn TerminalControl>,
) {
    let Ok(response) = http.get(&url).bearer_auth(&token).send().await else {
        return;
    };
    if !response.status().is_success() {
        return;
    }
    let mut stream = response.bytes_stream();
    let mut buffer: Vec<u8> = Vec::new();
    while let Some(Ok(chunk)) = stream.next().await {
        buffer.extend_from_slice(&chunk);
        while let Some(end) = buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buffer.drain(..=end).collect();
            match input_of(&line) {
                Input::Keys(keys) => {
                    let _ = control.input(&keys).await;
                }
                Input::Size(cols, rows) => {
                    let _ = control.resize(cols, rows).await;
                }
                Input::Close => return,
                Input::Nothing => {}
            }
        }
        if buffer.len() > MAX_LINE {
            buffer.clear();
        }
    }
}

/// Relays a terminal to the API instance at `url` until it ends, it is closed, `deadline`
/// passes or `stop`. The terminal is ended in every case but its own exit.
pub async fn relay(
    terminal: SandboxTerminal,
    http: &reqwest::Client,
    url: &str,
    token: &str,
    deadline: Duration,
    stop: CancellationToken,
) -> End {
    let SandboxTerminal {
        output,
        mut exit,
        control,
        ..
    } = terminal;
    let body = futures::stream::unfold(output, |mut output| async move {
        output
            .recv()
            .await
            .map(|bytes| (Ok::<Bytes, std::io::Error>(bytes), output))
    });
    let sending = http
        .post(format!("{url}/output"))
        .bearer_auth(token)
        .header(reqwest::header::CONTENT_TYPE, "application/octet-stream")
        .body(reqwest::Body::wrap_stream(body))
        .send();
    let sent = tokio::spawn(async move {
        let _ = sending.await;
    });
    let reading = tokio::spawn(read_input(
        http.clone(),
        format!("{url}/input"),
        token.to_string(),
        control.clone(),
    ));
    let end = tokio::select! {
        code = &mut exit => End::Exited(code),
        _ = reading => End::Closed,
        _ = tokio::time::sleep(deadline) => End::Expired,
        _ = stop.cancelled() => End::Closed,
    };
    if !matches!(end, End::Exited(_)) {
        let _ = control.kill().await;
        let _ = tokio::time::timeout(Duration::from_secs(5), &mut exit).await;
    }
    // The output's body ends with the terminal's last bytes.
    let _ = tokio::time::timeout(Duration::from_secs(10), sent).await;
    end
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sandbox::SandboxError;
    use async_trait::async_trait;
    use axum::Router;
    use axum::body::Body;
    use axum::extract::State;
    use axum::routing::{get, post};
    use std::sync::Mutex;
    use tokio::sync::{mpsc, oneshot};

    #[derive(Default)]
    struct Seen {
        keys: Vec<u8>,
        sizes: Vec<(u32, u32)>,
        killed: bool,
    }

    struct FakeControl {
        seen: Arc<Mutex<Seen>>,
        exit: Mutex<Option<oneshot::Sender<i64>>>,
    }

    #[async_trait]
    impl TerminalControl for FakeControl {
        async fn input(&self, bytes: &[u8]) -> Result<(), SandboxError> {
            self.seen.lock().unwrap().keys.extend_from_slice(bytes);
            Ok(())
        }
        async fn resize(&self, cols: u32, rows: u32) -> Result<(), SandboxError> {
            self.seen.lock().unwrap().sizes.push((cols, rows));
            Ok(())
        }
        async fn kill(&self) -> Result<(), SandboxError> {
            self.seen.lock().unwrap().killed = true;
            if let Some(exit) = self.exit.lock().unwrap().take() {
                let _ = exit.send(130);
            }
            Ok(())
        }
    }

    struct Api {
        output: Arc<Mutex<Vec<u8>>>,
        input: Mutex<Option<mpsc::Receiver<String>>>,
        tokens: Mutex<Vec<String>>,
    }

    async fn serve(api: Arc<Api>) -> String {
        let app =
            Router::new()
                .route(
                    "/t/output",
                    post(
                        |State(api): State<Arc<Api>>,
                         headers: axum::http::HeaderMap,
                         body: Body| async move {
                            api.tokens
                                .lock()
                                .unwrap()
                                .push(headers["authorization"].to_str().unwrap().to_string());
                            let mut stream = body.into_data_stream();
                            while let Some(Ok(chunk)) = stream.next().await {
                                api.output.lock().unwrap().extend_from_slice(&chunk);
                            }
                            "ok"
                        },
                    ),
                )
                .route(
                    "/t/input",
                    get(|State(api): State<Arc<Api>>| async move {
                        let rx = api.input.lock().unwrap().take().unwrap();
                        let lines = futures::stream::unfold(rx, |mut rx| async move {
                            rx.recv()
                                .await
                                .map(|line| (Ok::<_, std::io::Error>(format!("{line}\n")), rx))
                        });
                        Body::from_stream(lines)
                    }),
                )
                .with_state(api);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{address}/t")
    }

    fn fake_terminal(
        seen: Arc<Mutex<Seen>>,
    ) -> (SandboxTerminal, mpsc::Sender<Bytes>, oneshot::Sender<i64>) {
        let (out_tx, output) = mpsc::channel(8);
        let (exit_tx, exit_rx) = oneshot::channel::<i64>();
        let (kill_tx, kill_rx) = oneshot::channel::<i64>();
        let exit = Box::pin(async move {
            tokio::select! {
                code = exit_rx => code.unwrap_or(-1),
                code = kill_rx => code.unwrap_or(-1),
            }
        });
        let control = Arc::new(FakeControl {
            seen,
            exit: Mutex::new(Some(kill_tx)),
        });
        (
            SandboxTerminal {
                pid: 7,
                output,
                exit,
                control,
            },
            out_tx,
            exit_tx,
        )
    }

    #[tokio::test]
    async fn relays_the_terminal_and_the_persons_keys_until_the_command_exits() {
        let (in_tx, in_rx) = mpsc::channel(8);
        let api = Arc::new(Api {
            output: Arc::default(),
            input: Mutex::new(Some(in_rx)),
            tokens: Mutex::default(),
        });
        let url = serve(api.clone()).await;
        let seen = Arc::new(Mutex::new(Seen::default()));
        let (terminal, out_tx, exit_tx) = fake_terminal(seen.clone());
        let relaying = tokio::spawn({
            let url = url.clone();
            async move {
                relay(
                    terminal,
                    &reqwest::Client::new(),
                    &url,
                    "svc-token",
                    DEADLINE,
                    CancellationToken::new(),
                )
                .await
            }
        });
        out_tx
            .send(Bytes::from_static(b"Paste code here if prompted > "))
            .await
            .unwrap();
        in_tx
            .send(r#"{"cols":120,"rows":40}"#.into())
            .await
            .unwrap();
        let code = base64::engine::general_purpose::STANDARD.encode(b"made-up-code\r");
        in_tx.send(format!(r#"{{"data":"{code}"}}"#)).await.unwrap();
        in_tx.send("not json".into()).await.unwrap();
        for _ in 0..100 {
            if seen.lock().unwrap().keys == b"made-up-code\r" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        out_tx
            .send(Bytes::from_static(b"\r\nLogin successful\r\n"))
            .await
            .unwrap();
        drop(out_tx);
        exit_tx.send(0).unwrap();
        assert_eq!(relaying.await.unwrap(), End::Exited(0));
        let seen = seen.lock().unwrap();
        assert_eq!(seen.keys, b"made-up-code\r");
        assert_eq!(seen.sizes, [(120, 40)]);
        assert!(!seen.killed);
        assert_eq!(
            String::from_utf8_lossy(&api.output.lock().unwrap()),
            "Paste code here if prompted > \r\nLogin successful\r\n"
        );
        assert_eq!(api.tokens.lock().unwrap().as_slice(), ["Bearer svc-token"]);
    }

    #[tokio::test]
    async fn ends_the_terminal_when_the_person_closes_it_or_its_time_is_up() {
        let (in_tx, in_rx) = mpsc::channel(8);
        let api = Arc::new(Api {
            output: Arc::default(),
            input: Mutex::new(Some(in_rx)),
            tokens: Mutex::default(),
        });
        let url = serve(api).await;
        let seen = Arc::new(Mutex::new(Seen::default()));
        let (terminal, out, _exit) = fake_terminal(seen.clone());
        drop(out);
        in_tx.send(r#"{"close":true}"#.into()).await.unwrap();
        let end = relay(
            terminal,
            &reqwest::Client::new(),
            &url,
            "t",
            DEADLINE,
            CancellationToken::new(),
        )
        .await;
        assert_eq!(end, End::Closed);
        assert!(seen.lock().unwrap().killed);

        let (_in_tx, in_rx) = mpsc::channel::<String>(8);
        let api = Arc::new(Api {
            output: Arc::default(),
            input: Mutex::new(Some(in_rx)),
            tokens: Mutex::default(),
        });
        let url = serve(api).await;
        let seen = Arc::new(Mutex::new(Seen::default()));
        let (terminal, out, _exit) = fake_terminal(seen.clone());
        drop(out);
        let end = relay(
            terminal,
            &reqwest::Client::new(),
            &url,
            "t",
            Duration::from_millis(200),
            CancellationToken::new(),
        )
        .await;
        assert_eq!(end, End::Expired);
        assert!(seen.lock().unwrap().killed);
    }

    #[test]
    fn reads_only_keys_sizes_and_close() {
        assert_eq!(input_of(br#"{"close":true}"#), Input::Close);
        assert_eq!(input_of(br#"{"data":"aGk="}"#), Input::Keys(b"hi".to_vec()));
        assert_eq!(input_of(br#"{"cols":80,"rows":24}"#), Input::Size(80, 24));
        assert_eq!(input_of(br#"{"cols":0,"rows":24}"#), Input::Nothing);
        assert_eq!(input_of(br#"{"data":"not base64!"}"#), Input::Nothing);
        assert_eq!(input_of(b"garbage"), Input::Nothing);
        assert!(safe_id("6f1c2d3e-0000-4000-8000-00000000000a"));
        assert!(!safe_id("../etc") && !safe_id(""));
    }
}
