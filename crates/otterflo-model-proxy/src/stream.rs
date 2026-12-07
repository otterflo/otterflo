//! An answer as it streams back to the agent, counted on the way: every chunk passes through
//! unchanged while a [`UsageReader`] reads its token counts, and the call is settled exactly
//! once, at its end, when it breaks off, or when the agent hangs up.

use crate::pricing::StepUsage;
use crate::usage::{Reading, UsageReader};
use bytes::Bytes;
use futures::Stream;
use std::pin::Pin;
use std::task::{Context, Poll};

type Settle = Box<dyn FnOnce(Reading) + Send>;

/// Passes a provider's answer through and calls `settle` once with what it read.
pub struct Metered<S> {
    inner: S,
    reader: UsageReader,
    settle: Option<Settle>,
}

impl<S> Metered<S> {
    pub fn new(
        inner: S,
        reader: UsageReader,
        settle: impl FnOnce(Reading) + Send + 'static,
    ) -> Self {
        Metered {
            inner,
            reader,
            settle: Some(Box::new(settle)),
        }
    }

    /// `cut`: its client stopped reading before the answer ended (`Reading::cut`).
    fn settle(&mut self, cut: bool) {
        if let Some(settle) = self.settle.take() {
            let mut reading = self.reader.end();
            reading.cut = cut;
            settle(reading);
        }
    }
}

impl<S, E> Stream for Metered<S>
where
    S: Stream<Item = Result<Bytes, E>> + Unpin,
{
    type Item = Result<Bytes, E>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match Pin::new(&mut self.inner).poll_next(cx) {
            Poll::Ready(Some(Ok(chunk))) => {
                self.reader.push(&chunk);
                Poll::Ready(Some(Ok(chunk)))
            }
            Poll::Ready(Some(Err(error))) => {
                self.settle(false);
                Poll::Ready(Some(Err(error)))
            }
            Poll::Ready(None) => {
                self.settle(false);
                Poll::Ready(None)
            }
            Poll::Pending => Poll::Pending,
        }
    }
}

impl<S> Drop for Metered<S> {
    fn drop(&mut self) {
        // Dropped before the answer ended or broke off: its client cut it.
        self.settle(true);
    }
}

/// What a finished model call counts as. A successful call without its final counts counts at
/// its worst case, with the input it reported, if any. A provider error counts what it reported,
/// usually nothing.
pub fn charge(worst: StepUsage, success: bool, reading: Reading) -> Option<StepUsage> {
    if reading.complete || !success {
        return reading.usage;
    }
    let seen = reading.usage.unwrap_or_default();
    let input = if seen.input_tokens > 0 {
        seen.input_tokens
    } else {
        worst.input_tokens
    };
    Some(StepUsage {
        input_tokens: input,
        output_tokens: worst.output_tokens.max(seen.output_tokens),
        cached_input_tokens: seen.cached_input_tokens.min(input),
        cache_write_tokens: seen.cache_write_tokens,
        cache_write_1h_tokens: seen.cache_write_1h_tokens,
        web_searches: worst.web_searches.max(seen.web_searches),
    })
}

