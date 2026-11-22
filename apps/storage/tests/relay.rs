//! Change events reach the Redis Stream (contracts/change-events.md). Needs Redis from
//! `make infra` (or `REDIS_URL`); uses a throwaway stream key, never `otterflo:changes`.

mod common;

use common::*;
use otterflo_storage::relay;
use redis::AsyncCommands;
use redis::streams::StreamRangeReply;
use serde_json::Value;
use uuid::Uuid;

#[tokio::test]
async fn queued_events_are_added_to_the_stream_in_order() {
    let app = TestApp::with(Options {
        relay: true,
        ..Options::default()
    })
    .await;
    let token = app.token();
    let root = app.root("Marketing").await;
    app.upload(&token, root, "plan.md", None, b"# Plan").await;
    let docs = id(&app.folder(&token, root, "Docs").await["id"]);
    let finance = app.root("Finance").await;
    let ticket = app.ticket(docs, root, finance, finance);
    let moved = app.move_node(&token, docs, finance, Some(&ticket)).await;
    assert_eq!(moved.status, axum::http::StatusCode::OK, "{}", moved.text());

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
        5
    );
    assert_eq!(
        relay::relay_once(&app.db.pool, &mut redis, &stream)
            .await
            .unwrap(),
        0
    );
    let queued: i64 = sqlx::query_scalar("SELECT count(*) FROM storage.redis_outbox")
        .fetch_one(&app.db.pool)
        .await
        .unwrap();
    assert_eq!(queued, 0);

    let reply: StreamRangeReply = redis.xrange_all(&stream).await.unwrap();
    let events: Vec<Value> = reply
        .ids
        .iter()
        .map(|entry| serde_json::from_str(&entry.get::<String>("event").unwrap()).unwrap())
        .collect();
    let seqs: Vec<i64> = events.iter().map(|e| e["seq"].as_i64().unwrap()).collect();
    assert_eq!(seqs, [1, 2, 3, 4, 5]);
    assert_eq!(events[1]["path"], "/Marketing/plan.md");
    assert_eq!(events[1]["mediaType"], "text/markdown");
    assert_eq!(events[1]["workspaceId"], app.workspace_id.to_string());
    assert_eq!(events[1]["fromRootId"], Value::Null);
    // The stream keeps the whole move, where the node went included.
    assert_eq!(events[4]["kind"], "move");
    assert_eq!(events[4]["rootId"], finance.to_string());
    assert_eq!(events[4]["fromRootId"], root.to_string());
    assert_eq!(events[4]["parentId"], finance.to_string());
    assert_eq!(events[4]["path"], "/Finance/Docs");

    let _: () = redis.del(&stream).await.unwrap();
}
