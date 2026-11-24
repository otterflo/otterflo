//! `POST /v1/grep`: a regular expression over the text files under a folder the token can read.

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use uuid::Uuid;

use super::ApiJson;
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db;
use crate::error::{ApiError, ApiResult};
use crate::grep::{self, GrepResult, Searcher, Start};
use crate::ops::{self, Caller};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrepRequest {
    /// A folder, a share root or a file. Absent: every share root the token can read.
    under: Option<Uuid>,
    pattern: String,
    #[serde(default)]
    ignore_case: bool,
    max_matches: Option<i64>,
}

pub async fn grep(
    State(state): State<AppState>,
    access: Access,
    ApiJson(request): ApiJson<GrepRequest>,
) -> ApiResult<Json<GrepResult>> {
    let limits = state.grep_limits;
    let wanted = match request.max_matches {
        None => limits.default_matches,
        Some(n) if n >= 1 && n as u64 <= limits.max_matches as u64 => n as usize,
        Some(_) => {
            return Err(ApiError::invalid(format!(
                "maxMatches is 1 to {}",
                limits.max_matches
            )));
        }
    };
    let regex = grep::compile(&request.pattern, request.ignore_case)?;
    if !access.grants.can_anywhere(Action::Read) {
        return Err(ApiError::forbidden("This token can't read any team folder"));
    }

    // One more than the limit, to tell whether there were more.
    let listed = (limits.max_files as i64).saturating_add(1);
    let mut files = {
        let mut conn = state.db.acquire().await?;
        match request.under {
            Some(id) => {
                // 404 when the token can't list the node's root, 403 when it can't read it.
                let node =
                    ops::node_for(&mut conn, &Caller::token(&access), id, Action::Read).await?;
                let path = db::path_of(&mut conn, node.id).await?;
                if node.is_file() {
                    vec![grep::FileRow {
                        id: node.id,
                        root_id: node.root_id,
                        size: node.size,
                        media_type: node.media_type.clone(),
                        path,
                    }]
                } else {
                    grep::files_under(
                        &mut conn,
                        access.workspace_id,
                        Start::Folder(node.id, &path),
                        listed,
                    )
                    .await?
                }
            }
            None => {
                let roots = access.grants.roots_with(Action::Read);
                grep::files_under(&mut conn, access.workspace_id, Start::Roots(&roots), listed)
                    .await?
            }
        }
    };
    let listed_more = files.len() > limits.max_files;
    files.truncate(limits.max_files);

    let searcher = Searcher {
        db: &state.db,
        objects: &state.objects,
        limits,
    };
    let result = searcher
        .search(
            access.workspace_id,
            files,
            listed_more,
            regex,
            wanted,
            |root| access.can(root, Action::Read),
        )
        .await?;
    Ok(Json(result))
}
