//! `POST /v1/grep`: regular expressions over the text files a token can read, with its limits
//! (contracts/storage-api.yaml).

mod common;

use std::time::Duration;

use axum::http::{Method, StatusCode};
use common::*;
use otterflo_storage::router;
use serde_json::{Value, json};
use uuid::Uuid;

async fn grep(app: &TestApp, token: &str, body: Value) -> TestResponse {
    app.json(Method::POST, "/v1/grep", token, body).await
}

fn matches(result: &Value) -> Vec<(String, u64, String)> {
    result["matches"]
        .as_array()
        .unwrap_or_else(|| panic!("no matches: {result}"))
        .iter()
        .map(|m| {
            (
                m["path"].as_str().unwrap().to_string(),
                m["line"].as_u64().unwrap(),
                m["text"].as_str().unwrap().to_string(),
            )
        })
        .collect()
}

/// Marketing with a few files, and Finance with one.
async fn workspace(app: &TestApp) -> (Uuid, Uuid, Uuid) {
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let drafts = id(&app.folder(&token, marketing, "Drafts").await["id"]);
    app.upload(
        &token,
        marketing,
        "plan.md",
        Some("text/markdown"),
        b"# Plan\nLaunch in May\nBudget: 12k\n",
    )
    .await;
    app.upload(
        &token,
        drafts,
        "email.txt",
        None,
        b"Subject: launch\r\nthe LAUNCH is near\n",
    )
    .await;
    app.upload(
        &token,
        marketing,
        "logo.png",
        Some("image/png"),
        b"launch launch",
    )
    .await;
    app.upload(
        &token,
        marketing,
        "blob.bin",
        Some("application/octet-stream"),
        b"launch\x00\x01",
    )
    .await;
    app.upload(
        &token,
        finance,
        "q4.md",
        None,
        b"Revenue: 12k\nlaunch costs\n",
    )
    .await;
    (marketing, finance, drafts)
}

#[tokio::test]
async fn finds_lines_in_the_text_files_under_a_folder() {
    let app = TestApp::new().await;
    let (marketing, _, drafts) = workspace(&app).await;
    let token = app.token();

    let found = grep(
        &app,
        &token,
        json!({ "under": marketing, "pattern": "launch", "ignoreCase": true }),
    )
    .await;
    assert_eq!(found.status, StatusCode::OK, "{}", found.text());
    let body = found.json();
    // Shallowest first, then by name; one match per line; images and binary files skipped.
    assert_eq!(
        matches(&body),
        vec![
            ("/Marketing/plan.md".into(), 2, "Launch in May".into()),
            (
                "/Marketing/Drafts/email.txt".into(),
                1,
                "Subject: launch".into()
            ),
            (
                "/Marketing/Drafts/email.txt".into(),
                2,
                "the LAUNCH is near".into()
            ),
        ]
    );
    assert_eq!(body["filesSearched"], 2);
    assert_eq!(body["filesSkipped"], 2);
    assert_eq!(body["truncated"], false);
    assert_eq!(body["stoppedBy"], Value::Null);
    assert_eq!(body["matches"][2]["column"], 5);

    // Case matters unless asked otherwise.
    let exact = grep(
        &app,
        &token,
        json!({ "under": drafts, "pattern": "LAUNCH" }),
    )
    .await
    .json();
    assert_eq!(
        matches(&exact),
        vec![(
            "/Marketing/Drafts/email.txt".into(),
            2,
            "the LAUNCH is near".into()
        )]
    );

    // One file.
    let plan = id(&app
        .get("/v1/resolve?path=/Marketing/plan.md", &token)
        .await
        .json()["id"]);
    let one = grep(
        &app,
        &token,
        json!({ "under": plan, "pattern": r"^\w+: \d+k$" }),
    )
    .await
    .json();
    assert_eq!(
        matches(&one),
        vec![("/Marketing/plan.md".into(), 3, "Budget: 12k".into())]
    );

    // Without `under`: every share root the token reads, shallowest first, then by name.
    let everywhere = grep(&app, &token, json!({ "pattern": "12k" })).await.json();
    assert_eq!(
        matches(&everywhere)
            .into_iter()
            .map(|m| m.0)
            .collect::<Vec<_>>(),
        vec![
            "/Marketing/plan.md".to_string(),
            "/Finance/q4.md".to_string()
        ]
    );
}

#[tokio::test]
async fn reads_files_stored_in_chunks() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Data").await;
    // Past the 64 KiB inline limit, so the content is in chunks in object storage.
    let mut text = "filler line\n".repeat(30_000);
    text.push_str("the needle\n");
    app.upload(&token, root, "big.txt", None, text.as_bytes())
        .await;
    let body = grep(&app, &token, json!({ "under": root, "pattern": "needle" }))
        .await
        .json();
    assert_eq!(
        matches(&body),
        vec![("/Data/big.txt".into(), 30_001, "the needle".into())]
    );
    assert_eq!(body["bytesSearched"], text.len());
}

