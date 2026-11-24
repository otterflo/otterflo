//! Data sources (contracts/data-sources.md): the runner serves the API's source requests from
//! `otterflo:source-requests` with the runners' consumer group, and replies on each request's
//! list. Requests and replies are sealed with a key derived from AGENTS_SERVICE_TOKEN. Nothing
//! here listens on a port: sandbox networks reach this runner's container.
//!
//! It runs beside the agent runs (`otterflo-runner`), or alone (`otterflo-runner sources`), for
//! a machine that serves sources only.

pub mod checker;
pub mod errors;
pub mod mask;
pub mod postgres;
pub mod protocol;

use self::postgres::{Postgres, QUERY_TIMEOUT};
use self::protocol::{
    ErrorCode, Op, REPLY_TTL_SECONDS, REQUESTS_STREAM, ReplyError, Request, Sealer, reply_aad,
    reply_json, reply_key, request_aad,
};
use redis::aio::{ConnectionManager, MultiplexedConnection};
use redis::streams::{StreamId, StreamReadReply};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

/// The runners' consumer group, as for runs.
pub const GROUP: &str = "runner";
/// Source requests a runner works on at once.
pub const CONCURRENCY: usize = 8;
const BLOCK_MS: usize = 2_000;

/// No Debug: it holds the service token.
#[derive(Clone)]
pub struct SourcesConfig {
    pub redis_url: String,
    pub service_token: String,
    /// This runner's name in the consumer group.
    pub consumer: String,
    /// False refuses hosts on private networks (ALLOW_PRIVATE_SOURCES).
    pub allow_private: bool,
}

impl SourcesConfig {
    /// For `otterflo-runner sources`: REDIS_URL, AGENTS_SERVICE_TOKEN, RUNNER_CONSUMER and
    /// ALLOW_PRIVATE_SOURCES.
    pub fn from_vars(vars: &HashMap<String, String>) -> Result<SourcesConfig, String> {
        let var = |name: &str| {
            vars.get(name)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let mut problems = Vec::new();
        let redis_url = var("REDIS_URL").unwrap_or_default();
        if redis_url.is_empty() {
            problems.push("REDIS_URL: is not set");
        }
        let service_token = var("AGENTS_SERVICE_TOKEN").unwrap_or_default();
        if service_token.len() < 16 {
            problems.push("AGENTS_SERVICE_TOKEN: must be at least 16 characters");
        }
        let allow_private = match var("ALLOW_PRIVATE_SOURCES")
            .map(|v| v.to_lowercase())
            .as_deref()
        {
            None | Some("true") => true,
            Some("false") => false,
            Some(_) => {
                problems.push("ALLOW_PRIVATE_SOURCES: must be true or false");
                true
            }
        };
        if !problems.is_empty() {
            return Err(format!("Invalid environment:\n  {}", problems.join("\n  ")));
        }
        Ok(SourcesConfig {
            redis_url,
            service_token,
            consumer: var("RUNNER_CONSUMER")
                .unwrap_or_else(|| format!("sources-{}", crate::config::hostname())),
            allow_private,
        })
    }

    pub fn from_runner(config: &crate::config::Config) -> SourcesConfig {
        SourcesConfig {
            redis_url: config.redis_url.clone(),
            service_token: config.service_token.clone(),
            consumer: config.consumer.clone(),
            allow_private: config.allow_private_sources,
        }
    }
}

/// Serves source requests until it is stopped.
pub struct SourceWorker {
    config: SourcesConfig,
    sealer: Sealer,
    postgres: Postgres,
    client: redis::Client,
    redis: ConnectionManager,
    permits: Arc<Semaphore>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
}

impl SourceWorker {
    pub async fn connect(config: SourcesConfig) -> anyhow::Result<Arc<SourceWorker>> {
        let client = redis::Client::open(config.redis_url.as_str())?;
        let manager = redis::aio::ConnectionManagerConfig::new()
            .set_response_timeout(Some(Duration::from_secs(10)));
        let redis = client.get_connection_manager_with_config(manager).await?;
        Ok(Arc::new(SourceWorker {
            sealer: Sealer::new(&config.service_token),
            postgres: Postgres::new(config.allow_private),
            config,
            client,
            redis,
            permits: Arc::new(Semaphore::new(CONCURRENCY)),
            shutdown: CancellationToken::new(),
            tasks: TaskTracker::new(),
        }))
    }

