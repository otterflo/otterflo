//! A run's events on their way to the API (contracts/remote-runners.md, "Event numbers"): each
//! numbered 1, 2, 3… in the run (`seq`), sent in order in batches of at most 100, and sent again
//! with the same numbers when no answer came, so the API stores each once.
//!
//! - A `409` with `reason: "seq"` means the API has those numbers with other events: the batch
//!   takes the numbers after its `lastSeq`, once.
//! - No answer, a `5xx` or a `429`: tried again, waiting longer each time (up to 30 seconds), for
//!   as long as the run lasts. A Mac that sleeps or loses its network sends them when it is back.
//! - Any other refusal (the run ended, its lease no longer works) drops what is left.
//! - Values from the repos' private files (`crate::private_files`) are replaced with their names
//!   in every event before it is queued. The end of streamed text that could still turn out to be
//!   one waits for the next piece, or for the next event of another kind.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use otterflo_policy::Mask;
use serde_json::{Value, json};
use tokio::sync::Notify;

use super::client::{Client, ClientError};

pub const MAX_BATCH: usize = 100;
const MAX_BACKOFF: Duration = Duration::from_secs(30);

/// Where a batch goes: the API, or a test's list.
#[async_trait]
pub trait Poster: Send + Sync {
    async fn post(&self, events: &[Value]) -> Result<(), ClientError>;
}

/// The API, with the run's lease.
pub struct LeasePoster {
    pub client: Client,
    pub lease: String,
    pub run_id: String,
}

#[async_trait]
impl Poster for LeasePoster {
    async fn post(&self, events: &[Value]) -> Result<(), ClientError> {
        self.client.events(&self.lease, &self.run_id, events).await
    }
}

#[derive(Default)]
struct State {
    /// `{ type, data }` not yet stored by the API, oldest first.
    queue: VecDeque<Value>,
    /// The number the first queued event gets.
    next_seq: u64,
    /// The API refused them for good: nothing more is sent.
    refused: Option<ClientError>,
    closed: bool,
    /// The values no event may hold.
    mask: Mask,
    /// Streamed text whose end could still become one of them, by its event.
    held: Vec<(&'static str, String)>,
}

/// The events that carry text as it streams.
const STREAMED: [&str; 2] = ["message.delta", "thought.delta"];

impl State {
    fn add(&mut self, kind: &str, data: Value) {
        self.queue.push_back(json!({ "type": kind, "data": data }));
    }

    /// Streamed text, with what of it can't be a value yet to come.
    fn add_streamed(&mut self, kind: &'static str, text: &str) {
        let mut whole = match self.held.iter().position(|(held, _)| *held == kind) {
            Some(at) => self.held.remove(at).1,
            None => String::new(),
        };
        // The other stream's text came before this: it goes first.
        self.let_go();
        whole.push_str(text);
        let rest = whole.split_off(self.mask.hold_back(&whole));
        if !whole.is_empty() {
            let shown = self.mask.text(&whole).into_owned();
            self.add(kind, json!({ "text": shown }));
        }
        if !rest.is_empty() {
            self.held.push((kind, rest));
        }
    }

    /// What was held back is no value after all: it goes out as it is.
    fn let_go(&mut self) {
        for (kind, text) in std::mem::take(&mut self.held) {
            let shown = self.mask.text(&text).into_owned();
            self.add(kind, json!({ "text": shown }));
        }
    }
}

pub struct Outbox {
    poster: Arc<dyn Poster>,
    state: Mutex<State>,
    wake: Notify,
    idle: Notify,
    first_delay: Duration,
}

impl Outbox {
    /// Starts sending in the background.
    pub fn start(poster: Arc<dyn Poster>) -> Arc<Self> {
        Self::start_with(poster, Duration::from_millis(250))
    }

    pub fn start_with(poster: Arc<dyn Poster>, first_delay: Duration) -> Arc<Self> {
        let outbox = Arc::new(Self {
            poster,
            state: Mutex::new(State { next_seq: 1, ..State::default() }),
            wake: Notify::new(),
            idle: Notify::new(),
            first_delay,
        });
        let sender = outbox.clone();
        tokio::spawn(async move { sender.send_loop().await });
        outbox
    }

    /// The values that no event from now on may hold.
    pub fn hide(&self, mask: Mask) {
        self.state.lock().unwrap().mask = mask;
    }

    /// `data` as it may leave this computer.
    pub fn hidden(&self, mut data: Value) -> Value {
        self.state.lock().unwrap().mask.value(&mut data);
        data
    }

