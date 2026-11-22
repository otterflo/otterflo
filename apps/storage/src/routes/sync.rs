//! The sync-client upload path: `POST /v1/uploads`, `PUT | GET /v1/chunks/{hash}` and
//! `POST /v1/commit`. Clients chunk with `otterflo-chunk`, upload what the server is missing,
//! then commit the chunk list.

use std::collections::HashSet;

use axum::Json;
use axum::body::Body;
use axum::extract::State;
use axum::http::header::{CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE, ETAG};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use base64::Engine;
use base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT;
use bytes::{Bytes, BytesMut};
use futures::{StreamExt, TryStreamExt};
use object_store::ObjectStoreExt;
use otterflo_chunk::{ChunkRef, Content, Hash, Hasher, INLINE_MAX, Layout, MAX_CHUNK_SIZE};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use super::{ApiJson, ApiPath, MAX_CHUNKS_PER_REQUEST, check_media_type, pick_media_type};
use crate::auth::{Access, Action, RootFilter};
use crate::error::{ApiError, ApiResult};
use crate::model::{CommitResult, NodeKind};
use crate::ops::{self, Caller, NewChild, SaveVersion};
use crate::{AppState, db, names, objects};

/// Chunks read back at once when hashing a committed file.
const PARALLEL_READS: usize = 4;

fn parse_hash(text: &str) -> ApiResult<Hash> {
    Hash::from_hex(text)
        .map_err(|_| ApiError::invalid("A chunk hash is 64 lowercase hex characters"))
}

fn check_chunk_list(chunks: &[ChunkRef]) -> ApiResult<()> {
    if chunks.len() > MAX_CHUNKS_PER_REQUEST {
        return Err(ApiError::too_large(format!(
            "At most {MAX_CHUNKS_PER_REQUEST} chunks per request"
        )));
    }
    if let Some(bad) = chunks
        .iter()
        .find(|c| c.size == 0 || c.size > MAX_CHUNK_SIZE as u64)
    {
        return Err(ApiError::invalid(format!(
            "Chunk {} is {} bytes; chunks are 1 to {MAX_CHUNK_SIZE} bytes",
            bad.hash, bad.size
        )));
    }
    Ok(())
}

fn require_write_somewhere(access: &Access) -> ApiResult<()> {
    if access.grants.can_anywhere(Action::Write) {
        Ok(())
    } else {
        Err(ApiError::forbidden("This token can't upload"))
    }
}

/// The chunks of `wanted` the workspace doesn't have yet, each once, in request order.
async fn missing_chunks(
    conn: &mut sqlx::PgConnection,
    workspace_id: Uuid,
    wanted: &[ChunkRef],
) -> ApiResult<Vec<Hash>> {
    let mut seen = HashSet::new();
    let unique: Vec<ChunkRef> = wanted
        .iter()
        .copied()
        .filter(|c| seen.insert(c.hash))
        .collect();
    let hashes: Vec<Hash> = unique.iter().map(|c| c.hash).collect();
    let stored = db::stored_chunks(conn, workspace_id, &hashes).await?;
    let mut missing = Vec::new();
    for chunk in unique {
        match stored.get(&chunk.hash) {
            None => missing.push(chunk.hash),
            Some(&size) if size != chunk.size => {
                return Err(ApiError::invalid(format!(
                    "Chunk {} is {size} bytes, not {}",
                    chunk.hash, chunk.size
                )));
            }
            Some(_) => {}
        }
    }
    Ok(missing)
}

#[derive(Deserialize)]
pub struct UploadsBody {
    chunks: Vec<ChunkRef>,
}

/// Which of these chunks should the client upload?
pub async fn uploads(
    State(state): State<AppState>,
    access: Access,
    ApiJson(body): ApiJson<UploadsBody>,
) -> ApiResult<Json<serde_json::Value>> {
    require_write_somewhere(&access)?;
    check_chunk_list(&body.chunks)?;
    let mut conn = state.db.acquire().await?;
    if !db::workspace_exists(&mut conn, access.workspace_id).await? {
        return Err(ApiError::workspace_not_found());
    }
    let missing = missing_chunks(&mut conn, access.workspace_id, &body.chunks).await?;
    let missing: Vec<String> = missing.iter().map(Hash::to_hex).collect();
    Ok(Json(json!({ "missing": missing })))
}

