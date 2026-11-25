//! Which device a change was made on (`contracts/access-token.md`, the `dev` claim, and
//! `contracts/change-events.md`, `by.device`). The product API names the device only for the
//! desktop app. It comes from the access token alone, never from what a client sends, and
//! versions, nodes, the journal, the Redis Stream and the live feed all carry it.
//! Needs Postgres and Redis from `make infra`; uses a throwaway stream key.

mod common;

use std::net::SocketAddr;
use std::time::Duration;

use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE, SEC_WEBSOCKET_PROTOCOL};
use axum::http::{HeaderValue, Method, Request, StatusCode};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use common::*;
use futures::StreamExt;
use otterflo_storage::model::Agent;
use otterflo_storage::{db, relay};
use redis::AsyncCommands;
use redis::streams::StreamRangeReply;
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

const MAC: &str = "Priya's Mac";

/// A token as the product API mints it for the desktop app's Claude Code label: Claude Code for
/// the person, on `device`.
fn claude_code_on(app: &TestApp, device: &str) -> String {
    let mut spec = app.spec();
    spec.agent = Some(Agent {
        id: "claude-code".into(),
        name: "Claude Code".into(),
    });
    spec.device = Some(device.into());
    app.signer.mint(&spec).unwrap()
}

/// The person themselves on `device`, with no agent.
fn person_on(app: &TestApp, device: &str) -> String {
    let mut spec = app.spec();
    spec.device = Some(device.into());
    app.signer.mint(&spec).unwrap()
}

/// The journal's events (what the feed replays), oldest first.
async fn journal_events(app: &TestApp) -> Vec<otterflo_storage::model::Event> {
    let mut conn = app.db.pool.acquire().await.unwrap();
    db::changes_after(&mut conn, app.workspace_id, 0, 1000)
        .await
        .unwrap()
}

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

async fn serve(router: axum::Router) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    addr
}

/// Opens the live feed with the token as the `bearer.<token>` subprotocol.
async fn connect(addr: SocketAddr, query: &str, token: &str) -> Socket {
    let mut request = format!("ws://{addr}/v1/feed?{query}")
        .into_client_request()
        .unwrap();
    request.headers_mut().insert(
        SEC_WEBSOCKET_PROTOCOL,
        HeaderValue::from_str(&format!("otterflo.feed, bearer.{token}")).unwrap(),
    );
    let (socket, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    socket
}

/// The next event, skipping pings; panics after five seconds.
async fn next_event(socket: &mut Socket) -> Value {
    loop {
        let message = tokio::time::timeout(Duration::from_secs(5), socket.next())
            .await
            .expect("no message within five seconds")
            .expect("the feed closed")
            .expect("WebSocket error");
        let Message::Text(text) = message else {
            panic!("expected an event, got {message:?}");
        };
        let message: Value = serde_json::from_str(&text).unwrap();
        match message["type"].as_str() {
            Some("event") => return message["event"].clone(),
            Some("ping") => continue,
            other => panic!("unexpected message type {other:?}"),
        }
    }
}

#[tokio::test]
async fn every_change_made_on_a_device_carries_it() {
    let app = TestApp::with(Options {
        relay: true,
        ..Options::default()
    })
    .await;
    let root = app.root("Marketing").await; // 1, the product API for the person
    let claude = claude_code_on(&app, MAC);

    // Claude Code's edits, labeled by the desktop app: a new file, then a new version of it, the
    // way the web app and the sync engine each save.
    let plan = app
        .upload(&claude, root, "plan.md", Some("text/markdown"), b"# Plan")
        .await; // 2
    let plan_id = id(&plan["node"]["id"]);
    assert_eq!(plan["version"]["createdBy"]["device"], MAC);
    let saved = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan_id}/content?baseVersion=1"),
            Some(&claude),
            Some("text/markdown"),
            "# Plan, v2",
        )
        .await; // 3
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    let body = b"# Plan, v3";
    let committed = app
        .json(
            Method::POST,
            "/v1/commit",
            &claude,
            json!({ "nodeId": plan_id, "baseVersion": 2, "size": body.len(), "inline": STANDARD.encode(body) }),
        )
        .await; // 4
    assert_eq!(committed.status, StatusCode::OK, "{}", committed.text());
    assert_eq!(committed.json()["version"]["createdBy"]["device"], MAC);

    // The person on the same Mac, with no agent: still on the device.
    let person = person_on(&app, MAC);
    let notes = app.folder(&person, root, "Notes").await; // 5
    assert_eq!(notes["updatedBy"]["device"], MAC);
    assert_eq!(notes["updatedBy"]["agent"], Value::Null);

    // Tokens without the claim (the web app's, an MCP agent's) work as before, with no device.
    let web = app.folder(&app.token(), root, "Drafts").await; // 6
    assert_eq!(web["updatedBy"]["device"], Value::Null);
    assert!(web["updatedBy"].as_object().unwrap().contains_key("device"));
    app.folder(&app.agent_token(), root, "Agent's").await; // 7

    // Versions say who saved them and on which device, so the web app can show
    // "Claude Code on Priya's Mac" with Keep and Rewind.
    let versions = app
        .get(&format!("/v1/nodes/{plan_id}/versions"), &app.token())
        .await
        .json();
    let versions = versions["versions"].as_array().unwrap();
    assert_eq!(versions.len(), 3);
    for version in versions {
        assert_eq!(version["createdBy"]["device"], MAC);
        assert_eq!(version["createdBy"]["agent"]["id"], "claude-code");
        assert_eq!(version["createdBy"]["agent"]["name"], "Claude Code");
        assert_eq!(version["createdBy"]["runId"], Value::Null);
    }
    let node = app.get(&format!("/v1/nodes/{plan_id}"), &app.token()).await;
    assert_eq!(node.json()["updatedBy"]["device"], MAC);

    // The journal, as the feed replays it.
    let by_device: Vec<(i64, Option<&str>)> = (1..=7)
        .map(|seq| (seq, (2..=5).contains(&seq).then_some(MAC)))
        .collect();
    let events = journal_events(&app).await;
    assert_eq!(
        events
            .iter()
            .map(|e| (e.seq, e.by.device.as_deref()))
            .collect::<Vec<_>>(),
        by_device
    );
    assert_eq!(events[3].by.agent.as_ref().unwrap().id, "claude-code");
    assert_eq!(events[4].by.agent, None);

    // The changes since a cursor (what the sync engine reads) carry it on the nodes.
    let since = app.get("/v1/tree?since=4", &app.token()).await.json();
    let names: Vec<(String, Value)> = since["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| {
            (
                n["name"].as_str().unwrap().to_string(),
                n["updatedBy"]["device"].clone(),
            )
        })
        .collect();
    assert!(names.contains(&("Notes".into(), json!(MAC))), "{names:?}");
    assert!(names.contains(&("Drafts".into(), Value::Null)), "{names:?}");

    // The Redis Stream carries it too, `null` when no device was named.
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:4379".into());
    let mut redis = redis::Client::open(url)
        .unwrap()
        .get_connection_manager()
        .await
        .expect("these tests need Redis: run `make infra` or set REDIS_URL");
    let stream = format!("otterflo:test:{}", Uuid::new_v4().simple());
    assert_eq!(
        relay::relay_once(&app.db.pool, &mut redis, &stream)
            .await
            .unwrap(),
        7
    );
    let reply: StreamRangeReply = redis.xrange_all(&stream).await.unwrap();
    let streamed: Vec<Value> = reply
        .ids
        .iter()
        .map(|entry| serde_json::from_str(&entry.get::<String>("event").unwrap()).unwrap())
        .collect();
    assert_eq!(streamed.len(), by_device.len());
    for (event, (seq, device)) in streamed.iter().zip(&by_device) {
        assert_eq!(event["seq"], *seq);
        assert_eq!(event["by"]["device"], json!(device), "seq {seq}");
    }
    assert_eq!(streamed[2]["by"]["agent"]["name"], "Claude Code");
    let _: () = redis.del(&stream).await.unwrap();
}

