//! A run's events, written to `otterflo:run-events` in order. The API numbers them as it stores
//! them, so the order they are written in is the order clients see. Streamed text is joined
//! into larger pieces, and every string is made safe for the API's database (`text.rs`).

use crate::protocol::RUN_EVENTS_STREAM;
use crate::text::{clean_value, fit_event, pieces};
use async_trait::async_trait;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

/// Streamed text goes out at most this often, so a reply is tens of events, not thousands.
const DELTA_FLUSH: Duration = Duration::from_millis(120);
const DELTA_MAX_CHARS: usize = 2_000;
/// Longer text goes out in several deltas, well within the API's limit for one.
const DELTA_PIECE_UNITS: usize = 16 * 1024;
const MAX_STREAM_LENGTH: usize = 100_000;
/// Waits between tries of a run's last event while it can't be written (Redis restarting).
const FINAL_RETRY_DELAYS: [Duration; 5] = [
    Duration::from_millis(500),
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(4),
    Duration::from_secs(8),
];

/// Makes an event's data safe for the API's database and fits it to the API's limits.
pub fn prepare(kind: &str, data: &mut Value) {
    clean_value(data);
    fit_event(kind, data);
}

/// Where events go. Tests collect them instead.
#[async_trait]
pub trait EventWriter: Send + Sync {
    async fn write(&self, run_id: &str, kind: &str, data: &Value) -> anyhow::Result<()>;
}

pub struct RedisEventWriter {
    redis: redis::aio::ConnectionManager,
}

impl RedisEventWriter {
    pub fn new(redis: redis::aio::ConnectionManager) -> Self {
        Self { redis }
    }
}

#[async_trait]
impl EventWriter for RedisEventWriter {
    async fn write(&self, run_id: &str, kind: &str, data: &Value) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        let _: String = redis::cmd("XADD")
            .arg(RUN_EVENTS_STREAM)
            .arg("MAXLEN")
            .arg("~")
            .arg(MAX_STREAM_LENGTH)
            .arg("*")
            .arg("runId")
            .arg(run_id)
            .arg("type")
            .arg(kind)
            .arg("data")
            .arg(data.to_string())
            .query_async(&mut redis)
            .await?;
        Ok(())
    }
}

/// Events kept in memory, for tests.
#[derive(Default)]
pub struct MemoryEvents {
    pub events: Mutex<Vec<(String, String, Value)>>,
}

impl MemoryEvents {
    /// The events of one run: (type, data).
    pub fn of(&self, run_id: &str) -> Vec<(String, Value)> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|(id, _, _)| id == run_id)
            .map(|(_, kind, data)| (kind.clone(), data.clone()))
            .collect()
    }
}

#[async_trait]
impl EventWriter for MemoryEvents {
    async fn write(&self, run_id: &str, kind: &str, data: &Value) -> anyhow::Result<()> {
        self.events
            .lock()
            .unwrap()
            .push((run_id.to_string(), kind.to_string(), data.clone()));
        Ok(())
    }
}

enum Item {
    Event(String, Value),
    Flush(oneshot::Sender<()>),
}

/// What streamed text is: the agent's words (`message.delta`) or its thinking (`thought.delta`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stream {
    Message,
    Thought,
}

impl Stream {
    fn event(self) -> &'static str {
        match self {
            Stream::Message => "message.delta",
            Stream::Thought => "thought.delta",
        }
    }
}

struct Pending {
    text: String,
    /// What `text` is: text of the other kind sends it first.
    stream: Stream,
    timer: bool,
}

/// One run's events, in order.
pub struct EventSink {
    writer: Arc<dyn EventWriter>,
    run_id: String,
    queue: mpsc::UnboundedSender<Item>,
    pending: Mutex<Pending>,
    failure: Arc<Mutex<Option<String>>>,
    me: Weak<EventSink>,
}

impl EventSink {
    pub fn new(writer: Arc<dyn EventWriter>, run_id: &str) -> Arc<EventSink> {
        let (queue, mut items) = mpsc::unbounded_channel::<Item>();
        let failure = Arc::new(Mutex::new(None));
        let failed = failure.clone();
        let (sink_writer, sink_run_id) = (writer.clone(), run_id.to_string());
        let run_id = run_id.to_string();
        tokio::spawn(async move {
            while let Some(item) = items.recv().await {
                match item {
                    Item::Event(kind, mut data) => {
                        prepare(&kind, &mut data);
                        if let Err(error) = writer.write(&run_id, &kind, &data).await {
                            tracing::warn!("Run {run_id}: could not write {kind}: {error}");
                            failed
                                .lock()
                                .unwrap()
                                .get_or_insert_with(|| error.to_string());
                        }
                    }
                    Item::Flush(done) => {
                        let _ = done.send(());
                    }
                }
            }
        });
        Arc::new_cyclic(|me| EventSink {
            writer: sink_writer,
            run_id: sink_run_id,
            queue,
            pending: Mutex::new(Pending {
                text: String::new(),
                stream: Stream::Message,
                timer: false,
            }),
            failure,
            me: me.clone(),
        })
    }

