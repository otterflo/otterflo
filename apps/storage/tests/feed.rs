//! The live feed over real WebSockets (contracts/change-events.md).

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::http::HeaderValue;
use axum::http::header::SEC_WEBSOCKET_PROTOCOL;
use common::*;
use futures::StreamExt;
use object_store::memory::InMemory;
use otterflo_storage::auth::TokenVerifier;
use otterflo_storage::model::{Author, ChangeKind, Event, NodeKind};
use otterflo_storage::{AppState, db, feed, router};
use serde_json::Value;
use sqlx::postgres::PgListener;
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use uuid::Uuid;

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

async fn serve(router: axum::Router) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    addr
}

/// Opens the feed the way the web app does: the token offered as the subprotocol
/// `bearer.<token>`, next to `otterflo.feed`, which is all the server answers with.
async fn connect(addr: SocketAddr, query: &str, token: &str) -> Socket {
    let mut request = format!("ws://{addr}/v1/feed?{query}")
        .into_client_request()
        .unwrap();
    request.headers_mut().insert(
        SEC_WEBSOCKET_PROTOCOL,
        HeaderValue::from_str(&format!("otterflo.feed, bearer.{token}")).unwrap(),
    );
    let (socket, response) = tokio_tungstenite::connect_async(request).await.unwrap();
    assert_eq!(response.headers()[SEC_WEBSOCKET_PROTOCOL], "otterflo.feed");
    socket
}

/// Opens the feed with nothing but the query string.
async fn connect_bare(addr: SocketAddr, query: &str) -> Socket {
    let (socket, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/v1/feed?{query}"))
        .await
        .unwrap();
    socket
}

/// The next message, or panics after five seconds.
async fn next(socket: &mut Socket) -> Message {
    tokio::time::timeout(Duration::from_secs(5), socket.next())
        .await
        .expect("no message within five seconds")
        .expect("the feed closed")
        .expect("WebSocket error")
}

/// The next event, skipping pings.
async fn next_event(socket: &mut Socket) -> Value {
    loop {
        match next(socket).await {
            Message::Text(text) => {
                let message: Value = serde_json::from_str(&text).unwrap();
                match message["type"].as_str() {
                    Some("event") => return message["event"].clone(),
                    Some("ping") => continue,
                    other => panic!("unexpected message type {other:?}"),
                }
            }
            other => panic!("expected an event, got {other:?}"),
        }
    }
}

/// The close code the server ends the feed with.
async fn close_code(socket: &mut Socket) -> u16 {
    loop {
        match next(socket).await {
            Message::Close(Some(frame)) => return frame.code.into(),
            Message::Close(None) => panic!("closed without a code"),
            Message::Text(_) | Message::Ping(_) | Message::Pong(_) => continue,
            other => panic!("unexpected {other:?}"),
        }
    }
}

#[tokio::test]
async fn backlog_then_live_events_in_visible_roots() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await; // 1
    let finance = app.root("Finance").await; // 2
    app.folder(&token, marketing, "Docs").await; // 3
    app.folder(&token, finance, "Budgets").await; // 4
    let addr = serve(app.router.clone()).await;

    // A token for Marketing only: Finance's events are skipped.
    let scoped = app.token_for(marketing, &["list", "read"]);
    let mut socket = connect(addr, "since=0", &scoped).await;
    let first = next_event(&mut socket).await;
    assert_eq!(first["seq"], 1);
    assert_eq!(first["kind"], "create");
    assert_eq!(first["nodeKind"], "folder");
    assert_eq!(first["path"], "/Marketing");
    assert_eq!(first["parentId"], Value::Null);
    assert_eq!(first["version"], Value::Null);
    assert_eq!(first["size"], Value::Null);
    assert_eq!(first["mediaType"], Value::Null);
    assert_eq!(first["fromRootId"], Value::Null);
    assert_eq!(first["workspaceId"], app.workspace_id.to_string());
    assert_eq!(next_event(&mut socket).await["seq"], 3);

    // Live, as they commit.
    let plan = app
        .upload(&app.agent_token(), marketing, "plan.md", None, b"# Plan")
        .await; // 5
    app.folder(&token, finance, "Hidden").await; // 6
    let plan_id = plan["node"]["id"].as_str().unwrap().to_string();
    app.send(
        axum::http::Method::PUT,
        &format!("/v1/nodes/{plan_id}/content?baseVersion=1"),
        Some(&token),
        Some("text/markdown"),
        "# Plan, v2",
    )
    .await; // 7

    let created = next_event(&mut socket).await;
    assert_eq!(created["seq"], 5);
    assert_eq!(created["kind"], "create");
    assert_eq!(created["nodeKind"], "file");
    assert_eq!(created["path"], "/Marketing/plan.md");
    assert_eq!(created["version"], 1);
    assert_eq!(created["size"], 6);
    assert_eq!(created["mediaType"], "text/markdown");
    assert_eq!(created["by"]["userId"], "u_dev");
    assert_eq!(created["by"]["agent"]["id"], "claude-code");
    let updated = next_event(&mut socket).await;
    assert_eq!(updated["seq"], 7);
    assert_eq!(updated["kind"], "update");
    assert_eq!(updated["version"], 2);
    assert_eq!(updated["size"], 10);
    assert_eq!(updated["by"]["agent"], Value::Null);

    // Reconnecting with a cursor resumes after it; without one, the feed starts at the head.
    let mut resumed = connect(addr, "since=5", &token).await;
    assert_eq!(next_event(&mut resumed).await["seq"], 6);
    assert_eq!(next_event(&mut resumed).await["seq"], 7);
    let mut fresh = connect(addr, "", &token).await;
    // The session reads the head just after the handshake; let it, before committing.
    tokio::time::sleep(Duration::from_millis(100)).await;
    app.folder(&token, marketing, "Later").await; // 8
    assert_eq!(next_event(&mut fresh).await["seq"], 8);
    assert_eq!(next_event(&mut resumed).await["seq"], 8);
}