#[tokio::test]
async fn the_live_feed_says_which_device() {
    let app = TestApp::new().await;
    let root = app.root("Marketing").await; // 1
    let claude = claude_code_on(&app, MAC);
    app.upload(&claude, root, "before.md", None, b"before")
        .await; // 2
    let addr = serve(app.router.clone()).await;

    // Replayed from the journal.
    let mut socket = connect(addr, "since=0", &app.token()).await;
    let made = next_event(&mut socket).await;
    assert_eq!(
        (made["seq"].clone(), made["by"]["device"].clone()),
        (1.into(), Value::Null)
    );
    let before = next_event(&mut socket).await;
    assert_eq!(before["seq"], 2);
    assert_eq!(before["by"]["device"], MAC);
    assert_eq!(before["by"]["agent"]["id"], "claude-code");

    // Live, from the announcement.
    let file = app.upload(&claude, root, "live.md", None, b"live").await; // 3
    let live_id = id(&file["node"]["id"]);
    let saved = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{live_id}/content?baseVersion=1"),
            Some(&claude),
            None,
            "live, v2",
        )
        .await; // 4
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    app.folder(&app.token(), root, "Mine").await; // 5
    let live = next_event(&mut socket).await;
    assert_eq!(
        (
            live["seq"].clone(),
            live["kind"].clone(),
            live["by"]["device"].clone()
        ),
        (3.into(), "create".into(), MAC.into())
    );
    let update = next_event(&mut socket).await;
    assert_eq!(
        (
            update["seq"].clone(),
            update["kind"].clone(),
            update["by"]["device"].clone()
        ),
        (4.into(), "update".into(), MAC.into())
    );
    assert_eq!(update["by"]["agent"]["name"], "Claude Code");
    let mine = next_event(&mut socket).await;
    assert_eq!(mine["seq"], 5);
    assert_eq!(mine["by"]["device"], Value::Null);
}

