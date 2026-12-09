//! Limits on how much one workspace, and the whole instance, may have running at once.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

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
/// workspace (`COMMIT_READBACK_LIMIT`, `COMMIT_READBACK_LIMIT_PER_WORKSPACE`); and how many bytes
/// one workspace's commits may read back a minute (`COMMIT_READBACK_BYTES_PER_MINUTE`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CommitLimits {
    pub total: usize,
    pub per_workspace: usize,
    pub bytes_per_minute: u64,
}

impl Default for CommitLimits {
    fn default() -> Self {
        Self {
            total: 8,
            per_workspace: 2,
            // One largest file (16 GiB) a minute.
            bytes_per_minute: 16 * 1024 * 1024 * 1024,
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
    rate: Rate,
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
            rate: Rate::new(limits.bytes_per_minute),
        }
    }

    /// A turn for a commit that reads `bytes` back, charged to the workspace's bytes a minute
    /// once it has its turn.
    pub fn try_enter(&self, workspace_id: Uuid, bytes: u64) -> ApiResult<CommitTurn> {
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
        if let Err(wait) = self.rate.charge(workspace_id, bytes) {
            return Err(ApiError::unavailable(
                "This workspace's commits read back too much in the last minute; try again in a moment",
            )
            .with_retry_after(wait));
        }
        Ok(CommitTurn {
            _workspace: workspace,
            _total: total,
        })
    }
}

/// Bytes a minute per workspace: a bucket that fills at the rate up to a minute's worth. A
/// commit goes while the bucket has anything in it, and takes all it reads back, so a file
/// larger than a minute's worth still goes, and the next waits for the debt to fill.
struct Rate {
    per_second: f64,
    full: f64,
    buckets: Mutex<HashMap<Uuid, (f64, Instant)>>,
}

impl Rate {
    fn new(bytes_per_minute: u64) -> Self {
        let full = bytes_per_minute.max(1) as f64;
        Self {
            per_second: full / 60.0,
            full,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Takes `bytes` from the workspace's bucket, or says how many seconds until it can.
    fn charge(&self, workspace_id: Uuid, bytes: u64) -> Result<(), u64> {
        let now = Instant::now();
        let mut buckets = self
            .buckets
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if buckets.len() > 4096 {
            // Full again: the same as no bucket.
            let (per_second, full) = (self.per_second, self.full);
            buckets.retain(|_, (level, at)| {
                *level + now.duration_since(*at).as_secs_f64() * per_second < full
            });
        }
        let (level, at) = buckets.entry(workspace_id).or_insert((self.full, now));
        *level = (*level + now.duration_since(*at).as_secs_f64() * self.per_second).min(self.full);
        *at = now;
        if *level <= 0.0 {
            return Err(((-*level / self.per_second).ceil() as u64).max(1));
        }
        *level -= bytes as f64;
        Ok(())
    }
}

impl Default for CommitGates {
    fn default() -> Self {
        Self::new(CommitLimits::default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_workspace_reads_back_a_minutes_worth_then_waits_for_it() {
        let rate = Rate::new(600);
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        assert_eq!(rate.charge(a, 400), Ok(()));
        // Anything left lets the next one go, however large: it leaves a debt.
        assert_eq!(rate.charge(a, 1_200), Ok(()));
        // 1,000 bytes in debt at 10 a second: about 100 seconds.
        let wait = rate.charge(a, 1).unwrap_err();
        assert!((99..=101).contains(&wait), "{wait}");
        // Another workspace has its own.
        assert_eq!(rate.charge(b, 600), Ok(()));
    }

    #[test]
    fn turns_come_before_the_charge() {
        let gates = CommitGates::new(CommitLimits {
            total: 1,
            per_workspace: 1,
            bytes_per_minute: 600,
        });
        let ws = Uuid::new_v4();
        let turn = gates.try_enter(ws, 100).unwrap();
        // Busy: refused without being charged.
        for _ in 0..10 {
            assert!(gates.try_enter(ws, 1_000).is_err());
        }
        drop(turn);
        assert!(gates.try_enter(ws, 100).is_ok());
    }
}
