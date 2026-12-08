//! The sync-client upload path: `POST /v1/uploads`, `PUT | GET /v1/chunks/{hash}` and
//! `POST /v1/commit`. Clients chunk with `otterflo-chunk`, upload what the server is missing,
//! then commit the chunk list.
//!
//! A chunk counts as present for a token only when the token can read a file that uses it, or
//! when its person uploaded it lately ([`chunks::GRACE`]). Otherwise the client is asked for
//! the bytes. So a token learns nothing about what other team folders hold, and can't copy their
//! content into a folder it can read by naming chunk hashes.

use std::collections::{HashMap, HashSet};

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

use super::{
    ApiJson, ApiPath, MAX_CHUNKS_PER_REQUEST, MAX_FILE_SIZE, check_media_type, file_too_large,
    pick_media_type,
};
use crate::auth::{Access, Action, RootFilter};
use crate::error::{ApiError, ApiResult};
use crate::model::{CommitResult, NodeKind};
use crate::objects::Objects;
use crate::ops::{self, Caller, NewChild, SaveVersion};
use crate::{AppState, chunks, db, names, objects};

/// Chunks read back at once when hashing a committed file.
const PARALLEL_READS: usize = 4;

/// A chunk that comes up again later in a committed file is kept in memory until then, up to
/// this many bytes in all, instead of being read again.
const REPEAT_CACHE: u64 = 64 * 1024 * 1024;

/// A committed file may be at most this many times the bytes of its distinct chunks (or
/// [`REPEAT_FREE`]): reading it back costs its whole size, so one chunk named thousands of times
/// can't make a 16 GiB file to hash out of 4 MiB.
const MAX_REPEAT: u64 = 16;
/// A file this size or smaller may repeat its chunks any number of times.
const REPEAT_FREE: u64 = 64 * 1024 * 1024;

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

/// The chunks among `hashes` that the workspace has and the token may know about, with their
/// sizes.
async fn known_chunks(
    conn: &mut sqlx::PgConnection,
    access: &Access,
    hashes: &[Hash],
) -> ApiResult<HashMap<Hash, u64>> {
    Ok(db::visible_chunks(
        conn,
        access.workspace_id,
        hashes,
        &access.grants.roots_with(Action::Read),
        &access.author.user_id,
        chunks::GRACE,
    )
    .await?)
}