#[tokio::test]
async fn events_say_which_run_made_them() {
    let app = TestApp::new().await;
    let marketing = app.root("Marketing").await; // 1
    let run = Uuid::new_v4();
    let mut spec = app.spec();
    spec.agent = Some(otterflo_storage::model::Agent {
        id: "opencode".into(),
        name: "OpenCode".into(),
    });
    spec.run_id = Some(run);
    let run_token = app.signer.mint(&spec).unwrap();
    app.folder(&run_token, marketing, "Before").await; // 2
    let addr = serve(app.router.clone()).await;

    // Replayed from the journal.
    let mut socket = connect(addr, "since=0", &app.token()).await;
    let root = next_event(&mut socket).await;
    assert_eq!(root["by"]["runId"], Value::Null);
    let before = next_event(&mut socket).await;
    assert_eq!(before["seq"], 2);
    assert_eq!(before["by"]["runId"], run.to_string());
    assert_eq!(before["by"]["agent"]["id"], "opencode");

    // Live, from the announcement.
    app.folder(&run_token, marketing, "Live").await; // 3
    app.folder(&app.agent_token(), marketing, "Mine").await; // 4
    let live = next_event(&mut socket).await;
    assert_eq!(
        (live["seq"].clone(), live["by"]["runId"].clone()),
        (3.into(), run.to_string().into())
    );
    let mine = next_event(&mut socket).await;
    assert_eq!(mine["seq"], 4);
    assert_eq!(mine["by"]["runId"], Value::Null);
    assert_eq!(mine["by"]["agent"]["id"], "claude-code");
}

