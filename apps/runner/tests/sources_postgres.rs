//! The PostgreSQL connector against the demo database (.docker/demo-db), with its roles and masked
//! views. Opt-in, like the Docker tests: they need demo-db running.
//!
//!   docker compose -p otterflo -f .docker/docker-compose.dev.yml up -d demo-db
//!   docker compose -p otterflo -f .docker/docker-compose.dev.yml exec -T -e OTTERFLO_SOURCES_PG=1 \
//!     storage cargo test -p otterflo-runner --test sources_postgres
//!
//! `OTTERFLO_SOURCES_PG_HOST` (default demo-db) and `OTTERFLO_SOURCES_PG_PORT` (default 5432)
//! point them elsewhere.

use otterflo_runner::sources::postgres::Postgres;
use otterflo_runner::sources::protocol::{ErrorCode, QuerySpec, ReplyError, SourceSpec};
use serde_json::{Value, json};
use std::time::Duration;

fn enabled() -> bool {
    let on = std::env::var("OTTERFLO_SOURCES_PG").is_ok_and(|v| v == "1");
    if !on {
        eprintln!("skipped: set OTTERFLO_SOURCES_PG=1, with demo-db running");
    }
    on
}

fn source(id: &str, user: &str, password: &str, enforcement: &str) -> SourceSpec {
    serde_json::from_value(json!({
        "id": id,
        "workspaceId": "00000000-0000-4000-8000-000000000001",
        "kind": "postgres",
        "connection": {
            "host": std::env::var("OTTERFLO_SOURCES_PG_HOST").unwrap_or_else(|_| "demo-db".into()),
            "port": std::env::var("OTTERFLO_SOURCES_PG_PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(5432),
            "database": "larkspur",
            "user": user,
            "password": password,
            "sslMode": "disable"
        },
        "schemas": ["public"],
        "enforcement": enforcement
    }))
    .unwrap()
}

fn reader() -> SourceSpec {
    source(
        "demo-database-roles",
        "otterflo_reader",
        "local-only-demo-reader",
        "database",
    )
}

fn plain() -> SourceSpec {
    source(
        "demo-checker-only",
        "demo_readonly",
        "local-only-demo-readonly",
        "checker",
    )
}

/// The Finance audience's rules for contacts and invoices (demo-source.json), and a role.
fn finance(sql: &str, role: Option<&str>) -> QuerySpec {
    spec(
        sql,
        role,
        json!([
            { "schema": "public", "table": "contacts", "columns": {
                "id": { "access": "visible" }, "account_id": { "access": "visible" }, "title": { "access": "visible" },
                "first_name": { "access": "masked", "mask": "name" }, "email": { "access": "masked", "mask": "email" } } },
            { "schema": "public", "table": "accounts", "columns": {
                "id": { "access": "visible" }, "name": { "access": "visible" }, "plan": { "access": "visible" }, "seats": { "access": "visible" } } },
            { "schema": "public", "table": "product_events", "columns": { "id": { "access": "visible" }, "event": { "access": "visible" } } }
        ]),
    )
}

fn support(sql: &str) -> QuerySpec {
    spec(
        sql,
        Some("otterflo_support"),
        json!([{ "schema": "public", "table": "contacts", "columns": {
            "id": { "access": "visible" }, "email": { "access": "visible" }, "phone": { "access": "masked", "mask": "phone" } } }]),
    )
}

fn spec(sql: &str, role: Option<&str>, tables: Value) -> QuerySpec {
    serde_json::from_value(json!({
        "sql": sql,
        "maxRows": 100,
        "audience": { "id": "a1", "name": "Finance", "dbRole": role },
        "tables": tables
    }))
    .unwrap()
}

async fn query(pg: &Postgres, source: &SourceSpec, spec: &QuerySpec) -> Result<Value, ReplyError> {
    pg.query(source, spec, Duration::from_secs(20)).await
}

fn rows(result: &Value) -> Vec<Vec<Value>> {
    serde_json::from_value(result["rows"].clone()).unwrap()
}

#[tokio::test]
async fn the_connection_test_sees_a_read_only_role_and_its_audience_roles() {
    if !enabled() {
        return;
    }
    let pg = Postgres::new(true);
    let roles = vec![
        "otterflo_default".to_string(),
        "otterflo_support".into(),
        "otterflo_finance".into(),
        "otterflo_missing".into(),
    ];
    let check = pg.test(&reader(), &roles).await.unwrap();
    assert_eq!(check["user"], "otterflo_reader");
    assert_eq!(check["transactionReadOnly"], true);
    assert_eq!(check["superuser"], false);
    assert_eq!(check["writable"]["count"], 0, "{check}");
    assert_eq!(check["create"]["database"], false);
    let support = &check["roles"][1];
    assert_eq!(
        (support["exists"].clone(), support["canSet"].clone()),
        (json!(true), json!(true)),
        "{check}"
    );
    assert_eq!(support["writable"]["count"], 0);
    assert!(support["schema"]["views"].as_i64().unwrap() >= 6, "{check}");
    assert!(
        support["schema"]["comment"]
            .as_str()
            .unwrap()
            .starts_with("otterflo:")
    );
    assert_eq!(check["roles"][3]["exists"], false);
}

#[tokio::test]
async fn a_login_that_can_write_is_reported_and_still_reads_read_only() {
    if !enabled() {
        return;
    }
    let pg = Postgres::new(true);
    let writer = source(
        "demo-writer",
        "demo_writer",
        "local-only-demo-writer",
        "checker",
    );
    let check = pg.test(&writer, &[]).await.unwrap();
    assert_eq!(check["writable"]["count"], 1, "{check}");
    assert_eq!(check["writable"]["tables"], json!(["public.accounts"]));
    // The API warns about it (contracts/data-sources.md): its sessions are read-only all the same.
    assert_eq!(check["transactionReadOnly"], true, "{check}");
    let read = query(
        &pg,
        &writer,
        &finance("SELECT id, plan FROM accounts ORDER BY id LIMIT 1", None),
    )
    .await
    .unwrap();
    assert_eq!(rows(&read), vec![vec![json!(1), json!("growth")]]);
    let error = query(&pg, &writer, &finance("DELETE FROM accounts", None))
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::Rejected, "{error:?}");
    // A wrong password says so, without what the database said.
    let error = pg
        .test(
            &source(
                "demo-wrong",
                "otterflo_reader",
                "not-the-password",
                "database",
            ),
            &[],
        )
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::Unreachable);
    assert_eq!(error.sqlstate.as_deref(), Some("28P01"));
}

