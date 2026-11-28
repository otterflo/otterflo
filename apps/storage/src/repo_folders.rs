//! Repo folders (contracts/github.md, "Repo mounts"; contracts/storage-api.yaml): folders where a
//! GitHub repo is mounted. Git owns what is inside one, so the service refuses every write there,
//! whoever sends it (the web app, a desktop drive or workspace folder, an agent's token, the
//! product API itself): a file or folder made, saved, restored, renamed, moved or deleted inside
//! one, something moved into one, and the folder itself, or a folder holding one, renamed, moved
//! or deleted. Reading is left alone. The product API marks a folder when it mounts a repo there
//! and unmarks it when it unmounts it (`/internal/v1/workspaces/{id}/repo-folders/{nodeId}`).

use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::db::{self, NodeRow};
use crate::error::{ApiError, ApiResult};
use crate::names::MAX_DEPTH;

/// A marked folder, and the repo mounted there.
#[derive(Debug, Clone, PartialEq, Eq, sqlx::FromRow)]
pub struct RepoFolder {
    pub node_id: Uuid,
    pub repo: String,
}

/// The workspace's marked folders that are live.
pub async fn list(conn: &mut PgConnection, workspace_id: Uuid) -> sqlx::Result<Vec<RepoFolder>> {
    sqlx::query_as(
        "SELECT r.node_id, r.repo FROM storage.repo_folders r \
         JOIN storage.nodes n ON n.id = r.node_id AND n.deleted_at IS NULL \
         WHERE r.workspace_id = $1",
    )
    .bind(workspace_id)
    .fetch_all(conn)
    .await
}

/// `409 repo_folder`: a write inside a repo folder. The UI offers to put it beside the repo, or
/// into the repo through a task's branch (board W114c), from `repo` and `path`.
pub fn refused(repo: &str, path: &str) -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "repo_folder",
        format!("This folder is the GitHub repo {repo}. Changes go through a task's branch."),
    )
    .with_details(json!({ "repo": repo, "path": path }))
}

/// `409 holds_repo_folder`: renaming, moving or deleting a folder a repo is mounted inside.
pub fn holds(repo: &str, path: &str) -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "holds_repo_folder",
        format!(
            "This folder holds the GitHub repo {repo}, at {path}. Unmount the repo in Otterflo first."
        ),
    )
    .with_details(json!({ "repo": repo, "path": path }))
}

/// The marked folder that is `node_id` or one of its ancestors, if any.
pub async fn holding(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    node_id: Uuid,
) -> ApiResult<Option<RepoFolder>> {
    let marked = list(conn, workspace_id).await?;
    if marked.is_empty() {
        return Ok(None);
    }
    let chain = db::ancestry(conn, node_id, MAX_DEPTH + 1).await?;
    Ok(chain
        .iter()
        .find_map(|(id, _)| marked.iter().find(|folder| folder.node_id == *id).cloned()))
}

/// A marked folder strictly inside `node_id`, if any.
pub async fn inside(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    node_id: Uuid,
) -> ApiResult<Option<RepoFolder>> {
    for folder in list(conn, workspace_id).await? {
        if folder.node_id == node_id {
            continue;
        }
        let chain = db::ancestry(conn, folder.node_id, MAX_DEPTH + 1).await?;
        if chain.iter().any(|(id, _)| *id == node_id) {
            return Ok(Some(folder));
        }
    }
    Ok(None)
}

/// Refuses a write at or below `node_id` when a repo folder is it or holds it.
pub async fn refuse_inside(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    node_id: Uuid,
) -> ApiResult<()> {
    match holding(conn, workspace_id, node_id).await? {
        Some(folder) => {
            let path = db::path_of(conn, folder.node_id).await?;
            Err(refused(&folder.repo, &path))
        }
        None => Ok(()),
    }
}

/// Refuses renaming, moving or deleting `node`: inside a repo folder, the repo folder itself, or
/// a folder holding one. A team folder may hold one: renaming it leaves the repo's path below it
/// as it was, and archiving it goes with the team, whose mounts go too.
pub async fn refuse_around(conn: &mut PgConnection, node: &NodeRow) -> ApiResult<()> {
    refuse_inside(conn, node.workspace_id, node.id).await?;
    if node.is_folder()
        && !node.is_root()
        && let Some(folder) = inside(conn, node.workspace_id, node.id).await?
    {
        let path = db::path_of(conn, folder.node_id).await?;
        return Err(holds(&folder.repo, &path));
    }
    Ok(())
}

/// Marks a folder as a repo's: a live, empty folder below a team folder, neither inside another
/// repo folder nor holding one. Marking it again (the same or another repo) changes the repo.
/// Takes the workspace's write lock, so nothing is made inside it meanwhile.
pub async fn mark(
    tx: &mut PgConnection,
    workspace_id: Uuid,
    node_id: Uuid,
    repo: &str,
) -> ApiResult<NodeRow> {
    let repo = repo.trim();
    if !(3..=140).contains(&repo.len()) || !repo.contains('/') {
        return Err(ApiError::invalid("repo is owner/name, such as acme/web"));
    }
    let locked: Option<i64> =
        sqlx::query_scalar("SELECT last_seq FROM storage.workspaces WHERE id = $1 FOR UPDATE")
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await?;
    if locked.is_none() {
        return Err(ApiError::workspace_not_found());
    }
    let node = db::live_node(tx, workspace_id, node_id)
        .await?
        .ok_or_else(|| ApiError::not_found("Folder not found"))?;
    if !node.is_folder() {
        return Err(ApiError::invalid(
            "A repo is mounted on a folder, not a file",
        ));
    }
    if node.is_root() {
        return Err(ApiError::invalid(
            "A repo is mounted inside a team folder, not on it",
        ));
    }
    if let Some(parent) = node.parent_id
        && let Some(folder) = holding(tx, workspace_id, parent).await?
    {
        let path = db::path_of(tx, folder.node_id).await?;
        return Err(refused(&folder.repo, &path));
    }
    if let Some(folder) = inside(tx, workspace_id, node.id).await? {
        let path = db::path_of(tx, folder.node_id).await?;
        return Err(holds(&folder.repo, &path));
    }
    let busy: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM storage.nodes WHERE parent_id = $1 AND deleted_at IS NULL LIMIT 1",
    )
    .bind(node.id)
    .fetch_optional(&mut *tx)
    .await?;
    if busy.is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "not_empty",
            "The folder already holds files. A repo is mounted on an empty folder.",
        ));
    }
    sqlx::query(
        "INSERT INTO storage.repo_folders (node_id, workspace_id, repo) VALUES ($1, $2, $3) \
         ON CONFLICT (node_id) DO UPDATE SET repo = EXCLUDED.repo",
    )
    .bind(node.id)
    .bind(workspace_id)
    .bind(repo)
    .execute(&mut *tx)
    .await?;
    Ok(node)
}

/// Unmarks a folder: writes inside it are Otterflo's again. True when it was marked.
pub async fn unmark(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    node_id: Uuid,
) -> sqlx::Result<bool> {
    let done =
        sqlx::query("DELETE FROM storage.repo_folders WHERE node_id = $1 AND workspace_id = $2")
            .bind(node_id)
            .bind(workspace_id)
            .execute(conn)
            .await?;
    Ok(done.rows_affected() > 0)
}
