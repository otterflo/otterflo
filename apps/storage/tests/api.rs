//! The storage API against a real Postgres (contracts/storage-api.yaml).

mod common;

use axum::http::{Method, Request, StatusCode};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use common::*;
use object_store::ObjectStoreExt;
use otterflo_chunk::{Hash, INLINE_MAX, Layout, ReadChunker, scan};
use serde_json::{Value, json};
use uuid::Uuid;

#[tokio::test]
async fn internal_workspaces_and_roots() {
    let app = TestApp::new().await;
    let ws = app.workspace_id;

    let again = app
        .internal(
            Method::POST,
            "/internal/v1/workspaces",
            json!({ "workspaceId": ws, "name": "Acme" }),
        )
        .await;
    assert_eq!(again.status, StatusCode::OK);

    let wrong = app
        .send(
            Method::GET,
            &format!("/internal/v1/workspaces/{ws}/roots"),
            Some("nope"),
            None,
            "",
        )
        .await;
    assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);
    assert_eq!(wrong.error_code(), "unauthorized");

    let root_id = Uuid::new_v4();
    let roots = format!("/internal/v1/workspaces/{ws}/roots");
    let created = app
        .internal(
            Method::POST,
            &roots,
            json!({ "rootId": root_id, "name": "Marketing" }),
        )
        .await;
    assert_eq!(created.status, StatusCode::CREATED, "{}", created.text());
    let node = created.json();
    assert_eq!(id(&node["id"]), root_id);
    assert_eq!(id(&node["rootId"]), root_id);
    assert_eq!(node["parentId"], Value::Null);
    assert_eq!(node["path"], "/Marketing");
    assert_eq!(node["kind"], "folder");
    assert_eq!(node["updatedBy"]["userId"], "system");

    // Idempotent with the same rootId; a clashing name is refused.
    let repeat = app
        .internal(
            Method::POST,
            &roots,
            json!({ "rootId": root_id, "name": "Marketing" }),
        )
        .await;
    assert_eq!(repeat.status, StatusCode::OK);
    assert_eq!(id(&repeat.json()["id"]), root_id);
    let clash = app
        .internal(Method::POST, &roots, json!({ "name": "MARKETING" }))
        .await;
    assert_eq!(clash.status, StatusCode::CONFLICT);
    assert_eq!(clash.error_code(), "name_taken");

    let general = app.root("General").await;
    let listed = app.internal(Method::GET, &roots, Value::Null).await.json();
    let names: Vec<&str> = listed["roots"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["General", "Marketing"]);

    let renamed = app
        .internal(
            Method::PATCH,
            &format!("{roots}/{root_id}"),
            json!({ "name": "Brand" }),
        )
        .await;
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());
    assert_eq!(renamed.json()["path"], "/Brand");

    let usage_uri = format!("/internal/v1/workspaces/{ws}/usage");
    let token = app.token();
    app.upload(&token, general, "a.txt", Some("text/plain"), b"hello")
        .await;
    app.upload(&token, general, "b.bin", None, &random_bytes(1, 100_000))
        .await;
    let usage = app
        .internal(Method::GET, &usage_uri, Value::Null)
        .await
        .json();
    assert_eq!(
        usage,
        json!({ "bytes": 100_005, "files": 2, "uploadingBytes": 0 })
    );

    let archived = app
        .internal(Method::DELETE, &format!("{roots}/{general}"), Value::Null)
        .await;
    assert_eq!(archived.status, StatusCode::NO_CONTENT);
    let twice = app
        .internal(Method::DELETE, &format!("{roots}/{general}"), Value::Null)
        .await;
    assert_eq!(twice.status, StatusCode::NO_CONTENT);
    let usage = app
        .internal(Method::GET, &usage_uri, Value::Null)
        .await
        .json();
    assert_eq!(
        usage,
        json!({ "bytes": 0, "files": 0, "uploadingBytes": 0 })
    );
    let listed = app.internal(Method::GET, &roots, Value::Null).await.json();
    assert_eq!(listed["roots"].as_array().unwrap().len(), 1);

    // Re-creating an archived root id conflicts; unknown workspaces are 404.
    let archived_again = app
        .internal(
            Method::POST,
            &roots,
            json!({ "rootId": general, "name": "General" }),
        )
        .await;
    assert_eq!(archived_again.status, StatusCode::CONFLICT);
    let unknown = app
        .internal(
            Method::GET,
            &format!("/internal/v1/workspaces/{}/roots", Uuid::new_v4()),
            Value::Null,
        )
        .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn tokens_and_permissions() {
    let app = TestApp::new().await;
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let full = app.token();
    let plan = app
        .upload(&full, marketing, "plan.md", None, b"# Plan")
        .await;
    let plan_id = id(&plan["node"]["id"]);
    let budget = app.upload(&full, finance, "budget.csv", None, b"a,b").await;
    let budget_id = id(&budget["node"]["id"]);

    let none = app.send(Method::GET, "/v1/tree", None, None, "").await;
    assert_eq!(none.status, StatusCode::UNAUTHORIZED);
    let garbage = app.get("/v1/tree", "not-a-jwt").await;
    assert_eq!(garbage.status, StatusCode::UNAUTHORIZED);

    // Signed by a key the service doesn't know.
    let stranger = otterflo_storage::dev::DevSigner::generate()
        .unwrap()
        .mint(&app.spec())
        .unwrap();
    assert_eq!(
        app.get("/v1/tree", &stranger).await.status,
        StatusCode::UNAUTHORIZED
    );

    let mut spec = app.spec();
    spec.issued_at = Some(jsonwebtoken::get_current_timestamp() - 3600);
    let expired = app.signer.mint(&spec).unwrap();
    let response = app.get("/v1/tree", &expired).await;
    assert_eq!(response.status, StatusCode::UNAUTHORIZED);
    assert!(response.text().contains("expired"));

    let mut spec = app.spec();
    spec.workspace_id = Uuid::new_v4();
    let elsewhere = app.signer.mint(&spec).unwrap();
    assert_eq!(
        app.get("/v1/tree", &elsewhere).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get(&format!("/v1/nodes/{plan_id}"), &elsewhere)
            .await
            .status,
        StatusCode::NOT_FOUND
    );

    // Listing only: metadata yes, content no; other roots are invisible.
    let lister = app.token_for(marketing, &["list"]);
    let tree = app.get("/v1/tree", &lister).await.json();
    let paths: Vec<&str> = tree["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["/Marketing", "/Marketing/plan.md"]);
    assert_eq!(
        app.get(&format!("/v1/nodes/{plan_id}"), &lister)
            .await
            .status,
        StatusCode::OK
    );
    let content = app
        .get(&format!("/v1/nodes/{plan_id}/content"), &lister)
        .await;
    assert_eq!(content.status, StatusCode::FORBIDDEN);
    assert_eq!(content.error_code(), "forbidden");
    assert_eq!(
        app.get(&format!("/v1/nodes/{budget_id}"), &lister)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let resolve = app
        .get("/v1/resolve?path=/Finance/budget.csv", &lister)
        .await;
    assert_eq!(resolve.status, StatusCode::NOT_FOUND);

    // Reading without writing.
    let reader = app.token_for(marketing, &["list", "read"]);
    assert_eq!(
        app.get(&format!("/v1/nodes/{plan_id}/content"), &reader)
            .await
            .body,
        "# Plan"
    );
    let write = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan_id}/content?baseVersion=1"),
            Some(&reader),
            None,
            "x",
        )
        .await;
    assert_eq!(write.status, StatusCode::FORBIDDEN);
    let mkdir = app
        .json(
            Method::POST,
            "/v1/nodes",
            &reader,
            json!({ "parentId": marketing, "name": "x", "kind": "folder" }),
        )
        .await;
    assert_eq!(mkdir.status, StatusCode::FORBIDDEN);
    let uploads = app
        .json(
            Method::POST,
            "/v1/uploads",
            &reader,
            json!({ "chunks": [] }),
        )
        .await;
    assert_eq!(uploads.status, StatusCode::FORBIDDEN);

    // Agents are recorded with the person they act for.
    let agent = app.agent_token();
    let saved = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan_id}/content?baseVersion=1"),
            Some(&agent),
            None,
            "# Plan v2",
        )
        .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    let by = &saved.json()["version"]["createdBy"];
    assert_eq!(by["userId"], "u_dev");
    assert_eq!(
        by["agent"],
        json!({ "id": "claude-code", "name": "Claude Code" })
    );
}

