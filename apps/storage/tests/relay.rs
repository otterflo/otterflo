//! Change events reach the Redis Stream (contracts/change-events.md). Needs Redis from
//! `make infra` (or `REDIS_URL`); uses a throwaway stream key, never `otterflo:changes`.

mod common;

use common::*;
use otterflo_storage::relay;
use redis::AsyncCommands;
use redis::aio::ConnectionManager;
use redis::streams::{StreamRangeReply, StreamReadOptions, StreamReadReply};
use serde_json::Value;
use uuid::Uuid;

async fn redis() -> ConnectionManager {
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:4379".into());
    redis::Client::open(url)
        .unwrap()
        .get_connection_manager()
        .await
        .expect("these tests need Redis: run `make infra` or set REDIS_URL")
}

/// `XREADGROUP` for `group`: `>` for new entries, `0` for the consumer's pending ones.
async fn read(
    redis: &mut ConnectionManager,
    stream: &str,
    group: &str,
    from: &str,
    count: usize,
) -> Vec<String> {
    let options = StreamReadOptions::default().group(group, "c").count(count);
    let reply: StreamReadReply = redis
        .xread_options(&[stream], &[from], &options)
        .await
        .unwrap();
    reply
        .keys
        .into_iter()
        .flat_map(|key| key.ids.into_iter().map(|entry| entry.id))
        .collect()
}

async fn first_id(redis: &mut ConnectionManager, stream: &str) -> String {
    let reply: StreamRangeReply = redis.xrange_count(stream, "-", "+", 1).await.unwrap();
    reply.ids[0].id.clone()
}

#[tokio::test]
async fn trimming_keeps_what_groups_still_need() {
    let mut redis = redis().await;
    let stream = format!("otterflo:test:{}", Uuid::new_v4().simple());
    let mut ids: Vec<String> = Vec::new();
    for i in 0..300 {
        ids.push(
            redis
                .xadd(&stream, "*", &[("event", i.to_string())])
                .await
                .unwrap(),
        );
    }
    // Without consumer groups nothing goes: the API's groups read from the start.
    assert_eq!(relay::trim(&mut redis, &stream).await.unwrap(), 0);

    // `slow` read 200 entries and acknowledged 150; `fast` read and acknowledged 50.
    let _: () = redis.xgroup_create(&stream, "slow", "0").await.unwrap();
    let _: () = redis.xgroup_create(&stream, "fast", "0").await.unwrap();
    assert_eq!(read(&mut redis, &stream, "slow", ">", 200).await.len(), 200);
    let _: usize = redis.xack(&stream, "slow", &ids[..150]).await.unwrap();
    assert_eq!(read(&mut redis, &stream, "fast", ">", 50).await.len(), 50);
    let _: usize = redis.xack(&stream, "fast", &ids[..50]).await.unwrap();

    // `fast` hasn't read past its 50th entry.
    assert_eq!(relay::trim(&mut redis, &stream).await.unwrap(), 49);
    assert_eq!(first_id(&mut redis, &stream).await, ids[49]);

    // Once `fast` is done with everything, `slow`'s unacknowledged entries are the limit.
    assert_eq!(read(&mut redis, &stream, "fast", ">", 300).await.len(), 250);
    let _: usize = redis.xack(&stream, "fast", &ids).await.unwrap();
    assert_eq!(relay::trim(&mut redis, &stream).await.unwrap(), 101);
    assert_eq!(first_id(&mut redis, &stream).await, ids[150]);

    // `slow` still gets its pending entries again, whole, and what it hasn't read.
    let pending = read(&mut redis, &stream, "slow", "0", 300).await;
    assert_eq!(pending, ids[150..200]);
    let unread = read(&mut redis, &stream, "slow", ">", 300).await;
    assert_eq!(unread, ids[200..300]);

    let _: () = redis.del(&stream).await.unwrap();
}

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