/// What a call a stop cut short counts as (contracts/spend.md, "Settling"): what it really used,
/// never its worst case. Its counts when they came; else its input (as reported, or as reserved)
/// and the output it streamed before the cut. A call with no answer yet counts its input alone.
pub fn charge_cut(worst: StepUsage, reading: Option<Reading>) -> StepUsage {
    let Some(reading) = reading else {
        return StepUsage {
            input_tokens: worst.input_tokens,
            ..Default::default()
        };
    };
    if reading.complete {
        return reading.usage.unwrap_or_default();
    }
    let seen = reading.usage.unwrap_or_default();
    let input = if seen.input_tokens > 0 {
        seen.input_tokens
    } else {
        worst.input_tokens
    };
    StepUsage {
        input_tokens: input,
        output_tokens: seen.output_tokens.max(reading.streamed_output_tokens),
        cached_input_tokens: seen.cached_input_tokens.min(input),
        cache_write_tokens: seen.cache_write_tokens,
        cache_write_1h_tokens: seen.cache_write_1h_tokens,
        web_searches: seen.web_searches,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures::StreamExt;
    use std::sync::{Arc, Mutex};

    fn sse(event: &str, data: serde_json::Value) -> Bytes {
        Bytes::from(format!("event: {event}\ndata: {data}\n\n"))
    }

    #[tokio::test]
    async fn passes_chunks_through_and_settles_once_with_the_final_counts() {
        let chunks: Vec<Result<Bytes, std::io::Error>> = vec![
            Ok(sse(
                "message_start",
                serde_json::json!({ "type": "message_start", "message": { "usage": { "input_tokens": 12, "output_tokens": 1 } } }),
            )),
            Ok(sse(
                "message_delta",
                serde_json::json!({ "type": "message_delta", "usage": { "input_tokens": 12, "output_tokens": 30 } }),
            )),
        ];
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = seen.clone();
        let metered = Metered::new(
            futures::stream::iter(chunks),
            UsageReader::new(Some("text/event-stream")),
            move |reading| record.lock().unwrap().push(reading),
        );
        let out: Vec<_> = metered.collect().await;
        assert_eq!(out.len(), 2);
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        assert!(seen[0].complete);
        assert!(!seen[0].cut, "the provider ended it");
        assert_eq!(seen[0].usage.unwrap().output_tokens, 30);
    }

    #[tokio::test]
    async fn settles_when_dropped_part_way() {
        let chunks: Vec<Result<Bytes, std::io::Error>> =
            vec![Ok(Bytes::from_static(b"data: {}\n\n"))];
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = seen.clone();
        let mut metered = Metered::new(
            futures::stream::iter(chunks),
            UsageReader::new(Some("text/event-stream")),
            move |reading| record.lock().unwrap().push(reading),
        );
        let _ = metered.next().await;
        drop(metered);
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        assert!(!seen[0].complete);
        // Its client stopped reading before the answer ended.
        assert!(seen[0].cut);
    }

    #[test]
    fn charges_a_call_without_final_counts_at_its_worst_case() {
        let worst = StepUsage::tokens(1000, 500, 0);
        let partial = Reading {
            usage: Some(StepUsage::tokens(800, 10, 0)),
            complete: false,
            streamed_output_tokens: 40,
            cut: false,
        };
        let charged = charge(worst, true, partial).unwrap();
        assert_eq!((charged.input_tokens, charged.output_tokens), (800, 500));
        // A provider error counts what it reported.
        assert_eq!(charge(worst, false, Reading::default()), None);
        let done = Reading {
            usage: Some(StepUsage::tokens(800, 10, 0)),
            complete: true,
            streamed_output_tokens: 10,
            cut: false,
        };
        assert_eq!(charge(worst, true, done), done.usage);
    }

    #[test]
    fn charges_a_call_a_stop_cut_short_what_it_used_never_its_worst_case() {
        let worst = StepUsage::tokens(30_000, 60_000, 0);
        // Cut while streaming: its reported input and what it wrote so far.
        let partial = Reading {
            usage: Some(StepUsage::tokens(12_000, 1, 0)),
            complete: false,
            streamed_output_tokens: 240,
            cut: true,
        };
        let cut = charge_cut(worst, Some(partial));
        assert_eq!((cut.input_tokens, cut.output_tokens), (12_000, 240));
        // Cut before any answer: its input, as reserved, and no output.
        let early = charge_cut(worst, None);
        assert_eq!((early.input_tokens, early.output_tokens), (30_000, 0));
        // Finished anyway: what it reported.
        let done = Reading {
            usage: Some(StepUsage::tokens(12_000, 300, 0)),
            complete: true,
            streamed_output_tokens: 280,
            cut: true,
        };
        assert_eq!(charge_cut(worst, Some(done)), done.usage.unwrap());
    }

    #[tokio::test]
    async fn estimates_what_a_stream_wrote_before_it_was_cut() {
        let chunks: Vec<Result<Bytes, std::io::Error>> = vec![
            Ok(sse(
                "message_start",
                serde_json::json!({ "type": "message_start", "message": { "usage": { "input_tokens": 12, "output_tokens": 1 } } }),
            )),
            Ok(sse(
                "content_block_delta",
                serde_json::json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Reading the brief now." } }),
            )),
            Ok(sse(
                "content_block_delta",
                serde_json::json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "{\"path\":\"/Sales/brief.md\"}" } }),
            )),
        ];
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = seen.clone();
        let mut metered = Metered::new(
            futures::stream::iter(chunks),
            UsageReader::new(Some("text/event-stream")),
            move |reading| record.lock().unwrap().push(reading),
        );
        for _ in 0..3 {
            let _ = metered.next().await;
        }
        drop(metered);
        let reading = seen.lock().unwrap()[0];
        assert!(!reading.complete);
        // 22 + 26 characters, three to a token, rounded up.
        assert_eq!(reading.streamed_output_tokens, 16);
        let cut = charge_cut(StepUsage::tokens(5_000, 64_000, 0), Some(reading));
        assert_eq!((cut.input_tokens, cut.output_tokens), (12, 16));
    }
}
