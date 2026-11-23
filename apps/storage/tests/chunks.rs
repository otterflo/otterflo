//! Uploaded chunks: what a commit reads back, which chunks a token is told about, and what
//! happens to uploads no version uses.

mod common;

use std::time::{Duration, Instant};

use axum::http::{Method, StatusCode};
use common::*;
use object_store::ObjectStoreExt;
use otterflo_chunk::{Hash, MAX_CHUNK_SIZE};
use otterflo_storage::Timeouts;
use otterflo_storage::chunks::{self, GRACE};
use otterflo_storage::objects::chunk_path;
use otterflo_storage::routes::{MAX_CHUNKS_PER_REQUEST, MAX_FILE_SIZE};
use serde_json::{Value, json};
use uuid::Uuid;

async fn put_chunk(app: &TestApp, token: &str, data: &[u8]) -> StatusCode {
    let uri = format!("/v1/chunks/{}", Hash::of(data));
    app.send(Method::PUT, &uri, Some(token), None, data.to_vec())
        .await
        .status
}

fn refs(chunks: &[&[u8]]) -> Vec<Value> {
    chunks
        .iter()
        .map(|data| json!({ "hash": Hash::of(data), "size": data.len() }))
        .collect()
}

/// `POST /v1/commit` of a new file in `parent` made of `chunks`, in order.
async fn commit(
    app: &TestApp,
    token: &str,
    parent: Uuid,
    name: &str,
    chunks: &[&[u8]],
) -> TestResponse {
    let size: usize = chunks.iter().map(|c| c.len()).sum();
    app.json(
        Method::POST,
        "/v1/commit",
        token,
        json!({ "parentId": parent, "name": name, "size": size, "chunks": refs(chunks) }),
    )
    .await
}

async fn missing(app: &TestApp, token: &str, chunks: &[&[u8]]) -> usize {
    let asked = app
        .json(
            Method::POST,
            "/v1/uploads",
            token,
            json!({ "chunks": refs(chunks) }),
        )
        .await;
    assert_eq!(asked.status, StatusCode::OK, "{}", asked.text());
    asked.json()["missing"].as_array().unwrap().len()
}

async fn chunk_rows(app: &TestApp, hash: &Hash) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM storage.chunks WHERE workspace_id = $1 AND hash = $2")
        .bind(app.workspace_id)
        .bind(hash.as_bytes().as_slice())
        .fetch_one(&app.db.pool)
        .await
        .unwrap()
}

async fn in_bucket(app: &TestApp, hash: &Hash) -> bool {
    app.objects
        .head(&chunk_path(app.workspace_id, hash))
        .await
        .is_ok()
}

#[tokio::test]
async fn a_commit_reads_each_chunk_once() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let x = random_bytes(1, 100 * 1024);
    let y = random_bytes(2, 90 * 1024);
    assert_eq!(put_chunk(&app, &token, &x).await, StatusCode::CREATED);
    assert_eq!(put_chunk(&app, &token, &y).await, StatusCode::CREATED);

    // The same chunk 300 times: one read.
    app.watched.take_reads();
    let same: Vec<&[u8]> = vec![&x[..]; 300];
    let committed = commit(&app, &token, root, "zeros.bin", &same).await;
    assert_eq!(
        committed.status,
        StatusCode::CREATED,
        "{}",
        committed.text()
    );
    assert_eq!(app.watched.take_reads(), 1);
    let node = id(&committed.json()["node"]["id"]);
    let read = app.get(&format!("/v1/nodes/{node}/content"), &token).await;
    assert!(read.body == x.repeat(300));
    assert_eq!(
        committed.json()["node"]["contentHash"],
        Hash::of(&x.repeat(300)).to_hex()
    );

    // Two chunks taking turns: two reads.
    app.watched.take_reads();
    let turns: Vec<&[u8]> = (0..200)
        .map(|i| if i % 2 == 0 { &x[..] } else { &y[..] })
        .collect();
    let committed = commit(&app, &token, root, "turns.bin", &turns).await;
    assert_eq!(
        committed.status,
        StatusCode::CREATED,
        "{}",
        committed.text()
    );
    assert_eq!(app.watched.take_reads(), 2);
}

