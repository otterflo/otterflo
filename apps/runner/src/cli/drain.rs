//! `otterflo-runner drain`: asks a server runner, by its name in the consumer group
//! (`RUNNER_CONSUMER`), to drain (runner.rs, "Draining"; contracts/agent-runs.md, "Draining a
//! runner"). It claims no new run while the request lasts, lets the runs at work finish, and
//! pauses its sessions' sandboxes once none is in use. It keeps running: stop it then, and the
//! next process with its name takes the runs queued meanwhile. A request ends by itself after
//! its time (so a deploy that failed halfway doesn't leave a runner idle), or with `--cancel`.
//!
//! It talks to the runner through Redis only (`REDIS_URL`), as the runner's own container has it.

use crate::runner::{DRAIN_REQUEST_PREFIX, DRAIN_WAIT, DRAINING_KEY, DrainState};
use std::io::Write;
use std::time::Duration;

pub const USAGE: &str = "\
Usage: otterflo-runner drain [--wait <seconds>] [--cancel] [--runner <name>]

Asks the server runner named RUNNER_CONSUMER (or --runner) to drain: it claims no new run, lets
the runs at work finish, and pauses its sessions' sandboxes. Stop it once it is drained; runs
queued meanwhile wait for its next process. Uses REDIS_URL.

  --wait <seconds>   Wait until it is drained, saying how it goes (exit 1 if it isn't by then)
  --cancel           Take the request back: it claims runs again
  --runner <name>    The runner's name, if not RUNNER_CONSUMER (or this machine's host name)";

/// The request outlasts the wait by this much, then ends by itself.
const REQUEST_SLACK: Duration = Duration::from_secs(10 * 60);
const POLL: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Options {
    pub redis_url: String,
    pub runner: String,
    pub wait: Option<Duration>,
    pub cancel: bool,
}

impl Options {
    /// None: `--help`.
    pub fn parse(
        args: &[String],
        var: &dyn Fn(&str) -> Option<String>,
    ) -> Result<Option<Options>, String> {
        let var = |name: &str| var(name).filter(|value| !value.trim().is_empty());
        let mut runner = var("RUNNER_CONSUMER").or_else(|| var("HOSTNAME"));
        let mut wait = None;
        let mut cancel = false;
        let mut rest = args.iter();
        while let Some(arg) = rest.next() {
            match arg.as_str() {
                "--help" | "-h" => return Ok(None),
                "--cancel" => cancel = true,
                "--wait" => {
                    let seconds = rest
                        .next()
                        .and_then(|value| value.parse::<u64>().ok())
                        .filter(|seconds| *seconds <= 86_400)
                        .ok_or("--wait takes a number of seconds, at most 86400")?;
                    wait = Some(Duration::from_secs(seconds));
                }
                "--runner" => {
                    runner = Some(
                        rest.next()
                            .filter(|name| !name.trim().is_empty())
                            .ok_or("--runner takes the runner's name")?
                            .clone(),
                    );
                }
                other => return Err(format!("drain doesn't take {other}.\n\n{USAGE}")),
            }
        }
        if cancel && wait.is_some() {
            return Err("--cancel and --wait don't go together".into());
        }
        Ok(Some(Options {
            redis_url: var("REDIS_URL").ok_or("REDIS_URL: set it to the runner's Redis")?,
            runner: runner.ok_or("Name the runner: RUNNER_CONSUMER, or --runner <name>")?,
            wait,
            cancel,
        }))
    }
}

async fn connect(url: &str) -> Result<redis::aio::MultiplexedConnection, String> {
    let client = redis::Client::open(url).map_err(|e| format!("REDIS_URL can't be used ({e})"))?;
    tokio::time::timeout(
        Duration::from_secs(10),
        client.get_multiplexed_async_connection(),
    )
    .await
    .map_err(|_| "Redis didn't answer within 10 seconds".to_string())?
    .map_err(|e| format!("Redis can't be reached ({e})"))
}

/// Asks `runner` to drain for `lasts`, then the request ends by itself.
pub async fn request(redis_url: &str, runner: &str, lasts: Duration) -> Result<(), String> {
    let mut redis = connect(redis_url).await?;
    let _: String = redis::cmd("SET")
        .arg(format!("{DRAIN_REQUEST_PREFIX}{runner}"))
        .arg(chrono::Utc::now().timestamp_millis())
        .arg("EX")
        .arg(lasts.as_secs().max(1))
        .query_async(&mut redis)
        .await
        .map_err(|e| format!("The request couldn't be written ({e})"))?;
    Ok(())
}

/// Takes the request back.
pub async fn cancel(redis_url: &str, runner: &str) -> Result<(), String> {
    let mut redis = connect(redis_url).await?;
    let _: i64 = redis::cmd("DEL")
        .arg(format!("{DRAIN_REQUEST_PREFIX}{runner}"))
        .query_async(&mut redis)
        .await
        .map_err(|e| format!("The request couldn't be taken back ({e})"))?;
    Ok(())
}