#[tokio::test]
async fn folders_files_and_names() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let folder = app.folder(&token, root, "Q3 plans").await;
    assert_eq!(folder["path"], "/Marketing/Q3 plans");
    assert_eq!(folder["version"], Value::Null);
    assert_eq!(folder["size"], Value::Null);
    let folder_id = id(&folder["id"]);

    let empty = app
        .json(
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": folder_id, "name": "notes.md", "kind": "file" }),
        )
        .await;
    assert_eq!(empty.status, StatusCode::CREATED, "{}", empty.text());
    let empty = empty.json();
    assert_eq!(empty["version"], 1);
    assert_eq!(empty["size"], 0);
    assert_eq!(empty["mediaType"], "text/markdown");
    assert_eq!(empty["contentHash"], Hash::of(b"").to_hex());
    assert_eq!(empty["path"], "/Marketing/Q3 plans/notes.md");
    let versions = app
        .get(
            &format!("/v1/nodes/{}/versions", empty["id"].as_str().unwrap()),
            &token,
        )
        .await
        .json();
    assert_eq!(versions["versions"].as_array().unwrap().len(), 1);

    // Names are unique per folder, ignoring case and Unicode normalization.
    for clash in ["NOTES.md", "Notes.MD"] {
        let response = app
            .json(
                Method::POST,
                "/v1/nodes",
                &token,
                json!({ "parentId": folder_id, "name": clash, "kind": "folder" }),
            )
            .await;
        assert_eq!(response.status, StatusCode::CONFLICT, "{clash}");
        assert_eq!(response.error_code(), "name_taken");
    }
    app.folder(&token, folder_id, "Caf\u{e9}").await;
    let decomposed = app
        .json(
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": folder_id, "name": "Cafe\u{301}", "kind": "folder" }),
        )
        .await;
    assert_eq!(decomposed.status, StatusCode::CONFLICT);
    let taken = app
        .upload_raw(&token, folder_id, "notes.MD", None, b"x")
        .await;
    assert_eq!(taken.status, StatusCode::CONFLICT);
    // The same name in another folder is fine.
    app.folder(&token, root, "notes.md").await;

    for bad in ["", ".", "..", "a/b", "nul\u{0}", &"x".repeat(256)] {
        let response = app
            .json(
                Method::POST,
                "/v1/nodes",
                &token,
                json!({ "parentId": folder_id, "name": bad, "kind": "folder" }),
            )
            .await;
        assert_eq!(response.status, StatusCode::BAD_REQUEST, "{bad:?}");
        assert_eq!(response.error_code(), "invalid");
    }
    let into_file = app
        .json(
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": empty["id"], "name": "x", "kind": "folder" }),
        )
        .await;
    assert_eq!(into_file.status, StatusCode::BAD_REQUEST);
    let missing_parent = app
        .json(
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": Uuid::new_v4(), "name": "x", "kind": "folder" }),
        )
        .await;
    assert_eq!(missing_parent.status, StatusCode::NOT_FOUND);
    let bad_kind = app
        .json(
            Method::POST,
            "/v1/nodes",
            &token,
            json!({ "parentId": folder_id, "name": "x", "kind": "link" }),
        )
        .await;
    assert_eq!(bad_kind.status, StatusCode::BAD_REQUEST);
    assert_eq!(bad_kind.error_code(), "invalid");

    let resolved = app
        .get("/v1/resolve?path=/marketing/q3%20PLANS/NOTES.md", &token)
        .await;
    assert_eq!(resolved.status, StatusCode::OK, "{}", resolved.text());
    assert_eq!(resolved.json()["path"], "/Marketing/Q3 plans/notes.md");
    assert_eq!(
        app.get("/v1/resolve?path=/Marketing/nope", &token)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get("/v1/resolve?path=Marketing", &token).await.status,
        StatusCode::BAD_REQUEST
    );

    let bad_id = app.get("/v1/nodes/not-a-uuid", &token).await;
    assert_eq!(bad_id.status, StatusCode::BAD_REQUEST);
    assert_eq!(bad_id.error_code(), "invalid");
    let unknown_route = app.get("/v1/nope", &token).await;
    assert_eq!(unknown_route.status, StatusCode::NOT_FOUND);
    assert_eq!(unknown_route.error_code(), "not_found");
}

