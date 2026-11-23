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

struct Pending {
    text: String,
    timer: bool,
}

/// One run's events, in order.
pub struct EventSink {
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
        let run_id = run_id.to_string();
        tokio::spawn(async move {
            while let Some(item) = items.recv().await {
                match item {
                    Item::Event(kind, mut data) => {
                        clean_value(&mut data);
                        fit_event(&kind, &mut data);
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
            queue,
            pending: Mutex::new(Pending {
                text: String::new(),
                timer: false,
            }),
            failure,
            me: me.clone(),
        })
    }

    /// Streamed assistant text.
    pub fn delta(&self, text: &str) {
        if text.is_empty() {
            return;
        }
        let mut pending = self.pending.lock().unwrap();
        pending.text.push_str(text);
        if pending.text.chars().count() >= DELTA_MAX_CHARS {
            let text = std::mem::take(&mut pending.text);
            drop(pending);
            self.enqueue_text(&text);
        } else if !pending.timer {
            pending.timer = true;
            let me = self.me.clone();
            tokio::spawn(async move {
                tokio::time::sleep(DELTA_FLUSH).await;
                if let Some(sink) = me.upgrade() {
                    sink.pending.lock().unwrap().timer = false;
                    sink.flush_text();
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

    fn flush_text(&self) {
        let text = std::mem::take(&mut self.pending.lock().unwrap().text);
        self.enqueue_text(&text);
    }

    fn enqueue_text(&self, text: &str) {
        for piece in pieces(text, DELTA_PIECE_UNITS) {
            self.enqueue("message.delta", json!({ "text": piece }));
        }
    }

    fn enqueue(&self, kind: &str, data: Value) {
        let _ = self.queue.send(Item::Event(kind.to_string(), data));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
