//! Storing uploaded chunks, and sweeping the ones no version ever used.
//!
//! A chunk's row is written only after its object is stored, so a recorded chunk is always in
//! the bucket. Sweeping goes the other way round: one transaction deletes the row and leaves a
//! tombstone, then the object is deleted, then the tombstone. While a tombstone is there,
//! storing the same chunk waits, so the object can't be stored again just before it is deleted.
//! A chunk a version uses is never swept: versions are kept.

use std::time::Duration;

use bytes::Bytes;
use futures::StreamExt;
use otterflo_chunk::Hash;
use sqlx::PgPool;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::objects::{self, Objects};
use crate::{AppState, db};

/// How long an uploaded chunk may wait for a version to use it. Until then it counts toward the
/// workspace's usage (`uploadingBytes`), and as present for the person who uploaded it.
pub const GRACE: Duration = Duration::from_secs(24 * 60 * 60);

/// How often unused chunks are swept.
const SWEEP_EVERY: Duration = Duration::from_secs(10 * 60);

/// Chunks deleted per batch.
const BATCH: i64 = 500;

/// Longest storing a chunk waits for the same chunk to finish being deleted.
const DELETION_WAIT: Duration = Duration::from_secs(5);

/// Key of the advisory lock held while sweeping ("sweepchk" in ASCII).
const SWEEP_LOCK: i64 = 0x7377_6565_7063_686b;

/// Stores a chunk's bytes. Returns whether this call added the chunk to the workspace.
///
/// A chunk no version uses yet starts its [`GRACE`] again: uploading it again counts as a new
/// upload, so a sweep can't take it from under the upload. A chunk the workspace already has
/// keeps its object, unless `rewrite`: then the object is written again (content-addressed, so
/// with the same bytes) and the same statements run as for a new chunk, so how long the call
/// takes doesn't tell whether the chunk was there.
pub async fn store(
    state: &AppState,
    workspace_id: Uuid,
    hash: &Hash,
    data: Bytes,
    rewrite: bool,
) -> ApiResult<bool> {
    let started = Instant::now();
    loop {
        let mut conn = state.db.acquire().await?;
        let touched = db::touch_chunk(&mut conn, workspace_id, hash).await?;
        // A statement of its own, so it sees a sweep that committed while the touch waited.
        let (size, deleting) = db::chunk_status(&mut conn, workspace_id, hash).await?;
        drop(conn);
        if touched.is_some() || size.is_some() {
            if rewrite {
                let size = data.len() as u64;
                objects::put_chunk(&state.objects, workspace_id, hash, data).await?;
                db::insert_chunk(&mut *state.db.acquire().await?, workspace_id, hash, size).await?;
            }
            return Ok(false);
        }
        if !deleting {
            break;
        }
        if started.elapsed() >= DELETION_WAIT {
            return Err(ApiError::unavailable(
                "That chunk is being deleted; try again in a moment",
            ));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let size = data.len() as u64;
    // A new chunk: only while the workspace has room (`quota.rs`).
    state.quotas.take(&state.db, workspace_id, size).await?;
    objects::put_chunk(&state.objects, workspace_id, hash, data).await?;
    Ok(db::insert_chunk(&mut *state.db.acquire().await?, workspace_id, hash, size).await?)
}

/// Sweeps unused chunks every [`SWEEP_EVERY`] until shutdown.
pub async fn run(pool: PgPool, objects: Objects, shutdown: CancellationToken) {
    loop {
        tokio::select! {
            _ = shutdown.cancelled() => return,
            _ = tokio::time::sleep(SWEEP_EVERY) => {}
        }
        match sweep(&pool, &objects, GRACE).await {
            Ok(0) => {}
            Ok(removed) => tracing::info!(removed, "deleted uploaded chunks no version uses"),
            Err(err) => {
                tracing::warn!(error = %err, "could not sweep unused chunks; trying again later")
            }
        }
    }
}

/// Deletes the chunks that no version uses and that were uploaded more than `grace` ago: their
/// rows, then their objects. One instance sweeps at a time. Returns how many were deleted.
pub async fn sweep(pool: &PgPool, objects: &Objects, grace: Duration) -> anyhow::Result<usize> {
    let mut lock = pool.begin().await?;
    let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_xact_lock($1)")
        .bind(SWEEP_LOCK)
        .fetch_one(&mut *lock)
        .await?;
    if !locked {
        return Ok(0);
    }
    // First what an interrupted sweep left behind.
    let mut removed = remove_objects(pool, objects).await?;
    db::mark_used_chunks(&mut *pool.acquire().await?, grace).await?;
    loop {
        let doomed = db::doom_unused_chunks(&mut *pool.acquire().await?, grace, BATCH).await?;
        removed += remove_objects(pool, objects).await?;
        if doomed < BATCH as u64 {
            break;
        }
    }
    db::forget_claims(&mut *pool.acquire().await?, grace).await?;
    lock.commit().await?;
    Ok(removed)
}

/// Deletes the objects of the chunks with a tombstone, then the tombstones. Returns how many.
async fn remove_objects(pool: &PgPool, objects: &Objects) -> anyhow::Result<usize> {
    let mut removed = 0;
    loop {
        let batch = db::tombstones(&mut *pool.acquire().await?, BATCH).await?;
        if batch.is_empty() {
            return Ok(removed);
        }
        let paths: Vec<_> = batch
            .iter()
            .map(|(workspace_id, hash)| Ok(objects::chunk_path(*workspace_id, hash)))
            .collect();
        let mut deleted = objects.delete_stream(futures::stream::iter(paths).boxed());
        while let Some(result) = deleted.next().await {
            match result {
                Ok(_) | Err(object_store::Error::NotFound { .. }) => {}
                Err(err) => return Err(err.into()),
            }
        }
        db::remove_tombstones(&mut *pool.acquire().await?, &batch).await?;
        removed += batch.len();
        if batch.len() < BATCH as usize {
            return Ok(removed);
        }
    }
}