#[tokio::test]
async fn upload_and_read_back() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;

    let small = b"# Plan\n\nShip it.\n".to_vec();
    let created = app.upload(&token, root, "plan.md", None, &small).await;
    assert_eq!(created["node"]["mediaType"], "text/markdown");
    assert_eq!(created["node"]["size"], small.len());
    assert_eq!(created["version"]["version"], 1);
    assert_eq!(created["version"]["contentHash"], Hash::of(&small).to_hex());
    let small_id = id(&created["node"]["id"]);

    let large = random_bytes(7, 3 * 1024 * 1024 + 12_345);
    let created = app
        .upload(
            &token,
            root,
            "deck.bin",
            Some("application/vnd.otterflo.test"),
            &large,
        )
        .await;
    assert_eq!(
        created["node"]["mediaType"],
        "application/vnd.otterflo.test"
    );
    assert_eq!(created["node"]["contentHash"], Hash::of(&large).to_hex());
    let large_id = id(&created["node"]["id"]);

    // Exactly the bytes, with the contract's headers.
    let read = app
        .get(&format!("/v1/nodes/{small_id}/content"), &token)
        .await;
    assert_eq!(read.status, StatusCode::OK);
    assert_eq!(read.body, small);
    assert_eq!(read.header("content-type"), "text/markdown");
    assert_eq!(read.header("etag"), format!("\"{}\"", Hash::of(&small)));
    assert_eq!(read.header("x-otterflo-version"), "1");
    let read = app
        .get(&format!("/v1/nodes/{large_id}/content"), &token)
        .await;
    assert_eq!(read.status, StatusCode::OK);
    assert_eq!(read.body.len(), large.len());
    assert!(read.body == large, "large content differs");
    assert_eq!(read.header("content-length"), large.len().to_string());

    // Single ranges, across chunk boundaries too.
    let expected_chunks = scan(&large[..]).unwrap();
    let Layout::Chunks(chunks) = &expected_chunks.layout else {
        panic!("expected chunks")
    };
    assert!(chunks.len() >= 2, "test data should span several chunks");
    let boundary = chunks[0].size as usize;
    for (header, from, to) in [
        (
            format!("bytes={}-{}", boundary - 10, boundary + 9),
            boundary - 10,
            boundary + 10,
        ),
        ("bytes=0-0".to_string(), 0, 1),
        ("bytes=-100".to_string(), large.len() - 100, large.len()),
        (
            format!("bytes={}-", large.len() - 5),
            large.len() - 5,
            large.len(),
        ),
    ] {
        let response = app
            .request(
                Request::get(format!("/v1/nodes/{large_id}/content"))
                    .header("authorization", format!("Bearer {token}"))
                    .header("range", &header)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(response.status, StatusCode::PARTIAL_CONTENT, "{header}");
        assert!(response.body == large[from..to], "{header}");
        assert_eq!(
            response.header("content-range"),
            format!("bytes {from}-{}/{}", to - 1, large.len())
        );
    }
    let range = |value: &str| {
        Request::get(format!("/v1/nodes/{small_id}/content"))
            .header("authorization", format!("Bearer {token}"))
            .header("range", value)
            .body(axum::body::Body::empty())
            .unwrap()
    };
    let part = app.request(range("bytes=2-5")).await;
    assert_eq!(part.status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.body, small[2..6]);
    let beyond = app.request(range("bytes=1000-")).await;
    assert_eq!(beyond.status, StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(
        beyond.header("content-range"),
        format!("bytes */{}", small.len())
    );

    let cached = app
        .request(
            Request::get(format!("/v1/nodes/{small_id}/content"))
                .header("authorization", format!("Bearer {token}"))
                .header("if-none-match", format!("\"{}\"", Hash::of(&small)))
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await;
    assert_eq!(cached.status, StatusCode::NOT_MODIFIED);
    assert!(cached.body.is_empty());

    // Manifests: inline for small content, chunks with offsets for large.
    let manifest = app
        .get(&format!("/v1/nodes/{small_id}/manifest"), &token)
        .await
        .json();
    assert_eq!(manifest["inline"], STANDARD.encode(&small));
    assert_eq!(manifest["chunks"], json!([]));
    assert_eq!(manifest["size"], small.len());
    let manifest = app
        .get(&format!("/v1/nodes/{large_id}/manifest"), &token)
        .await
        .json();
    assert_eq!(manifest["inline"], Value::Null);
    let listed = manifest["chunks"].as_array().unwrap();
    assert_eq!(listed.len(), chunks.len());
    let mut offset = 0;
    for (entry, chunk) in listed.iter().zip(chunks) {
        assert_eq!(entry["hash"], chunk.hash.to_hex());
        assert_eq!(entry["size"], chunk.size);
        assert_eq!(entry["offset"], offset);
        offset += chunk.size;
        // Stored per workspace at ws/<workspaceId>/chunks/<hash[0..2]>/<hash>.
        let hex = chunk.hash.to_hex();
        let key = format!("ws/{}/chunks/{}/{hex}", app.workspace_id, &hex[..2]);
        let object = app
            .objects
            .get(&key.into())
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();
        assert_eq!(object.len() as u64, chunk.size);
    }

    // A file of exactly the inline threshold is inline; one byte more is chunked.
    let at_limit = random_bytes(8, INLINE_MAX);
    let node = app.upload(&token, root, "limit.bin", None, &at_limit).await;
    let manifest = app
        .get(
            &format!(
                "/v1/nodes/{}/manifest",
                node["node"]["id"].as_str().unwrap()
            ),
            &token,
        )
        .await;
    assert!(manifest.json()["inline"].is_string());
    let over = random_bytes(9, INLINE_MAX + 1);
    let node = app.upload(&token, root, "over.bin", None, &over).await;
    let manifest = app
        .get(
            &format!(
                "/v1/nodes/{}/manifest",
                node["node"]["id"].as_str().unwrap()
            ),
            &token,
        )
        .await;
    assert_eq!(manifest.json()["chunks"].as_array().unwrap().len(), 1);
    let read = app
        .get(
            &format!("/v1/nodes/{}/content", node["node"]["id"].as_str().unwrap()),
            &token,
        )
        .await;
    assert!(read.body == over);

    // Empty uploads make an empty version 1.
    let empty = app.upload(&token, root, "empty.txt", None, b"").await;
    assert_eq!(empty["version"]["size"], 0);
    let read = app
        .get(
            &format!(
                "/v1/nodes/{}/content",
                empty["node"]["id"].as_str().unwrap()
            ),
            &token,
        )
        .await;
    assert_eq!(read.status, StatusCode::OK);
    assert!(read.body.is_empty());

    let folder = app.get(&format!("/v1/nodes/{root}/content"), &token).await;
    assert_eq!(folder.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn saving_conflicts_versions_and_rewind() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let created = app.upload(&token, root, "plan.md", None, b"one").await;
    let node = id(&created["node"]["id"]);
    let content = format!("/v1/nodes/{node}/content");

    let put = |base: i64, body: &'static [u8]| {
        let token = token.clone();
        let uri = format!("{content}?baseVersion={base}");
        let app = &app;
        async move {
            app.send(Method::PUT, &uri, Some(&token), Some("text/markdown"), body)
                .await
        }
    };

    let saved = put(1, b"two").await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    assert_eq!(saved.json()["version"]["version"], 2);
    assert_eq!(saved.json()["node"]["version"], 2);

    // A stale baseVersion: 409 with the current version, and nothing saved.
    let stale = put(1, b"three").await;
    assert_eq!(stale.status, StatusCode::CONFLICT);
    let body = stale.json();
    assert_eq!(body["error"]["code"], "conflict");
    assert_eq!(body["current"]["version"], 2);
    assert_eq!(body["current"]["contentHash"], Hash::of(b"two").to_hex());
    assert_eq!(app.get(&content, &token).await.body, "two");

    // Saving the same bytes again adds no version.
    let same = put(2, b"two").await;
    assert_eq!(same.status, StatusCode::OK);
    assert_eq!(same.json()["version"]["version"], 2);

    let large = random_bytes(3, 2 * 1024 * 1024);
    let uri = format!("{content}?baseVersion=2");
    let saved = app
        .send(Method::PUT, &uri, Some(&token), None, large.clone())
        .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    assert_eq!(saved.json()["version"]["version"], 3);
    // No Content-Type: the media type is guessed from the name.
    assert_eq!(saved.json()["version"]["mediaType"], "text/markdown");

    let versions = app
        .get(&format!("/v1/nodes/{node}/versions"), &token)
        .await
        .json();
    let numbers: Vec<i64> = versions["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["version"].as_i64().unwrap())
        .collect();
    assert_eq!(numbers, [3, 2, 1]);
    assert_eq!(versions["versions"][2]["size"], 3);
    assert_eq!(versions["versions"][0]["restoredFrom"], Value::Null);

    // Rewind adds a version with the old content.
    let restored = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{node}/restore"),
            &token,
            json!({ "version": 1 }),
        )
        .await;
    assert_eq!(restored.status, StatusCode::OK, "{}", restored.text());
    let restored = restored.json();
    assert_eq!(restored["version"]["version"], 4);
    assert_eq!(restored["version"]["restoredFrom"], 1);
    assert_eq!(restored["node"]["contentHash"], Hash::of(b"one").to_hex());
    assert_eq!(app.get(&content, &token).await.body, "one");
    // Old versions stay readable; chunked ones too.
    assert_eq!(
        app.get(&format!("{content}?version=2"), &token).await.body,
        "two"
    );
    let old = app.get(&format!("{content}?version=3"), &token).await;
    assert!(old.body == large);
    assert_eq!(old.header("x-otterflo-version"), "3");
    assert!(old.header("cache-control").contains("immutable"));
    // Rewinding to a chunked version reuses its chunks.
    let back = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{node}/restore"),
            &token,
            json!({ "version": 3 }),
        )
        .await;
    assert_eq!(back.json()["version"]["version"], 5);
    assert!(app.get(&content, &token).await.body == large);

    let missing = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{node}/restore"),
            &token,
            json!({ "version": 99 }),
        )
        .await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert_eq!(
        app.get(&format!("{content}?version=99"), &token)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get(&format!("{content}?version=0"), &token)
            .await
            .status,
        StatusCode::BAD_REQUEST
    );
    let no_base = app
        .send(Method::PUT, &content, Some(&token), None, "x")
        .await;
    assert_eq!(no_base.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_rewind_with_a_base_version_never_covers_a_newer_save() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let made = app.upload(&token, root, "plan.md", None, b"one").await;
    let node = id(&made["node"]["id"]);
    let content = format!("/v1/nodes/{node}/content");
    let save = |base: Value, body: &'static str| {
        let uri = format!("{content}?baseVersion={base}");
        let (app, token) = (&app, &token);
        async move {
            app.send(Method::PUT, &uri, Some(token), Some("text/markdown"), body)
                .await
        }
    };
    let rewind = |body: Value| {
        let uri = format!("/v1/nodes/{node}/restore");
        let (app, token) = (&app, &token);
        async move { app.json(Method::POST, &uri, token, body).await }
    };
    assert_eq!(save(json!(1), "two").await.status, StatusCode::OK);
    assert_eq!(save(json!(2), "three").await.status, StatusCode::OK);

    // Nothing came after the version it was read at: the old content is put back.
    let back = rewind(json!({ "version": 1, "baseVersion": 3 })).await;
    assert_eq!(back.status, StatusCode::OK, "{}", back.text());
    assert_eq!(back.json()["version"]["version"], 4);
    assert_eq!(back.json()["version"]["restoredFrom"], 1);
    assert_eq!(app.get(&content, &token).await.body, "one");

    // The newest version is another one, older or newer than the base: refused with the very
    // answer a save on that base gets, and nothing is written.
    let before = app.journal().await;
    for base in [1, 3, 5, i32::MAX] {
        let refused = rewind(json!({ "version": 2, "baseVersion": base })).await;
        assert_eq!(refused.status, StatusCode::CONFLICT, "{}", refused.text());
        assert_eq!(refused.error_code(), "conflict");
        assert_eq!(refused.json()["current"]["version"], 4);
        assert_eq!(refused.json(), save(json!(base), "mine").await.json());
    }
    // It says so before it says that the version asked for isn't there.
    let both = rewind(json!({ "version": 99, "baseVersion": 1 })).await;
    assert_eq!(both.error_code(), "conflict", "{}", both.text());
    let unknown = rewind(json!({ "version": 99, "baseVersion": 4 })).await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);

    // What no version can be is refused as it is on a save.
    for base in [0, -1, i32::MIN] {
        let refused = rewind(json!({ "version": 1, "baseVersion": base })).await;
        assert_eq!(refused.status, StatusCode::BAD_REQUEST);
        assert_eq!(refused.json(), save(json!(base), "mine").await.json());
    }
    for base in [
        json!("4"),
        json!("latest"),
        json!(4.5),
        json!(true),
        json!([4]),
        json!(2_147_483_648_i64),
    ] {
        let refused = rewind(json!({ "version": 1, "baseVersion": base })).await;
        assert_eq!(refused.status, StatusCode::BAD_REQUEST, "{base}");
        assert_eq!(refused.error_code(), "invalid", "{base}");
    }
    assert_eq!(
        app.journal().await,
        before,
        "a refused rewind writes nothing"
    );
    assert_eq!(app.get(&content, &token).await.body, "one");

    // Without a base, or with null for one, nothing is checked, as ever.
    for body in [
        json!({ "version": 2 }),
        json!({ "version": 3, "baseVersion": null }),
    ] {
        let back = rewind(body.clone()).await;
        assert_eq!(back.status, StatusCode::OK, "{body}: {}", back.text());
    }
    assert_eq!(app.get(&content, &token).await.body, "three");

    // Rewinds and saves in the same moment, all on one base: one of them goes through.
    let base = json!({ "version": 1, "baseVersion": 6 });
    let (a, b, c, d) = tokio::join!(
        rewind(base.clone()),
        rewind(base.clone()),
        save(json!(6), "a save"),
        rewind(base),
    );
    let answers = [a.status, b.status, c.status, d.status];
    assert_eq!(
        answers.iter().filter(|s| **s == StatusCode::OK).count(),
        1,
        "{answers:?}"
    );
    assert_eq!(
        answers
            .iter()
            .filter(|s| **s == StatusCode::CONFLICT)
            .count(),
        3,
        "{answers:?}"
    );
    let now = app.get(&content, &token).await;
    assert_eq!(now.header("x-otterflo-version"), "7");
}

