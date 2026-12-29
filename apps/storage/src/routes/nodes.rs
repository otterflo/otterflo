//! `POST /v1/nodes`, `GET | PATCH | DELETE /v1/nodes/{nodeId}` and `POST /v1/nodes/{nodeId}/undelete`.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use serde::Deserialize;
use uuid::Uuid;

use super::{ApiJson, ApiPath, check_media_type, pick_media_type};
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db;
use crate::error::{ApiError, ApiResult};
use crate::model::{Node, NodeKind};
use crate::ops::{self, Caller, NewChild, Roots};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNode {
    parent_id: Uuid,
    name: String,
    kind: NodeKind,
    media_type: Option<String>,
}

/// Creates a folder, or an empty file (version 1).
pub async fn create(
    State(state): State<AppState>,
    access: Access,
    ApiJson(body): ApiJson<CreateNode>,
) -> ApiResult<(StatusCode, Json<Node>)> {
    let media_type = match body.kind {
        NodeKind::Folder => None,
        NodeKind::File => Some(match &body.media_type {
            Some(given) => check_media_type(given)?,
            None => pick_media_type(None, &body.name, None)?,
        }),
    };
    let written = ops::create_child(
        &state,
        &Caller::token(&access),
        NewChild {
            parent_id: body.parent_id,
            name: &body.name,
            kind: body.kind,
            content: None,
            media_type: media_type.as_deref(),
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(written.node_json())))
}

pub async fn get(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
) -> ApiResult<Json<Node>> {
    let mut conn = state.db.acquire().await?;
    let caller = Caller::token(&access);
    let node = ops::node_for(&mut conn, &caller, node_id, Action::List).await?;
    let path = db::path_of(&mut conn, node.id).await?;
    let path = caller.shown_path(&mut conn, &node, path).await?;
    Ok(Json(node.to_node(path)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNode {
    name: Option<String>,
    parent_id: Option<Uuid>,
    /// From the product API, for a move into another share root.
    move_ticket: Option<String>,
}

/// Renames and/or moves. A move into another share root needs a move ticket.
pub async fn update(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<UpdateNode>,
) -> ApiResult<Json<Node>> {
    if body.name.is_none() && body.parent_id.is_none() {
        return Err(ApiError::invalid(
            "Give a new name, a new parentId, or both",
        ));
    }
    let written = ops::rename(
        &state,
        &Caller::token(&access),
        node_id,
        body.name.as_deref(),
        body.parent_id,
        body.move_ticket.as_deref(),
        Roots::Excluded,
    )
    .await?;
    Ok(Json(written.node_json()))
}

pub async fn delete(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
) -> ApiResult<StatusCode> {
    ops::delete(&state, &Caller::token(&access), node_id, Roots::Excluded).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Brings back a deleted file or folder, with what was deleted with it.
pub async fn undelete(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
) -> ApiResult<(StatusCode, Json<Node>)> {
    let written = ops::undelete(&state, &Caller::token(&access), node_id).await?;
    Ok((StatusCode::CREATED, Json(written.node_json())))
}
