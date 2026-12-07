//! Rates per session (contracts/live.md, "Awareness"): past them the client gets `rate_limited`,
//! then close code 4429.

use std::time::Instant;

/// A steady rate with room for a burst.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rate {
    pub per_second: f64,
    pub burst: f64,
}

impl Rate {
    pub const fn new(per_second: f64, burst: f64) -> Self {
        Self { per_second, burst }
    }
}

/// What one session may send.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rates {
    /// Binary frames on channel 0: 60 a second, in bursts of 120.
    pub sync: Rate,
    /// Binary frames on channel 1: 20 a second.
    pub awareness: Rate,
    /// `view`: 5 a second (the client sends at most 4, 250 ms apart).
    pub view: Rate,
    /// Every other message (`join`, `leave`, `token`, `seed`, `flush`, `merged`).
    pub other: Rate,
}

impl Default for Rates {
    fn default() -> Self {
        Self {
            sync: Rate::new(60.0, 120.0),
            awareness: Rate::new(20.0, 40.0),
            view: Rate::new(5.0, 10.0),
            other: Rate::new(20.0, 40.0),
        }
    }
}

/// A token bucket: full at the start, refilled at the rate, holding at most the burst.
#[derive(Debug, Clone)]
pub struct Bucket {
    rate: Rate,
    tokens: f64,
    at: Instant,
}

impl Bucket {
    pub fn new(rate: Rate) -> Self {
        Self {
            rate,
            tokens: rate.burst,
            at: Instant::now(),
        }
    }

    /// Takes one token if there is one.
    pub fn take(&mut self) -> bool {
        self.take_at(Instant::now())
    }

    fn take_at(&mut self, now: Instant) -> bool {
        let elapsed = now.saturating_duration_since(self.at).as_secs_f64();
        self.at = now;
        self.tokens = (self.tokens + elapsed * self.rate.per_second).min(self.rate.burst);
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn bursts_then_the_steady_rate() {
        let start = Instant::now();
        let mut bucket = Bucket {
            rate: Rate::new(60.0, 120.0),
            tokens: 120.0,
            at: start,
        };
        for _ in 0..120 {
            assert!(bucket.take_at(start));
        }
        assert!(!bucket.take_at(start));
        // A sixtieth of a second later, one more.
        let later = start + Duration::from_millis(17);
        assert!(bucket.take_at(later));
        assert!(!bucket.take_at(later));
        // Never more than the burst, however long it rests.
        let rested = later + Duration::from_secs(3600);
        for _ in 0..120 {
            assert!(bucket.take_at(rested));
        }
        assert!(!bucket.take_at(rested));
    }
}