#[tokio::test]
async fn rename_move_and_delete() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plans = id(&app.folder(&token, marketing, "Plans").await["id"]);
    let q3 = id(&app.folder(&token, plans, "Q3").await["id"]);
    let file = app.upload(&token, q3, "plan.md", None, b"x").await;
    let file_id = id(&file["node"]["id"]);
    let node_uri = format!("/v1/nodes/{file_id}");

    // Renaming a folder changes the paths below it.
    let renamed = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{plans}"),
            &token,
            json!({ "name": "Roadmap" }),
        )
        .await;
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());
    assert_eq!(renamed.json()["path"], "/Marketing/Roadmap");
    assert_eq!(
        app.get(&node_uri, &token).await.json()["path"],
        "/Marketing/Roadmap/Q3/plan.md"
    );
    // Changing only the case is a rename too.
    let case = app
        .json(
            Method::PATCH,
            &node_uri,
            &token,
            json!({ "name": "Plan.md" }),
        )
        .await;
    assert_eq!(case.json()["name"], "Plan.md");

    let moved = app
        .json(
            Method::PATCH,
            &node_uri,
            &token,
            json!({ "parentId": plans }),
        )
        .await;
    assert_eq!(moved.status, StatusCode::OK);
    assert_eq!(moved.json()["path"], "/Marketing/Roadmap/Plan.md");
    assert_eq!(id(&moved.json()["parentId"]), plans);

    let cross = app
        .json(
            Method::PATCH,
            &node_uri,
            &token,
            json!({ "parentId": finance }),
        )
        .await;
    assert_eq!(cross.status, StatusCode::FORBIDDEN);
    assert_eq!(cross.error_code(), "cross_root_move");
    let into_self = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{plans}"),
            &token,
            json!({ "parentId": q3 }),
        )
        .await;
    assert_eq!(into_self.status, StatusCode::BAD_REQUEST);
    let into_file = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{q3}"),
            &token,
            json!({ "parentId": file_id }),
        )
        .await;
    assert_eq!(into_file.status, StatusCode::BAD_REQUEST);
    let root = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{marketing}"),
            &token,
            json!({ "name": "Brand" }),
        )
        .await;
    assert_eq!(root.status, StatusCode::FORBIDDEN);
    let nothing = app.json(Method::PATCH, &node_uri, &token, json!({})).await;
    assert_eq!(nothing.status, StatusCode::BAD_REQUEST);
    app.upload(&token, plans, "other.md", None, b"y").await;
    let clash = app
        .json(
            Method::PATCH,
            &node_uri,
            &token,
            json!({ "name": "OTHER.md" }),
        )
        .await;
    assert_eq!(clash.status, StatusCode::CONFLICT);
    assert_eq!(clash.error_code(), "name_taken");

    // Deleting a folder removes everything in it.
    let gone = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{plans}"),
            Some(&token),
            None,
            "",
        )
        .await;
    assert_eq!(gone.status, StatusCode::NO_CONTENT);
    assert_eq!(
        app.get(&node_uri, &token).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get(&format!("/v1/nodes/{q3}"), &token).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get(&format!("{node_uri}/content"), &token).await.status,
        StatusCode::NOT_FOUND
    );
    let again = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{plans}"),
            Some(&token),
            None,
            "",
        )
        .await;
    assert_eq!(again.status, StatusCode::NOT_FOUND);
    let root = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{marketing}"),
            Some(&token),
            None,
            "",
        )
        .await;
    assert_eq!(root.status, StatusCode::FORBIDDEN);
    // The name is free again.
    app.folder(&token, marketing, "Roadmap").await;
}

