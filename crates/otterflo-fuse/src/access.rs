//! Access and revocation (`contracts/workspace-view.md`, "Access and revocation"). Storage
//! tokens live 10 minutes, so a revoked root would stay open that long on the token alone.
//! Instead, an open, a listing or a lookup that comes more than the access TTL after the last
//! check mints a token now and reads its roots: a root revoked in the API is refused within
//! the TTL.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use otterflo_sync::{Access, Engine, SyncError};
use tokio::time::Instant;

use crate::error::{Result, ViewError};
use crate::stats::Counters;

/// When a check fails for want of an answer, how long until the next try.
const RETRY_AFTER: Duration = Duration::from_secs(1);

#[derive(Debug, Clone)]
enum Verdict {
    /// Not checked yet.
    Unknown,
    Allowed(Access),
    /// The credentials refused: signed out, or every root revoked.
    SignedOut(String),
}

#[derive(Debug)]
struct State {
    verdict: Verdict,
    checked: Option<Instant>,
    succeeded: Option<Instant>,
    retry_at: Option<Instant>,
}

pub(crate) struct Gate {
    engine: Arc<Engine>,
    ttl: Duration,
    state: Mutex<State>,
    refresh: tokio::sync::Mutex<()>,
    counters: Arc<Counters>,
}

impl Gate {
    pub fn new(engine: Arc<Engine>, ttl: Duration, counters: Arc<Counters>) -> Self {
        Self {
            engine,
            ttl,
            state: Mutex::new(State {
                verdict: Verdict::Unknown,
                checked: None,
                succeeded: None,
                retry_at: None,
            }),
            refresh: tokio::sync::Mutex::new(()),
            counters,
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The decision as it stands, if it is fresh enough to use without asking.
    fn settled(&self, now: Instant) -> Option<Result<Access>> {
        let state = self.state();
        if state
            .checked
            .is_some_and(|at| now.duration_since(at) < self.ttl)
        {
            return Some(verdict_result(&state.verdict));
        }
        if state.retry_at.is_some_and(|at| now < at) {
            return Some(self.fallback(&state, "the last check failed"));
        }
        None
    }

    /// The last roots, while they are at most two TTLs old; past that, nothing opens.
    fn fallback(&self, state: &State, why: &str) -> Result<Access> {
        let recent = state
            .succeeded
            .is_some_and(|at| at.elapsed() < self.ttl * 2);
        match (&state.verdict, recent) {
            (Verdict::Allowed(access), true) => Ok(access.clone()),
            (Verdict::SignedOut(message), _) => Err(ViewError::denied(message.clone())),
            _ => Err(ViewError::io(format!("access can't be checked: {why}"))),
        }
    }

    /// The person's roots, checked again when the last check is older than the TTL.
    pub async fn current(&self) -> Result<Access> {
        if let Some(settled) = self.settled(Instant::now()) {
            return settled;
        }
        let _one_at_a_time = self.refresh.lock().await;
        if let Some(settled) = self.settled(Instant::now()) {
            return settled;
        }
        Counters::one(&self.counters.access_checks);
        let answer = self.engine.fresh_access().await;
        let now = Instant::now();
        let mut state = self.state();
        match answer {
            Ok(access) => {
                state.verdict = Verdict::Allowed(access.clone());
                state.checked = Some(now);
                state.succeeded = Some(now);
                state.retry_at = None;
                Ok(access)
            }
            Err(SyncError::NotSignedIn { message }) => {
                tracing::warn!(%message, "the credentials refused: nothing opens any more");
                state.verdict = Verdict::SignedOut(message.clone());
                state.checked = Some(now);
                state.retry_at = None;
                Err(ViewError::Denied(message))
            }
            Err(err) => {
                tracing::warn!(error = %err, "access can't be checked");
                state.retry_at = Some(now + RETRY_AFTER);
                self.fallback(&state, &err.to_string())
            }
        }
    }

    /// Whether `action` is allowed on `root` (`None`: the view's own root and virtual files,
    /// always allowed).
    pub async fn check(&self, root: Option<&str>, action: &str) -> Result<()> {
        let Some(root) = root else {
            return Ok(());
        };
        let access = self.current().await?;
        if access.allows(root, action) {
            Ok(())
        } else {
            Err(ViewError::denied(format!(
                "no {action} access to this team folder"
            )))
        }
    }

    /// The decision as it stands, without asking: for modes and the root's listing.
    pub fn peek(&self, root: Option<&str>, action: &str) -> bool {
        let Some(root) = root else {
            return true;
        };
        match &self.state().verdict {
            Verdict::Unknown => true,
            Verdict::Allowed(access) => access.allows(root, action),
            Verdict::SignedOut(_) => false,
        }
    }
}

fn verdict_result(verdict: &Verdict) -> Result<Access> {
    match verdict {
        Verdict::Allowed(access) => Ok(access.clone()),
        Verdict::SignedOut(message) => Err(ViewError::Denied(message.clone())),
        Verdict::Unknown => Err(ViewError::io("access wasn't checked yet")),
    }
}
