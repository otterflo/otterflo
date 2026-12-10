//! One run as the runner works on it: the events it sends, its usage and cost, its time
//! budget, the files it changed, and the approval cards its agent asks for. A run is one segment
//! per claim: runs don't suspend (the built-in agent's approvals wait inside its MCP calls), but a
//! lead that parks while the agents it started work comes back as a new claim, with a new
//! segment that counts from zero (`turns.rs`).

use crate::api::{ApiError, ExpiredApproval};
use crate::events::EventSink;
use crate::harness::{ApprovalDecision, ApprovalRequest, Callbacks, HarnessEvent};
use crate::prices::{StepUsage, Usage, add_step_with, has_price_with};
use crate::protocol::{Decision, RunContext};
use crate::proxy::{Meter, Priced};
use crate::titles::redact_input;
use async_trait::async_trait;
use chrono::{SecondsFormat, Utc};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::task::JoinHandle;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

/// The MCP server holds a call for at most 9 minutes. A `hold` whose `release` never came stops
/// the clock for no longer than this.
pub const MAX_HOLD: Duration = Duration::from_secs(10 * 60);
/// How long an approval waits when the context doesn't say (MCP_APPROVAL_TIMEOUT_SECONDS).
pub const DEFAULT_APPROVAL_TIMEOUT_SECONDS: f64 = 300.0;
/// After this many of a run's approvals expired, its asks are refused at once, as the MCP server does.
pub const MAX_EXPIRED_APPROVALS: u32 = 2;

/// Why a run was stopped before it finished.
/// What a run's save-back did not do, for its summary.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SaveReport {
    pub conflicts: Vec<String>,
    pub skipped: Vec<(String, String)>,
    pub deleted: Vec<String>,
    pub save_error: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopReason {
    /// A person stopped it.
    Stop,
    /// Its spend reached the budget.
    Cost,
    /// Its next model call could have gone past the budget.
    CostAhead,
    /// A monthly budget refused its next slice (contracts/spend.md, "Slices").
    Spend,
    Time,
    /// The runner is stopping.
    Shutdown,
}

/// The person's answer to an approval.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Answer {
    pub decision: Decision,
    pub message: Option<String>,
}

/// Where approvals are answered and expired.
#[async_trait]
pub trait Approvals: Send + Sync {
    /// Waits for the answer to `approval_id`. None when `cancel` fires first.
    async fn wait(&self, approval_id: &str, cancel: CancellationToken) -> Option<Answer>;
    /// Expires an approval nobody answered in time; the person's decision when it landed first.
    async fn expire(&self, run_id: &str, approval_id: &str) -> Result<ExpiredApproval, ApiError>;
}

pub fn money(cents: f64) -> String {
    format!("${:.2}", cents / 100.0)
}