    /// Starts reading requests.
    pub async fn start(self: &Arc<Self>) -> anyhow::Result<()> {
        let mut redis = self.redis.clone();
        // Requests left from before the group existed have expired: a new group starts at the end.
        let created: redis::RedisResult<String> = redis::cmd("XGROUP")
            .arg("CREATE")
            .arg(REQUESTS_STREAM)
            .arg(GROUP)
            .arg("$")
            .arg("MKSTREAM")
            .query_async(&mut redis)
            .await;
        match created {
            Ok(_) => {}
            Err(error) if error.to_string().contains("BUSYGROUP") => {}
            Err(error) => return Err(error.into()),
        }
        let me = self.clone();
        self.tasks.spawn(async move { me.read_loop().await });
        tracing::info!(
            "Data sources: serving {REQUESTS_STREAM} as {} ({CONCURRENCY} at once{})",
            self.config.consumer,
            if self.config.allow_private {
                ""
            } else {
                "; private hosts refused"
            }
        );
        Ok(())
    }

    /// Stops reading and waits a little for the requests in progress.
    pub async fn stop(&self) {
        self.shutdown.cancel();
        self.tasks.close();
        let _ = tokio::time::timeout(Duration::from_secs(5), self.tasks.wait()).await;
    }

    async fn reader(&self) -> redis::RedisResult<MultiplexedConnection> {
        let config = redis::AsyncConnectionConfig::new()
            .set_response_timeout(Some(Duration::from_millis(BLOCK_MS as u64 + 10_000)));
        self.client
            .get_multiplexed_async_connection_with_config(&config)
            .await
    }