    /// Queues an event; it goes out in the next batch.
    pub fn push(&self, kind: &str, mut data: Value) {
        {
            let mut state = self.state.lock().unwrap();
            if state.refused.is_some() || state.closed {
                return;
            }
            if state.mask.is_empty() {
                state.add(kind, data);
            } else if let (Some(kind), Some(text)) = (STREAMED.into_iter().find(|streamed| *streamed == kind), data.get("text").and_then(Value::as_str)) {
                state.add_streamed(kind, text);
            } else {
                state.let_go();
                state.mask.value(&mut data);
                state.add(kind, data);
            }
        }
        self.wake.notify_one();
    }

    /// Waits until every queued event is stored, the API refused them, or `limit` passes. True
    /// when everything queued was stored.
    pub async fn flush(&self, limit: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + limit;
        loop {
            let idle = self.idle.notified();
            tokio::pin!(idle);
            idle.as_mut().enable();
            {
                let state = self.state.lock().unwrap();
                if state.refused.is_some() {
                    return false;
                }
                if state.queue.is_empty() {
                    return true;
                }
            }
            if tokio::time::timeout_at(deadline, idle).await.is_err() {
                return false;
            }
        }
    }

    /// Why the API refused the run's events, if it did.
    pub fn refused(&self) -> Option<ClientError> {
        self.state.lock().unwrap().refused.clone()
    }

    /// Stops sending: what is left is dropped.
    pub fn close(&self) {
        self.state.lock().unwrap().closed = true;
        self.wake.notify_one();
        self.idle.notify_waiters();
    }

