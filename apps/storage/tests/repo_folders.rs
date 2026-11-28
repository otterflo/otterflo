//! Repo folders (contracts/github.md, "Repo mounts"; contracts/storage-api.yaml): git owns what
//! is inside a folder a GitHub repo is mounted on, so the service refuses writes there from every
//! client, and the folder itself (or one holding it) can't be renamed, moved or deleted.

mod common;

use axum::http::{Method, StatusCode};
use common::*;
use serde_json::{Value, json};
use uuid::Uuid;

/// A team folder with `projects/web` in it, `web` marked as the repo acme/web.
struct Repo {
    app: TestApp,
    token: String,
    root: Uuid,
    projects: Uuid,
    web: Uuid,
}

async fn repo() -> Repo {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Engineering").await;
    let projects = id(&app.folder(&token, root, "projects").await["id"]);
    let web = id(&app.folder(&token, projects, "web").await["id"]);
    let marked = mark(&app, web, "acme/web").await;
    assert_eq!(marked.status, StatusCode::OK, "{}", marked.text());
    assert_eq!(
        marked.json(),
        json!({ "nodeId": web, "repo": "acme/web", "path": "/Engineering/projects/web" })
    );
    Repo {
        app,
        token,
        root,
        projects,
        web,
    }
}

async fn mark(app: &TestApp, node: Uuid, repo: &str) -> TestResponse {
    app.internal(
        Method::PUT,
        &format!(
            "/internal/v1/workspaces/{}/repo-folders/{node}",
            app.workspace_id
        ),
        json!({ "repo": repo }),
    )
    .await
}

/// The refusal, with what the UI needs to offer "beside the repo" or "into the repo".
fn assert_refused(response: &TestResponse, code: &str) -> Value {
    assert_eq!(response.status, StatusCode::CONFLICT, "{}", response.text());
    let error = response.json()["error"].clone();
    assert_eq!(error["code"], code, "{error}");
    assert_eq!(error["repo"], "acme/web");
    assert_eq!(error["path"], "/Engineering/projects/web");
    error
}

#[tokio::test]
async fn refuses_files_and_folders_made_inside_a_repo_folder_from_any_client() {
    let r = repo().await;
    let made = r
        .app
        .upload_raw(
            &r.token,
            r.web,
            "README.md",
            Some("text/markdown"),
            b"# Web",
        )
        .await;
    let error = assert_refused(&made, "repo_folder");
    assert_eq!(
        error["message"],
        "This folder is the GitHub repo acme/web. Changes go through a task's branch."
    );
    let folder = r
        .app
        .json(
            Method::POST,
            "/v1/nodes",
            &r.token,
            json!({ "parentId": r.web, "name": "src", "kind": "folder" }),
        )
        .await;
    assert_refused(&folder, "repo_folder");
    // An agent's token, and a token for that team folder only, are refused the same way.
    let agent = r.app.agent_token();
    assert_refused(
        &r.app.upload_raw(&agent, r.web, "a.md", None, b"x").await,
        "repo_folder",
    );
    let narrow = r.app.token_for(r.root, &["read", "write", "list"]);
    assert_refused(
        &r.app.upload_raw(&narrow, r.web, "a.md", None, b"x").await,
        "repo_folder",
    );
    // Beside the repo is fine.
    r.app
        .upload(&r.token, r.projects, "notes.md", None, b"Notes")
        .await;
    // Reading is left alone.
    let listed = r
        .app
        .get(&format!("/v1/tree?under={}&depth=1", r.web), &r.token)
        .await;
    assert_eq!(listed.status, StatusCode::OK, "{}", listed.text());
}

#[tokio::test]
async fn refuses_moves_into_it_and_renames_moves_and_deletes_of_it_or_around_it() {
    let r = repo().await;
    let notes = id(&r
        .app
        .upload(&r.token, r.projects, "notes.md", None, b"Notes")
        .await["node"]["id"]);
    // Into the repo.
    assert_refused(
        &r.app.move_node(&r.token, notes, r.web, None).await,
        "repo_folder",
    );
    // The repo folder itself.
    let renamed = r
        .app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{}", r.web),
            &r.token,
            json!({ "name": "site" }),
        )
        .await;
    assert_refused(&renamed, "repo_folder");
    assert_refused(
        &r.app.move_node(&r.token, r.web, r.root, None).await,
        "repo_folder",
    );
    let deleted = r
        .app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{}", r.web),
            Some(&r.token),
            None,
            "",
        )
        .await;
    assert_refused(&deleted, "repo_folder");
    // A folder holding it.
    let around = r
        .app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{}", r.projects),
            &r.token,
            json!({ "name": "code" }),
        )
        .await;
    let error = assert_refused(&around, "holds_repo_folder");
    assert_eq!(
        error["message"],
        "This folder holds the GitHub repo acme/web, at /Engineering/projects/web. Unmount the repo in Otterflo first."
    );
    let deleted = r
        .app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{}", r.projects),
            Some(&r.token),
            None,
            "",
        )
        .await;
    assert_refused(&deleted, "holds_repo_folder");
    // The team folder holding it is renamed through the product API as before: the repo's path
    // below it stays the same.
    let team = r
        .app
        .internal(
            Method::PATCH,
            &format!(
                "/internal/v1/workspaces/{}/roots/{}",
                r.app.workspace_id, r.root
            ),
            json!({ "name": "Development" }),
        )
        .await;
    assert_eq!(team.status, StatusCode::OK, "{}", team.text());
    // Other files beside it still move and rename.
    let moved = r
        .app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{notes}"),
            &r.token,
            json!({ "name": "notes-2.md" }),
        )
        .await;
    assert_eq!(moved.status, StatusCode::OK, "{}", moved.text());
}