#[tokio::test]
async fn refuses_a_token_for_another_root() {
    let app = TestApp::new().await;
    let (marketing, finance, _) = workspace(&app).await;
    let marketing_only = app.token_for(marketing, &["list", "read"]);

    // Another root's folder doesn't exist for this token, nor does a file in it.
    let other = grep(
        &app,
        &marketing_only,
        json!({ "under": finance, "pattern": "Revenue" }),
    )
    .await;
    assert_eq!(other.status, StatusCode::NOT_FOUND, "{}", other.text());
    let q4 = id(&app
        .get("/v1/resolve?path=/Finance/q4.md", &app.token())
        .await
        .json()["id"]);
    let file = grep(
        &app,
        &marketing_only,
        json!({ "under": q4, "pattern": "Revenue" }),
    )
    .await;
    assert_eq!(file.status, StatusCode::NOT_FOUND);
    assert!(!file.text().contains("Revenue"));

    // Without `under`, only the roots it reads are searched.
    let everywhere = grep(&app, &marketing_only, json!({ "pattern": "Revenue|12k" }))
        .await
        .json();
    assert_eq!(
        matches(&everywhere),
        vec![("/Marketing/plan.md".into(), 3, "Budget: 12k".into())]
    );

    // Listing a root isn't reading it.
    let list_only = app.token_for(finance, &["list"]);
    let refused = grep(
        &app,
        &list_only,
        json!({ "under": finance, "pattern": "Revenue" }),
    )
    .await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN, "{}", refused.text());
    let nothing = grep(&app, &list_only, json!({ "pattern": "Revenue" })).await;
    assert_eq!(nothing.status, StatusCode::FORBIDDEN, "{}", nothing.text());

    // A node of another workspace is not found either.
    let mut spec = app.spec();
    spec.workspace_id = Uuid::new_v4();
    let elsewhere = app.signer.mint(&spec).unwrap();
    let foreign = grep(
        &app,
        &elsewhere,
        json!({ "under": marketing, "pattern": "x" }),
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn refuses_patterns_and_limits_it_does_not_take() {
    let app = TestApp::new().await;
    let (marketing, _, _) = workspace(&app).await;
    let token = app.token();
    for body in [
        json!({ "under": marketing, "pattern": "" }),
        json!({ "under": marketing, "pattern": "(unclosed" }),
        json!({ "under": marketing, "pattern": r"(a)\1" }),
        json!({ "under": marketing, "pattern": r"(\w{100}){100}" }),
        json!({ "under": marketing, "pattern": "a".repeat(1001) }),
        json!({ "under": marketing, "pattern": "a", "maxMatches": 0 }),
        json!({ "under": marketing, "pattern": "a", "maxMatches": 1001 }),
        json!({ "under": marketing, "pattern": "a", "glob": "*.md" }),
    ] {
        let refused = grep(&app, &token, body.clone()).await;
        assert_eq!(
            refused.status,
            StatusCode::BAD_REQUEST,
            "{body}: {}",
            refused.text()
        );
        assert_eq!(refused.error_code(), "invalid");
    }
}

#[tokio::test]
async fn stops_at_its_limits_and_says_which() {
    let mut app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Notes").await;
    for n in 0..6 {
        let text = format!("note {n}\nmore {n}\n");
        app.upload(&token, root, &format!("n{n}.txt"), None, text.as_bytes())
            .await;
    }
    app.upload(&token, root, "zz-large.txt", None, &vec![b'x'; 3000])
        .await;

    // Matches: the first ones, in order, and a sign there are more.
    let some = grep(
        &app,
        &token,
        json!({ "under": root, "pattern": "note|more", "maxMatches": 3 }),
    )
    .await
    .json();
    assert_eq!(matches(&some).len(), 3);
    assert_eq!(
        matches(&some)[2],
        ("/Notes/n1.txt".into(), 1, "note 1".into())
    );
    assert_eq!(
        (some["truncated"].clone(), some["stoppedBy"].clone()),
        (json!(true), json!("matches"))
    );
    // Exactly as many as there are is not truncated.
    let all = grep(
        &app,
        &token,
        json!({ "under": root, "pattern": "note", "maxMatches": 6 }),
    )
    .await
    .json();
    assert_eq!(
        (matches(&all).len(), all["truncated"].clone()),
        (6, json!(false))
    );

    let with = |app: &mut TestApp, change: &dyn Fn(&mut otterflo_storage::grep::Limits)| {
        let mut limits = otterflo_storage::grep::Limits::default();
        change(&mut limits);
        app.state.grep_limits = limits;
        app.router = router(app.state.clone());
    };

    // Files: only so many are looked at.
    with(&mut app, &|l| l.max_files = 2);
    let files = grep(&app, &token, json!({ "under": root, "pattern": "note" }))
        .await
        .json();
    assert_eq!(matches(&files).len(), 2);
    assert_eq!(files["stoppedBy"], "files");

    // A file over the per-file limit is skipped, not read.
    with(&mut app, &|l| l.max_file_bytes = 2000);
    let large = grep(&app, &token, json!({ "under": root, "pattern": "x" }))
        .await
        .json();
    assert_eq!(
        (matches(&large).len(), large["filesSkipped"].clone()),
        (0, json!(1))
    );

    // Bytes in all.
    with(&mut app, &|l| l.max_total_bytes = 30);
    let bytes = grep(&app, &token, json!({ "under": root, "pattern": "note" }))
        .await
        .json();
    assert_eq!(bytes["stoppedBy"], "bytes");
    assert!(bytes["bytesSearched"].as_u64().unwrap() <= 30);
    assert_eq!(matches(&bytes).len(), 2);

    // Time.
    with(&mut app, &|l| l.time = Duration::ZERO);
    let time = grep(&app, &token, json!({ "under": root, "pattern": "note" }))
        .await
        .json();
    assert_eq!(
        (time["stoppedBy"].clone(), time["truncated"].clone()),
        (json!("time"), json!(true))
    );

    // Long lines are cut around the match.
    with(&mut app, &|l| l.line_chars = 20);
    let line = format!("{}needle{}", "a".repeat(500), "b".repeat(500));
    app.upload(&token, root, "long.txt", None, line.as_bytes())
        .await;
    let long = grep(&app, &token, json!({ "under": root, "pattern": "needle" }))
        .await
        .json();
    let text = long["matches"][0]["text"].as_str().unwrap();
    assert!(
        text.contains("needle") && text.starts_with('…') && text.ends_with('…'),
        "{text}"
    );
    assert_eq!(long["matches"][0]["column"], 501);
}
