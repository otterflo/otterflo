//! Download links (`contracts/access-token.md`, "Download links"): making one with an access
//! token, and fetching the file through it with none.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use axum::http::header::{
    CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, REFERRER_POLICY,
    X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue};
use axum::response::{IntoResponse, Response};
use chrono::DateTime;
use uuid::Uuid;

use super::files::{VersionQuery, node_version, send_version};
use super::{ApiPath, ApiQuery, OCTET_STREAM};
use crate::auth::{Access, Action, Actions, Grants, ItemGrant};
use crate::downloads::{LinkError, PATH_PREFIX, Through, content_disposition};
use crate::error::{ApiError, ApiResult};
use crate::items;
use crate::model::DownloadLink;
use crate::ops::{self, Caller};
use crate::{AppState, db};

const NO_STORE: &str = "private, no-store";

/// `POST /v1/nodes/{nodeId}/download-link`: a 2-minute link to the file at `version`, else at
/// its latest version now.
pub async fn create(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
    ApiQuery(query): ApiQuery<VersionQuery>,
) -> ApiResult<Json<DownloadLink>> {
    let asked = query.checked()?;
    let mut conn = state.db.acquire().await?;
    let (node, reached) =
        ops::node_reached(&mut conn, &Caller::token(&access), node_id, Action::Read).await?;
    // Through items shared with the person: the link holds only while the file stays inside them.
    let through = reached.item().map(|item| Through {
        root: node.root_id,
        items: item.items.clone(),
    });
    if !node.is_file() {
        return Err(ApiError::not_found("That is a folder, not a file"));
    }
    let row = node_version(&mut conn, &node, asked).await?;
    drop(conn);
    let (ticket, exp) = state
        .downloads
        .mint(
            &access.author.user_id,
            access.workspace_id,
            node.id,
            row.version,
            through.as_ref(),
        )
        .map_err(|err| {
            tracing::error!(error = %err, "could not sign a download link");
            ApiError::internal()
        })?;
    let expires_at = DateTime::from_timestamp(exp as i64, 0).ok_or_else(ApiError::internal)?;
    Ok(Json(DownloadLink {
        path: format!("{PATH_PREFIX}{ticket}"),
        ticket,
        name: node.name,
        media_type: row.media_type.unwrap_or_else(|| OCTET_STREAM.to_string()),
        size: row.size,
        version: row.version,
        expires_at,
    }))
}

/// `GET /v1/downloads/{ticket}`: the version the ticket names, as an attachment. Takes no access
/// token; an `Authorization` header is ignored.
pub async fn download(
    State(state): State<AppState>,
    ticket: Result<Path<String>, PathRejection>,
    headers: HeaderMap,
) -> Response {
    let served = match ticket {
        Ok(Path(ticket)) => serve(&state, &ticket, &headers).await,
        // Percent-encoding that isn't UTF-8: no ticket looks like that.
        Err(_) => Err(LinkError::Invalid("malformed").into()),
    };
    let mut response = served.unwrap_or_else(IntoResponse::into_response);
    let headers = response.headers_mut();
    for (name, value) in [
        (CACHE_CONTROL, NO_STORE),
        (X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (CONTENT_SECURITY_POLICY, "sandbox; default-src 'none'"),
        (REFERRER_POLICY, "no-referrer"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

async fn serve(state: &AppState, ticket: &str, headers: &HeaderMap) -> ApiResult<Response> {
    let link = state.downloads.verify(ticket)?;
    let mut conn = state.db.acquire().await?;
    // Access isn't checked again: the ticket is the proof. A deleted file ends the link.
    let node = db::live_node(&mut conn, link.workspace_id, link.node_id)
        .await?
        .filter(|node| node.is_file())
        .ok_or_else(|| ApiError::not_found("The file was deleted"))?;
    // A link made through shared items ends as soon as the file leaves them (moved out, the item
    // moved out of its root, or deleted): checked now, at each fetch.
    if let Some(through) = &link.through {
        let grants = Grants {
            items: through
                .items
                .iter()
                .map(|item| ItemGrant {
                    node: *item,
                    root: through.root,
                    actions: Actions {
                        list: true,
                        read: true,
                        write: false,
                    },
                    name: "item".into(),
                })
                .collect(),
            ..Grants::default()
        };
        let inside = node.root_id == through.root
            && items::reach(&mut conn, &grants, &node).await?.is_some();
        if !inside {
            return Err(ApiError::not_found("The file is no longer shared with you"));
        }
    }
    let row = db::version(&mut conn, node.id, link.version)
        .await?
        .ok_or_else(|| ApiError::not_found("Version not found"))?;
    let mut response = send_version(state, conn, link.workspace_id, row, headers, NO_STORE).await?;
    if response.status().is_success() {
        // The file's name now. Only visible ASCII comes out, so it is always a valid value.
        let value = HeaderValue::from_str(&content_disposition(&node.name))
            .unwrap_or(HeaderValue::from_static("attachment"));
        response.headers_mut().insert(CONTENT_DISPOSITION, value);
    }
    Ok(response)
}