/// Bringing a folder back is one event, a `restore` of the folder, whatever is in it. Whoever
/// can't list its team folder hears of neither the delete nor the return.
#[tokio::test]
async fn a_folder_brought_back_is_one_restore() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await; // 1
    let finance = app.root("Finance").await; // 2
    let launch = id(&app.folder(&token, marketing, "Launch").await["id"]); // 3
    app.upload(&token, launch, "plan.md", None, b"# Plan").await; // 4
    let old = app.upload(&token, launch, "old.md", None, b"old").await; // 5
    let addr = serve(app.router.clone()).await;
    let viewer = |root| app.token_for(root, &["list"]);
    let mut team = connect(addr, "since=5", &viewer(marketing)).await;
    let mut other = connect(addr, "since=5", &viewer(finance)).await;

    let old = old["node"]["id"].as_str().unwrap().to_string();
    for node in [old, launch.to_string()] {
        app.send(
            axum::http::Method::DELETE,
            &format!("/v1/nodes/{node}"),
            Some(&token),
            None,
            axum::body::Body::empty(),
        )
        .await; // 6, 7
    }
    let back = app
        .send(
            axum::http::Method::POST,
            &format!("/v1/nodes/{launch}/undelete"),
            Some(&token),
            None,
            axum::body::Body::empty(),
        )
        .await; // 8
    assert_eq!(back.status, 201, "{}", back.text());
    app.folder(&token, marketing, "Next").await; // 9
    app.folder(&token, finance, "Budgets").await; // 10

    for (seq, kind) in [(6, "delete"), (7, "delete"), (8, "restore"), (9, "create")] {
        let event = next_event(&mut team).await;
        assert_eq!((&event["seq"], &event["kind"]), (&seq.into(), &kind.into()));
        if kind == "restore" {
            assert_eq!(event["nodeId"], launch.to_string());
            assert_eq!(event["nodeKind"], "folder");
            assert_eq!(event["parentId"], marketing.to_string());
            assert_eq!(event["rootId"], marketing.to_string());
            assert_eq!(event["name"], "Launch");
            assert_eq!(event["path"], "/Marketing/Launch");
            for none in ["version", "size", "mediaType", "fromRootId"] {
                assert_eq!(event[none], Value::Null, "{none}");
            }
        }
    }
    assert_eq!(next_event(&mut other).await["seq"], 10);
}

#[tokio::test]
async fn moves_between_roots_reach_viewers_of_either_root() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await; // 1
    let finance = app.root("Finance").await; // 2
    let legal = app.root("Legal").await; // 3
    let plans = id(&app.folder(&token, marketing, "Plans").await["id"]); // 4
    let reports = id(&app.folder(&token, finance, "Reports").await["id"]); // 5
    let addr = serve(app.router.clone()).await;

    let old_viewer = app.token_for(marketing, &["list"]);
    let new_viewer = app.token_for(finance, &["list"]);
    let outsider = app.token_for(legal, &["list"]);
    let mut both_live = connect(addr, "", &token).await;
    let mut old_live = connect(addr, "", &old_viewer).await;
    let mut new_live = connect(addr, "", &new_viewer).await;
    let mut outside = connect(addr, "", &outsider).await;
    // The sessions read the head just after the handshake; let them, before committing.
    tokio::time::sleep(Duration::from_millis(100)).await;
    let ticket = app.ticket(plans, marketing, reports, finance);
    let moved = app.move_node(&token, plans, reports, Some(&ticket)).await; // 6
    assert_eq!(moved.status, axum::http::StatusCode::OK, "{}", moved.text());
    app.folder(&token, legal, "Contracts").await; // 7

    // Tokens that can list the new root get the whole move.
    for socket in [&mut both_live, &mut new_live] {
        let event = next_event(socket).await;
        assert_eq!(event["seq"], 6);
        assert_eq!(event["kind"], "move");
        assert_eq!(event["nodeId"], plans.to_string());
        assert_eq!(event["rootId"], finance.to_string());
        assert_eq!(event["fromRootId"], marketing.to_string());
        assert_eq!(event["parentId"], reports.to_string());
        assert_eq!(event["name"], "Plans");
        assert_eq!(event["path"], "/Finance/Reports/Plans");
    }
    // Tokens that can list only the old root learn that it left, not where it went.
    let left = |event: &Value| {
        assert_eq!(event["seq"], 6);
        assert_eq!(event["kind"], "move");
        assert_eq!(event["nodeKind"], "folder");
        assert_eq!(event["nodeId"], plans.to_string());
        assert_eq!(event["rootId"], finance.to_string());
        assert_eq!(event["fromRootId"], marketing.to_string());
        assert_eq!(event["by"]["userId"], "u_dev");
        assert!(event["at"].is_string());
        for hidden in ["parentId", "name", "path"] {
            assert_eq!(event[hidden], Value::Null, "{hidden}");
        }
    };
    left(&next_event(&mut old_live).await);
    // Neither root is the outsider's.
    assert_eq!(next_event(&mut outside).await["seq"], 7);

    // Replayed from the journal, the same.
    let mut replay = connect(addr, "since=0", &old_viewer).await;
    let mut events = Vec::new();
    for _ in 0..3 {
        events.push(next_event(&mut replay).await);
    }
    let seqs: Vec<i64> = events.iter().map(|e| e["seq"].as_i64().unwrap()).collect();
    assert_eq!(seqs, [1, 4, 6]);
    assert_eq!(events[1]["path"], "/Marketing/Plans");
    left(&events[2]);
}