#[tokio::test]
async fn cross_root_moves_need_a_ticket() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plans = id(&app.folder(&token, marketing, "Plans").await["id"]);
    let q3 = id(&app.folder(&token, plans, "Q3").await["id"]);
    let plan = id(&app.upload(&token, q3, "plan.md", None, b"# Plan").await["node"]["id"]);
    let deck = app
        .upload(&token, plans, "deck.bin", None, &random_bytes(5, 100_000))
        .await;
    let deck = id(&deck["node"]["id"]);
    let reports = id(&app.folder(&token, finance, "Reports").await["id"]);
    let ticket = app.ticket(plans, marketing, reports, finance);

    let no_ticket = app.move_node(&token, plans, reports, None).await;
    assert_eq!(no_ticket.status, StatusCode::FORBIDDEN);
    assert_eq!(no_ticket.error_code(), "cross_root_move");

    // Tickets that are not valid, or not for this move.
    let claims = app.ticket_claims(plans, marketing, reports, finance);
    let changed = |claim: &str, value: Value| {
        let mut claims = claims.clone();
        claims[claim] = value;
        app.signer.sign(&claims).unwrap()
    };
    let mut incomplete = claims.clone();
    incomplete.as_object_mut().unwrap().remove("toRoot");
    let now = jsonwebtoken::get_current_timestamp();
    let refused = [
        ("malformed", "not-a-ticket".to_string()),
        ("empty", String::new()),
        ("expired", changed("exp", json!(now - 3600))),
        (
            "unknown key",
            otterflo_storage::dev::DevSigner::generate()
                .unwrap()
                .sign(&claims)
                .unwrap(),
        ),
        ("wrong issuer", changed("iss", json!("someone-else"))),
        ("an access token", token.clone()),
        ("no toRoot", app.signer.sign(&incomplete).unwrap()),
        ("another workspace", changed("ws", json!(Uuid::new_v4()))),
        ("another person", changed("sub", json!("u_other"))),
        ("another node", app.ticket(q3, marketing, reports, finance)),
        (
            "another folder",
            app.ticket(plans, marketing, finance, finance),
        ),
        (
            "another source root",
            app.ticket(plans, finance, reports, finance),
        ),
        (
            "another target root",
            app.ticket(plans, marketing, reports, marketing),
        ),
    ];
    for (what, bad) in &refused {
        let response = app.move_node(&token, plans, reports, Some(bad)).await;
        assert_eq!(
            response.status,
            StatusCode::FORBIDDEN,
            "{what}: {}",
            response.text()
        );
        assert_eq!(response.error_code(), "invalid_move_ticket", "{what}");
        if *what == "expired" {
            assert!(response.text().contains("expired"), "{}", response.text());
        }
    }

    // A ticket is not an access token.
    let as_token = app.get("/v1/tree", &ticket).await;
    assert_eq!(as_token.status, StatusCode::UNAUTHORIZED);
    assert_eq!(as_token.error_code(), "unauthorized");

    // The token must write both roots, ticket or not.
    let mut spec = app.spec();
    spec.roots = [
        (marketing.to_string(), otterflo_storage::dev::all_actions()),
        (finance.to_string(), vec!["list".into(), "read".into()]),
    ]
    .into();
    let read_only_target = app.signer.mint(&spec).unwrap();
    for given in [Some(ticket.as_str()), None] {
        let response = app
            .move_node(&read_only_target, plans, reports, given)
            .await;
        assert_eq!(response.status, StatusCode::FORBIDDEN);
        assert_eq!(response.error_code(), "forbidden");
    }
    // A target root the token can't see doesn't exist for it.
    let marketing_only = app.token_for(marketing, &["list", "read", "write"]);
    let unseen = app
        .move_node(&marketing_only, plans, reports, Some(&ticket))
        .await;
    assert_eq!(unseen.status, StatusCode::NOT_FOUND);

    // The other rules of a move still hold with a ticket.
    let root = app
        .move_node(
            &token,
            marketing,
            reports,
            Some(&app.ticket(marketing, marketing, reports, finance)),
        )
        .await;
    assert_eq!(root.status, StatusCode::FORBIDDEN);
    assert_eq!(root.error_code(), "forbidden");
    let budget = app
        .upload(&token, finance, "budget.csv", None, b"a,b")
        .await;
    let budget = id(&budget["node"]["id"]);
    let into_file = app
        .move_node(
            &token,
            plans,
            budget,
            Some(&app.ticket(plans, marketing, budget, finance)),
        )
        .await;
    assert_eq!(into_file.status, StatusCode::BAD_REQUEST);
    let archive = id(&app.folder(&token, finance, "Archive").await["id"]);
    app.folder(&token, archive, "PLANS").await;
    let clash = app
        .move_node(
            &token,
            plans,
            archive,
            Some(&app.ticket(plans, marketing, archive, finance)),
        )
        .await;
    assert_eq!(clash.status, StatusCode::CONFLICT);
    assert_eq!(clash.error_code(), "name_taken");

    // A move inside one root ignores the ticket.
    let inside = app
        .move_node(&token, plan, plans, Some("not-a-ticket"))
        .await;
    assert_eq!(inside.status, StatusCode::OK, "{}", inside.text());
    assert_eq!(inside.json()["path"], "/Marketing/Plans/plan.md");

    // Chunks follow their file's root.
    let manifest = app
        .get(&format!("/v1/nodes/{deck}/manifest"), &token)
        .await
        .json();
    let chunk = format!(
        "/v1/chunks/{}",
        manifest["chunks"][0]["hash"].as_str().unwrap()
    );
    let marketing_reader = app.token_for(marketing, &["list", "read"]);
    let finance_reader = app.token_for(finance, &["list", "read"]);
    assert_eq!(
        app.get(&chunk, &marketing_reader).await.status,
        StatusCode::OK
    );
    assert_eq!(
        app.get(&chunk, &finance_reader).await.status,
        StatusCode::NOT_FOUND
    );

    // A valid ticket: the folder and everything in it move to the other root, in one event.
    let before = app.journal().await.len() as i64;
    let moved = app.move_node(&token, plans, reports, Some(&ticket)).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let node = moved.json();
    assert_eq!(id(&node["rootId"]), finance);
    assert_eq!(id(&node["parentId"]), reports);
    assert_eq!(node["path"], "/Finance/Reports/Plans");
    for (inner, path) in [
        (q3, "/Finance/Reports/Plans/Q3"),
        (plan, "/Finance/Reports/Plans/plan.md"),
        (deck, "/Finance/Reports/Plans/deck.bin"),
    ] {
        let inner = app.get(&format!("/v1/nodes/{inner}"), &token).await.json();
        assert_eq!(inner["path"], path);
        assert_eq!(id(&inner["rootId"]), finance, "{path}");
    }
    type Row = (i64, String, Uuid, Uuid, Option<Uuid>, String);
    let journal: Vec<Row> = sqlx::query_as(
        "SELECT seq, kind, node_id, root_id, from_root_id, path FROM storage.changes \
         WHERE workspace_id = $1 AND seq > $2 ORDER BY seq",
    )
    .bind(app.workspace_id)
    .bind(before)
    .fetch_all(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(
        journal,
        [(
            before + 1,
            "move".to_string(),
            plans,
            finance,
            Some(marketing),
            "/Finance/Reports/Plans".to_string()
        )]
    );
    let moves_between_roots: i64 =
        sqlx::query_scalar("SELECT count(*) FROM storage.changes WHERE from_root_id IS NOT NULL")
            .fetch_one(&app.db.pool)
            .await
            .unwrap();
    assert_eq!(moves_between_roots, 1);

    // Who can see and read it changed with the root.
    assert_eq!(
        app.get(&format!("/v1/nodes/{plan}/content"), &finance_reader)
            .await
            .body,
        "# Plan"
    );
    assert_eq!(
        app.get(&format!("/v1/nodes/{plan}"), &marketing_reader)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get(&chunk, &marketing_reader).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.get(&chunk, &finance_reader).await.status,
        StatusCode::OK
    );

    // Asking again changes nothing; moving back needs a ticket of its own.
    let again = app.move_node(&token, plans, reports, Some(&ticket)).await;
    assert_eq!(again.status, StatusCode::OK);
    assert_eq!(app.journal().await.len() as i64, before + 1);
    let back = app.move_node(&token, plans, marketing, Some(&ticket)).await;
    assert_eq!(back.status, StatusCode::FORBIDDEN);
    assert_eq!(back.error_code(), "invalid_move_ticket");
}