#[tokio::test]
async fn introspects_the_tables_and_their_columns() {
    if !enabled() {
        return;
    }
    let catalog = Postgres::new(true).introspect(&plain()).await.unwrap();
    let tables = catalog["tables"].as_array().unwrap();
    let names: Vec<&str> = tables.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        vec![
            "accounts",
            "contacts",
            "invoices",
            "product_events",
            "subscriptions",
            "support_tickets"
        ]
    );
    let contacts = &tables[1];
    assert_eq!(
        contacts["columns"][0],
        json!({ "name": "id", "type": "integer", "nullable": false, "primaryKey": true })
    );
    assert_eq!(contacts["columns"][4]["name"], "email");
    assert!(contacts["rows"].as_i64().unwrap() >= 100);
}

#[tokio::test]
async fn two_audiences_see_the_same_query_differently_through_their_views() {
    if !enabled() {
        return;
    }
    let pg = Postgres::new(true);
    let sql = "SELECT id, email FROM contacts ORDER BY id LIMIT 2";
    let masked = query(&pg, &reader(), &finance(sql, Some("otterflo_finance")))
        .await
        .unwrap();
    assert_eq!(
        rows(&masked),
        vec![
            vec![json!(1), json!("a•••@quillfeathersystems.example")],
            vec![json!(2), json!("b•••@marrowbylogistics.example")]
        ]
    );
    assert_eq!(
        masked["columns"][1],
        json!({ "name": "email", "type": "text", "masked": true })
    );
    let visible = query(
        &pg,
        &reader(),
        &support("SELECT id, email, phone FROM contacts ORDER BY id LIMIT 1"),
    )
    .await
    .unwrap();
    assert_eq!(
        rows(&visible),
        vec![vec![
            json!(1),
            json!("ada.holloway@quillfeathersystems.example"),
            json!("•••01")
        ]]
    );
    // Phone is hidden for Finance: it doesn't exist for them, in the check and in their view.
    let error = query(
        &pg,
        &reader(),
        &finance("SELECT phone FROM contacts", Some("otterflo_finance")),
    )
    .await
    .unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (ErrorCode::Rejected, "Unknown column phone.")
    );
    // The base table is out of reach under database roles.
    let error = query(
        &pg,
        &reader(),
        &finance("SELECT id FROM public.contacts", Some("otterflo_finance")),
    )
    .await
    .unwrap_err();
    assert!(error.message.contains("Leave out the schema"), "{error:?}");
    // An audience whose role isn't set up can't read.
    let error = query(
        &pg,
        &reader(),
        &finance("SELECT id FROM contacts", Some("otterflo_nobody")),
    )
    .await
    .unwrap_err();
    assert!(error.message.contains("aren't set up"), "{error:?}");
}