#[tokio::test]
async fn a_commit_is_limited_in_size_chunks_and_time() {
    let app = TestApp::with(Options {
        timeouts: Timeouts {
            commit: Duration::from_millis(300),
            ..Timeouts::default()
        },
        ..Options::default()
    })
    .await;
    let token = app.token();
    let root = app.root("Marketing").await;

    // Larger than the largest file: refused before anything is read.
    let count = (MAX_FILE_SIZE / MAX_CHUNK_SIZE as u64) as usize + 1;
    let big: Vec<Value> = (0..count)
        .map(|i| json!({ "hash": Hash::of(&(i as u64).to_le_bytes()), "size": MAX_CHUNK_SIZE }))
        .collect();
    let too_big = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "parentId": root, "name": "huge.bin", "size": count * MAX_CHUNK_SIZE, "chunks": big }),
        )
        .await;
    assert_eq!(
        too_big.status,
        StatusCode::PAYLOAD_TOO_LARGE,
        "{}",
        too_big.text()
    );
    assert_eq!(too_big.error_code(), "too_large");

    // More chunks than a file of the largest size has.
    let many: Vec<Value> = (0..=MAX_CHUNKS_PER_REQUEST)
        .map(|i| json!({ "hash": Hash::of(&(i as u64).to_le_bytes()), "size": 1 }))
        .collect();
    let too_many = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "parentId": root, "name": "many.bin", "size": many.len(), "chunks": many }),
        )
        .await;
    assert_eq!(
        too_many.status,
        StatusCode::PAYLOAD_TOO_LARGE,
        "{}",
        too_many.text()
    );

    // Reading back that takes longer than the deadline: 503, and nothing is saved.
    let x = random_bytes(3, 100 * 1024);
    assert_eq!(put_chunk(&app, &token, &x).await, StatusCode::CREATED);
    app.watched.slow_reads(Duration::from_secs(5));
    let started = Instant::now();
    let slow = commit(&app, &token, root, "slow.bin", &[&x[..]]).await;
    assert_eq!(
        slow.status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        slow.text()
    );
    assert!(started.elapsed() < Duration::from_secs(3));
    app.watched.slow_reads(Duration::ZERO);
    assert_eq!(app.journal().await.len(), 1, "only the root was created");
}

