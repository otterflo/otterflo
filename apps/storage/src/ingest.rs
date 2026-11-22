//! Server-side chunking for `PUT /v1/nodes/{id}/content` and `POST /v1/files`.
//!
//! The body is chunked as it streams in. Content of 64 KiB or less stays in memory and is
//! stored inline; larger content is uploaded chunk by chunk while the rest is still arriving,
//! so memory stays at a few chunks however big the file is.

use std::collections::HashSet;

use axum::body::Body;
use bytes::Bytes;
use futures::StreamExt;
use otterflo_chunk::{Chunk, Chunker, Content};
use tokio::task::JoinSet;
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};
use crate::{AppState, db, objects};

/// Chunk uploads to object storage in flight at once, per request.
const PARALLEL_UPLOADS: usize = 4;

/// Reads `body` to the end and stores it: returns the content to commit, with every chunk
/// already in object storage and recorded for the workspace.
pub async fn ingest(state: &AppState, workspace_id: Uuid, body: Body) -> ApiResult<Content> {
    let mut chunker = Chunker::new();
    let mut uploads = Uploads::new(state.clone(), workspace_id);
    let mut stream = body.into_data_stream();
    while let Some(frame) = stream.next().await {
        let bytes = frame.map_err(|err| {
            tracing::debug!(error = %err, "request body ended early");
            ApiError::invalid("Could not read the request body")
        })?;
        chunker.push(&bytes);
        while let Some(chunk) = chunker.next_chunk() {
            uploads.add(chunk).await?;
        }
    }
    chunker.end();
    while let Some(chunk) = chunker.next_chunk() {
        uploads.add(chunk).await?;
    }
    uploads.finish().await?;
    Ok(chunker.finish())
}

/// Uploads chunks concurrently, at most [`PARALLEL_UPLOADS`] at a time. Dropping it cancels
/// uploads still running.
struct Uploads {
    state: AppState,
    workspace_id: Uuid,
    tasks: JoinSet<ApiResult<()>>,
    seen: HashSet<otterflo_chunk::Hash>,
}

impl Uploads {
    fn new(state: AppState, workspace_id: Uuid) -> Self {
        Self {
            state,
            workspace_id,
            tasks: JoinSet::new(),
            seen: HashSet::new(),
        }
    }

    async fn add(&mut self, chunk: Chunk) -> ApiResult<()> {
        if !self.seen.insert(chunk.hash) {
            // The same bytes appear earlier in this file.
            return Ok(());
        }
        while self.tasks.len() >= PARALLEL_UPLOADS {
            self.join_one().await?;
        }
        self.tasks
            .spawn(store_chunk(self.state.clone(), self.workspace_id, chunk));
        Ok(())
    }

    async fn join_one(&mut self) -> ApiResult<()> {
        match self.tasks.join_next().await {
            Some(Ok(result)) => result,
            Some(Err(err)) => {
                tracing::error!(error = %err, "chunk upload task failed");
                Err(ApiError::internal())
            }
            None => Ok(()),
        }
    }

    async fn finish(mut self) -> ApiResult<()> {
        while !self.tasks.is_empty() {
            self.join_one().await?;
        }
        Ok(())
    }
}

/// Stores one chunk unless the workspace already has it. The row is written after the object,
/// so a recorded chunk is always in the bucket.
pub async fn store_chunk(state: AppState, workspace_id: Uuid, chunk: Chunk) -> ApiResult<()> {
    let size = chunk.size();
    if db::chunk_size(&mut *state.db.acquire().await?, workspace_id, &chunk.hash)
        .await?
        .is_some()
    {
        return Ok(());
    }
    objects::put_chunk(
        &state.objects,
        workspace_id,
        &chunk.hash,
        Bytes::from(chunk.data),
    )
    .await?;
    db::insert_chunk(
        &mut *state.db.acquire().await?,
        workspace_id,
        &chunk.hash,
        size,
    )
    .await?;
    Ok(())
}
