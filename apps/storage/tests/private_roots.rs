//! Private roots (contracts/access-token.md, "Private roots"): a share root a token reaches only by
//! naming it. `"*"` (owners', admins' and every other every-root token) never does: not in the
//! tree, a listing, a path, a node, a file's content, a chunk, `grep` or the internal roots list.
//! A token naming it works as with any root, and its bytes count in the workspace's stored bytes.

mod common;

use axum::http::{Method, StatusCode};
use common::*;
use serde_json::{Value, json};
use uuid::Uuid;

/// A version-8 UUID: what the product API makes for a private root.
fn private_id() -> Uuid {
    uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid()
}

struct World {
    app: TestApp,
    /// `"*"`: an owner's or admin's token.
    every: String,
    team: Uuid,
    private: Uuid,
    /// A token naming the private root only (a chat's files token).
    chat: String,
    team_file: Value,
    private_file: Value,
}

async fn world() -> World {
    let app = TestApp::new().await;
    let every = app.token();
    let team = app.root("Marketing").await;
    let private = private_id();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": private, "name": format!("Chat files {}", Uuid::new_v4()), "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    let chat = app.token_for(private, &["list", "read", "write"]);
    let team_file = app
        .upload(
            &every,
            team,
            "plan.md",
            Some("text/markdown"),
            b"launch plan\n",
        )
        .await;
    // Big enough to be chunked, so a chunk is there to ask for.
    let big: Vec<u8> = (0..600_000u32).map(|i| (i % 251) as u8).collect();
    let private_file = app
        .upload(&chat, private, "Pasted image.png", Some("image/png"), &big)
        .await;
    app.upload(
        &chat,
        private,
        "notes.md",
        Some("text/markdown"),
        b"secret launch notes\n",
    )
    .await;
    World {
        app,
        every,
        team,
        private,
        chat,
        team_file,
        private_file,
    }
}

