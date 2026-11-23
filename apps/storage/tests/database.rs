//! The database: migrations, and how long a change may wait or run.

mod common;

use std::time::{Duration, Instant};

use axum::body::Body;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{Method, Request, StatusCode};
use common::*;
use otterflo_storage::{Timeouts, db};
use serde_json::json;
use sqlx::{Connection, PgConnection};
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn migrations_run_side_by_side_and_skip_newer_ones() {
    let test = TestDb::empty().await;
    // Instances that start at once all get a migrated database.
    let runs = (0..4).map(|_| db::migrate(&test.pool));
    for result in futures::future::join_all(runs).await {
        result.expect("migrate");
    }
    // A newer build migrated the database: an older binary still starts (a rollback).
    sqlx::query(
        "INSERT INTO storage._sqlx_migrations (version, description, success, checksum, execution_time) \
         VALUES (9999, 'from a newer build', true, '\\x00'::bytea, 0)",
    )
    .execute(&test.pool)
    .await
    .unwrap();
    db::migrate(&test.pool)
        .await
        .expect("migrate with a newer migration applied");
}

fn create_folder(token: &str, parent: Uuid, name: &str) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri("/v1/nodes")
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "parentId": parent, "name": name, "kind": "folder" }).to_string(),
        ))
        .unwrap()
}

#[tokio::test]
async fn a_busy_workspace_leaves_connections_to_the_others() {
    let app = TestApp::with(Options {
        timeouts: Timeouts {
            lock: Duration::from_millis(300),
            ..Timeouts::default()
        },
        ..Options::default()
    })
    .await;
    let token = app.token();
    let root = app.root("Marketing").await;

    // A change holds the workspace's write lock and doesn't finish.
    let mut holder = PgConnection::connect_with(&app.db.pool.connect_options())
        .await
        .unwrap();
    sqlx::query("BEGIN").execute(&mut holder).await.unwrap();
    sqlx::query("SELECT 1 FROM storage.workspaces WHERE id = $1 FOR UPDATE")
        .bind(app.workspace_id)
        .execute(&mut holder)
        .await
        .unwrap();

    // Eight more changes queue behind it, but only two take a connection to wait on the lock.
    let writes: Vec<_> = (0..8)
        .map(|i| {
            let router = app.router.clone();
            let request = create_folder(&token, root, &format!("f{i}"));
            tokio::spawn(async move { router.oneshot(request).await.unwrap().status() })
        })
        .collect();
    tokio::time::sleep(Duration::from_millis(150)).await;
    let waiting: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    )
    .fetch_one(&app.db.pool)
    .await
    .unwrap();
    assert!(waiting <= 2, "{waiting} connections wait on the lock");

    // Another workspace changes meanwhile.
    let other = Uuid::new_v4();
    let created = app
        .internal(
            Method::POST,
            "/internal/v1/workspaces",
            json!({ "workspaceId": other, "name": "Contoso" }),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED);
    let general = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{other}/roots"),
            json!({ "name": "General" }),
        )
        .await;
    assert_eq!(general.status, StatusCode::CREATED, "{}", general.text());
    let mut spec = app.spec();
    spec.workspace_id = other;
    let other_token = app.signer.mint(&spec).unwrap();
    let folder = app
        .request(create_folder(
            &other_token,
            id(&general.json()["id"]),
            "Docs",
        ))
        .await;
    assert_eq!(folder.status, StatusCode::CREATED, "{}", folder.text());

    // The changes that waited too long are told to try again.
    for write in writes {
        assert_eq!(write.await.unwrap(), StatusCode::SERVICE_UNAVAILABLE);
    }
    sqlx::query("ROLLBACK").execute(&mut holder).await.unwrap();
    app.folder(&token, root, "after").await;
}

#[tokio::test]
async fn a_slow_change_is_stopped() {
    let app = TestApp::with(Options {
        timeouts: Timeouts {
            write: Duration::from_millis(200),
            ..Timeouts::default()
        },
        ..Options::default()
    })
    .await;
    let token = app.token();
    let root = app.root("Marketing").await;
    // Every new node now takes two seconds to write.
    sqlx::raw_sql(
        "CREATE FUNCTION storage.slow_insert() RETURNS trigger LANGUAGE plpgsql AS \
             $$ BEGIN PERFORM pg_sleep(2); RETURN NEW; END $$; \
         CREATE TRIGGER slow_insert BEFORE INSERT ON storage.nodes \
             FOR EACH ROW EXECUTE FUNCTION storage.slow_insert();",
    )
    .execute(&app.db.pool)
    .await
    .unwrap();
    let started = Instant::now();
    let slow = app.request(create_folder(&token, root, "Docs")).await;
    assert_eq!(
        slow.status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        slow.text()
    );
    assert!(started.elapsed() < Duration::from_millis(1500));
    assert_eq!(app.journal().await.len(), 1, "only the root was created");
}