/// Stores one chunk after checking it hashes to `hash`.
pub async fn put_chunk(
    State(state): State<AppState>,
    access: Access,
    ApiPath(hash): ApiPath<String>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult<StatusCode> {
    require_write_somewhere(&access)?;
    let hash = parse_hash(&hash)?;
    let declared = headers
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|len| len > MAX_CHUNK_SIZE as u64) {
        return Err(chunk_too_large());
    }
    {
        let mut conn = state.db.acquire().await?;
        if !db::workspace_exists(&mut conn, access.workspace_id).await? {
            return Err(ApiError::workspace_not_found());
        }
        if db::chunk_size(&mut conn, access.workspace_id, &hash)
            .await?
            .is_some()
        {
            return Ok(StatusCode::NO_CONTENT);
        }
    }
    let data = read_limited(body, MAX_CHUNK_SIZE).await?;
    if data.is_empty() {
        return Err(ApiError::invalid("A chunk is at least 1 byte"));
    }
    if Hash::of(&data) != hash {
        return Err(ApiError::hash_mismatch(
            "The body does not hash to the chunk's hash",
        ));
    }
    let size = data.len() as u64;
    objects::put_chunk(&state.objects, access.workspace_id, &hash, data).await?;
    let inserted = db::insert_chunk(
        &mut *state.db.acquire().await?,
        access.workspace_id,
        &hash,
        size,
    )
    .await?;
    Ok(if inserted {
        StatusCode::CREATED
    } else {
        StatusCode::NO_CONTENT
    })
}

fn chunk_too_large() -> ApiError {
    ApiError::too_large(format!("A chunk is at most {MAX_CHUNK_SIZE} bytes"))
}

async fn read_limited(body: Body, limit: usize) -> ApiResult<Bytes> {
    let mut stream = body.into_data_stream();
    let mut data = BytesMut::new();
    while let Some(frame) = stream.next().await {
        let frame = frame.map_err(|_| ApiError::invalid("Could not read the request body"))?;
        if data.len() + frame.len() > limit {
            return Err(chunk_too_large());
        }
        data.extend_from_slice(&frame);
    }
    Ok(data.freeze())
}