fn names(tree: &Value) -> Vec<String> {
    let mut names: Vec<String> = tree["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["name"].as_str().unwrap().to_string())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn every_root_tokens_never_see_a_private_root() {
    let w = world().await;
    let app = &w.app;
    let private_file_id = w.private_file["node"]["id"].as_str().unwrap();

    // The tree and its changes.
    let tree = app.get("/v1/tree", &w.every).await;
    assert_eq!(tree.status, StatusCode::OK);
    assert_eq!(names(&tree.json()), vec!["Marketing", "plan.md"]);
    let since = app.get("/v1/tree?since=0", &w.every).await;
    assert!(!since.text().contains("Pasted image"), "{}", since.text());

    // A node, its content, its versions, its path, a search by name.
    for uri in [
        format!("/v1/nodes/{private_file_id}"),
        format!("/v1/nodes/{private_file_id}/content"),
        format!("/v1/nodes/{private_file_id}/versions"),
        format!("/v1/nodes/{}", w.private),
    ] {
        let answer = app.get(&uri, &w.every).await;
        assert_eq!(
            answer.status,
            StatusCode::NOT_FOUND,
            "{uri}: {}",
            answer.text()
        );
    }
    let listed = app.get("/v1/tree?match=notes", &w.every).await;
    assert_eq!(listed.status, StatusCode::OK, "{}", listed.text());
    assert!(!listed.text().contains("notes.md"), "{}", listed.text());
    // The chat's token does find it by name, so the search above is a real one.
    let own = app.get("/v1/tree?match=notes", &w.chat).await;
    assert!(own.text().contains("notes.md"), "{}", own.text());

    // grep across every root it can read.
    let found = app
        .json(
            Method::POST,
            "/v1/grep",
            &w.every,
            json!({ "pattern": "launch" }),
        )
        .await;
    assert_eq!(found.status, StatusCode::OK, "{}", found.text());
    assert!(found.text().contains("plan.md"));
    assert!(!found.text().contains("secret"), "{}", found.text());

    // Nor a chunk of a private file, by its hash.
    let manifest = app
        .get(&format!("/v1/nodes/{private_file_id}/manifest"), &w.chat)
        .await;
    assert_eq!(manifest.status, StatusCode::OK, "{}", manifest.text());
    {
        let chunk = manifest.json()["chunks"][0]["hash"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            app.get(&format!("/v1/chunks/{chunk}"), &w.chat)
                .await
                .status,
            StatusCode::OK
        );
        assert_eq!(
            app.get(&format!("/v1/chunks/{chunk}"), &w.every)
                .await
                .status,
            StatusCode::NOT_FOUND
        );
    }

    // No write into it either.
    let wrote = app
        .upload_raw(&w.every, w.private, "x.md", Some("text/markdown"), b"x")
        .await;
    assert_eq!(wrote.status, StatusCode::NOT_FOUND, "{}", wrote.text());

    // The internal roots list is the team folders.
    let roots = app
        .internal(
            Method::GET,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            Value::Null,
        )
        .await;
    assert_eq!(roots.status, StatusCode::OK, "{}", roots.text());
    let ids: Vec<String> = roots.json()["roots"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(ids, vec![w.team.to_string()]);
}

#[tokio::test]
async fn a_token_naming_it_works_as_with_any_root_and_sees_only_it() {
    let w = world().await;
    let app = &w.app;
    let tree = app.get("/v1/tree", &w.chat).await;
    assert_eq!(tree.status, StatusCode::OK);
    let mut seen = names(&tree.json());
    seen.retain(|n| !n.starts_with("Chat files"));
    assert_eq!(seen, vec!["Pasted image.png", "notes.md"]);
    let id = w.private_file["node"]["id"].as_str().unwrap();
    let content = app.get(&format!("/v1/nodes/{id}/content"), &w.chat).await;
    assert_eq!(content.status, StatusCode::OK);
    assert_eq!(content.body.len(), 600_000);
    // The team folder isn't the chat's.
    let team_file = w.team_file["node"]["id"].as_str().unwrap();
    assert_eq!(
        app.get(&format!("/v1/nodes/{team_file}"), &w.chat)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    // A read-only token reads, doesn't write.
    let view = app.token_for(w.private, &["list", "read"]);
    assert_eq!(
        app.get(&format!("/v1/nodes/{id}/content"), &view)
            .await
            .status,
        StatusCode::OK
    );
    assert_eq!(
        app.upload_raw(&view, w.private, "y.md", None, b"y")
            .await
            .status,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn its_bytes_count_and_the_service_archives_it() {
    let w = world().await;
    let app = &w.app;
    let stored = otterflo_storage::db::stored_bytes(
        &mut app.db.pool.acquire().await.unwrap(),
        app.workspace_id,
    )
    .await
    .unwrap();
    assert!(stored >= 600_000, "stored bytes: {stored}");
    let archived = app
        .internal(
            Method::DELETE,
            &format!(
                "/internal/v1/workspaces/{}/roots/{}",
                app.workspace_id, w.private
            ),
            Value::Null,
        )
        .await;
    assert_eq!(
        archived.status,
        StatusCode::NO_CONTENT,
        "{}",
        archived.text()
    );
    let tree = app.get("/v1/tree", &w.chat).await;
    assert!(!tree.text().contains("notes.md"), "{}", tree.text());
}

#[tokio::test]
async fn only_a_private_root_has_a_version_8_id() {
    let app = TestApp::new().await;
    let uri = format!("/internal/v1/workspaces/{}/roots", app.workspace_id);
    let plain_id_private = app
        .internal(
            Method::POST,
            &uri,
            json!({ "rootId": Uuid::new_v4(), "name": "A", "private": true }),
        )
        .await;
    assert_eq!(plain_id_private.status, StatusCode::BAD_REQUEST);
    let no_id_private = app
        .internal(Method::POST, &uri, json!({ "name": "B", "private": true }))
        .await;
    assert_eq!(no_id_private.status, StatusCode::BAD_REQUEST);
    let private_id_team = app
        .internal(
            Method::POST,
            &uri,
            json!({ "rootId": private_id(), "name": "C" }),
        )
        .await;
    assert_eq!(private_id_team.status, StatusCode::BAD_REQUEST);
}

/// Makes a person's own root ("My files", private) in the app's workspace.
async fn my_files(app: &TestApp) -> Uuid {
    let id = private_id();
    let made = app
        .internal(
            Method::POST,
            &format!("/internal/v1/workspaces/{}/roots", app.workspace_id),
            json!({ "rootId": id, "name": "My files", "private": true }),
        )
        .await;
    assert_eq!(made.status, StatusCode::CREATED, "{}", made.text());
    id
}

#[tokio::test]
async fn everyone_has_a_root_named_my_files_and_a_path_finds_their_own() {
    let app = TestApp::new().await;
    let alex = my_files(&app).await;
    let sam = my_files(&app).await;
    let alex_token = app.token_for(alex, &["list", "read", "write"]);
    let sam_token = app.token_for(sam, &["list", "read", "write"]);
    app.upload(
        &alex_token,
        alex,
        "notes.md",
        Some("text/markdown"),
        b"alex\n",
    )
    .await;
    app.upload(&sam_token, sam, "notes.md", Some("text/markdown"), b"sam\n")
        .await;

    // The same path is each person's own file.
    for (token, root) in [(&alex_token, alex), (&sam_token, sam)] {
        let found = app
            .get("/v1/resolve?path=/My%20files/notes.md", token)
            .await;
        assert_eq!(found.status, StatusCode::OK, "{}", found.text());
        assert_eq!(found.json()["rootId"], root.to_string());
        assert_eq!(found.json()["path"], "/My files/notes.md");
    }
    // An owner's "*" finds neither.
    let every = app.token();
    let none = app
        .get("/v1/resolve?path=/My%20files/notes.md", &every)
        .await;
    assert_eq!(none.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_path_finds_a_persons_own_root_by_either_of_its_names() {
    let app = TestApp::new().await;
    let alex = my_files(&app).await;
    let sam = my_files(&app).await;
    let alex_token = app.token_for(alex, &["list", "read", "write"]);
    let sam_token = app.token_for(sam, &["list", "read", "write"]);
    for (token, root) in [(&alex_token, alex), (&sam_token, sam)] {
        app.upload(token, root, "notes.md", Some("text/markdown"), b"mine\n")
            .await;
    }
    // Alex's is renamed "Private" (the one-time rename); Sam's is still "My files".
    let renamed = app
        .internal(
            Method::PATCH,
            &format!("/internal/v1/workspaces/{}/roots/{alex}", app.workspace_id),
            json!({ "name": "Private" }),
        )
        .await;
    assert_eq!(renamed.status, StatusCode::OK, "{}", renamed.text());

    for (token, root, name) in [
        (&alex_token, alex, "Private"),
        (&sam_token, sam, "My files"),
    ] {
        for path in [
            "/My%20files/notes.md",
            "/Private/notes.md",
            "/private/notes.md",
        ] {
            let found = app.get(&format!("/v1/resolve?path={path}"), token).await;
            assert_eq!(found.status, StatusCode::OK, "{path}: {}", found.text());
            assert_eq!(found.json()["rootId"], root.to_string());
            assert_eq!(found.json()["path"], format!("/{name}/notes.md"));
        }
    }
    // The alias never reaches a team folder, nor someone else's root.
    let every = app.token();
    for path in ["/My%20files/notes.md", "/Private/notes.md"] {
        let none = app.get(&format!("/v1/resolve?path={path}"), &every).await;
        assert_eq!(none.status, StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn a_team_folder_cant_take_a_name_kept_for_everyones_own_files() {
    let app = TestApp::new().await;
    my_files(&app).await;
    let uri = format!("/internal/v1/workspaces/{}/roots", app.workspace_id);
    for name in [
        "My files",
        "my FILES",
        "Private",
        "PRIVATE",
        "From chats",
        "Favorites",
        "FAVORITES",
        "Shared with you",
        "shared WITH you",
    ] {
        let made = app
            .internal(Method::POST, &uri, json!({ "name": name }))
            .await;
        assert_eq!(
            made.status,
            StatusCode::BAD_REQUEST,
            "{name}: {}",
            made.text()
        );
    }
    // Nor by a rename.
    let team = app.root("Marketing").await;
    let renamed = app
        .internal(
            Method::PATCH,
            &format!("{uri}/{team}"),
            json!({ "name": "My Files" }),
        )
        .await;
    assert_eq!(
        renamed.status,
        StatusCode::BAD_REQUEST,
        "{}",
        renamed.text()
    );
    // A team's own name is still unique among team folders.
    let again = app
        .internal(Method::POST, &uri, json!({ "name": "marketing" }))
        .await;
    assert_eq!(again.status, StatusCode::CONFLICT, "{}", again.text());
}

/// An owner's or admin's session token: `"*"`, and their own My files named beside it.
fn every_root_and(app: &TestApp, own: Uuid) -> String {
    let mut spec = app.spec();
    let all: Vec<String> = ["list", "read", "write"]
        .iter()
        .map(|a| a.to_string())
        .collect();
    spec.roots = [("*".to_string(), all.clone()), (own.to_string(), all)].into();
    app.signer.mint(&spec).unwrap()
}

#[tokio::test]
async fn an_every_root_token_that_names_its_own_my_files_sees_both_and_no_one_elses() {
    let app = TestApp::new().await;
    let team = app.root("Marketing").await;
    let alex = my_files(&app).await;
    let sam = my_files(&app).await;
    let owner = every_root_and(&app, alex);
    app.upload(
        &owner,
        team,
        "plan.md",
        Some("text/markdown"),
        b"launch plan\n",
    )
    .await;
    let mine = app
        .upload(
            &owner,
            alex,
            "salary.md",
            Some("text/markdown"),
            b"launch raises\n",
        )
        .await;
    let sam_token = app.token_for(sam, &["list", "read", "write"]);
    app.upload(
        &sam_token,
        sam,
        "sam.md",
        Some("text/markdown"),
        b"launch secret\n",
    )
    .await;

    // The tree, its changes and a listing: the team folder and their own My files, never Sam's.
    let tree = app.get("/v1/tree", &owner).await;
    assert_eq!(
        names(&tree.json()),
        vec!["Marketing", "My files", "plan.md", "salary.md"]
    );
    let since = app.get("/v1/tree?since=0", &owner).await;
    assert!(since.text().contains("salary.md"), "{}", since.text());
    assert!(!since.text().contains("sam.md"), "{}", since.text());
    let listed = app.get("/v1/tree?match=md", &owner).await;
    assert_eq!(listed.status, StatusCode::OK, "{}", listed.text());
    assert!(listed.text().contains("salary.md"), "{}", listed.text());
    assert!(!listed.text().contains("sam.md"), "{}", listed.text());

    // Its files read and grep; Sam's don't.
    let id = mine["node"]["id"].as_str().unwrap();
    assert_eq!(
        app.get(&format!("/v1/nodes/{id}/content"), &owner)
            .await
            .status,
        StatusCode::OK
    );
    let found = app
        .json(
            Method::POST,
            "/v1/grep",
            &owner,
            json!({ "pattern": "launch" }),
        )
        .await;
    assert!(found.text().contains("salary.md"), "{}", found.text());
    assert!(!found.text().contains("sam.md"), "{}", found.text());
    let found = app
        .get("/v1/resolve?path=/My%20files/salary.md", &owner)
        .await;
    assert_eq!(found.status, StatusCode::OK, "{}", found.text());
}