#[tokio::test]
async fn tree_full_and_since() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let a = id(&app.folder(&token, marketing, "A").await["id"]);
    app.upload(&token, a, "one.txt", None, b"1").await;

    let full = app.get("/v1/tree", &token).await.json();
    assert_eq!(full["full"], true);
    assert_eq!(full["removed"], json!([]));
    let cursor = full["cursor"].as_str().unwrap().to_string();
    assert_eq!(cursor, "3");
    let paths: Vec<&str> = full["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        paths,
        ["/Marketing", "/Marketing/A", "/Marketing/A/one.txt"]
    );

    // Changes after the cursor: two new nodes, a rename, a delete.
    let b = id(&app.folder(&token, marketing, "B").await["id"]);
    let two = app.upload(&token, b, "two.txt", None, b"2").await;
    app.json(
        Method::PATCH,
        &format!("/v1/nodes/{b}"),
        &token,
        json!({ "name": "Bee" }),
    )
    .await;
    app.send(
        Method::DELETE,
        &format!("/v1/nodes/{a}"),
        Some(&token),
        None,
        "",
    )
    .await;

    let delta = app
        .get(&format!("/v1/tree?since={cursor}"), &token)
        .await
        .json();
    assert_eq!(delta["full"], false);
    assert_eq!(delta["cursor"], "7");
    let paths: Vec<&str> = delta["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["/Marketing/Bee", "/Marketing/Bee/two.txt"]);
    assert_eq!(id(&delta["nodes"][1]["id"]), id(&two["node"]["id"]));
    let mut removed: Vec<Uuid> = delta["removed"]
        .as_array()
        .unwrap()
        .iter()
        .map(id)
        .collect();
    removed.sort();
    let one = full["nodes"][2]["id"].clone();
    let mut expected = vec![a, id(&one)];
    expected.sort();
    assert_eq!(removed, expected);

    let none = app.get("/v1/tree?since=7", &token).await.json();
    assert_eq!(none["nodes"], json!([]));
    assert_eq!(none["removed"], json!([]));
    // A cursor ahead of the journal can't be replayed: the full tree comes back.
    let ahead = app.get("/v1/tree?since=999", &token).await.json();
    assert_eq!(ahead["full"], true);
    assert_eq!(ahead["cursor"], "7");
    assert_eq!(ahead["nodes"].as_array().unwrap().len(), 3);
    assert_eq!(
        app.get("/v1/tree?since=abc", &token).await.status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn tree_since_after_moves_between_roots() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plans = id(&app.folder(&token, marketing, "Plans").await["id"]);
    let q3 = id(&app.folder(&token, plans, "Q3").await["id"]);
    let plan = id(&app.upload(&token, q3, "plan.md", None, b"# Plan").await["node"]["id"]);
    let reports = id(&app.folder(&token, finance, "Reports").await["id"]);
    let old_viewer = app.token_for(marketing, &["list"]);
    let new_viewer = app.token_for(finance, &["list"]);
    let paths = |tree: &Value| -> Vec<String> {
        tree["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n["path"].as_str().unwrap().to_string())
            .collect()
    };
    let removed = |tree: &Value| -> Vec<Uuid> {
        let mut ids: Vec<Uuid> = tree["removed"].as_array().unwrap().iter().map(id).collect();
        ids.sort();
        ids
    };
    let mut moved_ids = vec![plans, q3, plan];
    moved_ids.sort();

    let before = app.get("/v1/tree", &token).await.json()["cursor"]
        .as_str()
        .unwrap()
        .to_string();
    let ticket = app.ticket(plans, marketing, reports, finance);
    let moved = app.move_node(&token, plans, reports, Some(&ticket)).await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
    let since = format!("/v1/tree?since={before}");

    // Viewers of the old root only: the folder and everything in it are gone.
    let old = app.get(&since, &old_viewer).await.json();
    assert_eq!(old["nodes"], json!([]));
    assert_eq!(removed(&old), moved_ids);
    // Viewers of the new root only: they arrive, with their new paths.
    let new = app.get(&since, &new_viewer).await.json();
    let arrived = [
        "/Finance/Reports/Plans",
        "/Finance/Reports/Plans/Q3",
        "/Finance/Reports/Plans/Q3/plan.md",
    ];
    assert_eq!(paths(&new), arrived);
    assert_eq!(new["removed"], json!([]));
    // Viewers of both: moved, nothing removed.
    let both = app.get(&since, &token).await.json();
    assert_eq!(paths(&both), arrived);
    assert_eq!(both["removed"], json!([]));

    // Moved back: in nodes again for the old root's viewers, gone for the new root's.
    let between = new["cursor"].as_str().unwrap().to_string();
    let back = app
        .move_node(
            &token,
            plans,
            marketing,
            Some(&app.ticket(plans, finance, marketing, marketing)),
        )
        .await;
    assert_eq!(back.status, StatusCode::OK, "{}", back.text());
    for cursor in [&before, &between] {
        let old = app
            .get(&format!("/v1/tree?since={cursor}"), &old_viewer)
            .await
            .json();
        assert_eq!(
            paths(&old),
            [
                "/Marketing/Plans",
                "/Marketing/Plans/Q3",
                "/Marketing/Plans/Q3/plan.md"
            ]
        );
        assert_eq!(old["removed"], json!([]));
    }
    let new = app
        .get(&format!("/v1/tree?since={between}"), &new_viewer)
        .await
        .json();
    assert_eq!(new["nodes"], json!([]));
    assert_eq!(removed(&new), moved_ids);
}

#[tokio::test]
async fn sync_uploads_and_commit() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let other = app.root("Finance").await;

    // The client chunks locally.
    let data = random_bytes(11, 5 * 1024 * 1024 + 99);
    let chunks: Vec<_> = ReadChunker::new(&data[..]).map(|c| c.unwrap()).collect();
    let content = scan(&data[..]).unwrap();
    let refs: Vec<Value> = chunks
        .iter()
        .map(|c| json!({ "hash": c.hash, "size": c.size() }))
        .collect();

    let asked = app
        .json(
            Method::POST,
            "/v1/uploads",
            &token,
            json!({ "chunks": refs }),
        )
        .await;
    assert_eq!(asked.status, StatusCode::OK, "{}", asked.text());
    assert_eq!(
        asked.json()["missing"].as_array().unwrap().len(),
        chunks.len()
    );

    // Committing before uploading: missing_chunks.
    let commit = json!({ "parentId": root, "name": "video.bin", "baseVersion": null, "size": data.len(),
        "contentHash": content.hash, "chunks": refs });
    let early = app
        .json(Method::POST, "/v1/commit", &token, commit.clone())
        .await;
    assert_eq!(early.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(early.error_code(), "missing_chunks");

    let chunk_uri = |hash: &Hash| format!("/v1/chunks/{hash}");
    for chunk in &chunks {
        let put = app
            .send(
                Method::PUT,
                &chunk_uri(&chunk.hash),
                Some(&token),
                None,
                chunk.data.clone(),
            )
            .await;
        assert_eq!(put.status, StatusCode::CREATED, "{}", put.text());
    }
    let again = app
        .send(
            Method::PUT,
            &chunk_uri(&chunks[0].hash),
            Some(&token),
            None,
            chunks[0].data.clone(),
        )
        .await;
    assert_eq!(again.status, StatusCode::NO_CONTENT);
    let wrong = app
        .send(
            Method::PUT,
            &chunk_uri(&Hash::of(b"other")),
            Some(&token),
            None,
            "not other",
        )
        .await;
    assert_eq!(wrong.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(wrong.error_code(), "hash_mismatch");
    let huge = vec![0u8; 4 * 1024 * 1024 + 1];
    let too_large = app
        .send(
            Method::PUT,
            &chunk_uri(&Hash::of(&huge)),
            Some(&token),
            None,
            huge,
        )
        .await;
    assert_eq!(too_large.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(too_large.error_code(), "too_large");
    let bad_hash = app
        .send(Method::PUT, "/v1/chunks/ABC", Some(&token), None, "x")
        .await;
    assert_eq!(bad_hash.status, StatusCode::BAD_REQUEST);

    let asked = app
        .json(
            Method::POST,
            "/v1/uploads",
            &token,
            json!({ "chunks": refs }),
        )
        .await;
    assert_eq!(asked.json()["missing"], json!([]));

    let committed = app.json(Method::POST, "/v1/commit", &token, commit).await;
    assert_eq!(
        committed.status,
        StatusCode::CREATED,
        "{}",
        committed.text()
    );
    let result = committed.json();
    assert_eq!(result["version"]["version"], 1);
    assert_eq!(result["node"]["contentHash"], content.hash.to_hex());
    assert_eq!(result["node"]["mediaType"], "application/octet-stream");
    let node = id(&result["node"]["id"]);
    let read = app.get(&format!("/v1/nodes/{node}/content"), &token).await;
    assert!(read.body == data);
    let manifest = app
        .get(&format!("/v1/nodes/{node}/manifest"), &token)
        .await
        .json();
    let listed: Vec<String> = manifest["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["hash"].as_str().unwrap().to_string())
        .collect();
    let expected: Vec<String> = chunks.iter().map(|c| c.hash.to_hex()).collect();
    assert_eq!(listed, expected);

    // Chunks download with an immutable cache policy, to tokens that can read a file using them.
    let chunk = app.get(&chunk_uri(&chunks[1].hash), &token).await;
    assert_eq!(chunk.status, StatusCode::OK);
    assert_eq!(chunk.body, chunks[1].data);
    assert_eq!(
        chunk.header("cache-control"),
        "private, max-age=31536000, immutable"
    );
    let outsider = app.token_for(other, &["list", "read", "write"]);
    assert_eq!(
        app.get(&chunk_uri(&chunks[1].hash), &outsider).await.status,
        StatusCode::NOT_FOUND
    );
    let insider = app.token_for(root, &["list", "read"]);
    assert_eq!(
        app.get(&chunk_uri(&chunks[1].hash), &insider).await.status,
        StatusCode::OK
    );
    assert_eq!(
        app.get(&chunk_uri(&Hash::of(b"nope")), &token).await.status,
        StatusCode::NOT_FOUND
    );

    // A new version of an existing file, inline this time.
    let inline = json!({ "nodeId": node, "baseVersion": 1, "size": 5, "inline": STANDARD.encode(b"hello"),
        "mediaType": "text/plain" });
    let saved = app
        .json(Method::POST, "/v1/commit", &token, inline.clone())
        .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    assert_eq!(saved.json()["version"]["version"], 2);
    assert_eq!(saved.json()["version"]["mediaType"], "text/plain");
    let stale = app.json(Method::POST, "/v1/commit", &token, inline).await;
    assert_eq!(stale.status, StatusCode::CONFLICT);
    assert_eq!(stale.json()["current"]["version"], 2);

    let bad_hash = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "nodeId": node, "baseVersion": 2, "size": 2,
            "inline": STANDARD.encode(b"hi"), "contentHash": Hash::of(b"ho") }),
        )
        .await;
    assert_eq!(bad_hash.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(bad_hash.error_code(), "hash_mismatch");
    let wrong_size = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "nodeId": node, "baseVersion": 2, "size": 3,
            "inline": STANDARD.encode(b"hi") }),
        )
        .await;
    assert_eq!(wrong_size.status, StatusCode::BAD_REQUEST);
    let small_chunks = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "nodeId": node, "baseVersion": 2, "size": 10,
            "chunks": [{ "hash": Hash::of(b"0123456789"), "size": 10 }] }),
        )
        .await;
    assert_eq!(small_chunks.status, StatusCode::BAD_REQUEST);
    let both = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "parentId": root, "nodeId": node, "size": 0 }),
        )
        .await;
    assert_eq!(both.status, StatusCode::BAD_REQUEST);
    let empty = app
        .json(
            Method::POST,
            "/v1/commit",
            &token,
            json!({ "parentId": root, "name": "empty.txt", "size": 0 }),
        )
        .await;
    assert_eq!(empty.status, StatusCode::CREATED, "{}", empty.text());
    assert_eq!(empty.json()["node"]["mediaType"], "text/plain");
}

