//! A lead's and a helper's turns (contracts/agent-swarms.md, "Runner protocol"). A run whose
//! context has `swarm` tells the API when each of its agent's prompts ends (`turn-ended`), and the
//! API says what comes next: the run finishes, its agent is prompted again in the same session, or
//! it parks while the agents it started work, holding nothing.
//!
//! Two controls reach a turn while it goes:
//!
//! - **`yield`**: the MCP server answered a lead's `wait_for_helpers` with `yield`. If the lead
//!   keeps working instead of ending its turn, the runner ends the turn once it has had
//!   `HELPERS_YIELD_SECONDS` of working time since, so a lead never polls. Only a turn that called
//!   `wait_for_helpers` is ended this way: a `yield` that reaches a later turn is dropped.
//! - **`steer`**: a lead's `message_helper` with `interrupt`. The helper's turn ends now (ACP
//!   `session/cancel`), and `turn-ended` answers the message as its next prompt. A `steer` within
//!   [`STEER_GRACE`] of a turn that `turn-ended` just started is taken as that turn's own: the
//!   message it brings is that turn's prompt already, so the turn goes on.
//!
//! A woken lead comes back as a new claim, which counts its usage from zero: what its earlier
//! turns used is carried in ([`Carried`]), so every `turn-ended` and the run's last event say the
//! run's totals.

use crate::api::{Api, TurnAnswer, TurnEnded, TurnUsage};
use crate::prices::Usage;
use crate::segment::Segment;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio::time::Instant;

/// `HELPERS_YIELD_SECONDS`'s default: the working time a lead's turn may go on after a `yield`.
pub const DEFAULT_YIELD: Duration = Duration::from_secs(60);
/// A `steer` this soon after a turn `turn-ended` started brought that turn's own prompt.
pub const STEER_GRACE: Duration = Duration::from_secs(5);
/// The longest `summary` the API takes, in UTF-16 units.
const SUMMARY_UNITS: usize = 200_000;
/// The longest `stopReason` the API takes.
const STOP_REASON_CHARS: usize = 100;
/// The MCP tool a lead waits for its helpers with.
pub const WAIT_TOOL: &str = "wait_for_helpers";

/// Why a turn going now ends early.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cut {
    /// A lead was told to end its turn (`yield`), and its working time since is up.
    Yield,
    /// Its lead interrupts it (`steer`).
    Steer,
}

/// What a run used before this runner took it: a woken lead's earlier turns, all of them.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Carried {
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// None: a model without a price, so the run's cost isn't known.
    pub cost_cents: Option<f64>,
    pub working_seconds: u64,
    /// What the run reported spent to the model proxy.
    pub spent_cents: f64,
}

impl Default for Carried {
    fn default() -> Self {
        Carried {
            input_tokens: 0,
            output_tokens: 0,
            cost_cents: Some(0.0),
            working_seconds: 0,
            spent_cents: 0.0,
        }
    }
}

impl Carried {
    /// The run's usage so far: what it carried in, and this claim's.
    pub fn usage_with(&self, claim: Usage) -> Usage {
        Usage {
            input_tokens: self.input_tokens + claim.input_tokens,
            output_tokens: self.output_tokens + claim.output_tokens,
            cost_cents: match (self.cost_cents, claim.cost_cents) {
                (Some(before), Some(now)) => Some(before + now),
                _ => None,
            },
        }
    }

    /// What the run carries into its next claim after this one: its totals so far.
    pub fn after(&self, claim: Usage, working: Duration, spent_cents: f64) -> Carried {
        let usage = self.usage_with(claim);
        Carried {
            input_tokens: usage.input_tokens,
            output_tokens: usage.output_tokens,
            cost_cents: usage.cost_cents,
            working_seconds: self.working_seconds + working.as_secs(),
            spent_cents: self.spent_cents + spent_cents.max(0.0),
        }
    }

    pub fn is_zero(&self) -> bool {
        *self == Carried::default()
    }
}

/// The controls that reach a run's turns, kept by its segment, which every control finds.
#[derive(Default)]
pub struct TurnSignals {
    state: Mutex<Signals>,
    changed: Notify,
    /// The last turn this claim told the API of: a park's record names it.
    last: std::sync::atomic::AtomicU64,
}

