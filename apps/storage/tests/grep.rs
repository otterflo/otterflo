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

/// TypeScript's endings are a video's too, and files were stored with that type.
#[tokio::test]
async fn reads_typescript_stored_as_a_video() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Code").await;
    for (name, data) in [
        ("app.ts", b"const needle = 1;\n".as_slice()),
        ("clip.ts", b"\x47\x40\x00\x10\x00needle".as_slice()),
    ] {
        app.upload(&token, root, name, None, data).await;
    }
    let stored =
        sqlx::query("UPDATE storage.nodes SET media_type = 'video/mp2t' WHERE kind = 'file'")
            .execute(&app.db.pool)
            .await
            .unwrap();
    assert_eq!(stored.rows_affected(), 2);
    let body = grep(&app, &token, json!({ "under": root, "pattern": "needle" }))
        .await
        .json();
    // A real video says so in its first bytes.
    assert_eq!(
        matches(&body),
        vec![("/Code/app.ts".into(), 1, "const needle = 1;".into())]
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

/// Every file below the token's roots, by path: `(path, id)`.
async fn file_ids(app: &TestApp, token: &str) -> Vec<(String, Uuid)> {
    let tree = app.get("/v1/tree", token).await.json();
    tree["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|n| n["kind"] == "file")
        .map(|n| (n["path"].as_str().unwrap().to_string(), id(&n["id"])))
        .collect()
}

fn last_seq(journal: &[(i64, String)]) -> i64 {
    journal.last().map(|(seq, _)| *seq).unwrap_or(0)
}

#[tokio::test]
async fn candidates_give_the_matches_a_full_search_gives_them() {
    let app = TestApp::new().await;
    let (marketing, finance, _) = workspace(&app).await;
    let token = app.token();
    let files = file_ids(&app, &token).await;
    let all: Vec<Uuid> = files.iter().rev().map(|(_, id)| *id).collect();

    for (pattern, under) in [
        ("launch", Some(marketing)),
        ("12k|launch", None),
        ("Revenue", Some(finance)),
        ("nothing-here", None),
    ] {
        for ignore_case in [false, true] {
            let mut body = json!({ "pattern": pattern, "ignoreCase": ignore_case });
            if let Some(under) = under {
                body["under"] = json!(under);
            }
            let full = grep(&app, &token, body.clone()).await.json();
            body["candidates"] = json!(all);
            let narrowed = grep(&app, &token, body).await.json();
            // The same matches in the same order, whatever order the candidates came in.
            assert_eq!(
                narrowed["matches"], full["matches"],
                "{pattern} {ignore_case}"
            );
            assert_eq!(narrowed["mode"], "candidates");
            assert_eq!(full["mode"], "scan");
        }
    }

    // Only the candidates are read: a match in another file isn't found.
    let plan = files
        .iter()
        .find(|(p, _)| p == "/Marketing/plan.md")
        .unwrap()
        .1;
    let only = grep(
        &app,
        &token,
        json!({ "pattern": "launch", "ignoreCase": true, "candidates": [plan] }),
    )
    .await
    .json();
    assert_eq!(
        matches(&only),
        vec![("/Marketing/plan.md".into(), 2, "Launch in May".into())]
    );
    assert_eq!(
        (only["filesSearched"].clone(), only["filesSkipped"].clone()),
        (json!(1), json!(0))
    );

    // No candidates: nothing read at all.
    let none = grep(
        &app,
        &token,
        json!({ "pattern": "launch", "candidates": [] }),
    )
    .await
    .json();
    assert_eq!(none["matches"], json!([]));
    assert_eq!(none["filesSearched"], 0);
}

#[tokio::test]
async fn candidates_outside_the_search_are_left_out_without_a_trace() {
    let app = TestApp::new().await;
    let (marketing, finance, drafts) = workspace(&app).await;
    let token = app.token();
    let files = file_ids(&app, &token).await;
    let all: Vec<Uuid> = files.iter().map(|(_, id)| *id).collect();
    let marketing_only = app.token_for(marketing, &["list", "read"]);

    // Finance's file is a candidate, but this token can't read Finance: never read, never counted.
    let body = grep(
        &app,
        &marketing_only,
        json!({ "pattern": "Revenue|12k", "candidates": all }),
    )
    .await
    .json();
    assert_eq!(
        matches(&body),
        vec![("/Marketing/plan.md".into(), 3, "Budget: 12k".into())]
    );
    let marketing_files = files
        .iter()
        .filter(|(p, _)| p.starts_with("/Marketing/"))
        .count();
    assert_eq!(
        body["filesSearched"].as_u64().unwrap() + body["filesSkipped"].as_u64().unwrap(),
        marketing_files as u64
    );

    // Below a folder: candidates elsewhere are left out too.
    let below = grep(
        &app,
        &token,
        json!({ "under": drafts, "pattern": "launch", "ignoreCase": true, "candidates": all }),
    )
    .await
    .json();
    assert_eq!(
        matches(&below).into_iter().map(|m| m.0).collect::<Vec<_>>(),
        vec!["/Marketing/Drafts/email.txt".to_string(); 2]
    );
    assert_eq!(below["filesSearched"], 1);

    // Ids that aren't files of this workspace, deleted files and folders are left out.
    let q4 = files.iter().find(|(p, _)| p == "/Finance/q4.md").unwrap().1;
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{q4}"),
            Some(&token),
            None,
            axum::body::Body::empty(),
        )
        .await;
    assert!(deleted.status.is_success(), "{}", deleted.text());
    let odd = grep(
        &app,
        &token,
        json!({ "pattern": "Revenue", "candidates": [q4, Uuid::new_v4(), finance, marketing] }),
    )
    .await
    .json();
    assert_eq!(
        (
            odd["matches"].clone(),
            odd["filesSearched"].clone(),
            odd["filesSkipped"].clone()
        ),
        (json!([]), json!(0), json!(0))
    );
}

#[tokio::test]
async fn files_changed_after_since_are_read_with_their_paths_now() {
    let app = TestApp::new().await;
    let (marketing, _, drafts) = workspace(&app).await;
    let token = app.token();
    let before = last_seq(&app.journal().await);

    // A file saved after the index's last event: found though no candidate names it.
    app.upload(&token, drafts, "new.md", None, b"fresh launch notes\n")
        .await;
    let fresh = grep(
        &app,
        &token,
        json!({ "pattern": "fresh launch", "candidates": [], "since": before }),
    )
    .await
    .json();
    assert_eq!(
        matches(&fresh),
        vec![(
            "/Marketing/Drafts/new.md".into(),
            1,
            "fresh launch notes".into()
        )]
    );
    // Not when the index is past it.
    let now = last_seq(&app.journal().await);
    let caught_up = grep(
        &app,
        &token,
        json!({ "pattern": "fresh launch", "candidates": [], "since": now }),
    )
    .await
    .json();
    assert_eq!(caught_up["matches"], json!([]));

    // A candidate whose folder was renamed is read at its path now, and below its folder now.
    let email = file_ids(&app, &token)
        .await
        .into_iter()
        .find(|(p, _)| p.ends_with("/email.txt"))
        .unwrap()
        .1;
    let renamed = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{drafts}"),
            &token,
            json!({ "name": "Old drafts" }),
        )
        .await;
    assert!(renamed.status.is_success(), "{}", renamed.text());
    let moved = grep(
        &app,
        &token,
        json!({ "under": marketing, "pattern": "LAUNCH", "candidates": [email] }),
    )
    .await
    .json();
    assert_eq!(
        matches(&moved),
        vec![(
            "/Marketing/Old drafts/email.txt".into(),
            2,
            "the LAUNCH is near".into()
        )]
    );

    // The plan says a folder moved after `since`, and not after now.
    let plan = |since: i64| json!({ "pattern": "launch", "since": since });
    let after_rename = app
        .json(Method::POST, "/v1/grep/plan", &token, plan(now))
        .await
        .json();
    assert_eq!(after_rename["foldersMoved"], true);
    let latest = last_seq(&app.journal().await);
    let quiet = app
        .json(Method::POST, "/v1/grep/plan", &token, plan(latest))
        .await
        .json();
    assert_eq!(quiet["foldersMoved"], false);
}