/// A request that also names a device in every place a client could: the query string, headers
/// and the JSON body (top level and `by`).
async fn claiming_a_device(
    app: &TestApp,
    method: Method,
    uri: &str,
    token: &str,
    mut body: Value,
) -> TestResponse {
    let claimed = "Mallory's Mac";
    let separator = if uri.contains('?') { '&' } else { '?' };
    let uri = format!(
        "{uri}{separator}device={}&dev={}",
        encode(claimed),
        encode(claimed)
    );
    if let Some(fields) = body.as_object_mut() {
        fields.insert("device".into(), json!(claimed));
        fields.insert("dev".into(), json!(claimed));
        fields.insert(
            "by".into(),
            json!({ "userId": "u_dev", "name": "Dev User", "device": claimed }),
        );
    }
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .header("x-device", claimed)
        .header("otterflo-device", claimed)
        .body(Body::from(body.to_string()))
        .unwrap();
    app.request(request).await
}

#[tokio::test]
async fn a_client_cannot_choose_the_device() {
    let app = TestApp::new().await;
    let root = app.root("Marketing").await; // 1

    // A token without `dev`: whatever the request says, no device.
    let created = claiming_a_device(
        &app,
        Method::POST,
        "/v1/nodes",
        &app.token(),
        json!({ "parentId": root, "name": "Mine", "kind": "folder" }),
    )
    .await; // 2
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text());
    assert_eq!(created.json()["updatedBy"]["device"], Value::Null);
    let uploaded = claiming_a_device(
        &app,
        Method::POST,
        &format!("/v1/files?parentId={root}&name=notes.json"),
        &app.agent_token(),
        json!({ "text": "hello" }),
    )
    .await; // 3
    assert_eq!(uploaded.status, StatusCode::CREATED, "{}", uploaded.text());
    assert_eq!(
        uploaded.json()["version"]["createdBy"]["device"],
        Value::Null
    );

    // A token with `dev`: its own device, never the one the request names.
    let renamed = claiming_a_device(
        &app,
        Method::PATCH,
        &format!("/v1/nodes/{}", created.json()["id"].as_str().unwrap()),
        &person_on(&app, MAC),
        json!({ "name": "Mine, renamed" }),
    )
    .await; // 4
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());
    assert_eq!(renamed.json()["updatedBy"]["device"], MAC);

    // The product API's own routes take who acted from the body, but never a device.
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({
                "name": "Finance",
                "by": { "userId": "u_admin", "name": "Ada Admin", "agent": null, "device": "Mallory's Mac" },
            }),
        )
        .await; // 5
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    assert_eq!(made.json()["updatedBy"]["device"], Value::Null);
    assert_eq!(made.json()["updatedBy"]["userId"], "u_admin");

    let devices: Vec<(i64, Option<String>)> = journal_events(&app)
        .await
        .into_iter()
        .map(|e| (e.seq, e.by.device))
        .collect();
    assert_eq!(
        devices,
        [
            (1, None),
            (2, None),
            (3, None),
            (4, Some(MAC.to_string())),
            (5, None)
        ]
    );
}

#[tokio::test]
async fn a_bad_device_claim_refuses_the_token() {
    let app = TestApp::new().await;
    let root = app.root("Marketing").await;
    for dev in [
        json!("x".repeat(65)),
        json!(""),
        json!("Priya's\nMac"),
        json!(7),
    ] {
        let mut claims = app.spec().claims();
        claims["dev"] = dev.clone();
        let token = app.signer.sign(&claims).unwrap();
        let response = app
            .json(
                Method::POST,
                "/v1/nodes",
                &token,
                json!({ "parentId": root, "name": "Never", "kind": "folder" }),
            )
            .await;
        assert_eq!(response.status, StatusCode::UNAUTHORIZED, "{dev}");
        assert_eq!(response.error_code(), "unauthorized", "{dev}");
    }
    // Nothing was made with them.
    assert_eq!(app.journal().await.len(), 1);
}

#[tokio::test]
async fn journal_entries_from_before_devices_still_read() {
    let app = TestApp::new().await;
    let root = app.root("Marketing").await; // 1
    app.folder(&claude_code_on(&app, MAC), root, "Docs").await; // 2

    // As an older build wrote it: no device in the author's JSON.
    sqlx::query(
        "UPDATE storage.changes SET author = author - 'device' WHERE workspace_id = $1 AND seq = 2",
    )
    .bind(app.workspace_id)
    .execute(&app.db.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE storage.nodes SET updated_by = updated_by - 'device' WHERE workspace_id = $1 AND name = 'Docs'")
        .bind(app.workspace_id)
        .execute(&app.db.pool)
        .await
        .unwrap();

    let events = journal_events(&app).await;
    assert_eq!(events[1].by.device, None);
    assert_eq!(events[1].by.agent.as_ref().unwrap().id, "claude-code");
    // Sent on as `device: null`.
    let json = serde_json::to_value(&events[1]).unwrap();
    assert_eq!(json["by"]["device"], Value::Null);
    let docs = app
        .get(
            &format!("/v1/resolve?path={}", encode("/Marketing/Docs")),
            &app.token(),
        )
        .await;
    assert_eq!(docs.status, StatusCode::OK, "{}", docs.text());
    assert_eq!(docs.json()["updatedBy"]["device"], Value::Null);
}
