//! Page rooms' rows in `storage.live_rooms` (contracts/live.md, "Snapshots" and "Hosting"): the
//! lease that keeps a room on one instance, and the room's document while in use and for a while
//! after.

use std::time::Duration;

use chrono::{DateTime, Utc};
use sqlx::types::Json;
use sqlx::{FromRow, PgPool};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::model::Author;

/// How often closed rooms' snapshots are swept.
pub const SWEEP_EVERY: Duration = Duration::from_secs(10 * 60);

/// A room's row when it takes its lease.
#[derive(Debug, FromRow)]
pub struct Row {
    pub generation: Option<Uuid>,
    pub version: i64,
    pub body: String,
    /// The document as one Yjs update; `None` before the first seed.
    pub state: Option<Vec<u8>>,
    pub dirty: bool,
    pub editors: Json<Vec<Author>>,
    pub lease_until: DateTime<Utc>,
}

fn secs(duration: Duration) -> f64 {
    duration.as_secs_f64()
}

/// Takes the room's lease for `host`: a new row (holding only the lease), or the existing one when
/// its lease is this host's, let go, or run out. `None` while another instance holds it.
pub async fn take_lease(
    pool: &PgPool,
    node_id: Uuid,
    workspace_id: Uuid,
    host: &str,
    lease: Duration,
    version: i32,
    body: &str,
) -> sqlx::Result<Option<Row>> {
    sqlx::query_as(
        "INSERT INTO storage.live_rooms AS r (node_id, workspace_id, version, body, host, lease_until) \
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6)) \
         ON CONFLICT (node_id) DO UPDATE SET host = EXCLUDED.host, lease_until = EXCLUDED.lease_until \
         WHERE r.host = EXCLUDED.host OR r.lease_until IS NULL OR r.lease_until < now() \
         RETURNING r.generation, r.version, r.body, r.state, r.dirty, r.editors, r.lease_until",
    )
    .bind(node_id)
    .bind(workspace_id)
    .bind(i64::from(version))
    .bind(body)
    .bind(host)
    .bind(secs(lease))
    .fetch_optional(pool)
    .await
}

/// Renews the lease. `None` when another instance has taken the room.
pub async fn renew(
    pool: &PgPool,
    node_id: Uuid,
    host: &str,
    lease: Duration,
) -> sqlx::Result<Option<DateTime<Utc>>> {
    sqlx::query_scalar(
        "UPDATE storage.live_rooms SET lease_until = now() + make_interval(secs => $3) \
         WHERE node_id = $1 AND host = $2 AND lease_until IS NOT NULL RETURNING lease_until",
    )
    .bind(node_id)
    .bind(host)
    .bind(secs(lease))
    .fetch_optional(pool)
    .await
}

/// A room's document and where it stands.
pub struct Snapshot<'a> {
    /// `None` (with `state`) while the room waits for its first seed.
    pub generation: Option<Uuid>,
    pub version: i32,
    pub body: &'a str,
    pub state: Option<&'a [u8]>,
    pub dirty: bool,
    pub editors: &'a [Author],
    /// The room's last session has left.
    pub closed: bool,
}

/// Writes the snapshot, if this host still holds the room. `false` when it doesn't.
pub async fn write(
    pool: &PgPool,
    node_id: Uuid,
    host: &str,
    snapshot: Snapshot<'_>,
) -> sqlx::Result<bool> {
    let done = sqlx::query(
        "UPDATE storage.live_rooms SET generation = $3, version = $4, body = $5, state = $6, dirty = $7, \
             editors = $8, updated_at = now(), closed_at = CASE WHEN $9 THEN now() END \
         WHERE node_id = $1 AND host = $2",
    )
    .bind(node_id)
    .bind(host)
    .bind(snapshot.generation)
    .bind(i64::from(snapshot.version))
    .bind(snapshot.body)
    .bind(snapshot.state)
    .bind(snapshot.dirty)
    .bind(Json(snapshot.editors))
    .bind(snapshot.closed)
    .execute(pool)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Lets the lease go, unless it was taken again since (`until` is the lease this room holds).
pub async fn release(
    pool: &PgPool,
    node_id: Uuid,
    host: &str,
    until: DateTime<Utc>,
) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE storage.live_rooms SET lease_until = NULL \
         WHERE node_id = $1 AND host = $2 AND lease_until = $3",
    )
    .bind(node_id)
    .bind(host)
    .bind(until)
    .execute(pool)
    .await?;
    Ok(())
}

/// Deletes the room's row: its file was deleted with nothing unsaved, or it grew past its limits.
pub async fn forget(pool: &PgPool, node_id: Uuid) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM storage.live_rooms WHERE node_id = $1")
        .bind(node_id)
        .execute(pool)
        .await?;
    Ok(())
}

/// Deletes snapshots no room holds that are past keeping: clean ones 24 hours after their room
/// closed (at once when their file is deleted), dirty ones after 30 days, and rows that never got
/// a seed. A room whose instance stopped without closing it counts as closed when it was last
/// written.
pub async fn sweep(pool: &PgPool) -> sqlx::Result<u64> {
    let done = sqlx::query(
        "DELETE FROM storage.live_rooms r \
         WHERE (r.lease_until IS NULL OR r.lease_until < now()) AND ( \
             r.state IS NULL \
             OR COALESCE(r.closed_at, r.updated_at) < now() - \
                 CASE WHEN r.dirty THEN interval '30 days' ELSE interval '24 hours' END \
             OR (NOT r.dirty AND NOT EXISTS ( \
                 SELECT 1 FROM storage.nodes n WHERE n.id = r.node_id AND n.deleted_at IS NULL)))",
    )
    .execute(pool)
    .await?;
    Ok(done.rows_affected())
}

/// Sweeps every [`SWEEP_EVERY`] until shutdown. Every instance may run it: a sweep only deletes.
pub async fn run_sweep(pool: PgPool, shutdown: CancellationToken) {
    loop {
        tokio::select! {
            _ = shutdown.cancelled() => return,
            _ = tokio::time::sleep(SWEEP_EVERY) => {}
        }
        match sweep(&pool).await {
            Ok(0) => {}
            Ok(swept) => tracing::info!(swept, "swept closed live rooms' snapshots"),
            Err(err) => tracing::warn!(error = %err, "could not sweep live rooms' snapshots"),
        }
    }
}