/// Downloads one chunk. Chunks never change, so the response is cacheable forever.
pub async fn get_chunk(
    State(state): State<AppState>,
    access: Access,
    ApiPath(hash): ApiPath<String>,
) -> ApiResult<Response> {
    let hash = parse_hash(&hash)?;
    let missing = || ApiError::not_found("Chunk not found");
    let size = {
        let mut conn = state.db.acquire().await?;
        let size = db::chunk_size(&mut conn, access.workspace_id, &hash)
            .await?
            .ok_or_else(missing)?;
        // Only chunks of files the token may read.
        match access.grants.roots_with(Action::Read) {
            RootFilter::All => {}
            RootFilter::Only(roots) => {
                if roots.is_empty()
                    || !db::chunk_in_roots(&mut conn, access.workspace_id, &hash, &roots).await?
                {
                    return Err(missing());
                }
            }
        }
        size
    };
    let object = match state
        .objects
        .get(&objects::chunk_path(access.workspace_id, &hash))
        .await
    {
        Ok(object) => object,
        Err(object_store::Error::NotFound { .. }) => {
            tracing::error!(%hash, "a recorded chunk is missing from object storage");
            return Err(missing());
        }
        Err(err) => return Err(err.into()),
    };
    let stream = object.into_stream().map_err(std::io::Error::other);
    let mut response = Response::new(Body::from_stream(stream));
    let headers = response.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    headers.insert(CONTENT_LENGTH, HeaderValue::from(size));
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    if let Ok(etag) = HeaderValue::from_str(&format!("\"{hash}\"")) {
        headers.insert(ETAG, etag);
    }
    Ok(response)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitBody {
    node_id: Option<Uuid>,
    parent_id: Option<Uuid>,
    name: Option<String>,
    #[serde(default)]
    base_version: Option<i32>,
    size: u64,
    media_type: Option<String>,
    content_hash: Option<Hash>,
    inline: Option<String>,
    chunks: Option<Vec<ChunkRef>>,
}

enum Target {
    Existing { node_id: Uuid, base_version: i32 },
    New { parent_id: Uuid, name: String },
}

/// Commits a new version (or a new file) from uploaded chunks or inline content.
pub async fn commit(
    State(state): State<AppState>,
    access: Access,
    ApiJson(body): ApiJson<CommitBody>,
) -> ApiResult<(StatusCode, Json<CommitResult>)> {
    let caller = Caller::token(&access);
    let target = match (body.node_id, body.parent_id, body.name) {
        (Some(node_id), None, None) => Target::Existing {
            node_id,
            base_version: body
                .base_version
                .ok_or_else(|| ApiError::invalid("baseVersion is required for an existing file"))?,
        },
        (None, Some(parent_id), Some(name)) => {
            if body.base_version.is_some() {
                return Err(ApiError::invalid("baseVersion is null for a new file"));
            }
            names::validate(&name)?;
            Target::New { parent_id, name }
        }
        _ => {
            return Err(ApiError::invalid(
                "Give either nodeId, or parentId and name",
            ));
        }
    };

    // Refuse early what can't be committed anyway, before reading chunks back.
    let previous_media_type = {
        let mut conn = state.db.acquire().await?;
        match &target {
            Target::Existing {
                node_id,
                base_version,
            } => {
                let node = ops::file_for(&mut conn, &caller, *node_id, Action::Write).await?;
                if node.version != Some(*base_version) {
                    let latest = db::version(&mut conn, node.id, node.version.unwrap_or(1))
                        .await?
                        .ok_or_else(ApiError::internal)?;
                    return Err(ApiError::conflict(latest.to_version()));
                }
                Some((node.name, node.media_type))
            }
            Target::New { parent_id, name } => {
                let parent = ops::folder_for(&mut conn, &caller, *parent_id).await?;
                if db::child_by_key(&mut conn, parent.id, &names::name_key(name))
                    .await?
                    .is_some()
                {
                    return Err(ApiError::name_taken(name));
                }
                None
            }
        }
    };

    let content = match (body.inline, body.chunks) {
        (Some(_), Some(_)) => {
            return Err(ApiError::invalid("Give either inline or chunks, not both"));
        }
        (Some(text), None) => {
            let data = STANDARD_PAD_INDIFFERENT
                .decode(text.as_bytes())
                .map_err(|_| ApiError::invalid("inline is not base64"))?;
            if data.len() > INLINE_MAX {
                return Err(ApiError::too_large(format!(
                    "Inline content is at most {INLINE_MAX} bytes; upload chunks instead"
                )));
            }
            if data.len() as u64 != body.size {
                return Err(ApiError::invalid(format!(
                    "size is {} but inline holds {} bytes",
                    body.size,
                    data.len()
                )));
            }
            Content::inline(data)
        }
        (None, Some(chunks)) => {
            chunked_content(&state, access.workspace_id, body.size, chunks).await?
        }
        (None, None) if body.size == 0 => Content::empty(),
        (None, None) => return Err(ApiError::invalid("Give inline or chunks")),
    };
    if let Some(expected) = body.content_hash
        && expected != content.hash
    {
        return Err(ApiError::hash_mismatch(
            "The content does not match contentHash",
        ));
    }

    match target {
        Target::Existing {
            node_id,
            base_version,
        } => {
            let (name, previous) = previous_media_type.unwrap_or_default();
            let media_type = match &body.media_type {
                Some(given) => check_media_type(given)?,
                None => pick_media_type(None, &name, previous.as_deref())?,
            };
            let written = ops::save_version(
                &state,
                &caller,
                SaveVersion {
                    node_id,
                    base_version: Some(base_version),
                    content: &content,
                    media_type: Some(&media_type),
                    restored_from: None,
                },
            )
            .await?;
            Ok((StatusCode::OK, Json(written.commit_result()?)))
        }
        Target::New { parent_id, name } => {
            let media_type = match &body.media_type {
                Some(given) => check_media_type(given)?,
                None => pick_media_type(None, &name, None)?,
            };
            let written = ops::create_child(
                &state,
                &caller,
                NewChild {
                    parent_id,
                    name: &name,
                    kind: NodeKind::File,
                    content: Some(&content),
                    media_type: Some(&media_type),
                },
            )
            .await?;
            Ok((StatusCode::CREATED, Json(written.commit_result()?)))
        }
    }
}

/// Checks a committed chunk list and computes its content hash from the stored chunks.
async fn chunked_content(
    state: &AppState,
    workspace_id: Uuid,
    size: u64,
    chunks: Vec<ChunkRef>,
) -> ApiResult<Content> {
    check_chunk_list(&chunks)?;
    let layout = Content {
        size,
        hash: Hash::from_bytes([0; 32]),
        layout: Layout::Chunks(chunks),
    };
    layout
        .validate()
        .map_err(|err| ApiError::invalid(err.to_string()))?;
    let Layout::Chunks(chunks) = layout.layout else {
        unreachable!("built as chunks above");
    };
    let missing = missing_chunks(&mut *state.db.acquire().await?, workspace_id, &chunks).await?;
    if !missing.is_empty() {
        let listed: Vec<String> = missing.iter().take(3).map(Hash::to_hex).collect();
        let more = if missing.len() > 3 { ", …" } else { "" };
        return Err(ApiError::missing_chunks(format!(
            "{} chunks are not uploaded yet: {}{more}",
            missing.len(),
            listed.join(", ")
        )));
    }
    // contentHash covers the whole file, so the server reads the chunks back to compute it.
    let objects = state.objects.clone();
    let mut reads = futures::stream::iter(chunks.clone())
        .map(|chunk| {
            let objects = objects.clone();
            async move {
                let data = objects::get_chunk(&objects, workspace_id, &chunk.hash, None).await?;
                Ok::<_, ApiError>((chunk, data))
            }
        })
        .buffered(PARALLEL_READS);
    let mut hasher = Hasher::new();
    while let Some(next) = reads.next().await {
        let (chunk, data) = next?;
        if data.len() as u64 != chunk.size {
            tracing::error!(hash = %chunk.hash, got = data.len(), expected = chunk.size, "stored chunk has the wrong length");
            return Err(ApiError::internal());
        }
        hasher.update(&data);
    }
    Ok(Content {
        size,
        hash: hasher.finalize(),
        layout: Layout::Chunks(chunks),
    })
}
