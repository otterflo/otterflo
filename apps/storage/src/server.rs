//! Starting and stopping the service.

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::http::header::{
    ACCEPT_RANGES, AUTHORIZATION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, IF_NONE_MATCH,
    IF_RANGE, RANGE,
};
use axum::http::{HeaderName, HeaderValue, Method};
use tokio::net::TcpListener;
use tokio::sync::Notify;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::auth::TokenVerifier;
use crate::config::{Config, KeyConfig};
use crate::live::{self, Live, LiveConfig};
use crate::store::{self, Purpose};
use crate::{AppState, chunks, db, feed, gates, probe, quota, relay, router};

/// How long open requests get to finish after a shutdown signal.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(10);

/// How long live rooms get to write their snapshots after a shutdown signal.
const LIVE_GRACE: Duration = Duration::from_secs(5);

pub async fn run(config: Config) -> anyhow::Result<()> {
    let pool = connect(&config).await?;
    db::migrate(&pool).await?;
    tracing::info!("database ready");

    // Fail now, in plain words, rather than on the first upload: Otterflo Cloud's credentials,
    // the key check (with encryption on), the storage check, then the database's chunks.
    let opened = store::open(&config.storage, Purpose::Serve).await?;
    for note in &opened.notes {
        tracing::warn!("{note}");
    }
    match tokio::time::timeout(
        store::DATABASE_CHECK_TIMEOUT,
        store::check_database(&pool, &config.storage, &opened),
    )
    .await
    {
        Ok(checked) => checked?,
        Err(_) => tracing::warn!("looking for a recorded chunk in object storage took too long"),
    }
    tracing::info!(storage = %config.storage.describe(), "object storage ready");
    if let Some(note) = probe::reminder(&config.storage.backend) {
        tracing::info!("{note}");
    }
    let objects = opened.objects.clone();
    let tokens = match &config.keys {
        // The key set is fetched on first use, so the service starts without the product API.
        KeyConfig::Url(url) => {
            TokenVerifier::remote(url, &config.token_issuer, &config.token_audience)?
        }
        KeyConfig::DevJwks(json) => {
            tracing::warn!(
                "DEV_JWKS_JSON is set: access tokens are checked against that key set instead of JWKS_URL. \
                 Development only."
            );
            TokenVerifier::fixed(json, &config.token_issuer, &config.token_audience)?
        }
    };
    let mut state = AppState::new(
        pool.clone(),
        objects,
        tokens,
        config.service_token.as_str(),
        config.redis_url.is_some(),
    );
    state.commits = Arc::new(gates::CommitGates::new(config.commit_limits));
    state.quotas = Arc::new(quota::Quotas::new(config.workspace_storage_limit));
    if let Some(limit) = config.workspace_storage_limit {
        tracing::info!(
            "Each workspace may store {} (WORKSPACE_STORAGE_LIMIT_BYTES)",
            quota::size(limit)
        );
    }
    state.encryption = config.storage.encryption.clone();
    state.live = Arc::new(Live::new(LiveConfig {
        enabled: config.live,
        host: live::host_name(config.port),
        ..LiveConfig::default()
    }));
    if !config.live {
        tracing::info!("LIVE=off: the live view (GET /v1/live) is off");
    }

    let relay_wake = Arc::new(Notify::new());
    let mut tasks = tokio::task::JoinSet::new();
    tasks.spawn(chunks::run(
        pool.clone(),
        state.objects.clone(),
        state.shutdown.clone(),
    ));
    tasks.spawn(feed::listen(
        pool.clone(),
        state.hub.clone(),
        config.redis_url.as_ref().map(|_| relay_wake.clone()),
        state.shutdown.clone(),
    ));
    // Snapshots of closed live rooms, swept even with LIVE=off.
    tasks.spawn(live::snapshots::run_sweep(
        pool.clone(),
        state.shutdown.clone(),
    ));
    match &config.redis_url {
        Some(url) => {
            tasks.spawn(relay::run(
                pool.clone(),
                url.clone(),
                relay::STREAM_KEY.to_string(),
                relay_wake,
                state.shutdown.clone(),
            ));
        }
        None => {
            tracing::warn!("REDIS_URL is not set: change events are not added to the Redis Stream")
        }
    }

    let app = with_cors(router(state.clone()), &config.cors_origins)?;
    let listener = TcpListener::bind(("0.0.0.0", config.port)).await?;
    tracing::info!(port = config.port, "storage service listening");

    let shutdown = state.shutdown.clone();
    let server = axum::serve(listener, app).with_graceful_shutdown(async move {
        wait_for_signal().await;
        tracing::info!("shutting down");
        shutdown.cancel();
    });
    let grace = state.shutdown.clone();
    tokio::select! {
        result = std::future::IntoFuture::into_future(server) => result?,
        _ = async move {
            grace.cancelled().await;
            tokio::time::sleep(SHUTDOWN_GRACE).await;
        } => tracing::warn!("requests still open after the grace period; stopping anyway"),
    }
    // Live rooms write their snapshots and let their leases go, so a restart picks them up.
    state.live.closed(LIVE_GRACE).await;
    tasks.shutdown().await;
    pool.close().await;
    Ok(())
}

/// Connects to Postgres, waiting for it to come up.
async fn connect(config: &Config) -> anyhow::Result<sqlx::PgPool> {
    // A password, or IAM database auth's tokens (iam.rs).
    let database = db::Database::from_env_url(&config.database_url)?;
    loop {
        match database.connect(20).await {
            Ok(pool) => return Ok(pool),
            Err(err) => {
                tracing::warn!(error = %err, "waiting for Postgres");
                tokio::select! {
                    _ = wait_for_signal() => anyhow::bail!("stopped while waiting for Postgres"),
                    _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                }
            }
        }
    }
}

/// CORS for the web app's origins (`CORS_ORIGINS`). Tokens travel in headers, not cookies.
pub fn with_cors(router: Router, origins: &[String]) -> anyhow::Result<Router> {
    if origins.is_empty() {
        return Ok(router);
    }
    let origins = origins
        .iter()
        .map(|origin| HeaderValue::from_str(origin))
        .collect::<Result<Vec<_>, _>>()?;
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([
            Method::GET,
            Method::HEAD,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE, RANGE, IF_NONE_MATCH, IF_RANGE])
        .expose_headers([
            ETAG,
            CONTENT_RANGE,
            CONTENT_LENGTH,
            ACCEPT_RANGES,
            HeaderName::from_static("x-otterflo-version"),
        ])
        .max_age(Duration::from_secs(3600));
    Ok(router.layer(cors))
}

async fn wait_for_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}