#[tokio::test]
async fn the_column_check_masks_on_its_own_without_database_roles() {
    if !enabled() {
        return;
    }
    let pg = Postgres::new(true);
    let result = query(&pg, &plain(), &finance("SELECT c.id, c.first_name, c.email, a.name FROM contacts c JOIN accounts a ON a.id = c.account_id WHERE a.plan = 'growth' ORDER BY c.id LIMIT 1", None)).await.unwrap();
    assert_eq!(
        rows(&result),
        vec![vec![
            json!(1),
            json!("A•••"),
            json!("a•••@quillfeathersystems.example"),
            json!("Quillfeather Systems")
        ]]
    );
    for attack in [
        "SELECT id FROM contacts WHERE email LIKE 'a%'",
        "SELECT length(email) FROM contacts",
        "SELECT count(DISTINCT email) FROM contacts",
        "SELECT * FROM contacts",
        "SELECT c FROM contacts c",
        "SELECT to_jsonb(c) FROM contacts c",
        "SELECT pg_sleep(5)",
        "SELECT email FROM contacts UNION SELECT name FROM accounts",
        "SELECT tax_id FROM accounts",
        "DELETE FROM contacts",
    ] {
        let error = query(&pg, &plain(), &finance(attack, None))
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Rejected, "{attack}: {error:?}");
    }
}

#[tokio::test]
async fn database_errors_keep_their_sqlstate_and_nothing_else() {
    if !enabled() {
        return;
    }
    let pg = Postgres::new(true);
    let error = query(
        &pg,
        &plain(),
        &finance("SELECT name::int FROM accounts", None),
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, ErrorCode::QueryFailed);
    assert_eq!(error.sqlstate.as_deref(), Some("22P02"));
    assert_eq!(
        error.message,
        "A value in the query isn't valid for its type (SQLSTATE 22P02)."
    );
    assert!(!error.message.contains("Quillfeather"));
    let error = query(
        &pg,
        &plain(),
        &finance("SELECT seats / 0 FROM accounts", None),
    )
    .await
    .unwrap_err();
    assert_eq!(error.sqlstate.as_deref(), Some("22012"));
    // The connection is clean for the next query.
    assert_eq!(
        rows(
            &query(
                &pg,
                &plain(),
                &finance("SELECT count(*) FROM accounts", None)
            )
            .await
            .unwrap()
        ),
        vec![vec![json!(30)]]
    );
}

#[tokio::test]
async fn stops_at_the_row_cap_and_the_time_limit() {
    if !enabled() {
        return;
    }
    let pg = Postgres::new(true);
    let mut capped = finance("SELECT id, event FROM product_events ORDER BY id", None);
    capped.max_rows = 10;
    let result = query(&pg, &plain(), &capped).await.unwrap();
    assert_eq!(
        (
            result["rowCount"].clone(),
            result["truncated"].clone(),
            result["truncatedBy"].clone()
        ),
        (json!(10), json!(true), json!("rows"))
    );
    let slow = finance(
        "SELECT count(*) FROM product_events a, product_events b, product_events c, product_events d",
        None,
    );
    let error = pg
        .query(&plain(), &slow, Duration::from_secs(2))
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::Timeout, "{error:?}");
    // The timed-out connection was closed; the next query gets a good one.
    assert_eq!(
        rows(
            &query(
                &pg,
                &plain(),
                &finance("SELECT count(*) FROM contacts", None)
            )
            .await
            .unwrap()
        ),
        vec![vec![json!(120)]]
    );
}

#[tokio::test]
async fn refuses_private_hosts_when_they_are_off() {
    if !enabled() {
        return;
    }
    let error = Postgres::new(false).test(&plain(), &[]).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Unreachable);
    assert!(error.message.contains("private network"), "{error:?}");
}
