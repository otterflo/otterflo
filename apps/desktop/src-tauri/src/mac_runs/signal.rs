//! A one-way switch tasks can wait on: a stop, a closed connection, a Mac turned off.

use std::sync::atomic::{AtomicBool, Ordering};

use tokio::sync::Notify;

#[derive(Default)]
pub struct Signal {
    set: AtomicBool,
    notify: Notify,
}

impl Signal {
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets it, once; every waiter wakes.
    pub fn fire(&self) {
        self.set.store(true, Ordering::SeqCst);
        self.notify.notify_waiters();
    }

    pub fn is_set(&self) -> bool {
        self.set.load(Ordering::SeqCst)
    }

    /// Returns once it is set, at once when it already is.
    pub async fn wait(&self) {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.is_set() {
                return;
            }
            notified.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;

    #[tokio::test]
    async fn wakes_waiters_that_came_before_and_after() {
        let signal = Arc::new(Signal::new());
        let waiting = signal.clone();
        let early = tokio::spawn(async move { waiting.wait().await });
        tokio::time::sleep(Duration::from_millis(10)).await;
        signal.fire();
        tokio::time::timeout(Duration::from_secs(1), early).await.unwrap().unwrap();
        tokio::time::timeout(Duration::from_secs(1), signal.wait()).await.unwrap();
        assert!(signal.is_set());
    }
}