#[tokio::test]
async fn chunks_in_other_team_folders_stay_hidden() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    // A Finance file, chunked by the server.
    let data = random_bytes(4, 5 * 1024 * 1024 + 99);
    let budget = id(&app
        .upload(&token, finance, "budget.xlsx", None, &data)
        .await["node"]["id"]);
    let manifest = app
        .get(&format!("/v1/nodes/{budget}/manifest"), &token)
        .await
        .json();
    let mut offset = 0;
    let parts: Vec<&[u8]> = manifest["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|chunk| {
            let size = chunk["size"].as_u64().unwrap() as usize;
            let part = &data[offset..offset + size];
            offset += size;
            part
        })
        .collect();
    assert!(parts.len() > 1);

    // A Marketing token is told nothing about Finance's chunks, and can't commit them unseen.
    let member = app.token_for(marketing, &["list", "read", "write"]);
    assert_eq!(missing(&app, &member, &parts).await, parts.len());
    let copied = commit(&app, &member, marketing, "copy.xlsx", &parts).await;
    assert_eq!(
        copied.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        copied.text()
    );
    assert_eq!(copied.error_code(), "missing_chunks");

    // Sending the bytes shows it has them: 201, as for a new chunk, and then they count.
    for part in &parts {
        assert_eq!(put_chunk(&app, &member, part).await, StatusCode::CREATED);
    }
    assert_eq!(missing(&app, &member, &parts).await, 0);
    let copied = commit(&app, &member, marketing, "copy.xlsx", &parts).await;
    assert_eq!(copied.status, StatusCode::CREATED, "{}", copied.text());
    let node = id(&copied.json()["node"]["id"]);
    assert!(
        app.get(&format!("/v1/nodes/{node}/content"), &member)
            .await
            .body
            == data
    );

    // Uploads count for the person who sent them only.
    let mut spec = app.spec();
    spec.user_id = "u_other".into();
    spec.roots = [(finance.to_string(), vec!["write".to_string()])].into();
    let other = app.signer.mint(&spec).unwrap();
    let fresh = random_bytes(5, 80 * 1024);
    assert_eq!(put_chunk(&app, &member, &fresh).await, StatusCode::CREATED);
    assert_eq!(missing(&app, &other, &[&fresh[..]]).await, 1);
    assert_eq!(put_chunk(&app, &other, &fresh).await, StatusCode::CREATED);
    assert_eq!(missing(&app, &other, &[&fresh[..]]).await, 0);

    // A token that can read Finance is told, and a second upload is 204.
    let reader = app.token_for(finance, &["list", "read", "write"]);
    assert_eq!(missing(&app, &reader, &parts).await, 0);
    assert_eq!(
        put_chunk(&app, &reader, parts[0]).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        put_chunk(&app, &token, parts[0]).await,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn unused_uploads_count_toward_usage_until_swept() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let usage_uri = format!("/internal/v1/workspaces/{}/usage", app.workspace_id);
    let usage = || async {
        app.internal(Method::GET, &usage_uri, Value::Null)
            .await
            .json()
    };
    let (a, b, c) = (
        random_bytes(6, 70 * 1024),
        random_bytes(7, 80 * 1024),
        random_bytes(8, 90 * 1024),
    );
    for chunk in [&a, &b, &c] {
        assert_eq!(put_chunk(&app, &token, chunk).await, StatusCode::CREATED);
    }
    let in_flight = (a.len() + b.len() + c.len()) as i64;
    assert_eq!(
        usage().await,
        json!({ "bytes": in_flight, "files": 0, "uploadingBytes": in_flight })
    );

    let committed = commit(&app, &token, root, "ab.bin", &[&a[..], &b[..]]).await;
    assert_eq!(
        committed.status,
        StatusCode::CREATED,
        "{}",
        committed.text()
    );
    let node = id(&committed.json()["node"]["id"]);
    let file = (a.len() + b.len()) as i64;
    assert_eq!(
        usage().await,
        json!({ "bytes": file + c.len() as i64, "files": 1, "uploadingBytes": c.len() })
    );

    // Within the grace period nothing goes.
    let objects: otterflo_storage::objects::Objects = app.watched.clone();
    assert_eq!(
        chunks::sweep(&app.db.pool, &objects, GRACE).await.unwrap(),
        0
    );
    assert_eq!(chunk_rows(&app, &Hash::of(&c)).await, 1);

    // After it, the unused chunk goes, row and object; the ones the file uses stay.
    assert_eq!(
        chunks::sweep(&app.db.pool, &objects, Duration::ZERO)
            .await
            .unwrap(),
        1
    );
    assert_eq!(chunk_rows(&app, &Hash::of(&c)).await, 0);
    assert!(!in_bucket(&app, &Hash::of(&c)).await);
    for kept in [&a, &b] {
        assert_eq!(chunk_rows(&app, &Hash::of(kept)).await, 1);
        assert!(in_bucket(&app, &Hash::of(kept)).await);
    }
    let read = app.get(&format!("/v1/nodes/{node}/content"), &token).await;
    assert!(read.body == [a.clone(), b.clone()].concat());
    assert_eq!(
        usage().await,
        json!({ "bytes": file, "files": 1, "uploadingBytes": 0 })
    );
    let tombstones: i64 = sqlx::query_scalar("SELECT count(*) FROM storage.chunk_tombstones")
        .fetch_one(&app.db.pool)
        .await
        .unwrap();
    assert_eq!(tombstones, 0);

    // Uploading it again works.
    assert_eq!(put_chunk(&app, &token, &c).await, StatusCode::CREATED);
    assert!(in_bucket(&app, &Hash::of(&c)).await);

    // Old uploads stop counting for the people who sent them.
    let member = app.token_for(root, &["list", "read", "write"]);
    let d = random_bytes(9, 60 * 1024);
    assert_eq!(put_chunk(&app, &member, &d).await, StatusCode::CREATED);
    chunks::sweep(&app.db.pool, &objects, Duration::ZERO)
        .await
        .unwrap();
    let claims: i64 = sqlx::query_scalar("SELECT count(*) FROM storage.chunk_claims")
        .fetch_one(&app.db.pool)
        .await
        .unwrap();
    assert_eq!(claims, 0);
}

#[tokio::test]
async fn storing_a_chunk_waits_until_it_is_deleted() {
    let app = TestApp::new().await;
    let token = app.token();
    let data = random_bytes(10, 50 * 1024);
    let hash = Hash::of(&data);
    // The sweeper deleted the row and is removing the object.
    sqlx::query("INSERT INTO storage.chunk_tombstones (workspace_id, hash) VALUES ($1, $2)")
        .bind(app.workspace_id)
        .bind(hash.as_bytes().as_slice())
        .execute(&app.db.pool)
        .await
        .unwrap();
    let pool = app.db.pool.clone();
    let workspace_id = app.workspace_id;
    let done = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(400)).await;
        sqlx::query("DELETE FROM storage.chunk_tombstones WHERE workspace_id = $1")
            .bind(workspace_id)
            .execute(&pool)
            .await
            .unwrap();
    });
    let started = Instant::now();
    assert_eq!(put_chunk(&app, &token, &data).await, StatusCode::CREATED);
    assert!(started.elapsed() >= Duration::from_millis(400));
    done.await.unwrap();
    assert_eq!(chunk_rows(&app, &hash).await, 1);
    assert!(in_bucket(&app, &hash).await);
}