/// A folder that was deleted and brought back has one change of its own, and none for what is in
/// it: its files count as changed, and its paths as moved (it may have a new name).
#[tokio::test]
async fn files_that_came_back_are_found_again() {
    let app = TestApp::new().await;
    let (marketing, _, drafts) = workspace(&app).await;
    let token = app.token();
    let plan = file_ids(&app, &token)
        .await
        .into_iter()
        .find(|(path, _)| path == "/Marketing/plan.md")
        .unwrap()
        .1;
    let send = async |method: Method, uri: String| {
        app.send(method, &uri, Some(&token), None, axum::body::Body::empty())
            .await
            .status
    };
    for node in [drafts, plan] {
        let gone = send(Method::DELETE, format!("/v1/nodes/{node}")).await;
        assert_eq!(gone, StatusCode::NO_CONTENT);
    }
    // The index is here now: it dropped the files of both.
    let since = last_seq(&app.journal().await);
    let search = async |since: i64| {
        let query = json!({ "under": marketing, "pattern": "launch", "ignoreCase": true, "candidates": [],
            "since": since });
        matches(&grep(&app, &token, query).await.json())
            .into_iter()
            .map(|(path, line, _)| (path, line))
            .collect::<Vec<_>>()
    };
    let folders_moved = async |since: i64| {
        let query = json!({ "pattern": "launch", "since": since });
        let plan = app.json(Method::POST, "/v1/grep/plan", &token, query).await;
        plan.json()["foldersMoved"].clone()
    };
    assert_eq!(search(since).await, []);
    assert_eq!(folders_moved(since).await, false);

    app.folder(&token, marketing, "Drafts").await;
    for node in [drafts, plan] {
        let back = send(Method::POST, format!("/v1/nodes/{node}/undelete")).await;
        assert_eq!(back, StatusCode::CREATED);
    }
    let found = [
        ("/Marketing/plan.md".to_string(), 2),
        ("/Marketing/Drafts 2/email.txt".to_string(), 1),
        ("/Marketing/Drafts 2/email.txt".to_string(), 2),
    ];
    assert_eq!(search(since).await, found);
    assert_eq!(folders_moved(since).await, true);
    // And by a full search.
    let full = json!({ "under": marketing, "pattern": "launch", "ignoreCase": true });
    let full = grep(&app, &token, full).await.json();
    assert_eq!(matches(&full).len(), 3);
    // An index that is past it has nothing to read again.
    let now = last_seq(&app.journal().await);
    assert_eq!(search(now).await, []);
    assert_eq!(folders_moved(now).await, false);
}