#[derive(Default)]
struct Signals {
    /// The run's working time when the first `yield` of the turn came.
    yielded_at: Option<Duration>,
    steered: bool,
    /// When the turn going now began, and whether `turn-ended` started it.
    began: Option<(Instant, bool)>,
}

impl TurnSignals {
    /// A `yield`, at the run's working time `working`. The first one of a turn counts.
    pub fn yield_turn(&self, working: Duration) {
        let mut state = self.state.lock().unwrap();
        if state.yielded_at.is_none() {
            state.yielded_at = Some(working);
        }
        drop(state);
        self.changed.notify_waiters();
    }

    pub fn steer(&self) {
        self.state.lock().unwrap().steered = true;
        self.changed.notify_waiters();
    }

    /// The last turn this claim told the API of, or 0.
    pub fn last_turn(&self) -> u64 {
        self.last.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn ended(&self, turn: u64) {
        self.last.store(turn, std::sync::atomic::Ordering::SeqCst);
    }

    /// A turn begins: what came between turns is dropped. `prompted`: `turn-ended` started it.
    pub fn begin(&self, prompted: bool) {
        let mut state = self.state.lock().unwrap();
        *state = Signals {
            began: Some((Instant::now(), prompted)),
            ..Signals::default()
        };
    }

    /// Takes a signal due now: a steer (unless it is the new turn's own), or a yield whose time
    /// is up at the working time `working`. Else when to look again.
    fn take(&self, working: Duration, yield_after: Duration) -> Result<Cut, Option<Duration>> {
        let mut state = self.state.lock().unwrap();
        if state.steered {
            state.steered = false;
            let own = state
                .began
                .is_some_and(|(at, prompted)| prompted && at.elapsed() < STEER_GRACE);
            if !own {
                return Ok(Cut::Steer);
            }
        }
        match state.yielded_at {
            Some(at) if working >= at + yield_after => {
                state.yielded_at = None;
                Ok(Cut::Yield)
            }
            Some(at) => Err(Some(at + yield_after - working)),
            None => Err(None),
        }
    }
}

/// What a harness asks of a run's turns.
#[async_trait]
pub trait Turns: Send + Sync {
    /// The number of this claim's first turn: 1, or a woken lead's `wake.turn`.
    fn first(&self) -> u64;
    /// A turn begins; `prompted`: `turn-ended` answered with its prompt.
    fn begin(&self, prompted: bool);
    /// Resolves when the turn going now should end early: at once for a steer, once
    /// `HELPERS_YIELD_SECONDS` of working time passed since a yield. Each signal is taken once.
    async fn cut(&self) -> Cut;
    /// The turn ended, with the agent's stop reason and its last text: what's next. When the API
    /// can't be asked, the run finishes, as a run without `swarm` does.
    async fn ended(&self, turn: u64, stop_reason: &str, summary: Option<String>) -> TurnAnswer;
}

/// A server or remote runner's run's turns: the API's `turn-ended`, and the run's segment for its
/// usage, its working time and its controls.
pub struct RunTurns {
    pub api: Arc<dyn Api>,
    pub segment: Arc<Segment>,
    pub first: u64,
    pub carried: Carried,
    pub yield_after: Duration,
}

impl RunTurns {
    /// The body of `turn-ended`: the run's totals so far, all its turns together.
    pub fn report(&self, turn: u64, stop_reason: &str, summary: Option<String>) -> TurnEnded {
        let claim = self.segment.usage();
        let usage = self.carried.usage_with(claim).rounded();
        let working = self.carried.working_seconds + self.segment.active().as_secs();
        let spent = self.carried.spent_cents + claim.cost_cents.unwrap_or(0.0).max(0.0);
        TurnEnded {
            turn,
            stop_reason: stop_reason.chars().take(STOP_REASON_CHARS).collect(),
            usage: TurnUsage {
                input_tokens: usage.input_tokens,
                output_tokens: usage.output_tokens,
                cost_cents: usage.cost_cents,
                working_seconds: working,
            },
            spent_cents: (spent * 100.0).round() / 100.0,
            summary: summary
                .map(|text| crate::text::prefix_units(text.trim(), SUMMARY_UNITS).to_string())
                .filter(|text| !text.is_empty()),
        }
    }
}

#[async_trait]
impl Turns for RunTurns {
    fn first(&self) -> u64 {
        self.first
    }

    fn begin(&self, prompted: bool) {
        self.segment.signals().begin(prompted);
    }