/// The chunks of `wanted` the token should upload, each once, in request order: the ones the
/// workspace doesn't have, and the ones the token may not know about.
async fn missing_chunks(
    conn: &mut sqlx::PgConnection,
    access: &Access,
    wanted: &[ChunkRef],
) -> ApiResult<Vec<Hash>> {
    let mut sizes: HashMap<Hash, u64> = HashMap::new();
    let mut unique = Vec::new();
    for chunk in wanted {
        match sizes.get(&chunk.hash) {
            None => {
                sizes.insert(chunk.hash, chunk.size);
                unique.push(chunk.hash);
            }
            Some(&size) if size != chunk.size => {
                return Err(ApiError::invalid(format!(
                    "Chunk {} is listed as {size} and as {} bytes",
                    chunk.hash, chunk.size
                )));
            }
            Some(_) => {}
        }
    }
    let known = known_chunks(conn, access, &unique).await?;
    let mut missing = Vec::new();
    for hash in unique {
        match known.get(&hash) {
            None => missing.push(hash),
            Some(&size) if size != sizes[&hash] => {
                return Err(ApiError::invalid(format!(
                    "Chunk {hash} is {size} bytes, not {}",
                    sizes[&hash]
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
    let missing = missing_chunks(&mut conn, &access, &body.chunks).await?;
    let missing: Vec<String> = missing.iter().map(Hash::to_hex).collect();
    Ok(Json(json!({ "missing": missing })))
}

/// Stores one chunk after checking it hashes to `hash`.
///
/// `204` means the chunk was already there and the token may know it. A token that can't read
/// every root gets `201` for a chunk it may not know about, stored before or not, so the answer
/// tells it nothing; the bytes it sent show it has the chunk, which counts as present for its
/// person from then on.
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
        // Uploading it again restarts its clock, if no version uses it yet.
        if !known_chunks(&mut conn, &access, &[hash]).await?.is_empty()
            && db::touch_chunk(&mut conn, access.workspace_id, &hash)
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
    // No token reads every root: `"*"` leaves out private roots (contracts/access-token.md,
    // "Private roots"). So every token gets the same work whether the chunk was there or not, and
    // neither the answer nor its timing tells it what other folders hold.
    let reads_all = false;
    let stored = chunks::store(&state, access.workspace_id, &hash, data, !reads_all).await?;
    if !reads_all {
        db::claim_chunk(
            &mut *state.db.acquire().await?,
            access.workspace_id,
            &hash,
            &access.author.user_id,
        )
        .await?;
    }
    Ok(if stored || !reads_all {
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
        // Only chunks of files the token may read: for `"*"`, files in every root but private
        // ones (contracts/access-token.md, "Private roots").
        let readable = access.grants.roots_with(Action::Read);
        let in_roots = readable != RootFilter::Only(Vec::new())
            && db::chunk_in_roots(&mut conn, access.workspace_id, &hash, &readable).await?;
        if !in_roots && !chunk_in_items(&mut conn, &access, &hash).await? {
            return Err(missing());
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

/// Commits a new version (or a new file) from uploaded chunks or inline content, within
/// `timeouts.commit`.
pub async fn commit(
    State(state): State<AppState>,
    access: Access,
    ApiJson(body): ApiJson<CommitBody>,
) -> ApiResult<(StatusCode, Json<CommitResult>)> {
    tokio::time::timeout(state.timeouts.commit, commit_now(&state, &access, body))
        .await
        .map_err(|_| ApiError::unavailable("The commit took too long; try again"))?
}

async fn commit_now(
    state: &AppState,
    access: &Access,
    body: CommitBody,
) -> ApiResult<(StatusCode, Json<CommitResult>)> {
    let caller = Caller::token(access);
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
        (None, Some(chunks)) => chunked_content(state, access, body.size, chunks).await?,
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
                state,
                &caller,
                SaveVersion {
                    node_id,
                    base_version: Some(base_version),
                    content: &content,
                    media_type: Some(&media_type),
                    restored_from: None,
                    editors: &[],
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
                state,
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
    access: &Access,
    size: u64,
    chunks: Vec<ChunkRef>,
) -> ApiResult<Content> {
    check_chunk_list(&chunks)?;
    if size > MAX_FILE_SIZE {
        return Err(file_too_large());
    }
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
    check_repeats(size, &chunks)?;
    let missing = missing_chunks(&mut *state.db.acquire().await?, access, &chunks).await?;
    if !missing.is_empty() {
        let listed: Vec<String> = missing.iter().take(3).map(Hash::to_hex).collect();
        let more = if missing.len() > 3 { ", …" } else { "" };
        return Err(ApiError::missing_chunks(format!(
            "{} chunks are not uploaded yet: {}{more}",
            missing.len(),
            listed.join(", ")
        )));
    }
    // contentHash covers the whole file, so the server reads the chunks back to compute it: a
    // few dozen MiB and a core while it hashes, so only so many commits at once.
    let _turn = state.commits.try_enter(access.workspace_id, size)?;
    let hash = hash_chunks(&state.objects, access.workspace_id, &chunks).await?;
    Ok(Content {
        size,
        hash,
        layout: Layout::Chunks(chunks),
    })
}

/// Refuses a file much larger than the distinct chunks it is made of ([`MAX_REPEAT`]).
fn check_repeats(size: u64, chunks: &[ChunkRef]) -> ApiResult<()> {
    if size <= REPEAT_FREE {
        return Ok(());
    }
    let mut seen = HashSet::new();
    let distinct: u64 = chunks
        .iter()
        .filter(|chunk| seen.insert(chunk.hash))
        .map(|chunk| chunk.size)
        .sum();
    if size > distinct.saturating_mul(MAX_REPEAT) {
        return Err(ApiError::too_large(format!(
            "This file repeats the same content too often: its {size} bytes are made of {distinct} bytes of distinct chunks, and a file over 64 MiB may be at most {MAX_REPEAT} times that. Compress it, then upload it."
        )));
    }
    Ok(())
}

/// One place in a committed file: whether its chunk is read from the bucket or taken from
/// memory, and whether it is kept for a later place.
struct Step {
    chunk: ChunkRef,
    read: bool,
    keep: bool,
}

/// Reads the chunks back in file order and hashes them. Each chunk is read once: one that comes
/// up again later stays in memory until its last place, within [`REPEAT_CACHE`] (past that, it
/// is read again).
async fn hash_chunks(
    objects: &Objects,
    workspace_id: Uuid,
    chunks: &[ChunkRef],
) -> ApiResult<Hash> {
    let mut left: HashMap<Hash, usize> = HashMap::new();
    for chunk in chunks {
        *left.entry(chunk.hash).or_default() += 1;
    }
    // Plan first, so the reads can run ahead of the hashing.
    let mut steps = Vec::with_capacity(chunks.len());
    {
        let mut left = left.clone();
        let mut kept = HashSet::new();
        let mut kept_bytes = 0;
        for chunk in chunks {
            let later = left.get_mut(&chunk.hash).map_or(0, |n| {
                *n -= 1;
                *n
            });
            let read = !kept.contains(&chunk.hash);
            let mut keep = false;
            if later == 0 {
                if kept.remove(&chunk.hash) {
                    kept_bytes -= chunk.size;
                }
            } else if read && kept_bytes + chunk.size <= REPEAT_CACHE {
                kept.insert(chunk.hash);
                kept_bytes += chunk.size;
                keep = true;
            }
            steps.push(Step {
                chunk: *chunk,
                read,
                keep,
            });
        }
    }
    let reading: Vec<ChunkRef> = steps.iter().filter(|s| s.read).map(|s| s.chunk).collect();
    let store = objects.clone();
    let mut reads = futures::stream::iter(reading)
        .map(move |chunk| {
            let store = store.clone();
            async move {
                match objects::get_chunk(&store, workspace_id, &chunk.hash, None).await {
                    Ok(data) => Ok(data),
                    // Swept since it was checked.
                    Err(object_store::Error::NotFound { .. }) => Err(ApiError::missing_chunks(
                        format!("Chunk {} is not uploaded", chunk.hash),
                    )),
                    Err(err) => Err(err.into()),
                }
            }
        })
        .buffered(PARALLEL_READS);
    let mut kept: HashMap<Hash, Bytes> = HashMap::new();
    // Hashing is CPU work, up to 16 GiB of it: on a blocking thread, fed as the chunks come.
    // Dropping the sender (an error, or the request's deadline) ends it after its chunk.
    let (feed, mut fed) = tokio::sync::mpsc::channel::<Bytes>(PARALLEL_READS);
    let hashing = tokio::task::spawn_blocking(move || {
        let mut hasher = Hasher::new();
        while let Some(data) = fed.blocking_recv() {
            hasher.update(&data);
        }
        hasher.finalize()
    });
    for step in steps {
        let data = if step.read {
            let data = reads.next().await.ok_or_else(ApiError::internal)??;
            if data.len() as u64 != step.chunk.size {
                tracing::error!(hash = %step.chunk.hash, got = data.len(), expected = step.chunk.size, "stored chunk has the wrong length");
                return Err(ApiError::internal());
            }
            if step.keep {
                kept.insert(step.chunk.hash, data.clone());
            }
            data
        } else {
            kept.get(&step.chunk.hash)
                .cloned()
                .ok_or_else(ApiError::internal)?
        };
        if feed.send(data).await.is_err() {
            return Err(ApiError::internal());
        }
        if let Some(n) = left.get_mut(&step.chunk.hash) {
            *n -= 1;
            if *n == 0 {
                kept.remove(&step.chunk.hash);
            }
        }
    }
    drop(feed);
    hashing.await.map_err(|err| {
        tracing::error!(error = %err, "hashing a committed file failed");
        ApiError::internal()
    })
}

/// Whether a file the token reads through an item shared with it (`items.rs`) has a version that
/// uses the chunk. Looks at a bounded number of files: a chunk shared by more files than that in
/// those roots answers as not found, never as found.
async fn chunk_in_items(
    conn: &mut sqlx::PgConnection,
    access: &Access,
    hash: &Hash,
) -> ApiResult<bool> {
    let mut roots: Vec<uuid::Uuid> = access
        .grants
        .items
        .iter()
        .filter(|item| item.actions.allows(Action::Read))
        .map(|item| item.root)
        .collect();
    roots.sort();
    roots.dedup();
    if roots.is_empty() {
        return Ok(false);
    }
    for file in db::chunk_files_in(conn, access.workspace_id, hash, &roots, 50).await? {
        if crate::items::reach(conn, &access.grants, &file)
            .await?
            .is_some_and(|item| item.allows(Action::Read))
        {
            return Ok(true);
        }
    }
    Ok(false)
}
