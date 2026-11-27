//! The tree's shape: how deep files and folders nest, folder cycles, and listings of part of the
//! tree (`GET /v1/tree?under=…`).

mod common;

use std::time::Duration;

use axum::http::{Method, StatusCode};
use common::*;
use otterflo_storage::names::MAX_DEPTH;
use serde_json::{Value, json};
use uuid::Uuid;

/// Fails the test if `future` doesn't finish within 10 seconds.
async fn within<F: Future>(what: &str, future: F) -> F::Output {
    tokio::time::timeout(Duration::from_secs(10), future)
        .await
        .unwrap_or_else(|_| panic!("{what} never finished"))
}

/// A chain of `levels` folders below `parent`, top first.
async fn chain(app: &TestApp, token: &str, parent: Uuid, levels: i32) -> Vec<Uuid> {
    let mut ids = Vec::new();
    let mut at = parent;
    for level in 1..=levels {
        at = id(&app.folder(token, at, &format!("f{level}")).await["id"]);
        ids.push(at);
    }
    ids
}

fn paths(listing: &Value) -> Vec<String> {
    listing["nodes"]
        .as_array()
        .unwrap_or_else(|| panic!("no nodes: {listing}"))
        .iter()
        .map(|node| node["path"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn nothing_nests_deeper_than_the_limit() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    // `folders[i]` is `i + 1` levels below the share root.
    let folders = chain(&app, &token, root, MAX_DEPTH).await;
    let deepest = folders[MAX_DEPTH as usize - 1];

    // Nothing goes inside the deepest folder: no folder, empty file, upload or commit.
    for kind in ["folder", "file"] {
        let refused = app
            .json(
                Method::POST,
                "/v1/nodes",
                &token,
                json!({ "parentId": deepest, "name": "x", "kind": kind }),
            )
            .await;
        assert_eq!(
            refused.status,
            StatusCode::BAD_REQUEST,
            "{}",
            refused.text()
        );
        assert_eq!(refused.error_code(), "invalid");
    }
    let upload = app.upload_raw(&token, deepest, "a.txt", None, b"a").await;
    assert_eq!(upload.status, StatusCode::BAD_REQUEST, "{}", upload.text());
    let commit = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "parentId": deepest, "name": "b.txt", "size": 0 }),
        )
        .await;
    assert_eq!(commit.status, StatusCode::BAD_REQUEST, "{}", commit.text());
    // One level up there is still room.
    app.upload(
        &token,
        folders[MAX_DEPTH as usize - 2],
        "ok.txt",
        None,
        b"ok",
    )
    .await;

    // A move can't push a file, or what is in a folder, past the limit.
    let file = id(&app.upload(&token, root, "plan.md", None, b"# Plan").await["node"]["id"]);
    let into_deepest = app.move_node(&token, file, deepest, None).await;
    assert_eq!(into_deepest.status, StatusCode::BAD_REQUEST);
    let a = id(&app.folder(&token, root, "a").await["id"]);
    let b = id(&app.folder(&token, a, "b").await["id"]);
    app.folder(&token, b, "c").await;
    // Into a folder 98 levels down, c would be 101 levels down.
    let too_deep = app.move_node(&token, a, folders[97], None).await;
    assert_eq!(
        too_deep.status,
        StatusCode::BAD_REQUEST,
        "{}",
        too_deep.text()
    );
    // 97 levels down, c ends up exactly at the limit; moving back up is fine too.
    let fits = app.move_node(&token, a, folders[96], None).await;
    assert_eq!(fits.status, StatusCode::OK, "{}", fits.text());
    let back = app.move_node(&token, a, root, None).await;
    assert_eq!(back.status, StatusCode::OK, "{}", back.text());
}

