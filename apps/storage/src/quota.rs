//! A limit on what one workspace stores (`WORKSPACE_STORAGE_LIMIT_BYTES`; unset: none).
//!
//! What counts is what the workspace keeps: every chunk it has in object storage (each once,
//! whatever number of files and versions use it, and uploads no version uses yet) and the inline
//! content of every version. New bytes are refused once that is at the limit: a new chunk
//! (`PUT /v1/chunks`, a whole-file upload) and a version with inline content. Reads, deletes and
//! commits of chunks already stored go on.
//!
//! The total is read from the database at most every [`FRESH`] per workspace and counted up
//! locally in between, so instances side by side may each let a few seconds' uploads past it.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use sqlx::PgPool;
use uuid::Uuid;

use crate::db;
use crate::error::{ApiError, ApiResult};

/// How long a workspace's total read from the database is used before it is read again.
pub const FRESH: Duration = Duration::from_secs(30);

pub struct Quotas {
    limit: Option<u64>,
    /// Per workspace: when its total was read, and that total plus what was let in since.
    seen: Mutex<HashMap<Uuid, (Instant, u64)>>,
}

impl Quotas {
    pub fn new(limit: Option<u64>) -> Self {
        Self {
            limit,
            seen: Mutex::new(HashMap::new()),
        }
    }

    pub fn limit(&self) -> Option<u64> {
        self.limit
    }

    fn fresh(&self, workspace_id: Uuid) -> Option<u64> {
        let seen = self.seen.lock().unwrap_or_else(|p| p.into_inner());
        seen.get(&workspace_id)
            .filter(|(at, _)| at.elapsed() < FRESH)
            .map(|(_, bytes)| *bytes)
    }

    /// Room for `adding` more bytes in the workspace: counted in when there is, else `403`
    /// `plan_limit` (the code clients show as a full disk).
    pub async fn take(&self, db: &PgPool, workspace_id: Uuid, adding: u64) -> ApiResult<()> {
        let Some(limit) = self.limit else {
            return Ok(());
        };
        let used = match self.fresh(workspace_id) {
            Some(bytes) => bytes,
            None => {
                let bytes = db::stored_bytes(&mut *db.acquire().await?, workspace_id).await?;
                let mut seen = self.seen.lock().unwrap_or_else(|p| p.into_inner());
                if seen.len() > 4096 {
                    seen.retain(|_, (at, _)| at.elapsed() < FRESH);
                }
                seen.insert(workspace_id, (Instant::now(), bytes));
                bytes
            }
        };
        if used.saturating_add(adding) > limit {
            return Err(full(used, limit));
        }
        let mut seen = self.seen.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((_, bytes)) = seen.get_mut(&workspace_id) {
            *bytes = bytes.saturating_add(adding);
        }
        Ok(())
    }
}

impl Default for Quotas {
    fn default() -> Self {
        Self::new(None)
    }
}

fn full(used: u64, limit: u64) -> ApiError {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "plan_limit",
        format!(
            "This workspace's storage is full: it holds {} of its {}, so new files can't be uploaded. \
             Delete files you don't need, or ask the server's admin for more room.",
            size(used.min(limit)),
            size(limit)
        ),
    )
    .with_details(serde_json::json!({ "limitBytes": limit, "usedBytes": used }))
}

/// Bytes as people read them: decimal units, one decimal place under 100.
pub fn size(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["bytes", "KB", "MB", "GB", "TB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1000.0 && unit < UNITS.len() - 1 {
        value /= 1000.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} bytes")
    } else if value < 100.0 && value.fract() >= 0.05 {
        format!("{value:.1} {}", UNITS[unit])
    } else {
        format!("{value:.0} {}", UNITS[unit])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_sizes_as_people_read_them() {
        assert_eq!(size(512), "512 bytes");
        assert_eq!(size(5_000_000_000), "5 GB");
        assert_eq!(size(4_260_000_000), "4.3 GB");
        assert_eq!(size(250_000_000), "250 MB");
    }

    #[test]
    fn a_full_workspace_is_told_plainly() {
        let error = full(5_100_000_000, 5_000_000_000);
        assert_eq!(error.status, StatusCode::FORBIDDEN);
        assert_eq!(error.code, "plan_limit");
        assert!(
            error
                .message
                .starts_with("This workspace's storage is full: it holds 5 GB of its 5 GB")
        );
    }
}