#[tokio::test]
async fn every_change_is_one_gap_free_event() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let folder = id(&app.folder(&token, root, "Docs").await["id"]);
    let file = app.upload(&token, folder, "a.md", None, b"a").await;
    let file_id = id(&file["node"]["id"]);

    // Failed writes take no sequence number.
    assert_eq!(
        app.upload_raw(&token, folder, "A.md", None, b"x")
            .await
            .status,
        StatusCode::CONFLICT
    );
    let stale = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{file_id}/content?baseVersion=9"),
            Some(&token),
            None,
            "x",
        )
        .await;
    assert_eq!(stale.status, StatusCode::CONFLICT);
    // No-ops neither.
    app.json(
        Method::PATCH,
        &format!("/v1/nodes/{file_id}"),
        &token,
        json!({ "name": "a.md" }),
    )
    .await;

    app.send(
        Method::PUT,
        &format!("/v1/nodes/{file_id}/content?baseVersion=1"),
        Some(&token),
        None,
        "b",
    )
    .await;
    app.json(
        Method::PATCH,
        &format!("/v1/nodes/{file_id}"),
        &token,
        json!({ "name": "b.md" }),
    )
    .await;
    app.json(
        Method::PATCH,
        &format!("/v1/nodes/{file_id}"),
        &token,
        json!({ "parentId": root }),
    )
    .await;
    app.json(
        Method::POST,
        &format!("/v1/nodes/{file_id}/restore"),
        &token,
        json!({ "version": 1 }),
    )
    .await;
    app.send(
        Method::DELETE,
        &format!("/v1/nodes/{folder}"),
        Some(&token),
        None,
        "",
    )
    .await;
    app.send(
        Method::DELETE,
        &format!("/v1/nodes/{file_id}"),
        Some(&token),
        None,
        "",
    )
    .await;

    let journal = app.journal().await;
    let kinds: Vec<&str> = journal.iter().map(|(_, kind)| kind.as_str()).collect();
    assert_eq!(
        kinds,
        [
            "create", "create", "create", "update", "rename", "move", "restore", "delete", "delete"
        ]
    );
    let seqs: Vec<i64> = journal.iter().map(|(seq, _)| *seq).collect();
    assert_eq!(seqs, (1..=9).collect::<Vec<_>>());

    /// node_kind, version, size, media_type, path
    type Row = (String, Option<i32>, Option<i64>, Option<String>, String);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT node_kind, version, size, media_type, path FROM storage.changes WHERE workspace_id = $1 ORDER BY seq",
    )
    .bind(app.workspace_id)
    .fetch_all(&app.db.pool)
    .await
    .unwrap();
    assert_eq!(
        rows[1],
        ("folder".into(), None, None, None, "/Marketing/Docs".into())
    );
    assert_eq!(
        rows[3],
        (
            "file".into(),
            Some(2),
            Some(1),
            Some("text/markdown".into()),
            "/Marketing/Docs/a.md".into()
        )
    );
    assert_eq!(rows[5].4, "/Marketing/b.md");
    assert_eq!(rows[6].1, Some(3));
}
