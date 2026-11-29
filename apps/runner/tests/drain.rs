//! Draining a server runner (runner.rs, "Draining"; contracts/agent-runs.md, "Draining a
//! runner"), with a scripted agent, a stand-in of the API's context route, and a real Redis.
//! Opt in with a Redis whose database the test may empty, never database 0:
//!
//!   OTTERFLO_RUNNER_REDIS=redis://redis:6379/15 cargo test -p otterflo-runner --test drain -- --nocapture
//!
//! (in the dev stack's `runner` container). It checks, in order:
//! - SIGTERM's drain: the run at work finishes as it would have, a run queued meanwhile isn't
//!   claimed, `otterflo:runner:draining` says how it goes, and the drain ends once nothing is at
//!   work; the next process with the runner's name takes the queued run;
//! - `otterflo-runner drain`'s request: the runner claims nothing while it lasts, says when it is
//!   drained, and claims again once the request is taken back;
//! - the limit: a run still at work when the drain's time is up ends when the runner stops.

use otterflo_runner::cli::drain as drain_cli;
use otterflo_runner::config::Config;
use otterflo_runner::harness::{Callbacks, Harness, HarnessResult, HarnessRun, Status};
use otterflo_runner::protocol::{RUN_EVENTS_STREAM, RUNS_STREAM};
use otterflo_runner::runner::{Drained, Runner};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

const SERVICE_TOKEN: &str = "drain-test-service-token";

fn redis_url() -> Option<String> {
    let url = std::env::var("OTTERFLO_RUNNER_REDIS").ok()?;
    let db = url.rsplit('/').next().and_then(|db| db.parse::<u32>().ok());
    assert!(
        matches!(db, Some(n) if n > 0),
        "OTTERFLO_RUNNER_REDIS must name a database other than 0 (the test empties it): {url}"
    );
    Some(url)
}

/// An agent that works until the test lets its run finish, or the run is stopped.
#[derive(Default)]
struct Scripted {
    started: Mutex<Vec<String>>,
    gates: Mutex<HashMap<String, Arc<Notify>>>,
}

impl Scripted {
    fn gate(&self, run: &str) -> Arc<Notify> {
        self.gates
            .lock()
            .unwrap()
            .entry(run.to_string())
            .or_default()
            .clone()
    }

    fn finish(&self, run: &str) {
        self.gate(run).notify_one();
    }

    fn has_started(&self, run: &str) -> bool {
        self.started.lock().unwrap().iter().any(|r| r == run)
    }
}

#[async_trait::async_trait]
impl Harness for Scripted {
    fn id(&self) -> &str {
        "scripted"
    }
    fn image(&self) -> &str {
        "otterflo-scripted:test"
    }
    async fn run(
        &self,
        run: HarnessRun,
        _callbacks: Arc<dyn Callbacks>,
        stop: CancellationToken,
    ) -> HarnessResult {
        self.started.lock().unwrap().push(run.run_id.clone());
        let gate = self.gate(&run.run_id);
        tokio::select! {
            _ = gate.notified() => HarnessResult::new(Status::Finished, "Drafted the launch emails."),
            _ = stop.cancelled() => HarnessResult::new(Status::Stopped, ""),
        }
    }
}