#[tokio::test]
async fn refuses_saves_and_restores_of_files_inside_one() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Engineering").await;
    let web = id(&app.folder(&token, root, "web").await["id"]);
    let readme = id(&app.upload(&token, web, "README.md", None, b"# Web").await["node"]["id"]);
    // A file that was there before (a folder can only be marked empty, so this one is marked in
    // the table directly, as a damaged or older tree could have it).
    sqlx::query("INSERT INTO storage.repo_folders (node_id, workspace_id, repo) VALUES ($1, $2, 'acme/web')")
        .bind(web)
        .bind(app.workspace_id)
        .execute(&app.db.pool)
        .await
        .unwrap();
    let saved = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{readme}/content?baseVersion=1"),
            Some(&token),
            Some("text/markdown"),
            "# Web, again",
        )
        .await;
    assert_eq!(saved.status, StatusCode::CONFLICT, "{}", saved.text());
    assert_eq!(saved.error_code(), "repo_folder");
    let restored = app
        .json(
            Method::POST,
            &format!("/v1/nodes/{readme}/restore"),
            &token,
            json!({ "version": 1 }),
        )
        .await;
    assert_eq!(restored.error_code(), "repo_folder");
    // Reading it still works.
    assert_eq!(
        app.get(&format!("/v1/nodes/{readme}/content"), &token)
            .await
            .status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn marks_only_an_empty_folder_below_a_team_folder_never_in_or_around_another_repo() {
    let r = repo().await;
    // The team folder itself, a file, a folder with something in it, and an unknown node.
    assert_eq!(
        mark(&r.app, r.root, "acme/x").await.status,
        StatusCode::BAD_REQUEST
    );
    let notes = id(&r
        .app
        .upload(&r.token, r.projects, "notes.md", None, b"Notes")
        .await["node"]["id"]);
    assert_eq!(
        mark(&r.app, notes, "acme/x").await.status,
        StatusCode::BAD_REQUEST
    );
    let full = mark(&r.app, r.projects, "acme/x").await;
    assert_eq!(full.status, StatusCode::CONFLICT);
    assert_eq!(full.error_code(), "holds_repo_folder");
    let docs = id(&r.app.folder(&r.token, r.root, "docs").await["id"]);
    r.app.upload(&r.token, docs, "a.md", None, b"a").await;
    let busy = mark(&r.app, docs, "acme/x").await;
    assert_eq!(busy.error_code(), "not_empty");
    assert_eq!(
        mark(&r.app, Uuid::new_v4(), "acme/x").await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        mark(&r.app, r.web, "nope").await.status,
        StatusCode::BAD_REQUEST
    );
    // Without the service token: 401.
    let anyone = r
        .app
        .json(
            Method::PUT,
            &format!(
                "/internal/v1/workspaces/{}/repo-folders/{}",
                r.app.workspace_id, r.web
            ),
            &r.token,
            json!({ "repo": "acme/web" }),
        )
        .await;
    assert_eq!(anyone.status, StatusCode::UNAUTHORIZED);
    // Marking again is fine; unmarking lets writes in again, and twice is fine.
    assert_eq!(mark(&r.app, r.web, "acme/web").await.status, StatusCode::OK);
    let unmark = format!(
        "/internal/v1/workspaces/{}/repo-folders/{}",
        r.app.workspace_id, r.web
    );
    for _ in 0..2 {
        assert_eq!(
            r.app
                .internal(Method::DELETE, &unmark, Value::Null)
                .await
                .status,
            StatusCode::NO_CONTENT
        );
    }
    r.app
        .upload(&r.token, r.web, "README.md", None, b"# Web")
        .await;
}