fn minutes(value: f64) -> String {
    if value.fract() == 0.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

/// "5 minutes", "90 seconds".
pub fn duration(seconds: u64) -> String {
    if seconds.is_multiple_of(60) {
        let minutes = seconds / 60;
        format!("{minutes} minute{}", if minutes == 1 { "" } else { "s" })
    } else {
        format!("{seconds} second{}", if seconds == 1 { "" } else { "s" })
    }
}

/// What the agent hears when nobody answered its approval: the MCP server's words.
pub fn expired_message(tool: &str, seconds: u64) -> String {
    format!(
        "Nobody answered the approval for {tool} within {}, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message.",
        duration(seconds)
    )
}

/// Whether a decision is the refusal of an ask once MAX_EXPIRED_APPROVALS of the run's cards
/// expired (`refused_message`), rather than one card nobody answered.
pub fn refused_at_once(decision: &crate::harness::ApprovalDecision) -> bool {
    decision.expired && decision.message.as_deref() == Some(refused_message().as_str())
}

pub fn refused_message() -> String {
    format!(
        "{MAX_EXPIRED_APPROVALS} approvals in this run went unanswered, so tools that need an approval are refused for the rest of it. \
Finish what you can without them, and say what you need in your last message."
    )
}

pub fn stop_summary(reason: StopReason, ctx: &RunContext) -> String {
    match reason {
        StopReason::Cost => format!(
            "Stopped: the run reached its spending limit of {}.",
            money(ctx.budget.max_cost_cents)
        ),
        StopReason::CostAhead => {
            format!(
                "Stopped: the run's next model call could have gone past its spending limit of {}.",
                money(ctx.budget.max_cost_cents)
            )
        }
        StopReason::Time => format!(
            "Stopped: the run reached its time limit of {} minutes.",
            minutes(ctx.budget.max_minutes)
        ),
        StopReason::Spend => {
            "Stopped: a spending budget had too little left for the run's next model call.".into()
        }
        StopReason::Stop | StopReason::Shutdown => "Stopped before it finished.".into(),
    }
}

struct Clock {
    started_at: Instant,
    paused_at: Option<Instant>,
    elapsed_before: Duration,
    /// What the clock is stopped for: approvals this runner waits on, and calls the MCP server holds.
    pauses: HashSet<String>,
    timer: Option<JoinHandle<()>>,
    holds: HashMap<String, JoinHandle<()>>,
}

struct State {
    committed: Usage,
    files: Vec<String>,
    conflicts: Vec<String>,
    skipped: Vec<(String, String)>,
    deleted: Vec<String>,
    save_error: Option<String>,
    /// What the summary says after the agent's words.
    notes: Vec<String>,
    message: String,
    /// The message's length in UTF-16 units, kept to `MESSAGE_MAX_UNITS`.
    message_units: usize,
    /// The thinking streamed so far, in UTF-16 units, kept to `MESSAGE_MAX_UNITS`.
    thought_units: usize,
    last_text: String,
    /// The run's approvals that expired, as far as this runner knows.
    expired_approvals: u32,
    /// The budget that stopped the run, as its summary names it.
    spend_stop: Option<String>,
}

pub struct Segment {
    pub ctx: Arc<RunContext>,
    pub stop: CancellationToken,
    events: Arc<EventSink>,
    approvals: Arc<dyn Approvals>,
    reason: Mutex<Option<StopReason>>,
    state: Mutex<State>,
    clock: Mutex<Clock>,
    /// `yield` and `steer`, for a lead's or a helper's turns (`turns.rs`).
    signals: crate::turns::TurnSignals,
    /// People's messages its agent doesn't have yet (`inbox.rs`): the context's, then the
    /// `message` controls'.
    inbox: Arc<crate::inbox::Inbox>,
    /// The run's rules as they are now, which its plan's approval changes (`rules` control).
    rules: crate::rules::LiveRules,
    me: Weak<Segment>,
}

impl Segment {
    pub fn new(
        ctx: Arc<RunContext>,
        events: Arc<EventSink>,
        approvals: Arc<dyn Approvals>,
    ) -> Arc<Segment> {
        // A model with no price has no known cost; only the time budget applies to it.
        let cost =
            has_price_with(&ctx.model.prices, &ctx.model.provider, &ctx.model.id).then_some(0.0);
        let rules = crate::rules::LiveRules::new(ctx.rules.clone(), ctx.planning().cloned());
        let segment = Arc::new_cyclic(|me| Segment {
            ctx,
            stop: CancellationToken::new(),
            events,
            approvals,
            reason: Mutex::new(None),
            state: Mutex::new(State {
                committed: Usage {
                    input_tokens: 0,
                    output_tokens: 0,
                    cost_cents: cost,
                },
                files: Vec::new(),
                conflicts: Vec::new(),
                skipped: Vec::new(),
                deleted: Vec::new(),
                save_error: None,
                notes: Vec::new(),
                message: String::new(),
                message_units: 0,
                thought_units: 0,
                last_text: String::new(),
                expired_approvals: 0,
                spend_stop: None,
            }),
            clock: Mutex::new(Clock {
                started_at: Instant::now(),
                paused_at: None,
                elapsed_before: Duration::ZERO,
                pauses: HashSet::new(),
                timer: None,
                holds: HashMap::new(),
            }),
            signals: crate::turns::TurnSignals::default(),
            inbox: Arc::new(crate::inbox::Inbox::default()),
            rules,
            me: me.clone(),
        });
        // Messages sent before this runner held the run (contracts/agent-runs.md, "Messages while
        // a run works").
        for message in &segment.ctx.messages {
            segment.inbox.put(message.clone());
        }
        let mut clock = segment.clock.lock().unwrap();
        segment.arm_timer(&mut clock);
        drop(clock);
        segment
    }

    // --- what the harness calls ----------------------------------------------------------------

    /// Text the agent streams. A message keeps, and streams, at most `MESSAGE_MAX_UNITS`: the
    /// API stores no more of it, and an agent that writes without end must not fill memory.
    pub fn text(&self, delta: &str) {
        let part = {
            let mut state = self.state.lock().unwrap();
            let room = crate::text::MESSAGE_MAX_UNITS.saturating_sub(state.message_units);
            let part = crate::text::prefix_units(delta, room);
            if part.is_empty() {
                return;
            }
            state.message.push_str(part);
            state.message_units += part.encode_utf16().count();
            part.to_string()
        };
        self.events.delta(&part);
    }

    /// The agent's thinking, streamed. A run streams at most `MESSAGE_MAX_UNITS` of it, for the
    /// same reason as its words; none of it goes into the run's summary.
    pub fn thought(&self, delta: &str) {
        let part = {
            let mut state = self.state.lock().unwrap();
            let room = crate::text::MESSAGE_MAX_UNITS.saturating_sub(state.thought_units);
            let part = crate::text::prefix_units(delta, room);
            if part.is_empty() {
                return;
            }
            state.thought_units += part.encode_utf16().count();
            part.to_string()
        };
        self.events.thought(&part);
    }

    /// A finished model call's tokens, priced at the model that made it. Stops the run when its
    /// cost reaches the budget.
    /// Counts a model call on the run's own model or its fast model.
    pub fn model_step(&self, usage: StepUsage, model: &str) {
        self.priced_step(
            usage,
            Priced {
                provider: &self.ctx.model.provider,
                model,
                prices: &self.ctx.model.prices,
            },
        );
    }

    /// Counts a model call at its route's provider and prices: on Auto, each model's own
    /// (contracts/model-routing.md, "Model proxy").
    pub fn priced_step(&self, usage: StepUsage, call: Priced<'_>) {
        {
            let mut state = self.state.lock().unwrap();
            state.committed = add_step_with(
                call.prices,
                state.committed,
                call.provider,
                call.model,
                usage,
                Utc::now(),
            );
        }
        if self.over_budget() {
            self.abort(StopReason::Cost);
        }
    }

    /// Counts a call with a fixed price in cents (Auto's classifier, contracts/model-routing.md,
    /// "Classifier"): no tokens. A run whose cost is already unknown stays so.
    pub fn fixed_step(&self, cents: f64) {
        {
            let mut state = self.state.lock().unwrap();
            if let Some(cost) = state.committed.cost_cents.as_mut() {
                *cost += cents.max(0.0);
            }
        }
        if self.over_budget() {
            self.abort(StopReason::Cost);
        }
    }

    pub fn changed(&self, paths: &[String]) {
        let mut state = self.state.lock().unwrap();
        for path in paths.iter().filter(|p| p.starts_with('/')) {
            if !state.files.contains(path) {
                state.files.push(path.clone());
            }
        }
    }

    pub fn conflicted(&self, paths: &[String]) {
        let mut state = self.state.lock().unwrap();
        for path in paths.iter().filter(|p| p.starts_with('/')) {
            if !state.conflicts.contains(path) {
                state.conflicts.push(path.clone());
            }
        }
    }

    /// Asks the person, and waits up to the approval timeout. When nobody answers in time, the
    /// card expires and the agent is told to carry on without the tool, as the MCP server does;
    /// after two of the run's approvals expired, it is told at once. None: the run stopped.
    pub async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision> {
        if self.state.lock().unwrap().expired_approvals >= MAX_EXPIRED_APPROVALS {
            return Some(ApprovalDecision {
                decision: Decision::Deny,
                message: Some(refused_message()),
                expired: true,
            });
        }
        if self.stop.is_cancelled() {
            return None;
        }
        let id = uuid::Uuid::new_v4().to_string();
        let seconds = self
            .ctx
            .approval_timeout_seconds
            .filter(|s| s.is_finite() && *s > 0.0)
            .unwrap_or(DEFAULT_APPROVAL_TIMEOUT_SECONDS);
        self.complete_message().await;
        self.pause_clock(&id);
        let now = Utc::now();
        let expires = now + chrono::Duration::milliseconds((seconds * 1000.0) as i64);
        self.events.send(
            "approval.requested",
            json!({
                "approval": {
                    "id": id,
                    "runId": self.ctx.run.id,
                    "tool": request.tool,
                    "title": request.title,
                    "details": request.details,
                    "input": redact_input(&request.input),
                    "requestedFor": self.ctx.person.user_id,
                    "createdAt": now.to_rfc3339_opts(SecondsFormat::Millis, true),
                    "status": "pending",
                    "expiresAt": expires.to_rfc3339_opts(SecondsFormat::Millis, true),
                }
            }),
        );
        let _ = self.events.flush().await;
        let answer = self.answer_or_expire(&id, &request.tool, seconds).await;
        self.resume_clock(&id);
        answer
    }

    async fn answer_or_expire(
        &self,
        id: &str,
        tool: &str,
        seconds: f64,
    ) -> Option<ApprovalDecision> {
        let give_up = self.stop.child_token();
        let waited = self.approvals.wait(id, give_up.clone());
        tokio::pin!(waited);
        let timeout = tokio::time::sleep(Duration::from_secs_f64(seconds));
        tokio::pin!(timeout);
        tokio::select! {
            answer = &mut waited => {
                let answer = answer?;
                Some(ApprovalDecision { decision: answer.decision, message: answer.message, expired: false })
            }
            _ = &mut timeout => {
                give_up.cancel();
                // A decision that landed at the last moment still counts.
                let outcome = self.approvals.expire(&self.ctx.run.id, id).await.ok();
                if let Some(outcome) = &outcome
                    && outcome.status != "expired"
                        && let Some(decision) = outcome.decision {
                            return Some(ApprovalDecision { decision, message: outcome.message.clone(), expired: false });
                        }
                let mut state = self.state.lock().unwrap();
                state.expired_approvals = (state.expired_approvals + 1).max(outcome.map(|o| o.expired).unwrap_or(0));
                Some(ApprovalDecision { decision: Decision::Deny, message: Some(expired_message(tool, seconds.round() as u64)), expired: true })
            }
        }
    }

    /// The MCP server holds one of the run's tool calls for an approval (`hold`), or no longer does.
    pub fn held(&self, approval_id: &str, held: bool) {
        let key = format!("held:{approval_id}");
        {
            let mut clock = self.clock.lock().unwrap();
            if let Some(limit) = clock.holds.remove(&key) {
                limit.abort();
            }
        }
        if !held {
            self.resume_clock(&key);
            // Perhaps the plan card: its approval's rules may follow (contracts/agent-runs.md, "Plan first").
            self.rules.answered();
            return;
        }
        self.pause_clock(&key);
        let me = self.me.clone();
        let release = key.clone();
        // The deadline is set now, not when the task first runs.
        let expiry = tokio::time::sleep(MAX_HOLD);
        let limit = tokio::spawn(async move {
            expiry.await;
            if let Some(segment) = me.upgrade() {
                segment.clock.lock().unwrap().holds.remove(&release);
                segment.resume_clock(&release);
            }
        });
        self.clock.lock().unwrap().holds.insert(key, limit);
    }

    /// True while the run waits for a person: its clock is stopped.
    pub fn waiting(&self) -> bool {
        !self.clock.lock().unwrap().pauses.is_empty()
    }

    /// The controls that reach the run's turns (contracts/agent-swarms.md, "Runner protocol").
    pub fn signals(&self) -> &crate::turns::TurnSignals {
        &self.signals
    }

    /// `yield`: a lead was told to end its turn. It ends after `HELPERS_YIELD_SECONDS` of working
    /// time if the agent hasn't ended it, counted from now.
    pub fn yield_turn(&self) {
        self.signals.yield_turn(self.active());
    }

    /// `steer`: a helper's lead interrupts it; its turn ends now.
    pub fn steer(&self) {
        self.signals.steer();
    }

    /// People's messages for the run while its agent works (`message`, `drop_message`).
    pub fn inbox(&self) -> Arc<crate::inbox::Inbox> {
        self.inbox.clone()
    }

    /// The run's rules as they are now (contracts/agent-runs.md, "Plan first"): its agent's
    /// permission requests and its pushes read them, and the `rules` control replaces them.
    pub fn live_rules(&self) -> &crate::rules::LiveRules {
        &self.rules
    }

    // --- what the runner uses ------------------------------------------------------------------

    /// Stops the run. The first reason wins.
    pub fn abort(&self, reason: StopReason) {
        {
            let mut current = self.reason.lock().unwrap();
            if current.is_some() {
                return;
            }
            *current = Some(reason);
        }
        self.stop.cancel();
    }

    pub fn stop_reason(&self) -> Option<StopReason> {
        *self.reason.lock().unwrap()
    }

    /// Why the run stopped, for its summary: a budget that refused its slice names itself.
    pub fn stop_text(&self) -> String {
        let reason = self.stop_reason().unwrap_or(StopReason::Stop);
        match (reason, self.state.lock().unwrap().spend_stop.clone()) {
            (StopReason::Spend, Some(summary)) => format!("Stopped: {summary}"),
            _ => stop_summary(reason, &self.ctx),
        }
    }

    /// Sends the text written since the last message as `message.completed`.
    pub async fn complete_message(&self) {
        self.complete_message_now();
    }

    fn complete_message_now(&self) {
        let text = {
            let mut state = self.state.lock().unwrap();
            let text = std::mem::take(&mut state.message);
            state.message_units = 0;
            if text.trim().is_empty() {
                return;
            }
            state.last_text = text.trim().to_string();
            text
        };
        self.events
            .send("message.completed", json!({ "text": text }));
    }

    /// The last message the agent wrote.
    pub fn last_message(&self) -> String {
        self.state.lock().unwrap().last_text.clone()
    }

    pub fn usage(&self) -> Usage {
        self.state.lock().unwrap().committed
    }

    pub fn changed_files(&self) -> Vec<String> {
        self.state.lock().unwrap().files.clone()
    }

    /// What save-back did not do: files it didn't save and why, deleted files it kept, and why
    /// nothing could be saved. Workspace paths only.
    pub fn not_saved(&self, skipped: &[(String, String)], deleted: &[String], error: Option<&str>) {
        let mut state = self.state.lock().unwrap();
        for (path, reason) in skipped.iter().filter(|(p, _)| p.starts_with('/')) {
            match state.skipped.iter_mut().find(|(known, _)| known == path) {
                Some(entry) => entry.1 = reason.clone(),
                None => state.skipped.push((path.clone(), reason.clone())),
            }
        }
        for path in deleted.iter().filter(|p| p.starts_with('/')) {
            if !state.deleted.contains(path) {
                state.deleted.push(path.clone());
            }
        }
        if let Some(error) = error {
            state.save_error = Some(error.to_string());
        }
    }

    /// Notes for the summary from the harness, such as that the agent stopped at its limit
    /// for one turn.
    pub fn noted(&self, notes: &[String]) {
        let mut state = self.state.lock().unwrap();
        for note in notes {
            if !state.notes.contains(note) {
                state.notes.push(note.clone());
            }
        }
    }

    pub fn notes(&self) -> Vec<String> {
        self.state.lock().unwrap().notes.clone()
    }

    pub fn save_report(&self) -> SaveReport {
        let state = self.state.lock().unwrap();
        SaveReport {
            conflicts: state.conflicts.clone(),
            skipped: state.skipped.clone(),
            deleted: state.deleted.clone(),
            save_error: state.save_error.clone(),
        }
    }

    pub fn conflicts(&self) -> Vec<String> {
        self.state.lock().unwrap().conflicts.clone()
    }

    /// Working time so far.
    pub fn active(&self) -> Duration {
        let clock = self.clock.lock().unwrap();
        clock.elapsed_before
            + clock
                .paused_at
                .map(|_| Duration::ZERO)
                .unwrap_or_else(|| clock.started_at.elapsed())
    }

    pub fn over_budget(&self) -> bool {
        matches!(self.usage().cost_cents, Some(cost) if cost >= self.ctx.budget.max_cost_cents)
    }

    pub fn dispose(&self) {
        let mut clock = self.clock.lock().unwrap();
        if let Some(timer) = clock.timer.take() {
            timer.abort();
        }
        for (_, limit) in clock.holds.drain() {
            limit.abort();
        }
    }

    // --- the time budget -----------------------------------------------------------------------

    fn arm_timer(&self, clock: &mut Clock) {
        let budget = Duration::from_secs_f64((self.ctx.budget.max_minutes * 60.0).max(0.0));
        let used = clock.elapsed_before + clock.started_at.elapsed();
        let Some(remaining) = budget.checked_sub(used).filter(|left| !left.is_zero()) else {
            drop(clock.timer.take());
            self.abort(StopReason::Time);
            return;
        };
        let me = self.me.clone();
        let deadline = tokio::time::sleep(remaining);
        clock.timer = Some(tokio::spawn(async move {
            deadline.await;
            if let Some(segment) = me.upgrade() {
                segment.abort(StopReason::Time);
            }
        }));
    }

    /// Stops the clock for `reason`. It runs again once every reason is gone.
    fn pause_clock(&self, reason: &str) {
        let mut clock = self.clock.lock().unwrap();
        clock.pauses.insert(reason.to_string());
        if clock.paused_at.is_some() {
            return;
        }
        let now = Instant::now();
        let started = clock.started_at;
        clock.paused_at = Some(now);
        clock.elapsed_before += now - started;
        if let Some(timer) = clock.timer.take() {
            timer.abort();
        }
    }

    fn resume_clock(&self, reason: &str) {
        let mut clock = self.clock.lock().unwrap();
        if !clock.pauses.remove(reason) || !clock.pauses.is_empty() || clock.paused_at.is_none() {
            return;
        }
        clock.paused_at = None;
        clock.started_at = Instant::now();
        if !self.stop.is_cancelled() {
            self.arm_timer(&mut clock);
        }
    }
}

impl Meter for Segment {
    fn spent_cents(&self) -> Option<f64> {
        self.usage().cost_cents
    }

    fn budget_cents(&self) -> f64 {
        self.ctx.budget.max_cost_cents
    }

    fn count(&self, usage: StepUsage, call: Priced<'_>) {
        self.priced_step(usage, call);
    }

    fn count_cents(&self, cents: f64) {
        self.fixed_step(cents);
    }

    /// contracts/model-routing.md, "In the run view": what the run view shows as "Auto → model · level".
    fn routed(&self, provider: &str, model: &str, thinking: Option<&str>) {
        self.events.send(
            "model.routed",
            json!({ "model": { "provider": provider, "id": model }, "thinking": thinking }),
        );
    }

    fn refusal(&self) -> Option<String> {
        if self.over_budget() {
            return Some(format!(
                "This run reached its spending limit of {}, so Otterflo stopped its model calls.",
                money(self.ctx.budget.max_cost_cents)
            ));
        }
        self.stop
            .is_cancelled()
            .then(|| "This run has stopped, so Otterflo stopped its model calls.".to_string())
    }

    fn stop_ahead_of_budget(&self) {
        self.abort(StopReason::CostAhead);
    }

    fn stopping(&self) -> bool {
        self.stop.is_cancelled()
    }

    fn stop_for_spend(&self, summary: &str) {
        {
            let mut state = self.state.lock().unwrap();
            if state.spend_stop.is_none() {
                state.spend_stop = Some(summary.to_string());
            }
        }
        self.abort(StopReason::Spend);
    }
}

#[async_trait]
impl Callbacks for Segment {
    fn event(&self, event: HarnessEvent) {
        match event {
            HarnessEvent::Delta(text) => self.text(&text),
            HarnessEvent::Thought(text) => self.thought(&text),
            HarnessEvent::Plan(entries) => {
                let entries: Vec<_> = entries
                    .iter()
                    .map(|entry| json!({ "content": entry.content, "status": entry.status }))
                    .collect();
                self.events
                    .send("plan.updated", json!({ "entries": entries }));
            }
            HarnessEvent::StepStarted {
                step_id,
                name,
                server,
                title,
                input,
                paths,
                parent,
            } => {
                let mut data = json!({ "stepId": step_id, "tool": { "name": name, "server": server }, "title": title, "paths": paths });
                if let Some(input) = input {
                    data["input"] = input;
                }
                // A script's call folds under the script's step (contracts/agent-runs.md, "Step events").
                if let Some(parent) = parent {
                    data["parentStepId"] = json!(parent);
                }
                self.events.send("step.started", data);
            }
            HarnessEvent::StepFinished {
                step_id,
                status,
                summary,
                paths,
            } => {
                self.events.send(
                    "step.finished",
                    json!({ "stepId": step_id, "status": status.as_str(), "summary": summary, "paths": paths }),
                );
            }
            HarnessEvent::Changed(paths) => self.changed(&paths),
            // The folders the workspace view touched (contracts/chat-sharing.md, "Hidden parts").
            HarnessEvent::ViewRoots(roots) => {
                self.events.send("view.roots", json!({ "roots": roots }));
            }
            // The agent got a person's message: the agent's words before it make their own
            // message, so the chat shows the person's in place (contracts/agent-runs.md, "Messages
            // while a run works").
            HarnessEvent::MessageDelivered {
                message_id,
                delivery,
                via,
            } => {
                self.complete_message_now();
                self.events.send(
                    "message.delivered",
                    json!({ "messageId": message_id, "delivery": delivery.as_str(), "via": via.as_str() }),
                );
            }
        }
    }

    async fn request_approval(&self, request: ApprovalRequest) -> Option<ApprovalDecision> {
        Segment::request_approval(self, request).await
    }

    fn person_name(&self) -> Option<String> {
        Some(self.ctx.person.name.clone())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::events::MemoryEvents;

    pub const RUN: &str = "3f8e1c2a-0000-4000-8000-000000000001";

    pub fn context(
        budget: (f64, f64),
        model: (&str, &str),
        timeout: Option<f64>,
    ) -> Arc<RunContext> {
        let body = json!({
            "run": { "id": RUN, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Work on MKT-1",
            "model": { "provider": model.0, "id": model.1, "apiKey": "sk-test", "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_test" },
            "rules": {}, "budget": { "maxCostCents": budget.0, "maxMinutes": budget.1 },
            "person": { "userId": "u1", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "approvalTimeoutSeconds": timeout,
        });
        Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap())
    }

    /// Approvals nobody answers, unless the test says so; `expire` answers what the test set.
    pub struct TestApprovals {
        pub answer: Mutex<Option<Answer>>,
        pub expired: Mutex<ExpiredApproval>,
        pub expire_calls: Mutex<Vec<String>>,
    }

    impl TestApprovals {
        pub fn never(expired: u32) -> Arc<TestApprovals> {
            Arc::new(TestApprovals {
                answer: Mutex::new(None),
                expired: Mutex::new(ExpiredApproval {
                    status: "expired".into(),
                    decision: None,
                    message: None,
                    expired,
                }),
                expire_calls: Mutex::new(Vec::new()),
            })
        }
    }

    #[async_trait]
    impl Approvals for TestApprovals {
        async fn wait(&self, _approval_id: &str, cancel: CancellationToken) -> Option<Answer> {
            if let Some(answer) = self.answer.lock().unwrap().clone() {
                return Some(answer);
            }
            cancel.cancelled().await;
            None
        }
        async fn expire(
            &self,
            _run_id: &str,
            approval_id: &str,
        ) -> Result<ExpiredApproval, ApiError> {
            self.expire_calls
                .lock()
                .unwrap()
                .push(approval_id.to_string());
            Ok(self.expired.lock().unwrap().clone())
        }
    }

    fn request() -> ApprovalRequest {
        ApprovalRequest {
            tool: "shell".into(),
            title: "Run npm test".into(),
            details: "OpenCode wants to run npm test.".into(),
            input: json!({ "command": "npm test", "apiKey": "sk-oops" }),
        }
    }

    fn make(
        ctx: Arc<RunContext>,
        approvals: Arc<TestApprovals>,
    ) -> (Arc<Segment>, Arc<MemoryEvents>) {
        let memory = Arc::new(MemoryEvents::default());
        let events = EventSink::new(memory.clone(), RUN);
        (Segment::new(ctx, events, approvals), memory)
    }

    async fn settle() {
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test]
    async fn prices_a_google_models_calls_and_stops_at_the_budget_like_any_other() {
        // The budget is twice the first call at today's rates, so a dated price change (prices.rs) can't break it.
        let rates =
            crate::prices::rates_for("google", "gemini-4-carbon", 1_000, Utc::now()).unwrap();
        let expected = (1_000.0 * rates.input + 350.0 * rates.output) / 1_000_000.0 * 100.0;
        let (segment, _) = make(
            context((expected * 2.0, 30.0), ("google", "gemini-4-carbon"), None),
            TestApprovals::never(0),
        );
        segment.model_step(StepUsage::tokens(1_000, 350, 0), "gemini-4-carbon");
        let spent = segment.usage().cost_cents.unwrap();
        assert!((spent - expected).abs() < 1e-9, "{spent} vs {expected}");
        assert!(!segment.stop.is_cancelled());
        // A big enough call spends the budget, and the run stops for its cost.
        segment.model_step(StepUsage::tokens(1_000_000, 100_000, 0), "gemini-4-carbon");
        assert_eq!(segment.stop_reason(), Some(StopReason::Cost));
        segment.dispose();
    }

    #[tokio::test]
    async fn sends_a_steps_input_with_step_started_when_there_is_one() {
        use crate::harness::{Callbacks, HarnessEvent};
        use serde_json::Value;
        let (segment, memory) = make(
            context((500.0, 30.0), ("openai", "gpt-6.2-sol"), None),
            TestApprovals::never(0),
        );
        let started = |id: &str, input: Option<Value>| HarnessEvent::StepStarted {
            step_id: id.into(),
            name: "write_file".into(),
            server: "otterflo".into(),
            title: "Save notes.md".into(),
            input,
            paths: vec!["/Marketing/notes.md".into()],
            parent: None,
        };
        segment.event(started(
            "s1",
            Some(json!({ "path": "/Marketing/notes.md" })),
        ));
        segment.event(started("s2", None));
        // A script's call: its step names the script's.
        segment.event(HarnessEvent::StepStarted {
            step_id: "s1/1".into(),
            name: "read_file".into(),
            server: "otterflo".into(),
            title: "Read notes.md".into(),
            input: None,
            paths: Vec::new(),
            parent: Some("s1".into()),
        });
        segment.event(HarnessEvent::StepFinished {
            step_id: "s2".into(),
            status: crate::harness::StepStatus::Ok,
            summary: "Saved version 2".into(),
            paths: Vec::new(),
        });
        segment.events.flush().await.unwrap();
        let steps: Vec<Value> = memory.of(RUN).into_iter().map(|(_, data)| data).collect();
        assert_eq!(steps[0]["input"], json!({ "path": "/Marketing/notes.md" }));
        assert!(steps[1].get("input").is_none());
        // Where each step works, beside its input, and an empty list when it says none.
        assert_eq!(steps[1]["paths"], json!(["/Marketing/notes.md"]));
        assert!(steps[0].get("parentStepId").is_none());
        assert_eq!(steps[2]["parentStepId"], "s1");
        assert_eq!(steps[3]["paths"], json!([]));
        segment.dispose();
    }

    #[tokio::test]
    async fn sends_the_agents_thinking_and_its_whole_plan_each_time() {
        use crate::harness::{Callbacks, HarnessEvent, PlanEntry};
        let (segment, memory) = make(
            context((500.0, 30.0), ("anthropic", "claude-opus-5-5"), None),
            TestApprovals::never(0),
        );
        segment.event(HarnessEvent::Thought("Two tests fail".into()));
        segment.event(HarnessEvent::Thought(" on dates.".into()));
        let plan = |second: &'static str| {
            HarnessEvent::Plan(vec![
                PlanEntry {
                    content: "Read the failing tests".into(),
                    status: "completed",
                },
                PlanEntry {
                    content: "Fix the date format".into(),
                    status: second,
                },
            ])
        };
        segment.event(plan("in_progress"));
        segment.event(HarnessEvent::Delta("Fixed it.".into()));
        segment.event(plan("completed"));
        segment.events.flush().await.unwrap();
        let events = memory.of(RUN);
        let kinds: Vec<&str> = events.iter().map(|(kind, _)| kind.as_str()).collect();
        assert_eq!(
            kinds,
            [
                "thought.delta",
                "plan.updated",
                "message.delta",
                "plan.updated"
            ]
        );
        assert_eq!(events[0].1, json!({ "text": "Two tests fail on dates." }));
        assert_eq!(
            events[3].1,
            json!({ "entries": [
                { "content": "Read the failing tests", "status": "completed" },
                { "content": "Fix the date format", "status": "completed" },
            ] })
        );
        // Thinking is no part of the run's message or summary.
        assert_eq!(segment.state.lock().unwrap().message, "Fixed it.");
        segment.dispose();
    }

    #[tokio::test]
    async fn keeps_and_streams_at_most_one_messages_worth_of_text() {
        let (segment, memory) = make(
            context((500.0, 30.0), ("openai", "gpt-6.2-sol"), None),
            TestApprovals::never(0),
        );
        // An agent that writes without end: 2 million characters, in 15,000 chunks of 🦦 and x.
        let chunk = "🦦".repeat(50) + &"x".repeat(33);
        for _ in 0..15_000 {
            segment.text(&chunk);
        }
        let kept = segment.state.lock().unwrap().message.clone();
        assert!(kept.encode_utf16().count() <= crate::text::MESSAGE_MAX_UNITS);
        assert!(kept.encode_utf16().count() > crate::text::MESSAGE_MAX_UNITS - 200);
        segment.complete_message().await;
        segment.events.flush().await.unwrap();
        let streamed: usize = memory
            .of(RUN)
            .iter()
            .filter(|(kind, _)| kind == "message.delta")
            .map(|(_, data)| data["text"].as_str().unwrap().encode_utf16().count())
            .sum();
        assert_eq!(streamed, kept.encode_utf16().count());
        assert_eq!(
            segment.last_message().encode_utf16().count(),
            kept.trim().encode_utf16().count()
        );
        // The next message starts with room again.
        segment.text("Next.");
        assert_eq!(segment.state.lock().unwrap().message, "Next.");
        segment.dispose();
    }

    #[tokio::test]
    async fn says_when_the_agent_got_a_persons_message_after_its_words_so_far() {
        // Sent before the runner held the run: the context carries it into the inbox.
        let body = json!({
            "run": { "id": RUN, "agent": { "id": "opencode", "name": "OpenCode", "harness": "opencode" }, "status": "queued" },
            "instruction": "Work on MKT-1",
            "model": { "provider": "openai", "id": "gpt-6.2-sol", "apiKey": "sk-test", "baseUrl": null },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_test" },
            "rules": {}, "budget": { "maxCostCents": 500.0, "maxMinutes": 30.0 },
            "person": { "userId": "u1", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
            "messages": [{ "messageId": "3f8e1c2a-0000-4000-8000-0000000000aa", "text": "Use the blue logo.", "name": "Alex Morgan", "delivery": "steer" }],
        });
        let ctx = Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap());
        let (segment, memory) = make(ctx, TestApprovals::never(0));
        let waiting = segment.inbox().take();
        assert_eq!(waiting.len(), 1);
        segment.text("Here is a first draft.");
        segment.event(HarnessEvent::MessageDelivered {
            message_id: waiting[0].message_id.clone(),
            delivery: waiting[0].delivery,
            via: crate::inbox::Via::Steer,
        });
        segment.text("Using the blue logo.");
        segment.complete_message().await;
        segment.events.flush().await.unwrap();
        let events: Vec<(String, serde_json::Value)> = memory
            .of(RUN)
            .into_iter()
            .filter(|(kind, _)| kind != "message.delta")
            .collect();
        assert_eq!(
            events,
            [
                (
                    "message.completed".to_string(),
                    json!({ "text": "Here is a first draft." })
                ),
                (
                    "message.delivered".to_string(),
                    json!({ "messageId": "3f8e1c2a-0000-4000-8000-0000000000aa", "delivery": "steer", "via": "steer" })
                ),
                (
                    "message.completed".to_string(),
                    json!({ "text": "Using the blue logo." })
                ),
            ]
        );
        segment.dispose();
    }

    #[tokio::test(start_paused = true)]
    async fn the_time_budget_stops_while_the_mcp_server_holds_a_call_for_ten_minutes_at_most() {
        let (segment, _) = make(
            context((500.0, 1.0), ("openai", "gpt-6.2-sol"), None),
            TestApprovals::never(0),
        );
        tokio::time::advance(Duration::from_secs(30)).await;
        segment.held(RUN, true);
        assert!(segment.waiting());
        // Held for five minutes: the minute's budget is still half left.
        tokio::time::advance(Duration::from_secs(300)).await;
        settle().await;
        assert!(!segment.stop.is_cancelled());
        segment.held(RUN, false);
        assert!(!segment.waiting());
        tokio::time::advance(Duration::from_secs(29)).await;
        settle().await;
        assert!(!segment.stop.is_cancelled());
        // A hold whose release never comes stops the clock for 10 minutes, then it runs again.
        segment.held("3f8e1c2a-0000-4000-8000-000000000002", true);
        tokio::time::advance(MAX_HOLD).await;
        settle().await;
        assert!(!segment.waiting());
        assert!(!segment.stop.is_cancelled());
        tokio::time::advance(Duration::from_secs(1)).await;
        settle().await;
        assert!(segment.stop.is_cancelled());
        assert_eq!(segment.stop_reason(), Some(StopReason::Time));
        segment.dispose();
    }

    #[tokio::test(start_paused = true)]
    async fn an_approval_expires_after_the_runs_timeout_and_tells_the_agent_to_carry_on() {
        let approvals = TestApprovals::never(1);
        // The context's timeout, not a fixed one: 300 seconds here.
        let (segment, memory) = make(
            context(
                (500.0, 30.0),
                ("anthropic", "claude-sonnet-5-5"),
                Some(300.0),
            ),
            approvals.clone(),
        );
        segment.text("Let me check the tests. ");
        let asking = tokio::spawn({
            let segment = segment.clone();
            async move { segment.request_approval(request()).await }
        });
        tokio::time::sleep(Duration::from_secs(299)).await;
        assert!(segment.waiting());
        let answer = asking.await.unwrap();
        assert_eq!(
            answer,
            Some(ApprovalDecision {
                decision: Decision::Deny,
                message: Some(expired_message("shell", 300)),
                expired: true
            })
        );
        assert_eq!(
            expired_message("shell", 300),
            "Nobody answered the approval for shell within 5 minutes, so it did not run. Don't wait for it: carry on without it, or say what you need in your last message."
        );
        segment.events.flush().await.unwrap();
        let events = memory.of(RUN);
        // The text before the card is one message.
        assert_eq!(
            events[0],
            (
                "message.delta".into(),
                json!({ "text": "Let me check the tests. " })
            )
        );
        assert_eq!(
            events[1],
            (
                "message.completed".into(),
                json!({ "text": "Let me check the tests. " })
            )
        );
        let card = &events[2].1["approval"];
        assert_eq!(events[2].0, "approval.requested");
        assert_eq!(
            card["input"],
            json!({ "command": "npm test", "apiKey": "[removed]" })
        );
        assert_eq!(card["requestedFor"], "u1");
        let created =
            chrono::DateTime::parse_from_rfc3339(card["createdAt"].as_str().unwrap()).unwrap();
        let expires =
            chrono::DateTime::parse_from_rfc3339(card["expiresAt"].as_str().unwrap()).unwrap();
        assert_eq!((expires - created).num_milliseconds(), 300_000);
        assert_eq!(
            *approvals.expire_calls.lock().unwrap(),
            vec![card["id"].as_str().unwrap().to_string()]
        );
        // Waiting for the person stopped the clock.
        assert!(!segment.waiting());
        segment.dispose();
    }

    #[tokio::test(start_paused = true)]
    async fn a_short_timeout_from_the_context_is_used_too() {
        let (segment, _) = make(
            context((500.0, 30.0), ("anthropic", "claude-sonnet-5-5"), Some(7.0)),
            TestApprovals::never(1),
        );
        let started = Instant::now();
        let answer = segment.request_approval(request()).await.unwrap();
        assert_eq!(started.elapsed(), Duration::from_secs(7));
        assert_eq!(
            answer.message.as_deref(),
            Some(expired_message("shell", 7).as_str())
        );
        assert!(expired_message("shell", 7).contains("within 7 seconds"));
    }

    #[tokio::test(start_paused = true)]
    async fn takes_a_decision_that_landed_at_the_last_moment() {
        let approvals = TestApprovals::never(0);
        *approvals.expired.lock().unwrap() = ExpiredApproval {
            status: "allowed".into(),
            decision: Some(Decision::AllowOnce),
            message: None,
            expired: 0,
        };
        let (segment, _) = make(
            context(
                (500.0, 30.0),
                ("anthropic", "claude-sonnet-5-5"),
                Some(300.0),
            ),
            approvals,
        );
        let answer = segment.request_approval(request()).await;
        assert_eq!(
            answer,
            Some(ApprovalDecision {
                decision: Decision::AllowOnce,
                message: None,
                expired: false
            })
        );
    }

    #[tokio::test(start_paused = true)]
    async fn refuses_at_once_after_two_of_the_runs_approvals_expired() {
        // The API says two of the run's approvals expired (one held by the MCP server, say).
        let approvals = TestApprovals::never(MAX_EXPIRED_APPROVALS);
        let (segment, memory) = make(
            context(
                (500.0, 30.0),
                ("anthropic", "claude-sonnet-5-5"),
                Some(300.0),
            ),
            approvals.clone(),
        );
        let first = segment.request_approval(request()).await.unwrap();
        assert!(first.expired && first.decision == Decision::Deny);
        let second = segment.request_approval(request()).await.unwrap();
        assert!(second.expired);
        assert!(
            second
                .message
                .unwrap()
                .starts_with("2 approvals in this run went unanswered")
        );
        assert_eq!(approvals.expire_calls.lock().unwrap().len(), 1);
        segment.events.flush().await.unwrap();
        // The second ask made no card.
        assert_eq!(
            memory
                .of(RUN)
                .iter()
                .filter(|(kind, _)| kind == "approval.requested")
                .count(),
            1
        );
    }

    #[tokio::test]
    async fn passes_the_persons_answer_on_when_it_comes_in_time() {
        let approvals = TestApprovals::never(0);
        *approvals.answer.lock().unwrap() = Some(Answer {
            decision: Decision::Deny,
            message: Some("Not on main".into()),
        });
        let (segment, _) = make(
            context(
                (500.0, 30.0),
                ("anthropic", "claude-sonnet-5-5"),
                Some(300.0),
            ),
            approvals,
        );
        let answer = segment.request_approval(request()).await;
        assert_eq!(
            answer,
            Some(ApprovalDecision {
                decision: Decision::Deny,
                message: Some("Not on main".into()),
                expired: false
            })
        );
    }

    #[tokio::test]
    async fn a_stop_ends_the_wait() {
        let (segment, _) = make(
            context(
                (500.0, 30.0),
                ("anthropic", "claude-sonnet-5-5"),
                Some(300.0),
            ),
            TestApprovals::never(0),
        );
        let asking = tokio::spawn({
            let segment = segment.clone();
            async move { segment.request_approval(request()).await }
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        segment.abort(StopReason::Stop);
        assert_eq!(asking.await.unwrap(), None);
        assert_eq!(segment.stop_reason(), Some(StopReason::Stop));
    }

    #[tokio::test]
    async fn stops_at_the_spending_limit_and_refuses_more_model_calls() {
        // 260,000 input tokens of gpt-6.2-sol cost 52 cents, over a 50-cent budget.
        let (segment, _) = make(
            context((50.0, 30.0), ("openai", "gpt-6.2-sol"), None),
            TestApprovals::never(0),
        );
        assert_eq!(segment.refusal(), None);
        segment.model_step(StepUsage::tokens(260_000, 0, 0), "gpt-6.2-sol");
        assert_eq!(segment.stop_reason(), Some(StopReason::Cost));
        assert_eq!(
            segment.refusal().unwrap(),
            "This run reached its spending limit of $0.50, so Otterflo stopped its model calls."
        );
        assert_eq!(
            segment.usage().rounded(),
            Usage {
                input_tokens: 260_000,
                output_tokens: 0,
                cost_cents: Some(52.0)
            }
        );
        assert_eq!(
            stop_summary(StopReason::Cost, &segment.ctx),
            "Stopped: the run reached its spending limit of $0.50."
        );
        assert_eq!(
            stop_summary(
                StopReason::Time,
                &context((1.0, 0.02), ("openai", "x"), None)
            ),
            "Stopped: the run reached its time limit of 0.02 minutes."
        );
        // A model without a price has no cost, and only its time budget applies.
        let (unpriced, _) = make(
            context((50.0, 30.0), ("openai-compatible", "scripted-model"), None),
            TestApprovals::never(0),
        );
        unpriced.model_step(StepUsage::tokens(10_000_000, 0, 0), "scripted-model");
        assert_eq!(unpriced.usage().cost_cents, None);
        assert_eq!(unpriced.stop_reason(), None);
    }

    #[tokio::test]
    async fn a_budget_that_refused_a_slice_names_itself_in_the_summary() {
        let (segment, _) = make(
            context((500.0, 30.0), ("anthropic", "claude-sonnet-5-5"), None),
            TestApprovals::never(0),
        );
        segment.stop_for_spend("Marketing's budget for November is spent.");
        assert_eq!(segment.stop_reason(), Some(StopReason::Spend));
        assert!(segment.stop.is_cancelled());
        assert_eq!(
            segment.stop_text(),
            "Stopped: Marketing's budget for November is spent."
        );
        // Another stop that came first keeps its own words.
        let (stopped, _) = make(
            context((500.0, 30.0), ("anthropic", "claude-sonnet-5-5"), None),
            TestApprovals::never(0),
        );
        stopped.abort(StopReason::Stop);
        stopped.stop_for_spend("Marketing's budget for November is spent.");
        assert_eq!(stopped.stop_text(), "Stopped before it finished.");
    }

    #[tokio::test]
    async fn prices_a_model_with_the_workspace_price_from_the_context() {
        let body = json!({
            "run": { "id": RUN, "agent": { "id": "otterflo", "name": "Otterflo", "harness": "otterflo" }, "status": "queued" },
            "instruction": "Hi",
            "model": { "provider": "openai-compatible", "id": "llama3.3:70b", "baseUrl": "http://llm:8000/v1",
                       "prices": [{ "model": "llama3.3:70b", "input": 1.0, "output": 2.0 }] },
            "mcp": { "url": "http://api:4302/mcp", "token": "ofr_test" },
            "budget": { "maxCostCents": 50, "maxMinutes": 30 },
            "person": { "userId": "u1", "name": "Alex Morgan" }, "workspace": { "id": "w", "name": "Acme" },
        });
        let ctx = Arc::new(RunContext::parse(body.to_string().as_bytes()).unwrap());
        let (segment, _) = make(ctx, TestApprovals::never(0));
        assert_eq!(segment.usage().cost_cents, Some(0.0));
        // 600,000 tokens in at $1 per million: 60 cents, over the 50-cent budget.
        segment.model_step(StepUsage::tokens(600_000, 0, 0), "llama3.3:70b");
        assert_eq!(segment.usage().rounded().cost_cents, Some(60.0));
        assert_eq!(segment.stop_reason(), Some(StopReason::Cost));
    }
}