#[tokio::test]
async fn folders_never_move_into_themselves() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let folders = chain(&app, &token, root, 5).await;
    for target in [folders[0], folders[1], folders[4]] {
        let refused = app.move_node(&token, folders[0], target, None).await;
        assert_eq!(
            refused.status,
            StatusCode::BAD_REQUEST,
            "{}",
            refused.text()
        );
    }

    // A chain deeper than any walk used to go (written straight to the database, as a tree from
    // before the limit could be): moving its top into its bottom would close a cycle.
    let top = id(&app.folder(&token, root, "deep").await["id"]);
    let ids: Vec<Uuid> = (0..10_050).map(|_| Uuid::new_v4()).collect();
    let parents: Vec<Uuid> = std::iter::once(top)
        .chain(ids.iter().copied())
        .take(ids.len())
        .collect();
    let names: Vec<String> = (0..ids.len()).map(|i| format!("d{i}")).collect();
    sqlx::query(
        "INSERT INTO storage.nodes (id, workspace_id, root_id, parent_id, kind, name, name_key, \
             created_at, updated_at, updated_by, change_seq) \
         SELECT t.id, $1, $2, t.parent, 'folder', t.name, t.name, now(), now(), \
             '{\"userId\": \"u_1\", \"name\": \"Sage\"}'::jsonb, 1 \
         FROM unnest($3::uuid[], $4::uuid[], $5::text[]) AS t (id, parent, name)",
    )
    .bind(app.workspace_id)
    .bind(root)
    .bind(&ids)
    .bind(&parents)
    .bind(&names)
    .execute(&app.db.pool)
    .await
    .unwrap();
    let bottom = *ids.last().unwrap();
    let refused = within("the move", app.move_node(&token, top, bottom, None)).await;
    assert_eq!(
        refused.status,
        StatusCode::BAD_REQUEST,
        "{}",
        refused.text()
    );
    let parent: Option<Uuid> =
        sqlx::query_scalar("SELECT parent_id FROM storage.nodes WHERE id = $1")
            .bind(top)
            .fetch_one(&app.db.pool)
            .await
            .unwrap();
    assert_eq!(parent, Some(root));
}

#[tokio::test]
async fn a_damaged_tree_never_hangs() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let a = id(&app.folder(&token, root, "a").await["id"]);
    let b = id(&app.folder(&token, a, "b").await["id"]);
    app.upload(&token, b, "plan.md", None, b"# Plan").await;
    // A cycle (a in b, b in a), as only a damaged database could hold.
    sqlx::query("UPDATE storage.nodes SET parent_id = $2 WHERE id = $1")
        .bind(a)
        .bind(b)
        .execute(&app.db.pool)
        .await
        .unwrap();

    let tree = within("the tree", app.get("/v1/tree", &token)).await;
    assert_eq!(tree.status, StatusCode::OK);
    let since = within("the tree since", app.get("/v1/tree?since=0", &token)).await;
    assert_eq!(since.status, StatusCode::OK);
    let listing = within(
        "the listing",
        app.get(&format!("/v1/tree?under={a}"), &token),
    )
    .await;
    assert_eq!(listing.status, StatusCode::OK, "{}", listing.text());
    let node = within("the node", app.get(&format!("/v1/nodes/{b}"), &token)).await;
    assert_eq!(node.status, StatusCode::OK);
    let delete = within(
        "the delete",
        app.send(
            Method::DELETE,
            &format!("/v1/nodes/{a}"),
            Some(&token),
            None,
            "",
        ),
    )
    .await;
    assert_eq!(delete.status, StatusCode::NO_CONTENT, "{}", delete.text());
    let gone: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM storage.nodes WHERE id = ANY($1) AND deleted_at IS NOT NULL",
    )
    .bind(vec![a, b])
    .fetch_one(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(gone, 2);
}

