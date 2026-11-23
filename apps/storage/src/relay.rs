//! Adds every change event to the Redis Stream `otterflo:changes` for the product API
//! (`XADD otterflo:changes * event <json>`, contracts/change-events.md).
//!
//! Commits queue their event in `storage.redis_outbox` in the same transaction. This task moves
//! queued events to Redis in commit order and removes them once `XADD` succeeds, so events survive
//! Redis outages and restarts. Delivery is at least once: after a crash between `XADD` and the
//! delete, an event is sent again, so consumers dedupe on `workspaceId` + `seq`. With several
//! instances, an advisory lock lets one relay at a time.
//!
//! The stream is trimmed every few minutes to what its consumer groups still need ([`trim`]), so
//! it doesn't grow forever.

use std::sync::Arc;
use std::time::{Duration, Instant};

use redis::AsyncCommands;
use redis::aio::ConnectionManager;
use redis::streams::{StreamInfoGroupsReply, StreamPendingReply};
use sqlx::PgPool;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

use crate::db;

/// The stream the product API reads, with the consumer groups `api` and `api-tasks`.
pub const STREAM_KEY: &str = "otterflo:changes";

/// Key of the advisory lock held while relaying ("otterflo" in ASCII).
const RELAY_LOCK: i64 = 0x6f74_7465_7266_6c6f;
const BATCH: i64 = 500;
const IDLE_CHECK: Duration = Duration::from_secs(5);

/// How often the stream is trimmed.
const TRIM_EVERY: Duration = Duration::from_secs(5 * 60);

/// Entries left after trimming that mean a consumer group is far behind: worth a warning.
const BACKLOG_WARNING: usize = 100_000;

/// Relays until shutdown. `wake` is notified when changes are committed.
pub async fn run(
    pool: PgPool,
    redis_url: String,
    stream: String,
    wake: Arc<Notify>,
    shutdown: CancellationToken,
) {
    let client = match redis::Client::open(redis_url) {
        Ok(client) => client,
        Err(err) => {
            tracing::error!(error = %err, "REDIS_URL is not a valid Redis URL; change events stay queued");
            return;
        }
    };
    let mut redis = loop {
        match client.get_connection_manager().await {
            Ok(conn) => break conn,
            Err(err) => tracing::warn!(error = %err, "waiting for Redis"),
        }
        tokio::select! {
            _ = shutdown.cancelled() => return,
            _ = tokio::time::sleep(IDLE_CHECK) => {}
        }
    };
    tracing::info!(stream, "relaying change events to Redis");
    let mut trimmed_at: Option<Instant> = None;
    loop {
        loop {
            match relay_once(&pool, &mut redis, &stream).await {
                Ok(0) => break,
                Ok(sent) => tracing::debug!(sent, "relayed change events"),
                Err(err) => {
                    tracing::warn!(error = %err, "could not relay change events; retrying");
                    break;
                }
            }
        }
        if trimmed_at.is_none_or(|at| at.elapsed() >= TRIM_EVERY) {
            trimmed_at = Some(Instant::now());
            match trim(&mut redis, &stream).await {
                Ok(0) => {}
                Ok(removed) => tracing::debug!(removed, "trimmed the change stream"),
                Err(err) => tracing::warn!(error = %err, "could not trim the change stream"),
            }
        }
        tokio::select! {
            _ = shutdown.cancelled() => return,
            _ = wake.notified() => {}
            _ = tokio::time::sleep(IDLE_CHECK) => {}
        }
    }
}

/// Moves up to one batch of queued events to Redis. Returns how many were sent.
pub async fn relay_once(
    pool: &PgPool,
    redis: &mut ConnectionManager,
    stream: &str,
) -> anyhow::Result<usize> {
    let mut tx = pool.begin().await?;
    let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_xact_lock($1)")
        .bind(RELAY_LOCK)
        .fetch_one(&mut *tx)
        .await?;
    if !locked {
        // Another instance is relaying.
        return Ok(0);
    }
    let batch = db::outbox_batch(&mut tx, BATCH).await?;
    if batch.is_empty() {
        tx.commit().await?;
        return Ok(0);
    }
    let mut pipe = redis::pipe();
    for (_, event) in &batch {
        pipe.cmd("XADD")
            .arg(stream)
            .arg("*")
            .arg("event")
            .arg(serde_json::to_string(event)?)
            .ignore();
    }
    pipe.query_async::<()>(redis).await?;
    let ids: Vec<i64> = batch.iter().map(|(id, _)| *id).collect();
    db::outbox_remove(&mut tx, &ids).await?;
    tx.commit().await?;
    Ok(batch.len())
}

/// An entry id, `<milliseconds>-<sequence>`.
type EntryId = (u64, u64);

fn parse_entry_id(text: &str) -> anyhow::Result<EntryId> {
    let (ms, seq) = text.split_once('-').unwrap_or((text, "0"));
    Ok((ms.parse()?, seq.parse()?))
}

/// Removes the entries every consumer group is done with: those older than the oldest entry
/// some group still needs, which is one it has read but not acknowledged, or one it hasn't read
/// yet. Without consumer groups nothing is removed: the product API's groups read the stream
/// from its start. Returns how many entries were removed.
///
/// Groups only move forward, so a bound taken from them stays safe while they read on, and
/// several instances may trim at once.
pub async fn trim(redis: &mut ConnectionManager, stream: &str) -> anyhow::Result<usize> {
    let length: usize = redis.xlen(stream).await?;
    if length == 0 {
        return Ok(0);
    }
    let groups: StreamInfoGroupsReply = redis.xinfo_groups(stream).await?;
    let mut oldest: Option<(EntryId, String)> = None;
    for group in groups.groups {
        let needed = if group.pending > 0 {
            match redis.xpending(stream, &group.name).await? {
                StreamPendingReply::Data(pending) => pending.start_id,
                _ => group.last_delivered_id,
            }
        } else {
            group.last_delivered_id
        };
        let id = parse_entry_id(&needed)?;
        if oldest.as_ref().is_none_or(|(at, _)| id < *at) {
            oldest = Some((id, group.name));
        }
    }
    let Some(((ms, seq), group)) = oldest else {
        return Ok(0);
    };
    let removed: usize = redis::cmd("XTRIM")
        .arg(stream)
        .arg("MINID")
        .arg(format!("{ms}-{seq}"))
        .query_async(redis)
        .await?;
    if length - removed.min(length) > BACKLOG_WARNING {
        tracing::warn!(
            entries = length - removed.min(length),
            group,
            "the change stream keeps a long backlog for a consumer group that is behind"
        );
    }
    Ok(removed)
}
