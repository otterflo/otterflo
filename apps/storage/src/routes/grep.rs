//! `POST /v1/grep`: a regular expression over the text files under a folder the token can read,
//! every one of them or the API index's candidates; and `POST /v1/grep/plan`: the literals a
//! match must contain, for that index (contracts/storage-api.yaml).

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::ApiJson;
use crate::AppState;
use crate::auth::{Access, Action, RootFilter};
use crate::db;
use crate::error::{ApiError, ApiResult};
use crate::grep::{self, GrepResult, Mode, Searcher, Start};
use crate::grep_literals;
use crate::ops::Caller;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrepRequest {
    /// A folder, a share root or a file. Absent: every share root the token can read.
    under: Option<Uuid>,
    pattern: String,
    #[serde(default)]
    ignore_case: bool,
    max_matches: Option<i64>,
    /// Only these files (the API index's candidates), wherever they are now, plus `since`'s.
    candidates: Option<Vec<Uuid>>,
    /// With `candidates`: also every file whose last change is after this change event.
    since: Option<i64>,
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
    if let Some(candidates) = &request.candidates
        && candidates.len() > limits.max_candidates
    {
        return Err(ApiError::invalid(format!(
            "candidates is at most {} files",
            limits.max_candidates
        )));
    }
    match request.since {
        Some(_) if request.candidates.is_none() => {
            return Err(ApiError::invalid("since goes with candidates"));
        }
        Some(since) if since < 0 => {
            return Err(ApiError::invalid("since is a change event number"));
        }
        _ => {}
    }
    let regex = grep::compile(&request.pattern, request.ignore_case)?;
    if !access.grants.can_anywhere(Action::Read) {
        return Err(ApiError::forbidden("This token can't read any team folder"));
    }
    let readable = access.grants.roots_with(Action::Read);

    let searcher = Searcher {
        db: &state.db,
        objects: &state.objects,
        limits,
    };
    let can_read = |root| access.can(root, Action::Read);
    // One more than the limit, to tell whether there were more.
    let listed = (limits.max_files as i64).saturating_add(1);

    let mut conn = state.db.acquire().await?;
    // Where the search starts: a folder (or root) and its path, every readable root, or one file.
    let mut folder: Option<(Uuid, Uuid, String)> = None;
    if let Some(id) = request.under {
        // 404 when the token can't list the node's root, 403 when it can't read it. Roots only:
        // items shared with the person aren't searched (`contracts/person-shares.md`).
        let node = db::live_node(&mut conn, access.workspace_id, id)
            .await?
            .ok_or_else(ApiError::node_not_found)?;
        Caller::token(&access).authorize(&node, Action::Read)?;
        let path = db::path_of(&mut conn, node.id).await?;
        if node.is_file() {
            let file = grep::FileRow {
                id: node.id,
                root_id: node.root_id,
                size: node.size,
                media_type: node.media_type.clone(),
                path,
            };
            drop(conn);
            let result = searcher
                .search(
                    access.workspace_id,
                    vec![file],
                    false,
                    regex,
                    wanted,
                    can_read,
                )
                .await?;
            return Ok(Json(result));
        }
        folder = Some((node.id, node.root_id, path));
    }
    let start = match &folder {
        Some((id, _, path)) => Start::Folder(*id, path),
        None => Start::Roots(&readable),
    };

    if let Some(mut ids) = request.candidates {
        let mut fresh_overflow = false;
        if let Some(since) = request.since {
            // Files the index may not have caught up with yet, read whatever it says.
            let scope = match &folder {
                Some((_, root, _)) => RootFilter::Only(vec![*root]),
                None => readable.clone(),
            };
            let limit = (limits.max_fresh as i64).saturating_add(1);
            let fresh =
                grep::changed_files(&mut conn, access.workspace_id, since, &scope, limit).await?;
            fresh_overflow = fresh.len() > limits.max_fresh;
            ids.extend(fresh);
        }
        if !fresh_overflow {
            ids.sort_unstable();
            ids.dedup();
            let files = grep::files_by_id(&mut conn, access.workspace_id, &ids, start).await?;
            drop(conn);
            let mut result = searcher
                .search(access.workspace_id, files, false, regex, wanted, can_read)
                .await?;
            result.mode = Mode::Candidates;
            return Ok(Json(result));
        }
        // The index is too far behind to narrow anything: every file, as without candidates.
    }

    let mut files = grep::files_under(&mut conn, access.workspace_id, start, listed).await?;
    drop(conn);
    let listed_more = files.len() > limits.max_files;
    files.truncate(limits.max_files);
    let result = searcher
        .search(
            access.workspace_id,
            files,
            listed_more,
            regex,
            wanted,
            can_read,
        )
        .await?;
    Ok(Json(result))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanRequest {
    pattern: String,
    #[serde(default)]
    ignore_case: bool,
    /// The last change event the caller's index applied: says whether a folder moved since.
    since: Option<i64>,
}

/// `POST /v1/grep/plan`: what every text holding a match contains, as grep would run the
/// pattern, and whether folders moved after `since`.
pub async fn plan(
    State(state): State<AppState>,
    access: Access,
    ApiJson(request): ApiJson<PlanRequest>,
) -> ApiResult<Json<Value>> {
    // The same checks as a search: a pattern this refuses, grep refuses too.
    grep::compile(&request.pattern, request.ignore_case)?;
    if !access.grants.can_anywhere(Action::Read) {
        return Err(ApiError::forbidden("This token can't read any team folder"));
    }
    let query = grep_literals::plan(&request.pattern, request.ignore_case)
        .unwrap_or(grep_literals::Query::All);
    let folders_moved = match request.since {
        Some(since) if since < 0 => {
            return Err(ApiError::invalid("since is a change event number"));
        }
        Some(since) => {
            let mut conn = state.db.acquire().await?;
            let roots = access.grants.roots_with(Action::Read);
            grep::folders_moved(&mut conn, access.workspace_id, since, &roots).await?
        }
        None => false,
    };
    Ok(Json(
        json!({ "query": query.to_json(), "foldersMoved": folders_moved }),
    ))
}