#[tokio::test]
async fn events_fan_out_across_instances() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;

    // A second instance on the same database, with its own hub and listener.
    let tokens = TokenVerifier::fixed(&app.signer.jwks_json(), ISSUER, AUDIENCE).unwrap();
    let other = AppState::new(
        app.db.pool.clone(),
        Arc::new(InMemory::new()),
        tokens,
        SERVICE_TOKEN,
        false,
    );
    tokio::spawn(feed::listen(
        app.db.pool.clone(),
        other.hub.clone(),
        None,
        other.shutdown.clone(),
    ));
    wait_for_listeners(&app.db.pool, 2).await;
    let addr = serve(router(other.clone())).await;

    let mut socket = connect(addr, "", &token).await;
    // Give the session a moment to subscribe before committing on the first instance.
    tokio::time::sleep(Duration::from_millis(100)).await;
    app.folder(&token, root, "From instance one").await;
    let event = next_event(&mut socket).await;
    assert_eq!(event["path"], "/Marketing/From instance one");
    other.shutdown.cancel();
}

#[tokio::test]
async fn pings_then_closes_when_the_token_expires() {
    let app = TestApp::with(Options {
        leeway: 0,
        ping: Duration::from_millis(200),
        ..Options::default()
    })
    .await;
    let addr = serve(app.router.clone()).await;
    let mut spec = app.spec();
    spec.ttl_secs = 2;
    let token = app.signer.mint(&spec).unwrap();
    let mut socket = connect(addr, "", &token).await;

    let mut pings = 0;
    let code = loop {
        match next(&mut socket).await {
            Message::Text(text) => {
                assert_eq!(text.as_str(), r#"{"type":"ping"}"#);
                pings += 1;
            }
            Message::Close(Some(frame)) => break u16::from(frame.code),
            other => panic!("unexpected {other:?}"),
        }
    };
    assert_eq!(code, 4401);
    assert!(pings >= 1, "expected pings before the token expired");
}

#[tokio::test]
async fn refuses_bad_tokens_and_cursors_with_close_codes() {
    let app = TestApp::new().await;
    app.root("Marketing").await;
    let addr = serve(app.router.clone()).await;
    let token = app.token();

    assert_eq!(
        close_code(&mut connect_bare(addr, "since=0").await).await,
        4401
    );
    assert_eq!(
        close_code(&mut connect(addr, "", "garbage").await).await,
        4401
    );
    let mut spec = app.spec();
    spec.issued_at = Some(jsonwebtoken::get_current_timestamp() - 3600);
    let expired = app.signer.mint(&spec).unwrap();
    assert_eq!(
        close_code(&mut connect(addr, "", &expired).await).await,
        4401
    );

    // Cursors the server can't replay from: reload the tree.
    assert_eq!(
        close_code(&mut connect(addr, "since=abc", &token).await).await,
        4410
    );
    assert_eq!(
        close_code(&mut connect(addr, "since=99", &token).await).await,
        4410
    );

    let mut spec = app.spec();
    spec.workspace_id = Uuid::new_v4();
    let nowhere = app.signer.mint(&spec).unwrap();
    assert_eq!(
        close_code(&mut connect(addr, "", &nowhere).await).await,
        4404
    );

    // A cursor at the head is fine.
    let mut ok = connect(addr, "since=1", &token).await;
    app.folder(&token, app.root("Finance").await, "Budgets")
        .await;
    assert_eq!(next_event(&mut ok).await["seq"], 2);
}

#[tokio::test]
async fn the_token_travels_as_a_subprotocol_not_in_the_url() {
    let app = TestApp::new().await;
    let token = app.token();
    app.root("Marketing").await; // 1
    let addr = serve(app.router.clone()).await;

    // The token offered as `bearer.<token>`: the server answers with `otterflo.feed` only
    // (`connect` checks), and the feed runs with no token in the URL.
    let mut socket = connect(addr, "since=0", &token).await;
    assert_eq!(next_event(&mut socket).await["seq"], 1);

    // The token in the URL still works, for one more release.
    let mut old = connect_bare(addr, &format!("since=0&access_token={token}")).await;
    assert_eq!(next_event(&mut old).await["seq"], 1);
}

#[tokio::test]
async fn changes_are_announced_after_they_commit() {
    let app = TestApp::new().await;
    let token = app.token();
    let mut listener = PgListener::connect_with(&app.db.pool).await.unwrap();
    listener.listen(db::NOTIFY_CHANNEL).await.unwrap();
    let root = app.root("Marketing").await;
    let created = tokio::time::timeout(Duration::from_secs(5), listener.recv())
        .await
        .expect("the root's notice")
        .unwrap();
    assert!(created.payload().contains("\"seq\":1"));

    // Writing the journal, inside a change's transaction, announces nothing: a NOTIFY there
    // would take Postgres's database-wide notify lock while the change commits.
    let mut tx = app.db.pool.begin().await.unwrap();
    let seq = db::next_seq(&mut tx, app.workspace_id).await.unwrap();
    let event = Event {
        seq,
        workspace_id: app.workspace_id,
        node_id: root,
        root_id: root,
        from_root_id: None,
        parent_id: None,
        kind: ChangeKind::Rename,
        node_kind: NodeKind::Folder,
        name: "Marketing".into(),
        path: "/Marketing".into(),
        version: None,
        size: None,
        media_type: None,
        by: Author::system(),
        at: otterflo_storage::model::now(),
    };
    db::record_change(&mut tx, &event, false).await.unwrap();
    tx.commit().await.unwrap();
    let early = tokio::time::timeout(Duration::from_millis(500), listener.recv()).await;
    assert!(
        early.is_err(),
        "the change's transaction sent a NOTIFY: {early:?}"
    );

    // A change made through the API is announced once it has committed.
    app.folder(&token, root, "Docs").await;
    let notice = tokio::time::timeout(Duration::from_secs(5), listener.recv())
        .await
        .expect("no notice within five seconds")
        .unwrap();
    let announced: Value = serde_json::from_str(notice.payload()).unwrap();
    assert_eq!(announced["seq"], seq + 1);
    assert_eq!(announced["path"], "/Marketing/Docs");
}

/// Private roots (contracts/access-token.md, "Private roots"): their events reach a token naming
/// the root, never one with `"*"` (what the desktop drive and folder sync hold for an admin).
#[tokio::test]
async fn a_private_roots_events_reach_only_a_token_naming_it() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await; // 1
    let private = uuid::Builder::from_custom_bytes(*uuid::Uuid::new_v4().as_bytes()).into_uuid();
    let made = app
        .internal(
            axum::http::Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            serde_json::json!({ "rootId": private, "name": "Chat files x", "private": true }),
        )
        .await; // 2
    assert_eq!(
        made.status,
        axum::http::StatusCode::CREATED,
        "{}",
        made.text()
    );
    let chat = app.token_for(private, &["list", "read", "write"]);
    app.upload(&chat, private, "secret.md", None, b"# Secret")
        .await; // 3
    app.folder(&token, marketing, "Docs").await; // 4
    let addr = serve(app.router.clone()).await;

    let mut every = connect(addr, "since=0", &token).await;
    assert_eq!(next_event(&mut every).await["seq"], 1);
    assert_eq!(next_event(&mut every).await["seq"], 4);
    let mut named = connect(addr, "since=0", &chat).await;
    assert_eq!(next_event(&mut named).await["seq"], 2);
    let secret = next_event(&mut named).await;
    assert_eq!(secret["seq"], 3);
    assert_eq!(secret["path"], "/Chat files x/secret.md");
}
