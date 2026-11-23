//! Limits on how much one workspace, and the whole instance, may have running at once.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};

/// A gate per workspace, each letting `size` requests through at once.
pub struct Gates {
    size: usize,
    gates: Mutex<HashMap<Uuid, Arc<Semaphore>>>,
}

impl Gates {
    pub fn new(size: usize) -> Self {
        Self {
            size: size.max(1),
            gates: Mutex::new(HashMap::new()),
        }
    }

    fn gate(&self, workspace_id: Uuid) -> Arc<Semaphore> {
        let mut gates = self
            .gates
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // Gates nobody holds or waits on: only the map has them.
        gates.retain(|_, gate| Arc::strong_count(gate) > 1);
        gates
            .entry(workspace_id)
            .or_insert_with(|| Arc::new(Semaphore::new(self.size)))
            .clone()
    }

    /// Waits, at most `wait`, for a turn in the workspace. `None` when the wait runs out.
    pub async fn enter(&self, workspace_id: Uuid, wait: Duration) -> Option<OwnedSemaphorePermit> {
        tokio::time::timeout(wait, self.gate(workspace_id).acquire_owned())
            .await
            .ok()?
            .ok()
    }

    /// A turn in the workspace, if one is free now.
    pub fn try_enter(&self, workspace_id: Uuid) -> Option<OwnedSemaphorePermit> {
        self.gate(workspace_id).try_acquire_owned().ok()
    }
}

/// How many commits may read their chunks back at once: on the whole instance, and per
/// workspace (`COMMIT_READBACK_LIMIT`, `COMMIT_READBACK_LIMIT_PER_WORKSPACE`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CommitLimits {
    pub total: usize,
    pub per_workspace: usize,
}

impl Default for CommitLimits {
    fn default() -> Self {
        Self {
            total: 8,
            per_workspace: 2,
        }
    }
}

/// Seconds a commit turned away for being over the limits is told to wait (`Retry-After`).
pub const COMMIT_RETRY_AFTER: u64 = 5;

/// The turns commits take to read their chunks back. Reading back holds up to a few dozen MiB
/// and a core while it hashes, so the number at once is bounded; a commit over the limit is
/// answered `503` with `Retry-After` straight away.
pub struct CommitGates {
    total: Arc<Semaphore>,
    per_workspace: Gates,
}

/// A commit's turn to read its chunks back; dropping it frees the turn.
pub struct CommitTurn {
    _workspace: OwnedSemaphorePermit,
    _total: OwnedSemaphorePermit,
}

impl CommitGates {
    pub fn new(limits: CommitLimits) -> Self {
        Self {
            total: Arc::new(Semaphore::new(limits.total.max(1))),
            per_workspace: Gates::new(limits.per_workspace),
        }
    }

    pub fn try_enter(&self, workspace_id: Uuid) -> ApiResult<CommitTurn> {
        let busy = |what: &str| {
            ApiError::unavailable(format!("{what}; try again in a moment"))
                .with_retry_after(COMMIT_RETRY_AFTER)
        };
        let workspace = self
            .per_workspace
            .try_enter(workspace_id)
            .ok_or_else(|| busy("This workspace has too many commits running"))?;
        let total = self
            .total
            .clone()
            .try_acquire_owned()
            .map_err(|_| busy("Too many commits are running"))?;
        Ok(CommitTurn {
            _workspace: workspace,
            _total: total,
        })
    }
}

impl Default for CommitGates {
    fn default() -> Self {
        Self::new(CommitLimits::default())
    }
}