/// How `runner`'s drain goes, as it last said, and whether its heartbeat is recent.
pub async fn state(redis_url: &str, runner: &str) -> Result<(Option<DrainState>, bool), String> {
    let mut redis = connect(redis_url).await?;
    let said: Option<String> = redis::cmd("HGET")
        .arg(DRAINING_KEY)
        .arg(runner)
        .query_async(&mut redis)
        .await
        .map_err(|e| format!("Redis didn't answer ({e})"))?;
    let beat: Option<String> = redis::cmd("HGET")
        .arg(crate::records::ALIVE_KEY)
        .arg(runner)
        .query_async(&mut redis)
        .await
        .map_err(|e| format!("Redis didn't answer ({e})"))?;
    let alive = beat
        .and_then(|at| at.parse::<i64>().ok())
        .is_some_and(|at| chrono::Utc::now().timestamp_millis() - at <= crate::records::STALE_MS);
    Ok((said.and_then(|s| serde_json::from_str(&s).ok()), alive))
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// Runs the command. Ok: its exit code (1: not drained within `--wait`; 2: no such runner running).
pub async fn drain(options: &Options, out: &mut dyn Write) -> Result<i32, String> {
    let runner = &options.runner;
    if options.cancel {
        cancel(&options.redis_url, runner).await?;
        let _ = writeln!(
            out,
            "Took the drain back: runner {runner} claims runs again."
        );
        return Ok(0);
    }
    let (_, alive) = state(&options.redis_url, runner).await?;
    if !alive {
        let _ = writeln!(
            out,
            "No runner named {runner} is running (no heartbeat in the last 90 seconds)."
        );
        return Ok(2);
    }
    let lasts = options.wait.unwrap_or(DRAIN_WAIT) + REQUEST_SLACK;
    request(&options.redis_url, runner, lasts).await?;
    let _ = writeln!(
        out,
        "Asked runner {runner} to drain: it claims no new run. The request ends by itself in {} minutes.",
        lasts.as_secs() / 60
    );
    let Some(wait) = options.wait else {
        return Ok(0);
    };
    let started = tokio::time::Instant::now();
    let mut last: Option<(usize, usize)> = None;
    loop {
        let (said, alive) = state(&options.redis_url, runner).await?;
        if let Some(said) = &said {
            if said.drained {
                let _ = writeln!(
                    out,
                    "Runner {runner} is drained: no run at work, and its sessions' sandboxes are paused. Stop it now; its next process takes the runs queued meanwhile."
                );
                return Ok(0);
            }
            if last != Some((said.runs, said.waiting)) {
                last = Some((said.runs, said.waiting));
                let _ = writeln!(
                    out,
                    "Runner {runner}: {} at work ({} waiting for a person)",
                    plural(said.runs, "run", "runs"),
                    said.waiting
                );
            }
        }
        if !alive {
            let _ = writeln!(out, "Runner {runner} stopped.");
            return Ok(0);
        }
        if started.elapsed() >= wait {
            let runs = said.map(|s| s.runs).unwrap_or(0);
            let _ = writeln!(
                out,
                "Runner {runner} still has {} at work after {} seconds. It goes on draining until the request ends; --cancel takes it back.",
                plural(runs, "run", "runs"),
                wait.as_secs()
            );
            return Ok(1);
        }
        tokio::time::sleep(POLL).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let pairs: Vec<(String, String)> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |name| {
            pairs
                .iter()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.clone())
        }
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|a| a.to_string()).collect()
    }

    #[test]
    fn reads_the_runner_redis_and_how_long_to_wait() {
        let env = vars(&[
            ("REDIS_URL", "redis://redis:6379"),
            ("RUNNER_CONSUMER", "runner-1"),
            ("HOSTNAME", "abc123"),
        ]);
        assert_eq!(
            Options::parse(&args(&["--wait", "1800"]), &env).unwrap(),
            Some(Options {
                redis_url: "redis://redis:6379".into(),
                runner: "runner-1".into(),
                wait: Some(Duration::from_secs(1800)),
                cancel: false,
            })
        );
        let named = Options::parse(&args(&["--runner", "runner-2", "--cancel"]), &env)
            .unwrap()
            .unwrap();
        assert_eq!((named.runner.as_str(), named.cancel), ("runner-2", true));
        // The host name, as the runner names itself without RUNNER_CONSUMER.
        let host = vars(&[("REDIS_URL", "redis://redis:6379"), ("HOSTNAME", "abc123")]);
        assert_eq!(
            Options::parse(&[], &host).unwrap().unwrap().runner,
            "abc123"
        );
        assert_eq!(Options::parse(&args(&["--help"]), &env).unwrap(), None);
        for (given, says) in [
            (vec!["--wait"], "--wait takes"),
            (vec!["--wait", "soon"], "--wait takes"),
            (vec!["--wait", "90000"], "at most 86400"),
            (vec!["--cancel", "--wait", "5"], "don't go together"),
            (vec!["--now"], "doesn't take --now"),
        ] {
            let error = Options::parse(&args(&given), &env).unwrap_err();
            assert!(error.contains(says), "{given:?}: {error}");
        }
        let error = Options::parse(&[], &vars(&[("RUNNER_CONSUMER", "r")])).unwrap_err();
        assert!(error.contains("REDIS_URL"), "{error}");
    }
}