    async fn send_loop(self: Arc<Self>) {
        let mut delay = self.first_delay;
        loop {
            let wake = self.wake.notified();
            let batch: Option<(u64, Vec<Value>)> = {
                let state = self.state.lock().unwrap();
                if state.closed || state.refused.is_some() {
                    self.idle.notify_waiters();
                    return;
                }
                (!state.queue.is_empty()).then(|| (state.next_seq, state.queue.iter().take(MAX_BATCH).cloned().collect()))
            };
            let Some((first, events)) = batch else {
                self.idle.notify_waiters();
                wake.await;
                continue;
            };
            let numbered: Vec<Value> = events
                .iter()
                .enumerate()
                .map(|(i, event)| json!({ "seq": first + i as u64, "type": event["type"], "data": event["data"] }))
                .collect();
            match self.poster.post(&numbered).await {
                Ok(()) => {
                    delay = self.first_delay;
                    let mut state = self.state.lock().unwrap();
                    for _ in 0..events.len() {
                        state.queue.pop_front();
                    }
                    state.next_seq = first + events.len() as u64;
                }
                Err(error)
                    if error.status == 409 && error.reason.as_deref() == Some("seq") && error.last_seq.is_some_and(|last| last + 1 != first) =>
                {
                    // The API has these numbers already, with other events: go on after its last.
                    self.state.lock().unwrap().next_seq = error.last_seq.unwrap_or(0) + 1;
                }
                Err(error) if error.transient() => {
                    tracing::debug!("a run's events didn't go out yet: {}", error.message);
                    tokio::time::sleep(delay).await;
                    delay = (delay * 2).min(MAX_BACKOFF);
                }
                Err(error) => {
                    tracing::warn!("Otterflo refused a run's events: {}", error.message);
                    let mut state = self.state.lock().unwrap();
                    state.queue.clear();
                    state.refused = Some(error);
                }
            }
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Takes what it is given, failing first as told.
    #[derive(Default)]
    pub struct Recorded {
        pub batches: Mutex<Vec<Vec<Value>>>,
        pub failures: Mutex<VecDeque<ClientError>>,
    }

    #[async_trait]
    impl Poster for Recorded {
        async fn post(&self, events: &[Value]) -> Result<(), ClientError> {
            self.batches.lock().unwrap().push(events.to_vec());
            match self.failures.lock().unwrap().pop_front() {
                Some(error) => Err(error),
                None => Ok(()),
            }
        }
    }

    impl Recorded {
        /// Every event stored, by type, in the order stored (the last answer for each number).
        pub fn stored(&self) -> Vec<(u64, String)> {
            let mut by_seq = std::collections::BTreeMap::new();
            for batch in self.batches.lock().unwrap().iter() {
                for event in batch {
                    by_seq.insert(event["seq"].as_u64().unwrap(), event["type"].as_str().unwrap().to_string());
                }
            }
            by_seq.into_iter().collect()
        }
    }

    fn error(status: u16) -> ClientError {
        ClientError { status, message: format!("{status}"), reason: None, last_seq: None }
    }

    #[tokio::test]
    async fn numbers_events_from_one_in_order_and_keeps_the_numbers_when_trying_again() {
        let recorded = Arc::new(Recorded::default());
        recorded.failures.lock().unwrap().push_back(error(0));
        recorded.failures.lock().unwrap().push_back(error(503));
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        outbox.push("run.started", json!({}));
        outbox.push("message.delta", json!({ "text": "Hi" }));
        assert!(outbox.flush(Duration::from_secs(5)).await);
        outbox.push("run.finished", json!({ "status": "finished" }));
        assert!(outbox.flush(Duration::from_secs(5)).await);
        let batches = recorded.batches.lock().unwrap().clone();
        // The first batch went three times, with the same numbers each time.
        assert!(batches.len() >= 3);
        assert_eq!(batches[0][0]["seq"], 1);
        assert_eq!(batches[1][0]["seq"], 1);
        assert_eq!(recorded.stored(), vec![(1, "run.started".into()), (2, "message.delta".into()), (3, "run.finished".into())]);
    }

    #[tokio::test]
    async fn goes_on_after_the_apis_last_number_when_it_has_these_numbers_already() {
        let recorded = Arc::new(Recorded::default());
        recorded.failures.lock().unwrap().push_back(ClientError {
            status: 409,
            message: "taken".into(),
            reason: Some("seq".into()),
            last_seq: Some(4),
        });
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        outbox.push("run.failed", json!({ "error": "x" }));
        assert!(outbox.flush(Duration::from_secs(5)).await);
        let batches = recorded.batches.lock().unwrap().clone();
        assert_eq!(batches[0][0]["seq"], 1);
        assert_eq!(batches[1][0]["seq"], 5);
    }

    #[tokio::test]
    async fn drops_everything_once_the_api_refuses_the_run_for_good() {
        let recorded = Arc::new(Recorded::default());
        recorded.failures.lock().unwrap().push_back(error(409));
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        outbox.push("message.delta", json!({ "text": "late" }));
        assert!(!outbox.flush(Duration::from_secs(5)).await);
        assert_eq!(outbox.refused().map(|e| e.status), Some(409));
        outbox.push("run.finished", json!({}));
        assert_eq!(recorded.batches.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn sends_at_most_a_hundred_at_once() {
        let recorded = Arc::new(Recorded::default());
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        for i in 0..250 {
            outbox.push("message.delta", json!({ "text": i.to_string() }));
        }
        assert!(outbox.flush(Duration::from_secs(5)).await);
        assert!(recorded.batches.lock().unwrap().iter().all(|batch| batch.len() <= MAX_BATCH));
        assert_eq!(recorded.stored().len(), 250);
        assert_eq!(recorded.stored().last().unwrap().0, 250);
    }

    #[tokio::test]
    async fn no_event_holds_a_value_from_a_private_file_however_the_text_streams() {
        const KEY: &str = "sk_test_51Hx9QzAcmeExampleKey";
        let recorded = Arc::new(Recorded::default());
        let outbox = Outbox::start_with(recorded.clone(), Duration::from_millis(1));
        outbox.push("run.started", json!({ "run": null }));
        outbox.hide(Mask::new([("STRIPE_SECRET_KEY", KEY)]));
        for text in ["Your key is sk_te", "st_51Hx9QzAc", "meExampleKey, and more."] {
            outbox.push("message.delta", json!({ "text": text }));
        }
        outbox.push("thought.delta", json!({ "text": "it ends with s" }));
        outbox.push("message.delta", json!({ "text": " Then sk_te" }));
        outbox.push("step.started", json!({ "stepId": "s1", "title": format!("Run echo {KEY}"), "input": { "command": [KEY] } }));
        outbox.push("run.finished", json!({ "summary": format!("Used {KEY}.") }));
        assert!(outbox.flush(Duration::from_secs(5)).await);
        let events: Vec<Value> = recorded.batches.lock().unwrap().iter().flatten().cloned().collect();
        let all = serde_json::to_string(&events).unwrap();
        assert!(!all.contains("51Hx9Qz"), "{all}");
        let of = |kind: &str| events.iter().filter(|event| event["type"] == kind).map(|event| event["data"]["text"].as_str().unwrap().to_string()).collect::<String>();
        assert_eq!(of("message.delta"), "Your key is [secret: STRIPE_SECRET_KEY], and more. Then sk_te");
        assert_eq!(of("thought.delta"), "it ends with s");
        let kinds: Vec<&str> = events.iter().map(|event| event["type"].as_str().unwrap()).collect();
        let place = |kind: &str| kinds.iter().rposition(|at| *at == kind).unwrap();
        assert!(place("thought.delta") < place("message.delta") && place("message.delta") < place("step.started"), "in the order they were said: {kinds:?}");
        assert_eq!(events[place("step.started")]["data"]["input"]["command"][0], "[secret: STRIPE_SECRET_KEY]");
        assert_eq!(outbox.hidden(json!({ "summary": KEY })), json!({ "summary": "[secret: STRIPE_SECRET_KEY]" }));
    }
}