#[tokio::test]
async fn moving_a_damaged_folder_to_another_root_ends() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let a = id(&app.folder(&token, marketing, "a").await["id"]);
    let b = id(&app.folder(&token, a, "b").await["id"]);
    sqlx::query("UPDATE storage.nodes SET parent_id = $2 WHERE id = $1")
        .bind(a)
        .bind(b)
        .execute(&app.db.pool)
        .await
        .unwrap();
    let ticket = app.ticket(a, marketing, finance, finance);
    let moved = within("the move", app.move_node(&token, a, finance, Some(&ticket))).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let roots: Vec<Uuid> =
        sqlx::query_scalar("SELECT root_id FROM storage.nodes WHERE id = ANY($1)")
            .bind(vec![a, b])
            .fetch_all(&app.db.pool)
            .await
            .unwrap();
    assert_eq!(roots, [finance, finance]);
}

#[tokio::test]
async fn listing_part_of_the_tree() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let docs = id(&app.folder(&token, marketing, "Docs").await["id"]);
    let old = id(&app.folder(&token, docs, "Old").await["id"]);
    let plan = id(&app.upload(&token, docs, "Plan.md", None, b"# Plan").await["node"]["id"]);
    app.upload(&token, old, "plan-2025.md", None, b"old").await;
    app.upload(&token, marketing, "notes.md", None, b"notes")
        .await;
    app.upload(&token, finance, "budget-plan.xlsx", None, b"budget")
        .await;
    let member = app.token_for(marketing, &["list", "read", "write"]);
    let list = |query: String, token: String| {
        let app = &app;
        async move { app.get(&format!("/v1/tree?{query}"), &token).await }
    };

    // Everything in a folder, shallowest first, with paths; not the folder itself.
    let all = list(format!("under={docs}"), member.clone()).await;
    assert_eq!(all.status, StatusCode::OK, "{}", all.text());
    let all = all.json();
    assert_eq!(
        paths(&all),
        [
            "/Marketing/Docs/Old",
            "/Marketing/Docs/Plan.md",
            "/Marketing/Docs/Old/plan-2025.md"
        ]
    );
    assert_eq!(all["truncated"], false);
    assert!(all["cursor"].as_str().unwrap().parse::<i64>().unwrap() > 0);
    assert_eq!(all["nodes"][1]["id"], plan.to_string());
    assert_eq!(all["nodes"][1]["kind"], "file");
    assert_eq!(all["nodes"][1]["size"], 6);
    assert!(all.get("full").is_none() && all.get("removed").is_none());

    // One level down.
    let children = list(format!("under={docs}&depth=1"), member.clone())
        .await
        .json();
    assert_eq!(
        paths(&children),
        ["/Marketing/Docs/Old", "/Marketing/Docs/Plan.md"]
    );
    // Names containing a text, compared the way names in a folder are.
    let plans = list(format!("under={marketing}&match=PLAN"), member.clone())
        .await
        .json();
    assert_eq!(
        paths(&plans),
        [
            "/Marketing/Docs/Plan.md",
            "/Marketing/Docs/Old/plan-2025.md"
        ]
    );
    // From the top of the workspace: the share roots are level 1, and only those the token can
    // list are there.
    let top = list("depth=1".into(), member.clone()).await.json();
    assert_eq!(paths(&top), ["/Marketing"]);
    let two = list("depth=2".into(), app.token()).await.json();
    assert_eq!(
        paths(&two),
        [
            "/Finance",
            "/Marketing",
            "/Finance/budget-plan.xlsx",
            "/Marketing/Docs",
            "/Marketing/notes.md"
        ]
    );
    let everywhere = list("match=plan".into(), app.token()).await.json();
    assert_eq!(
        paths(&everywhere),
        [
            "/Finance/budget-plan.xlsx",
            "/Marketing/Docs/Plan.md",
            "/Marketing/Docs/Old/plan-2025.md"
        ]
    );
    let in_view = list("match=plan".into(), member.clone()).await.json();
    assert_eq!(
        paths(&in_view),
        [
            "/Marketing/Docs/Plan.md",
            "/Marketing/Docs/Old/plan-2025.md"
        ]
    );

    // A limit, and whether more matched.
    let first = list(format!("under={docs}&limit=2"), member.clone())
        .await
        .json();
    assert_eq!(
        paths(&first),
        ["/Marketing/Docs/Old", "/Marketing/Docs/Plan.md"]
    );
    assert_eq!(first["truncated"], true);
    let exact = list(format!("under={docs}&limit=3"), member.clone())
        .await
        .json();
    assert_eq!(exact["truncated"], false);

    // A folder the token can't list doesn't exist for it; the rest is refused.
    let hidden = list(format!("under={finance}"), member.clone()).await;
    assert_eq!(hidden.status, StatusCode::NOT_FOUND);
    for query in [
        format!("under={plan}"),
        format!("under={docs}&since=0"),
        format!("under={docs}&depth=0"),
        format!("under={docs}&limit=0"),
        "match=%20".to_string(),
        "under=not-an-id".to_string(),
    ] {
        let refused = list(query.clone(), member.clone()).await;
        assert_eq!(refused.status, StatusCode::BAD_REQUEST, "{query}");
    }

    // Deleted nodes aren't listed.
    app.send(
        Method::DELETE,
        &format!("/v1/nodes/{old}"),
        Some(&token),
        None,
        "",
    )
    .await;
    let after = list(format!("under={docs}"), member).await.json();
    assert_eq!(paths(&after), ["/Marketing/Docs/Plan.md"]);
}