    async fn cut(&self) -> Cut {
        let signals = self.segment.signals();
        loop {
            let changed = signals.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            match signals.take(self.segment.active(), self.yield_after) {
                Ok(cut) => return cut,
                // Working time stops while the run waits for a person: look again every second.
                Err(Some(left)) => {
                    tokio::select! {
                        _ = &mut changed => {}
                        _ = tokio::time::sleep(left.min(Duration::from_secs(1))) => {}
                    }
                }
                Err(None) => changed.await,
            }
        }
    }

    async fn ended(&self, turn: u64, stop_reason: &str, summary: Option<String>) -> TurnAnswer {
        let run_id = self.segment.ctx.run.id.clone();
        // The turn's words are a message of their own, before the next turn's.
        self.segment.complete_message().await;
        self.segment.signals().ended(turn);
        // Its work is committed in its checkouts and its changes sent before the API says what's
        // next, whatever that is (contracts/git-changes.md, "At the turn's end").
        crate::git_changes::turn_ended(&run_id, turn).await;
        let body = self.report(turn, stop_reason, summary);
        match self.api.turn_ended(&run_id, &body).await {
            Ok(answer) => {
                tracing::info!(
                    "Run {run_id}: turn {turn} ended ({stop_reason}): {}",
                    answer.logged()
                );
                // The next turn starts where this one ended.
                if matches!(answer, TurnAnswer::Prompt(_)) {
                    crate::git_changes::turn_began(&run_id, turn + 1).await;
                }
                answer
            }
            Err(error) => {
                tracing::warn!(
                    "Run {run_id}: the API didn't take turn {turn}'s end ({}); the run finishes",
                    error.message
                );
                TurnAnswer::Finish
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn carries_a_runs_totals_into_its_next_claim() {
        let before = Carried {
            input_tokens: 1_000,
            output_tokens: 200,
            cost_cents: Some(12.5),
            working_seconds: 90,
            spent_cents: 12.5,
        };
        let claim = Usage {
            input_tokens: 500,
            output_tokens: 50,
            cost_cents: Some(3.25),
        };
        assert_eq!(
            before.usage_with(claim),
            Usage {
                input_tokens: 1_500,
                output_tokens: 250,
                cost_cents: Some(15.75),
            }
        );
        let after = before.after(claim, Duration::from_secs(30), 3.25);
        assert_eq!(after.working_seconds, 120);
        assert_eq!(after.spent_cents, 15.75);
        // A model without a price leaves the run's cost unknown from then on.
        let unpriced = Usage {
            cost_cents: None,
            ..claim
        };
        assert_eq!(before.usage_with(unpriced).cost_cents, None);
        assert!(Carried::default().is_zero() && !before.is_zero());
    }

    #[test]
    fn a_steer_cuts_at_once_unless_it_brought_the_new_turns_own_prompt() {
        let signals = TurnSignals::default();
        let soon = DEFAULT_YIELD;
        // The run's first turn: a steer cuts it at once, and is taken once.
        signals.begin(false);
        signals.steer();
        assert_eq!(signals.take(Duration::ZERO, soon), Ok(Cut::Steer));
        assert_eq!(signals.take(Duration::ZERO, soon), Err(None));
        // A turn turn-ended just started: the steer came with its own prompt, so it goes on.
        signals.begin(true);
        signals.steer();
        assert_eq!(signals.take(Duration::ZERO, soon), Err(None));
        // What came between turns is dropped.
        signals.steer();
        signals.yield_turn(Duration::from_secs(5));
        signals.begin(false);
        assert_eq!(signals.take(Duration::from_secs(500), soon), Err(None));
    }

    #[test]
    fn a_yield_cuts_once_its_working_time_is_up_and_the_first_one_counts() {
        let signals = TurnSignals::default();
        let after = Duration::from_secs(60);
        signals.begin(false);
        signals.yield_turn(Duration::from_secs(10));
        // A second yield in the same turn doesn't put the end off.
        signals.yield_turn(Duration::from_secs(40));
        assert_eq!(
            signals.take(Duration::from_secs(30), after),
            Err(Some(Duration::from_secs(40)))
        );
        assert_eq!(signals.take(Duration::from_secs(70), after), Ok(Cut::Yield));
        assert_eq!(signals.take(Duration::from_secs(500), after), Err(None));
    }
}
