//! Which agent run made a change (`contracts/access-token.md`, the `run` claim, and
//! `contracts/change-events.md`, `by.runId`). It comes from the access token alone, never from
//! what a client sends, and the journal, the Redis Stream, versions and nodes all carry it.
//! Needs Postgres and Redis from `make infra`; uses a throwaway stream key.

mod common;

use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{Method, Request, StatusCode};
use common::*;
use otterflo_storage::model::Agent;
use otterflo_storage::{db, relay};
use redis::AsyncCommands;
use redis::streams::StreamRangeReply;
use serde_json::{Value, json};
use uuid::Uuid;

/// A token as the product API mints it for an agent run: OpenCode for the person, with `run`.
fn run_token(app: &TestApp, run: Uuid) -> String {
    let mut spec = app.spec();
    spec.agent = Some(Agent {
        id: "opencode".into(),
        name: "OpenCode".into(),
    });
    spec.run_id = Some(run);
    app.signer.mint(&spec).unwrap()
}

/// The journal's run for each change, oldest first.
async fn journal_runs(app: &TestApp) -> Vec<(i64, Option<Uuid>)> {
    sqlx::query_as("SELECT seq, run_id FROM storage.changes WHERE workspace_id = $1 ORDER BY seq")
        .bind(app.workspace_id)
        .fetch_all(&app.db.pool)
        .await
        .unwrap()
}

/// The events as the journal gives them back (what the feed replays), oldest first.
async fn journal_events(app: &TestApp) -> Vec<otterflo_storage::model::Event> {
    let mut conn = app.db.pool.acquire().await.unwrap();
    db::changes_after(&mut conn, app.workspace_id, 0, 1000)
        .await
        .unwrap()
}

/// A request that also names a run in every place a client could: the query string, headers
/// and the JSON body (top level and `by`).
async fn claiming_a_run(
    app: &TestApp,
    method: Method,
    uri: &str,
    token: &str,
    mut body: Value,
    claimed: Uuid,
) -> TestResponse {
    let separator = if uri.contains('?') { '&' } else { '?' };
    let uri = format!("{uri}{separator}runId={claimed}&run={claimed}");
    if let Some(fields) = body.as_object_mut() {
        fields.insert("runId".into(), json!(claimed));
        fields.insert("run".into(), json!(claimed));
        fields.insert(
            "by".into(),
            json!({ "userId": "u_dev", "name": "Dev User", "runId": claimed }),
        );
    }
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .header("x-run-id", claimed.to_string())
        .header("otterflo-run", claimed.to_string())
        .header("otterflo-run-id", claimed.to_string())
        .body(Body::from(body.to_string()))
        .unwrap();
    app.request(request).await
}

#[tokio::test]
async fn every_change_a_run_token_makes_carries_its_run() {
    let app = TestApp::with(Options {
        relay: true,
        ..Options::default()
    })
    .await;
    let root = app.root("Marketing").await; // 1, the product API for Sage
    let run = Uuid::new_v4();
    let token = run_token(&app, run);

    let docs = id(&app.folder(&token, root, "Docs").await["id"]); // 2
    let plan = app.upload(&token, docs, "plan.md", None, b"# Plan").await; // 3
    let plan_id = id(&plan["node"]["id"]);
    let saved = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan_id}/content?baseVersion=1"),
            Some(&token),
            Some("text/markdown"),
            "# Plan, v2",
        )
        .await; // 4
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    let renamed = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{plan_id}"),
            &token,
            json!({ "name": "launch.md" }),
        )
        .await; // 5
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());
    let restored = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{plan_id}/restore"),
            &token,
            json!({ "version": 1 }),
        )
        .await; // 6
    assert_eq!(restored.status, StatusCode::OK, "{}", restored.text());
    let scratch = id(&app.folder(&token, root, "Scratch").await["id"]); // 7
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{scratch}"),
            Some(&token),
            None,
            Body::empty(),
        )
        .await; // 8
    assert_eq!(deleted.status, StatusCode::NO_CONTENT, "{}", deleted.text());

    // Tokens without the claim (the person's own, and an agent's outside any run, or one minted
    // before runs were recorded) still work, and their changes have no run.
    app.folder(&app.token(), root, "Notes").await; // 9
    app.folder(&app.agent_token(), root, "Drafts").await; // 10

    let by_run: Vec<(i64, Option<Uuid>)> = (1..=10)
        .map(|seq| (seq, (2..=8).contains(&seq).then_some(run)))
        .collect();
    assert_eq!(journal_runs(&app).await, by_run);
    let events = journal_events(&app).await;
    assert_eq!(
        events
            .iter()
            .map(|e| (e.seq, e.by.run_id))
            .collect::<Vec<_>>(),
        by_run
    );
    assert_eq!(events[1].by.agent.as_ref().unwrap().id, "opencode");
    assert_eq!(events[9].by.agent.as_ref().unwrap().id, "claude-code");

    // Versions and the node say which run saved them, so a run's files can be told apart.
    let versions = app
        .get(&format!("/v1/nodes/{plan_id}/versions"), &app.token())
        .await
        .json();
    let versions = versions["versions"].as_array().unwrap();
    assert_eq!(versions.len(), 3);
    for version in versions {
        assert_eq!(version["createdBy"]["runId"], run.to_string());
    }
    let node = app.get(&format!("/v1/nodes/{plan_id}"), &app.token()).await;
    assert_eq!(node.json()["updatedBy"]["runId"], run.to_string());
    let notes = app
        .get(
            &format!("/v1/resolve?path={}", encode("/Marketing/Notes")),
            &app.token(),
        )
        .await;
    assert_eq!(notes.json()["updatedBy"]["runId"], Value::Null);

    // The Redis Stream carries it too, `null` when no run made the change.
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
        10
    );
    let reply: StreamRangeReply = redis.xrange_all(&stream).await.unwrap();
    let streamed: Vec<Value> = reply
        .ids
        .iter()
        .map(|entry| serde_json::from_str(&entry.get::<String>("event").unwrap()).unwrap())
        .collect();
    for (event, (seq, run)) in streamed.iter().zip(&by_run) {
        assert_eq!(event["seq"], *seq);
        assert_eq!(event["by"]["runId"], json!(run), "seq {seq}");
    }
    let _: () = redis.del(&stream).await.unwrap();
}