#[tokio::test]
async fn deleted_files_move_with_their_folder() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plans = id(&app.folder(&token, marketing, "Plans").await["id"]);
    let data = random_bytes(21, 100 * 1024);
    let file = id(&app.upload(&token, plans, "q3.bin", None, &data).await["node"]["id"]);
    let manifest = app
        .get(&format!("/v1/nodes/{file}/manifest"), &token)
        .await
        .json();
    assert_eq!(manifest["chunks"].as_array().unwrap().len(), 1);
    let chunk = manifest["chunks"][0]["hash"].as_str().unwrap().to_string();
    let refs = json!([{ "hash": chunk, "size": data.len() }]);

    // The file is deleted, then its folder moves to Finance: the deleted file goes with it.
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{file}"),
            Some(&token),
            None,
            "",
        )
        .await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT);
    let ticket = app.ticket(plans, marketing, finance, finance);
    let moved = app.move_node(&token, plans, finance, Some(&ticket)).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let root: Uuid = sqlx::query_scalar("SELECT root_id FROM storage.nodes WHERE id = $1")
        .bind(file)
        .fetch_one(&app.db.pool)
        .await
        .unwrap();
    assert_eq!(root, finance);

    // Marketing's members can no longer read it, or commit its content.
    let old_team = app.token_for(marketing, &["list", "read", "write"]);
    let read = app.get(&format!("/v1/chunks/{chunk}"), &old_team).await;
    assert_eq!(read.status, StatusCode::NOT_FOUND);
    let copied = app
        .json(
            Method::POST,
            "/v1/commit",
            &old_team,
            json!({ "parentId": marketing, "name": "q3.bin", "size": data.len(), "chunks": refs }),
        )
        .await;
    assert_eq!(
        copied.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        copied.text()
    );

    // Finance's members can read it, and bring it back from its chunks.
    let new_team = app.token_for(finance, &["list", "read", "write"]);
    let read = app.get(&format!("/v1/chunks/{chunk}"), &new_team).await;
    assert_eq!(read.status, StatusCode::OK);
    assert!(read.body == data);
    let restored = app
        .json(
            Method::POST,
            "/v1/commit",
            &new_team,
            json!({ "parentId": plans, "name": "q3.bin", "size": data.len(), "chunks": refs }),
        )
        .await;
    assert_eq!(restored.status, StatusCode::CREATED, "{}", restored.text());
    let node = id(&restored.json()["node"]["id"]);
    let content = app
        .get(&format!("/v1/nodes/{node}/content"), &new_team)
        .await;
    assert!(content.body == data);
}