    async fn read_loop(self: Arc<Self>) {
        // This consumer's own entries first (after a restart), then new ones.
        let mut from = "0";
        let mut connection: Option<MultiplexedConnection> = None;
        while !self.shutdown.is_cancelled() {
            let free = self.permits.available_permits();
            if free == 0 {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
            if connection.is_none() {
                match self.reader().await {
                    Ok(reader) => connection = Some(reader),
                    Err(error) => {
                        tracing::warn!("Reading {REQUESTS_STREAM}: {error}; retrying");
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        continue;
                    }
                }
            }
            let reader = connection.as_mut().expect("a connection");
            let mut command = redis::cmd("XREADGROUP");
            command
                .arg("GROUP")
                .arg(GROUP)
                .arg(&self.config.consumer)
                .arg("COUNT")
                .arg(free);
            if from == ">" {
                command.arg("BLOCK").arg(BLOCK_MS);
            }
            command.arg("STREAMS").arg(REQUESTS_STREAM).arg(from);
            let reply: redis::RedisResult<Option<StreamReadReply>> = tokio::select! {
                reply = command.query_async(reader) => reply,
                _ = self.shutdown.cancelled() => break,
            };
            let entries: Vec<StreamId> = match reply {
                Ok(reply) => reply
                    .map(|r| r.keys.into_iter().flat_map(|key| key.ids).collect())
                    .unwrap_or_default(),
                Err(error) => {
                    tracing::warn!("Reading {REQUESTS_STREAM}: {error}; retrying");
                    connection = None;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };
            if from == "0" && entries.is_empty() {
                from = ">";
                continue;
            }
            for entry in entries {
                // At most once: a request lost with a runner that stopped times out at the API.
                self.ack(&entry.id).await;
                let field = |name: &str| {
                    entry
                        .map
                        .get(name)
                        .and_then(|value| redis::from_redis_value_ref::<String>(value).ok())
                };
                let (Some(id), Some(sealed)) = (field("id"), field("sealed")) else {
                    continue;
                };
                let Ok(permit) = self.permits.clone().acquire_owned().await else {
                    return;
                };
                let me = self.clone();
                self.tasks.spawn(async move {
                    me.serve(&id, &sealed).await;
                    drop(permit);
                });
            }
        }
    }

    async fn ack(&self, entry: &str) {
        let mut redis = self.redis.clone();
        let acked: redis::RedisResult<i64> = redis::cmd("XACK")
            .arg(REQUESTS_STREAM)
            .arg(GROUP)
            .arg(entry)
            .query_async(&mut redis)
            .await;
        if let Err(error) = acked {
            tracing::warn!("Could not acknowledge source request {entry}: {error}");
        }
    }

    /// Opens a request, runs it and replies. Never logs its connection, SQL or rows.
    async fn serve(&self, id: &str, sealed: &str) {
        let Some(request) = self
            .sealer
            .open(&request_aad(id), sealed)
            .and_then(|plain| serde_json::from_slice::<Request>(&plain).ok())
            .filter(|request| request.id == id)
        else {
            tracing::warn!(
                "Source request {id}: it can't be opened with this runner's AGENTS_SERVICE_TOKEN, so it was dropped"
            );
            return;
        };
        let left = (request.expires_at - chrono::Utc::now())
            .to_std()
            .unwrap_or_default();
        if left.is_zero() {
            tracing::info!("Source request {id}: it expired before it could run");
            return;
        }
        let started = Instant::now();
        let outcome = self.run(&request, left).await;
        let status = match &outcome {
            Ok(_) => "ok".to_string(),
            Err(error) => format!("{:?}", error.code).to_lowercase(),
        };
        tracing::info!(
            "Source {}: {:?} for workspace {} answered in {} ms ({status})",
            request.source.id,
            request.op,
            request.source.workspace_id,
            started.elapsed().as_millis()
        );
        let reply = self
            .sealer
            .seal(&reply_aad(id), reply_json(&outcome).to_string().as_bytes());
        let key = reply_key(id);
        let mut pipe = redis::pipe();
        pipe.cmd("RPUSH")
            .arg(&key)
            .arg(reply)
            .ignore()
            .cmd("EXPIRE")
            .arg(&key)
            .arg(REPLY_TTL_SECONDS)
            .ignore();
        let mut redis = self.redis.clone();
        let sent: redis::RedisResult<()> = pipe.query_async(&mut redis).await;
        if let Err(error) = sent {
            tracing::warn!("Source request {id}: could not send the reply: {error}");
        }
    }

    async fn run(
        &self,
        request: &Request,
        left: Duration,
    ) -> Result<serde_json::Value, ReplyError> {
        serve_request(&self.postgres, request, left).await
    }
}

/// Runs one source request: the connection test, introspection, or a query through the
/// read-only and masking checks. Server runners (requests from Redis) and remote runners
/// (requests from their channel, with connections from their own file) share it.
pub async fn serve_request(
    postgres: &Postgres,
    request: &Request,
    left: Duration,
) -> Result<serde_json::Value, ReplyError> {
    if request.source.kind != "postgres" {
        return Err(ReplyError::new(
            ErrorCode::Internal,
            format!(
                "This runner can't read {} sources yet.",
                request.source.kind
            ),
        ));
    }
    match request.op {
        Op::Test => postgres.test(&request.source, &request.roles).await,
        Op::Introspect => postgres.introspect(&request.source).await,
        Op::Query => {
            let Some(query) = &request.query else {
                return Err(ReplyError::new(
                    ErrorCode::Internal,
                    "The request has no query.",
                ));
            };
            postgres
                .query(&request.source, query, left.min(QUERY_TIMEOUT))
                .await
        }
    }
}

/// Runs the source worker alone until SIGINT or SIGTERM, or, with `until_stdin_closes`, until
/// its standard input closes (for a parent process, such as the API's end-to-end tests).
pub async fn serve_alone(config: SourcesConfig, until_stdin_closes: bool) -> anyhow::Result<()> {
    let worker = SourceWorker::connect(config).await?;
    worker.start().await?;
    // A line for whoever started it: it is reading requests now.
    println!("otterflo-sources ready");
    let stdin_closed = async {
        if until_stdin_closes {
            let _ = tokio::task::spawn_blocking(|| {
                use std::io::Read;
                let mut buffer = [0u8; 64];
                while matches!(std::io::stdin().read(&mut buffer), Ok(n) if n > 0) {}
            })
            .await;
        } else {
            std::future::pending::<()>().await;
        }
    };
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = stdin_closed => {}
    }
    worker.stop().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_its_own_settings() {
        let vars = |pairs: &[(&str, &str)]| -> HashMap<String, String> {
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect()
        };
        let config = SourcesConfig::from_vars(&vars(&[
            ("REDIS_URL", "redis://localhost:4379/15"),
            ("AGENTS_SERVICE_TOKEN", "a-local-only-token"),
            ("RUNNER_CONSUMER", "sources-e2e"),
        ]))
        .unwrap();
        assert_eq!(config.consumer, "sources-e2e");
        assert!(config.allow_private);
        let error = SourcesConfig::from_vars(&vars(&[("ALLOW_PRIVATE_SOURCES", "maybe")]))
            .err()
            .unwrap();
        assert!(
            error.contains("REDIS_URL")
                && error.contains("AGENTS_SERVICE_TOKEN")
                && error.contains("ALLOW_PRIVATE_SOURCES"),
            "{error}"
        );
    }
}