    /// Streamed assistant text.
    pub fn delta(&self, text: &str) {
        self.stream(Stream::Message, text);
    }

    /// The agent's streamed thinking, joined into larger pieces the same way.
    pub fn thought(&self, text: &str) {
        self.stream(Stream::Thought, text);
    }

    fn stream(&self, stream: Stream, text: &str) {
        if text.is_empty() {
            return;
        }
        let mut pending = self.pending.lock().unwrap();
        // Words and thinking each go out as their own events, in the order they came.
        if pending.stream != stream {
            let before = (pending.stream, std::mem::take(&mut pending.text));
            pending.stream = stream;
            self.enqueue_text(before.0, &before.1);
        }
        // Without NUL, which the stored text loses anyway: a secret's value with NUL inside it is
        // held back and masked whole.
        if text.contains('\0') {
            pending.text.push_str(&text.replace('\0', ""));
        } else {
            pending.text.push_str(text);
        }
        if pending.text.chars().count() >= DELTA_MAX_CHARS {
            let text = self.sendable(&mut pending.text);
            drop(pending);
            self.enqueue_text(stream, &text);
        } else if !pending.timer {
            pending.timer = true;
            let me = self.me.clone();
            tokio::spawn(async move {
                tokio::time::sleep(DELTA_FLUSH).await;
                if let Some(sink) = me.upgrade() {
                    sink.pending.lock().unwrap().timer = false;
                    sink.flush_sendable();
                }
            });
        }
    }

    /// Sends an event after any text waiting to go out.
    pub fn send(&self, kind: &str, data: Value) {
        self.flush_text();
        self.enqueue(kind, data);
    }