#[tokio::test]
async fn a_client_cannot_choose_the_run() {
    let app = TestApp::new().await;
    let root = app.root("Marketing").await; // 1
    let claimed = Uuid::new_v4();

    // A token without `run`, the person's or an agent's: whatever the request says, no run.
    for (token, name) in [(app.token(), "Mine"), (app.agent_token(), "Agent's")] {
        let created = claiming_a_run(
            &app,
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": root, "name": name, "kind": "folder" }),
            claimed,
        )
        .await;
        assert_eq!(created.status, StatusCode::CREATED, "{}", created.text());
        assert_eq!(created.json()["updatedBy"]["runId"], Value::Null);
        let renamed = claiming_a_run(
            &app,
            Method::PATCH,
            &format!("/v1/nodes/{}", created.json()["id"].as_str().unwrap()),
            &token,
            json!({ "name": format!("{name} folder") }),
            claimed,
        )
        .await;
        assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());
    } // 2 to 5
    let uploaded = claiming_a_run(
        &app,
        Method::POST,
        &format!("/v1/files?parentId={root}&name=notes.json"),
        &app.agent_token(),
        json!({ "text": "hello" }),
        claimed,
    )
    .await; // 6
    assert_eq!(uploaded.status, StatusCode::CREATED, "{}", uploaded.text());
    assert_eq!(
        uploaded.json()["version"]["createdBy"]["runId"],
        Value::Null
    );

    // A run's token: its own run, never the one the request names.
    let run = Uuid::new_v4();
    let created = claiming_a_run(
        &app,
        Method::POST,
        "/v1/nodes",
        &run_token(&app, run),
        json!({ "parentId": root, "name": "Run's", "kind": "folder" }),
        claimed,
    )
    .await; // 7
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text());
    assert_eq!(created.json()["updatedBy"]["runId"], run.to_string());

    // The product API's own routes take who acted from the body, but never a run.
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({
                "name": "Finance",
                "by": { "userId": "u_admin", "name": "Sage Admin", "agent": null, "runId": claimed },
            }),
        )
        .await; // 8
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    assert_eq!(made.json()["updatedBy"]["runId"], Value::Null);
    assert_eq!(made.json()["updatedBy"]["userId"], "u_admin");
    let renamed = app
        .internal(
            Method::PATCH,
            &format!(
                "/internal/v1/workspaces/{}/roots/{}",
                app.workspace_id,
                made.json()["id"].as_str().unwrap()
            ),
            json!({
                "name": "Finance team",
                "by": { "userId": "u_admin", "name": "Sage Admin", "runId": claimed },
            }),
        )
        .await; // 9
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());

    let expected: Vec<(i64, Option<Uuid>)> = (1..=9)
        .map(|seq| (seq, (seq == 7).then_some(run)))
        .collect();
    assert_eq!(journal_runs(&app).await, expected);
    assert!(
        journal_events(&app)
            .await
            .iter()
            .all(|event| event.by.run_id != Some(claimed))
    );
}

#[tokio::test]
async fn journal_entries_from_before_runs_still_read() {
    let app = TestApp::new().await;
    let root = app.root("Marketing").await; // 1
    let run = Uuid::new_v4();
    app.folder(&run_token(&app, run), root, "Docs").await; // 2
    app.folder(&run_token(&app, run), root, "Notes").await; // 3

    // As an older build wrote them: no run in the author's JSON, and the column left null.
    sqlx::query(
        "UPDATE storage.changes SET author = author - 'runId', run_id = NULL \
         WHERE workspace_id = $1 AND seq = 2",
    )
    .bind(app.workspace_id)
    .execute(&app.db.pool)
    .await
    .unwrap();
    // The column is the journal's record of the run, whatever the author's JSON says.
    sqlx::query("UPDATE storage.changes SET run_id = NULL WHERE workspace_id = $1 AND seq = 3")
        .bind(app.workspace_id)
        .execute(&app.db.pool)
        .await
        .unwrap();

    let events = journal_events(&app).await;
    assert_eq!(
        events
            .iter()
            .map(|e| (e.seq, e.by.run_id, e.by.agent.is_some()))
            .collect::<Vec<_>>(),
        [(1, None, false), (2, None, true), (3, None, true)]
    );
    // Sent on as `runId: null`.
    let json = serde_json::to_value(&events[1]).unwrap();
    assert_eq!(json["by"]["runId"], Value::Null);
}