#[tokio::test]
async fn plans_say_what_a_match_must_contain() {
    let app = TestApp::new().await;
    let (marketing, _, _) = workspace(&app).await;
    let token = app.token();
    let plan = |body: Value| app.json(Method::POST, "/v1/grep/plan", &token, body);

    let two = plan(json!({ "pattern": "budget|forecast" })).await;
    assert_eq!(two.status, StatusCode::OK, "{}", two.text());
    assert_eq!(
        two.json(),
        json!({
            "query": { "or": [
                { "lit": ["b", "u", "d", "g", "e", "t"] },
                { "lit": ["f", "o", "r", "e", "c", "a", "s", "t"] }
            ] },
            "foldersMoved": false
        })
    );
    let folded = plan(json!({ "pattern": "kit", "ignoreCase": true }))
        .await
        .json();
    assert_eq!(
        folded["query"],
        json!({ "lit": ["Kk\u{212A}", "Ii", "Tt"] })
    );
    assert_eq!(
        plan(json!({ "pattern": ".*" })).await.json()["query"],
        json!({ "all": true })
    );

    // The same patterns are refused as by grep.
    for body in [
        json!({ "pattern": "" }),
        json!({ "pattern": "(unclosed" }),
        json!({ "pattern": r"(\w{100}){100}" }),
        json!({ "pattern": "a", "since": -1 }),
        json!({ "pattern": "a", "under": marketing }),
    ] {
        let refused = plan(body.clone()).await;
        assert_eq!(
            refused.status,
            StatusCode::BAD_REQUEST,
            "{body}: {}",
            refused.text()
        );
    }
    let list_only = app.token_for(marketing, &["list"]);
    let forbidden = app
        .json(
            Method::POST,
            "/v1/grep/plan",
            &list_only,
            json!({ "pattern": "a" }),
        )
        .await;
    assert_eq!(forbidden.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn candidate_limits() {
    let mut app = TestApp::new().await;
    let (marketing, _, _) = workspace(&app).await;
    let token = app.token();
    for body in [
        json!({ "pattern": "a", "since": 3 }),
        json!({ "pattern": "a", "candidates": [], "since": -1 }),
        json!({ "pattern": "a", "candidates": ["not-a-uuid"] }),
    ] {
        let refused = grep(&app, &token, body.clone()).await;
        assert_eq!(
            refused.status,
            StatusCode::BAD_REQUEST,
            "{body}: {}",
            refused.text()
        );
    }
    let limits = otterflo_storage::grep::Limits {
        max_candidates: 2,
        max_fresh: 1,
        ..Default::default()
    };
    app.state.grep_limits = limits;
    app.router = router(app.state.clone());
    let many: Vec<Uuid> = (0..3).map(|_| Uuid::new_v4()).collect();
    let refused = grep(&app, &token, json!({ "pattern": "a", "candidates": many })).await;
    assert_eq!(refused.status, StatusCode::BAD_REQUEST);

    // More files changed after `since` than it reads beside candidates: a full search instead.
    let behind = grep(
        &app,
        &token,
        json!({ "under": marketing, "pattern": "launch", "ignoreCase": true, "candidates": [], "since": 0 }),
    )
    .await
    .json();
    assert_eq!(behind["mode"], "scan");
    assert_eq!(matches(&behind).len(), 3);
}