    /// Waits until everything so far is written. The first failed write, if any.
    pub async fn flush(&self) -> Result<(), String> {
        self.flush_text();
        let (done, written) = oneshot::channel();
        let _ = self.queue.send(Item::Flush(done));
        let _ = written.await;
        match self.failure.lock().unwrap().clone() {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    /// Writes a run's last event after everything before it, trying again while it can't be
    /// written: the run ends only when this event is stored. Err: it still could not be.
    pub async fn send_final(&self, kind: &str, mut data: Value) -> Result<(), String> {
        // The events before it go first; their own failures were logged as they happened.
        let _ = self.flush().await;
        crate::secrets::mask_value(&self.run_id, &mut data);
        prepare(kind, &mut data);
        let mut tries = FINAL_RETRY_DELAYS.iter();
        loop {
            match self.writer.write(&self.run_id, kind, &data).await {
                Ok(()) => return Ok(()),
                Err(error) => {
                    tracing::warn!("Run {}: could not write {kind}: {error}", self.run_id);
                    match tries.next() {
                        Some(delay) => tokio::time::sleep(*delay).await,
                        None => return Err(error.to_string()),
                    }
                }
            }
        }
    }

    fn flush_text(&self) {
        let (stream, text) = {
            let mut pending = self.pending.lock().unwrap();
            (pending.stream, std::mem::take(&mut pending.text))
        };
        self.enqueue_text(stream, &text);
    }

    /// Sends the streamed text that can't be the start of a secret's value, and keeps the rest
    /// for the next piece (contracts/secrets.md, "Masking"). All of it without secrets.
    fn flush_sendable(&self) {
        let (stream, text) = {
            let mut pending = self.pending.lock().unwrap();
            (pending.stream, self.sendable(&mut pending.text))
        };
        self.enqueue_text(stream, &text);
    }

    /// Takes the part of `pending` that can go now, leaving the end that must wait.
    fn sendable(&self, pending: &mut String) -> String {
        let rest = pending.split_off(crate::secrets::hold_back(&self.run_id, pending));
        std::mem::replace(pending, rest)
    }

    fn enqueue_text(&self, stream: Stream, text: &str) {
        // Masked whole, before it is cut in pieces.
        let text = crate::secrets::mask_text(&self.run_id, text);
        for piece in pieces(&text, DELTA_PIECE_UNITS) {
            self.queue_event(stream.event(), json!({ "text": piece }));
        }
    }

    /// Every event's strings are masked with the run's secrets before it is queued.
    fn enqueue(&self, kind: &str, mut data: Value) {
        crate::secrets::mask_value(&self.run_id, &mut data);
        self.queue_event(kind, data);
    }

    fn queue_event(&self, kind: &str, data: Value) {
        let _ = self.queue.send(Item::Event(kind.to_string(), data));
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Fails the first writes of each kind it is told to, as Redis does while it restarts.
    #[derive(Default)]
    pub(crate) struct Flaky {
        pub failing: Mutex<std::collections::HashMap<String, usize>>,
        pub memory: MemoryEvents,
    }

    #[async_trait]
    impl EventWriter for Flaky {
        async fn write(&self, run_id: &str, kind: &str, data: &Value) -> anyhow::Result<()> {
            if let Some(left) = self.failing.lock().unwrap().get_mut(kind)
                && *left > 0
            {
                *left -= 1;
                anyhow::bail!("Connection refused (Redis is restarting)");
            }
            self.memory.write(run_id, kind, data).await
        }
    }

    #[tokio::test(start_paused = true)]
    async fn writes_the_last_event_again_until_it_is_stored() {
        let writer = Arc::new(Flaky::default());
        writer
            .failing
            .lock()
            .unwrap()
            .insert("run.finished".into(), 4);
        let sink = EventSink::new(writer.clone(), "run-1");
        sink.send("step.started", json!({ "stepId": "s1" }));
        let written = sink
            .send_final(
                "run.finished",
                json!({ "status": "finished", "summary": "Done." }),
            )
            .await;
        assert_eq!(written, Ok(()));
        let kinds: Vec<String> = writer
            .memory
            .of("run-1")
            .into_iter()
            .map(|(kind, _)| kind)
            .collect();
        assert_eq!(kinds, ["step.started", "run.finished"]);
        // Past every try it says so, and the caller keeps the event to send later.
        writer
            .failing
            .lock()
            .unwrap()
            .insert("run.failed".into(), 100);
        let sink = EventSink::new(writer.clone(), "run-2");
        assert!(
            sink.send_final("run.failed", json!({ "error": "x" }))
                .await
                .is_err()
        );
        assert!(writer.memory.of("run-2").is_empty());
    }

    #[tokio::test]
    async fn joins_text_and_keeps_the_order() {
        let memory = Arc::new(MemoryEvents::default());
        let sink = EventSink::new(memory.clone(), "run-1");
        sink.delta("Hel");
        sink.delta("lo");
        sink.send("step.started", json!({ "stepId": "s1" }));
        sink.delta(" again");
        sink.flush().await.unwrap();
        let kinds: Vec<(String, Value)> = memory.of("run-1");
        assert_eq!(
            kinds,
            vec![
                ("message.delta".into(), json!({ "text": "Hello" })),
                ("step.started".into(), json!({ "stepId": "s1" })),
                ("message.delta".into(), json!({ "text": " again" })),
            ]
        );
    }

    #[tokio::test]
    async fn joins_thinking_apart_from_words_and_keeps_the_order() {
        let memory = Arc::new(MemoryEvents::default());
        let sink = EventSink::new(memory.clone(), "run-1");
        sink.thought("Checking ");
        sink.thought("the tests.");
        sink.delta("Let me look.");
        sink.thought("Two fail.");
        sink.send("step.started", json!({ "stepId": "s1" }));
        sink.thought("Fixed.");
        sink.flush().await.unwrap();
        assert_eq!(
            memory.of("run-1"),
            vec![
                (
                    "thought.delta".into(),
                    json!({ "text": "Checking the tests." })
                ),
                ("message.delta".into(), json!({ "text": "Let me look." })),
                ("thought.delta".into(), json!({ "text": "Two fail." })),
                ("step.started".into(), json!({ "stepId": "s1" })),
                ("thought.delta".into(), json!({ "text": "Fixed." })),
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn sends_text_after_a_moment_without_other_events() {
        let memory = Arc::new(MemoryEvents::default());
        let sink = EventSink::new(memory.clone(), "run-1");
        sink.delta("thinking…");
        tokio::time::sleep(Duration::from_millis(200)).await;
        for _ in 0..5 {
            tokio::task::yield_now().await;
        }
        assert_eq!(
            memory.of("run-1"),
            vec![("message.delta".into(), json!({ "text": "thinking…" }))]
        );
    }

    #[tokio::test]
    async fn sends_a_long_chunk_of_text_in_pieces_the_api_keeps_whole() {
        let memory = Arc::new(MemoryEvents::default());
        let sink = EventSink::new(memory.clone(), "run-1");
        sink.delta(&"🦦".repeat(20_000));
        sink.flush().await.unwrap();
        let events = memory.of("run-1");
        assert!(events.len() >= 3);
        let mut joined = String::new();
        for (kind, data) in &events {
            assert_eq!(kind, "message.delta");
            let text = data["text"].as_str().unwrap();
            assert!(text.encode_utf16().count() <= DELTA_PIECE_UNITS);
            joined.push_str(text);
        }
        assert_eq!(joined, "🦦".repeat(20_000));
    }

    #[tokio::test]
    async fn never_sends_a_nul_to_the_api() {
        let memory = Arc::new(MemoryEvents::default());
        let sink = EventSink::new(memory.clone(), "run-1");
        sink.send(
            "step.finished",
            json!({ "stepId": "s\0", "summary": "Exited\0 with code 1" }),
        );
        sink.delta("a\0b");
        sink.flush().await.unwrap();
        let events = memory.of("run-1");
        assert_eq!(
            events[0].1,
            json!({ "stepId": "s", "summary": "Exited with code 1" })
        );
        assert_eq!(events[1].1, json!({ "text": "ab" }));
    }
}