/// The API's context route, for any run: a scripted agent's chat run.
async fn api() -> String {
    let app = axum::Router::new().fallback(|uri: axum::http::Uri| async move {
        let run = uri
            .path()
            .strip_prefix("/internal/runs/")
            .and_then(|rest| rest.strip_suffix("/context"))
            .unwrap_or_default()
            .to_string();
        let body = json!({
            "run": { "id": run, "workspaceId": "w", "agent": { "id": "scripted", "name": "Scripted agent", "harness": "scripted" }, "status": "queued" },
            "instruction": "Draft the launch emails.",
            "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-drain-test" },
            "mcp": { "url": "http://127.0.0.1:9/mcp", "token": format!("ofr_test.{run}") },
            "rules": {}, "budget": { "maxCostCents": 100, "maxMinutes": 30 },
            "person": { "userId": "b7c1a3e0-0000-4000-8000-000000000001", "name": "Alex Morgan" },
            "workspace": { "id": "w", "name": "Acme" },
        });
        (axum::http::StatusCode::OK, body.to_string())
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

fn config(redis: &str, api: &str, consumer: &str) -> Config {
    let vars: HashMap<String, String> = [
        ("REDIS_URL", redis),
        ("API_INTERNAL_URL", api),
        ("AGENTS_SERVICE_TOKEN", SERVICE_TOKEN),
        ("RUNNER_CONSUMER", consumer),
        ("MODEL_PROXY_PORT", "0"),
        ("MODEL_PROXY_URL", "http://127.0.0.1:4310"),
        // No Docker: the scripted agent needs no sandbox.
        ("DOCKER_HOST", "tcp://127.0.0.1:9"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect();
    Config::from_vars(&vars).unwrap()
}

async fn start(redis: &str, api: &str, consumer: &str, agent: Arc<Scripted>) -> Arc<Runner> {
    let runner = Runner::connect(config(redis, api, consumer)).await.unwrap();
    runner
        .coding()
        .harnesses
        .lock()
        .unwrap()
        .insert("scripted".into(), agent);
    runner.start().await.unwrap();
    runner
}

async fn connection(url: &str) -> redis::aio::MultiplexedConnection {
    redis::Client::open(url)
        .unwrap()
        .get_multiplexed_async_connection()
        .await
        .unwrap()
}

async fn queue(redis: &mut redis::aio::MultiplexedConnection, run: &str) {
    let _: String = redis::cmd("XADD")
        .arg(RUNS_STREAM)
        .arg("*")
        .arg("runId")
        .arg(run)
        .query_async(redis)
        .await
        .unwrap();
}

/// The run's events' types, oldest first.
async fn events(redis: &mut redis::aio::MultiplexedConnection, run: &str) -> Vec<(String, Value)> {
    let reply: redis::streams::StreamRangeReply = redis::cmd("XRANGE")
        .arg(RUN_EVENTS_STREAM)
        .arg("-")
        .arg("+")
        .query_async(redis)
        .await
        .unwrap();
    reply
        .ids
        .iter()
        .filter_map(|entry| {
            let field = |name: &str| entry.get::<String>(name);
            (field("runId")? == run).then(|| {
                (
                    field("type").unwrap_or_default(),
                    serde_json::from_str(&field("data").unwrap_or_default()).unwrap_or(Value::Null),
                )
            })
        })
        .collect()
}

async fn until(what: &str, seconds: u64, check: impl Fn() -> bool) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    while !check() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting: {what}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn drains_on_sigterm_and_on_request_then_the_next_process_takes_what_was_queued() {
    let Some(url) = redis_url() else {
        eprintln!("Skipped: set OTTERFLO_RUNNER_REDIS (a Redis database the test may empty)");
        return;
    };
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "warn,otterflo_runner::runner=info".into()),
        )
        .with_test_writer()
        .try_init();
    // The proxies this test's runner would start beside the dev stack's own: off.
    // SAFETY: set before the runner starts, while nothing else reads the environment.
    unsafe {
        std::env::set_var("GIT_PROXY_PORT", "0");
        std::env::set_var("REGISTRY_PROXY_PORT", "0");
        std::env::set_var("DEP_CACHE", "off");
    }
    let mut redis = connection(&url).await;
    let _: () = redis::cmd("FLUSHDB").query_async(&mut redis).await.unwrap();
    let api = api().await;
    let consumer = format!("drain-test-{}", std::process::id());
    let [a, b, c, d] = [
        "6a1b2c3d-0000-4000-8000-00000000d001",
        "6a1b2c3d-0000-4000-8000-00000000d002",
        "6a1b2c3d-0000-4000-8000-00000000d003",
        "6a1b2c3d-0000-4000-8000-00000000d004",
    ];

    // 1. SIGTERM's drain: run A at work finishes; run B, queued meanwhile, waits.
    let agent = Arc::new(Scripted::default());
    let first = start(&url, &api, &consumer, agent.clone()).await;
    queue(&mut redis, a).await;
    until("run A starts", 15, || agent.has_started(a)).await;
    let draining = {
        let first = first.clone();
        tokio::spawn(async move { first.drain(Duration::from_secs(30)).await })
    };
    until("the drain starts", 5, || first.is_draining()).await;
    queue(&mut redis, b).await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    let (said, alive) = drain_cli::state(&url, &consumer).await.unwrap();
    let said = said.expect("the runner says how its drain goes");
    println!("DRAIN while run A works: {said:?}");
    assert!(alive && said.stopping && said.runs == 1 && !said.drained);
    assert!(!agent.has_started(b), "a draining runner claims no new run");
    agent.finish(a);
    let drained = tokio::time::timeout(Duration::from_secs(15), draining)
        .await
        .expect("the drain ends once nothing is at work")
        .unwrap();
    assert_eq!(drained, Drained::Idle);
    let (said, _) = drain_cli::state(&url, &consumer).await.unwrap();
    assert!(said.unwrap().drained);
    first.stop().await;
    let a_events = events(&mut redis, a).await;
    println!(
        "DRAIN run A's events: {:?}",
        a_events.iter().map(|(t, _)| t.as_str()).collect::<Vec<_>>()
    );
    assert_eq!(a_events.last().unwrap().0, "run.finished", "{a_events:?}");
    assert!(!agent.has_started(b));
    assert!(drain_cli::state(&url, &consumer).await.unwrap().0.is_none());

    // The next process with the runner's name takes run B.
    let agent = Arc::new(Scripted::default());
    let second = start(&url, &api, &consumer, agent.clone()).await;
    until("the next process takes run B", 15, || agent.has_started(b)).await;
    println!("DRAIN the next process took run B, queued during the drain");

    // 2. `otterflo-runner drain`: no new run while the request lasts, drained once B ends,
    // claiming again once it is taken back.
    drain_cli::request(&url, &consumer, Duration::from_secs(120))
        .await
        .unwrap();
    until("the requested drain starts", 10, || second.is_draining()).await;
    queue(&mut redis, c).await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert!(!agent.has_started(c));
    agent.finish(b);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    loop {
        let (said, _) = drain_cli::state(&url, &consumer).await.unwrap();
        if said.as_ref().is_some_and(|s| s.drained) {
            println!("DRAIN on request, drained: {said:?}");
            assert!(
                !said.unwrap().stopping,
                "a requested drain keeps the runner up"
            );
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "not drained: {said:?}"
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    drain_cli::cancel(&url, &consumer).await.unwrap();
    until("it claims run C once the request is taken back", 15, || {
        agent.has_started(c)
    })
    .await;
    assert!(!second.is_draining());
    println!("DRAIN taken back: run C started");
    agent.finish(c);

    // 3. The limit: run D still works when the drain's time is up, so stopping ends it.
    queue(&mut redis, d).await;
    until("run D starts", 15, || agent.has_started(d)).await;
    let outcome = second.drain(Duration::from_secs(1)).await;
    assert_eq!(outcome, Drained::TimedOut(1));
    second.stop().await;
    let d_events = events(&mut redis, d).await;
    let (last, data) = d_events.last().unwrap().clone();
    println!("DRAIN run D, past the limit: {last} {data}");
    assert_eq!(last, "run.failed", "{d_events:?}");

    let _: () = redis::cmd("FLUSHDB").query_async(&mut redis).await.unwrap();
}
