//! File content, versions, Rewind and manifests.

use std::io;
use std::ops::Range;

use axum::Json;
use axum::body::Body;
use axum::extract::State;
use axum::http::header::{
    ACCEPT_RANGES, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, IF_NONE_MATCH,
    IF_RANGE, RANGE,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use bytes::Bytes;
use futures::StreamExt;
use otterflo_chunk::{Manifest, ManifestChunk};
use serde::Deserialize;
use serde_json::json;
use sqlx::pool::PoolConnection;
use sqlx::{PgConnection, Postgres};
use uuid::Uuid;

use super::{ApiJson, ApiPath, ApiQuery, pick_media_type};
use crate::auth::{Access, Action};
use crate::db::{self, NodeRow, VersionRow};
use crate::error::{ApiError, ApiResult};
use crate::model::CommitResult;
use crate::ops::{self, Caller, NewChild, SaveVersion};
use crate::{AppState, ingest, names, objects};

/// Chunks fetched ahead of the one being sent.
const PREFETCH: usize = 2;

const IMMUTABLE: &str = "private, max-age=31536000, immutable";
const REVALIDATE: &str = "private, no-cache";

#[derive(Deserialize)]
pub struct VersionQuery {
    version: Option<i32>,
}

impl VersionQuery {
    pub(super) fn checked(&self) -> ApiResult<Option<i32>> {
        match self.version {
            Some(v) if v < 1 => Err(ApiError::invalid("Versions count from 1")),
            other => Ok(other),
        }
    }
}

/// A file's version: the latest, or the one asked for.
async fn file_version(
    conn: &mut sqlx::PgConnection,
    access: &Access,
    node_id: Uuid,
    version: Option<i32>,
) -> ApiResult<VersionRow> {
    let node = ops::file_for(conn, &Caller::token(access), node_id, Action::Read).await?;
    node_version(conn, &node, version).await
}

/// A file node's version: the latest, or the one asked for.
pub(super) async fn node_version(
    conn: &mut sqlx::PgConnection,
    node: &NodeRow,
    version: Option<i32>,
) -> ApiResult<VersionRow> {
    let number = version.or(node.version).unwrap_or(1);
    db::version(conn, node.id, number)
        .await?
        .ok_or_else(|| ApiError::not_found("Version not found"))
}

/// Streams a version's bytes, or one range of them.
pub async fn read(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
    ApiQuery(query): ApiQuery<VersionQuery>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let asked = query.checked()?;
    let mut conn = state.db.acquire().await?;
    let row = file_version(&mut conn, &access, node_id, asked).await?;
    let cache = if asked.is_some() {
        IMMUTABLE
    } else {
        REVALIDATE
    };
    send_version(&state, conn, access.workspace_id, row, &headers, cache).await
}

/// Answers a `GET` for a version's bytes, with its `ETag`, `X-Otterflo-Version` and `cache` as
/// `Cache-Control`: `304` when `If-None-Match` matches, one `Range` (`206`, or `416`), else the
/// whole content. `conn` is released before the chunks stream.
pub(super) async fn send_version(
    state: &AppState,
    mut conn: PoolConnection<Postgres>,
    workspace_id: Uuid,
    row: VersionRow,
    headers: &HeaderMap,
    cache: &str,
) -> ApiResult<Response> {
    let etag = format!("\"{}\"", db::hex(&row.content_hash));
    let common = [
        (ETAG, etag.clone()),
        (CACHE_CONTROL, cache.to_string()),
        (ACCEPT_RANGES, "bytes".to_string()),
    ];

    if matches_any(headers.get(IF_NONE_MATCH), &etag) {
        let mut response = StatusCode::NOT_MODIFIED.into_response();
        set_headers(&mut response, &common, row.version);
        return Ok(response);
    }

    let size = row.size as u64;
    let (status, range) = match byte_range(headers.get(RANGE), headers.get(IF_RANGE), &etag, size) {
        ByteRange::Full => (StatusCode::OK, 0..size),
        ByteRange::Part(range) => (StatusCode::PARTIAL_CONTENT, range),
        ByteRange::Unsatisfiable => {
            let mut response = ApiError::new(
                StatusCode::RANGE_NOT_SATISFIABLE,
                "invalid",
                "Range not satisfiable",
            )
            .into_response();
            set_headers(&mut response, &common, row.version);
            if let Ok(value) = HeaderValue::from_str(&format!("bytes */{size}")) {
                response.headers_mut().insert(CONTENT_RANGE, value);
            }
            return Ok(response);
        }
    };

    let body = match &row.inline_data {
        Some(data) => Body::from(Bytes::copy_from_slice(
            &data[range.start as usize..range.end as usize],
        )),
        None => {
            let chunks = db::version_chunks(&mut conn, row.id).await?;
            drop(conn);
            stream_chunks(state, workspace_id, chunks, range.clone())
        }
    };
    let mut response = Response::new(body);
    *response.status_mut() = status;
    set_headers(&mut response, &common, row.version);
    let headers = response.headers_mut();
    let media_type = row
        .media_type
        .as_deref()
        .unwrap_or("application/octet-stream");
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_str(media_type)
            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(CONTENT_LENGTH, HeaderValue::from(range.end - range.start));
    if status == StatusCode::PARTIAL_CONTENT
        && let Ok(value) =
            HeaderValue::from_str(&format!("bytes {}-{}/{size}", range.start, range.end - 1))
    {
        headers.insert(CONTENT_RANGE, value);
    }
    Ok(response)
}

fn set_headers(response: &mut Response, common: &[(axum::http::HeaderName, String)], version: i32) {
    let headers = response.headers_mut();
    for (name, value) in common {
        if let Ok(value) = HeaderValue::from_str(value) {
            headers.insert(name.clone(), value);
        }
    }
    headers.insert("x-otterflo-version", HeaderValue::from(version));
}

/// Fetches the chunks overlapping `range` and streams exactly those bytes.
fn stream_chunks(
    state: &AppState,
    workspace_id: Uuid,
    chunks: Vec<ManifestChunk>,
    range: Range<u64>,
) -> Body {
    let parts: Vec<(ManifestChunk, Option<Range<u64>>)> = chunks
        .into_iter()
        .filter_map(|chunk| {
            let end = chunk.offset + chunk.size;
            if end <= range.start || chunk.offset >= range.end {
                return None;
            }
            let from = range.start.max(chunk.offset) - chunk.offset;
            let to = range.end.min(end) - chunk.offset;
            let part = (from != 0 || to != chunk.size).then_some(from..to);
            Some((chunk, part))
        })
        .collect();
    let objects = state.objects.clone();
    let stream = futures::stream::iter(parts)
        .map(move |(chunk, part)| {
            let objects = objects.clone();
            async move {
                let expected = part.as_ref().map_or(chunk.size, |p| p.end - p.start);
                let data = objects::get_chunk(&objects, workspace_id, &chunk.hash, part)
                    .await
                    .map_err(|err| {
                        tracing::error!(error = %err, hash = %chunk.hash, "could not read a chunk");
                        io::Error::other(err)
                    })?;
                if data.len() as u64 != expected {
                    tracing::error!(hash = %chunk.hash, got = data.len(), expected, "chunk has the wrong length");
                    return Err(io::Error::other("chunk has the wrong length"));
                }
                Ok::<Bytes, io::Error>(data)
            }
        })
        .buffered(PREFETCH);
    Body::from_stream(stream)
}

/// Whether an `If-None-Match` header matches `etag` (weak comparison, `*` matches anything).
fn matches_any(header: Option<&HeaderValue>, etag: &str) -> bool {
    let Some(text) = header.and_then(|v| v.to_str().ok()) else {
        return false;
    };
    text.split(',')
        .map(|tag| tag.trim().trim_start_matches("W/"))
        .any(|tag| tag == "*" || tag == etag)
}

#[derive(Debug, PartialEq, Eq)]
enum ByteRange {
    Full,
    Part(Range<u64>),
    Unsatisfiable,
}

/// Reads a single `Range: bytes=…`. Several ranges, a malformed header or a stale `If-Range`
/// get the whole content, as RFC 9110 allows.
fn byte_range(
    range: Option<&HeaderValue>,
    if_range: Option<&HeaderValue>,
    etag: &str,
    size: u64,
) -> ByteRange {
    let Some(text) = range.and_then(|v| v.to_str().ok()) else {
        return ByteRange::Full;
    };
    if let Some(condition) = if_range
        && condition.to_str().ok().map(str::trim) != Some(etag)
    {
        return ByteRange::Full;
    }
    let Some(spec) = text.trim().strip_prefix("bytes=") else {
        return ByteRange::Full;
    };
    if spec.contains(',') {
        return ByteRange::Full;
    }
    let Some((first, last)) = spec.trim().split_once('-') else {
        return ByteRange::Full;
    };
    let (first, last) = (first.trim(), last.trim());
    if first.is_empty() {
        // The last N bytes.
        let Ok(suffix) = last.parse::<u64>() else {
            return ByteRange::Full;
        };
        if suffix == 0 || size == 0 {
            return ByteRange::Unsatisfiable;
        }
        return ByteRange::Part(size.saturating_sub(suffix)..size);
    }
    let Ok(start) = first.parse::<u64>() else {
        return ByteRange::Full;
    };
    let end = if last.is_empty() {
        size
    } else {
        match last.parse::<u64>() {
            Ok(last) if last >= start => last.saturating_add(1).min(size),
            _ => return ByteRange::Full,
        }
    };
    if start >= size {
        return ByteRange::Unsatisfiable;
    }
    ByteRange::Part(start..end)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteQuery {
    base_version: i32,
}

/// `409` with the newest version when that isn't the one the client last saw. Asked early, so a
/// change that can't be made costs little; `ops::save_version` asks again as it writes.
async fn refuse_stale(conn: &mut PgConnection, node: &NodeRow, base_version: i32) -> ApiResult<()> {
    if node.version == Some(base_version) {
        return Ok(());
    }
    let latest = db::version(conn, node.id, node.version.unwrap_or(1))
        .await?
        .ok_or_else(ApiError::internal)?;
    Err(ApiError::conflict(latest.to_version()))
}

/// Saves new content for a file; the server chunks the body.
pub async fn write(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
    ApiQuery(query): ApiQuery<WriteQuery>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult<Json<CommitResult>> {
    if query.base_version < 1 {
        return Err(ApiError::invalid("baseVersion counts from 1"));
    }
    let caller = Caller::token(&access);
    // Refuse before reading the body when it can't be saved anyway.
    let node = {
        let mut conn = state.db.acquire().await?;
        let node = ops::file_for(&mut conn, &caller, node_id, Action::Write).await?;
        refuse_stale(&mut conn, &node, query.base_version).await?;
        node
    };
    let media_type = pick_media_type(
        headers.get(CONTENT_TYPE),
        &node.name,
        node.media_type.as_deref(),
    )?;
    let content = ingest::ingest(&state, access.workspace_id, body).await?;
    let written = ops::save_version(
        &state,
        &caller,
        SaveVersion {
            node_id,
            base_version: Some(query.base_version),
            content: &content,
            media_type: Some(&media_type),
            restored_from: None,
            editors: &[],
        },
    )
    .await?;
    Ok(Json(written.commit_result()?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateQuery {
    parent_id: Uuid,
    name: String,
}

/// Creates a file with content; the server chunks the body.
pub async fn create(
    State(state): State<AppState>,
    access: Access,
    ApiQuery(query): ApiQuery<CreateQuery>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult<(StatusCode, Json<CommitResult>)> {
    names::validate(&query.name)?;
    let caller = Caller::token(&access);
    {
        let mut conn = state.db.acquire().await?;
        let parent = ops::folder_for(&mut conn, &caller, query.parent_id).await?;
        if db::child_by_key(&mut conn, parent.id, &names::name_key(&query.name))
            .await?
            .is_some()
        {
            return Err(ApiError::name_taken(&query.name));
        }
    }
    let media_type = pick_media_type(headers.get(CONTENT_TYPE), &query.name, None)?;
    let content = ingest::ingest(&state, access.workspace_id, body).await?;
    let written = ops::create_child(
        &state,
        &caller,
        NewChild {
            parent_id: query.parent_id,
            name: &query.name,
            kind: crate::model::NodeKind::File,
            content: Some(&content),
            media_type: Some(&media_type),
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(written.commit_result()?)))
}

/// A file's versions, newest first.
pub async fn versions(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
) -> ApiResult<Json<serde_json::Value>> {
    let mut conn = state.db.acquire().await?;
    let node = ops::file_for(&mut conn, &Caller::token(&access), node_id, Action::Read).await?;
    let versions: Vec<_> = db::versions(&mut conn, node.id)
        .await?
        .iter()
        .map(VersionRow::to_version)
        .collect();
    Ok(Json(json!({ "versions": versions })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBody {
    version: i32,
    /// The version the client last saw, as on a save. Without it nothing is checked.
    base_version: Option<i32>,
}

/// Rewind: adds a new version with an earlier version's content. With `baseVersion`, only while
/// that is still the newest one.
pub async fn restore(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
    ApiJson(body): ApiJson<RestoreBody>,
) -> ApiResult<Json<CommitResult>> {
    if body.version < 1 {
        return Err(ApiError::invalid("Versions count from 1"));
    }
    if body.base_version.is_some_and(|base| base < 1) {
        return Err(ApiError::invalid("baseVersion counts from 1"));
    }
    let caller = Caller::token(&access);
    let (old, content) = {
        let mut conn = state.db.acquire().await?;
        let node = ops::file_for(&mut conn, &caller, node_id, Action::Write).await?;
        if let Some(base) = body.base_version {
            refuse_stale(&mut conn, &node, base).await?;
        }
        let old = db::version(&mut conn, node.id, body.version)
            .await?
            .ok_or_else(|| ApiError::not_found("Version not found"))?;
        let content = db::version_content(&mut conn, &old).await?;
        (old, content)
    };
    let written = ops::save_version(
        &state,
        &caller,
        SaveVersion {
            node_id,
            base_version: body.base_version,
            content: &content,
            media_type: old.media_type.as_deref(),
            restored_from: Some(old.version),
            editors: &[],
        },
    )
    .await?;
    Ok(Json(written.commit_result()?))
}

/// How a version is stored, for sync clients.
pub async fn manifest(
    State(state): State<AppState>,
    access: Access,
    ApiPath(node_id): ApiPath<Uuid>,
    ApiQuery(query): ApiQuery<VersionQuery>,
) -> ApiResult<Json<Manifest>> {
    let asked = query.checked()?;
    let mut conn = state.db.acquire().await?;
    let row = file_version(&mut conn, &access, node_id, asked).await?;
    let content = db::version_content(&mut conn, &row).await?;
    Ok(Json(Manifest::new(
        node_id.to_string(),
        row.version as u64,
        &content,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn range(header: &str, size: u64) -> ByteRange {
        byte_range(
            Some(&HeaderValue::from_str(header).unwrap()),
            None,
            "\"e\"",
            size,
        )
    }

    #[test]
    fn ranges() {
        assert_eq!(byte_range(None, None, "\"e\"", 10), ByteRange::Full);
        assert_eq!(range("bytes=0-4", 10), ByteRange::Part(0..5));
        assert_eq!(range("bytes=5-", 10), ByteRange::Part(5..10));
        assert_eq!(range("bytes=-3", 10), ByteRange::Part(7..10));
        assert_eq!(range("bytes=-30", 10), ByteRange::Part(0..10));
        assert_eq!(range("bytes=8-100", 10), ByteRange::Part(8..10));
        assert_eq!(range("bytes=10-", 10), ByteRange::Unsatisfiable);
        assert_eq!(range("bytes=0-", 0), ByteRange::Unsatisfiable);
        assert_eq!(range("bytes=-0", 10), ByteRange::Unsatisfiable);
        assert_eq!(range("bytes=5-3", 10), ByteRange::Full);
        assert_eq!(range("bytes=0-1,4-5", 10), ByteRange::Full);
        assert_eq!(range("items=0-1", 10), ByteRange::Full);
        let stale = HeaderValue::from_static("\"old\"");
        let header = HeaderValue::from_static("bytes=0-1");
        assert_eq!(
            byte_range(Some(&header), Some(&stale), "\"e\"", 10),
            ByteRange::Full
        );
        let fresh = HeaderValue::from_static("\"e\"");
        assert_eq!(
            byte_range(Some(&header), Some(&fresh), "\"e\"", 10),
            ByteRange::Part(0..2)
        );
    }

    #[test]
    fn if_none_match() {
        let etag = "\"abc\"";
        assert!(matches_any(
            Some(&HeaderValue::from_static("\"abc\"")),
            etag
        ));
        assert!(matches_any(
            Some(&HeaderValue::from_static("W/\"abc\"")),
            etag
        ));
        assert!(matches_any(
            Some(&HeaderValue::from_static("\"x\", \"abc\"")),
            etag
        ));
        assert!(matches_any(Some(&HeaderValue::from_static("*")), etag));
        assert!(!matches_any(Some(&HeaderValue::from_static("\"x\"")), etag));
        assert!(!matches_any(None, etag));
    }
}
