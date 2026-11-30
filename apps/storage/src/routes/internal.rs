//! `/internal/v1/*`: called only by the product API, with the service token.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use super::{ApiJson, ApiPath};
use crate::AppState;
use crate::auth::Service;
use crate::db;
use crate::error::{ApiError, ApiResult};
use crate::model::{Agent, Author, Node};
use crate::ops::{self, Caller, Roots};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkspace {
    workspace_id: Uuid,
    name: String,
}

/// Creates the storage side of a workspace: `201`, or `200` if it already existed.
pub async fn create_workspace(
    _: Service,
    State(state): State<AppState>,
    ApiJson(body): ApiJson<CreateWorkspace>,
) -> ApiResult<StatusCode> {
    if body.name.trim().is_empty() {
        return Err(ApiError::invalid("A workspace needs a name"));
    }
    let created = db::create_workspace(
        &mut *state.db.acquire().await?,
        body.workspace_id,
        &body.name,
    )
    .await?;
    Ok(if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    })
}

pub async fn roots(
    _: Service,
    State(state): State<AppState>,
    ApiPath(workspace_id): ApiPath<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    let mut conn = state.db.acquire().await?;
    if !db::workspace_exists(&mut conn, workspace_id).await? {
        return Err(ApiError::workspace_not_found());
    }
    let roots: Vec<Node> = db::live_roots(&mut conn, workspace_id)
        .await?
        .iter()
        .map(|row| row.to_node(format!("/{}", row.name)))
        .collect();
    Ok(Json(json!({ "roots": roots })))
}

/// Who the product API says changed a share root: a person, and an agent if any. Never a run or
/// a device: those come from an access token's `run` and `dev` claims only, so a `runId` or
/// `device` sent here is ignored.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct By {
    user_id: String,
    name: String,
    #[serde(default)]
    agent: Option<Agent>,
}

impl From<By> for Author {
    fn from(by: By) -> Self {
        Self {
            user_id: by.user_id,
            name: by.name,
            agent: by.agent,
            run_id: None,
            device: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRoot {
    root_id: Option<Uuid>,
    name: String,
    by: Option<By>,
    /// A private root (contracts/access-token.md, "Private roots"): its `rootId` must be a
    /// version-8 UUID, and only a private root's may be.
    #[serde(default)]
    private: bool,
}

/// Creates a share root (a team folder, or a private root): `201`, or `200` with the existing root
/// when `rootId` already exists.
pub async fn create_root(
    _: Service,
    State(state): State<AppState>,
    ApiPath(workspace_id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<CreateRoot>,
) -> ApiResult<(StatusCode, Json<Node>)> {
    let by = body.by.map(Author::from).unwrap_or_else(Author::system);
    match (body.private, body.root_id) {
        (true, Some(id)) if crate::auth::is_private_root(&id) => {}
        (true, _) => {
            return Err(ApiError::invalid(
                "A private root's rootId is a version-8 UUID",
            ));
        }
        (false, Some(id)) if crate::auth::is_private_root(&id) => {
            return Err(ApiError::invalid(
                "Only a private root's rootId is a version-8 UUID",
            ));
        }
        (false, _) => {}
    }
    let (written, created) =
        ops::create_root(&state, workspace_id, body.root_id, &body.name, &by).await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(written.node_json())))
}

#[derive(Deserialize)]
pub struct RenameRoot {
    name: String,
    /// Not in the contract yet: who renamed it. Defaults to the system author.
    by: Option<By>,
}

pub async fn rename_root(
    _: Service,
    State(state): State<AppState>,
    ApiPath((workspace_id, root_id)): ApiPath<(Uuid, Uuid)>,
    ApiJson(body): ApiJson<RenameRoot>,
) -> ApiResult<Json<Node>> {
    let by = body.by.map(Author::from).unwrap_or_else(Author::system);
    let caller = Caller::service(workspace_id, &by);
    let written = ops::rename(
        &state,
        &caller,
        root_id,
        Some(&body.name),
        None,
        None,
        Roots::Only,
    )
    .await?;
    Ok(Json(written.node_json()))
}

/// Archives (soft-deletes) a share root and everything in it. Archiving twice is fine.
pub async fn archive_root(
    _: Service,
    State(state): State<AppState>,
    ApiPath((workspace_id, root_id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let existing = db::any_node(&mut *state.db.acquire().await?, root_id).await?;
    match existing {
        Some(root) if root.workspace_id == workspace_id && root.is_root() => {
            if root.deleted_at.is_some() {
                return Ok(StatusCode::NO_CONTENT);
            }
        }
        _ => return Err(ApiError::not_found("Team folder not found")),
    }
    let by = Author::system();
    ops::delete(
        &state,
        &Caller::service(workspace_id, &by),
        root_id,
        Roots::Only,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Bytes and files stored: the latest versions of live files.
pub async fn usage(
    _: Service,
    State(state): State<AppState>,
    ApiPath(workspace_id): ApiPath<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    let mut conn = state.db.acquire().await?;
    if !db::workspace_exists(&mut conn, workspace_id).await? {
        return Err(ApiError::workspace_not_found());
    }
    let (file_bytes, files, uploading) = db::usage(&mut conn, workspace_id).await?;
    Ok(Json(
        json!({ "bytes": file_bytes + uploading, "files": files, "uploadingBytes": uploading }),
    ))
}

#[derive(Deserialize)]
pub struct MarkRepoFolder {
    repo: String,
}

/// Marks a folder as a repo's (contracts/github.md, "Repo mounts"): from now on the service
/// refuses writes inside it, from every client. `200` with the folder.
pub async fn mark_repo_folder(
    _: Service,
    State(state): State<AppState>,
    ApiPath((workspace_id, node_id)): ApiPath<(Uuid, Uuid)>,
    ApiJson(body): ApiJson<MarkRepoFolder>,
) -> ApiResult<Json<serde_json::Value>> {
    let mut tx = state.db.begin().await?;
    let node = crate::repo_folders::mark(&mut tx, workspace_id, node_id, &body.repo).await?;
    let path = db::path_of(&mut tx, node.id).await?;
    tx.commit().await?;
    Ok(Json(
        json!({ "nodeId": node.id, "repo": body.repo.trim(), "path": path }),
    ))
}

/// Unmarks a folder: writes inside it are allowed again. `204`, also when it wasn't marked.
pub async fn unmark_repo_folder(
    _: Service,
    State(state): State<AppState>,
    ApiPath((workspace_id, node_id)): ApiPath<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    crate::repo_folders::unmark(&mut *state.db.acquire().await?, workspace_id, node_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
