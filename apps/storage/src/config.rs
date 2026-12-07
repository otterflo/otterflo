//! Configuration from the environment (docs/development.md lists the values).

use anyhow::{Context, bail};

use crate::gates::CommitLimits;
use crate::store::Storage;

#[derive(Debug, Clone)]
pub struct Config {
    pub port: u16,
    pub database_url: String,
    /// Unset: change events are not added to the Redis Stream.
    pub redis_url: Option<String>,
    /// Where chunks are kept (`STORAGE_BACKEND` and its settings), and whether they are
    /// encrypted (`STORAGE_ENCRYPTION`).
    pub storage: Storage,
    pub keys: KeyConfig,
    pub token_issuer: String,
    pub token_audience: String,
    pub service_token: String,
    pub cors_origins: Vec<String>,
    /// `COMMIT_READBACK_LIMIT`, `COMMIT_READBACK_LIMIT_PER_WORKSPACE` and
    /// `COMMIT_READBACK_BYTES_PER_MINUTE`.
    pub commit_limits: CommitLimits,
    /// `WORKSPACE_STORAGE_LIMIT_BYTES`: what one workspace may store. Unset: no limit.
    pub workspace_storage_limit: Option<u64>,
    /// `LIVE`: presence and editing together (`GET /v1/live`, contracts/live.md). On unless
    /// `off`.
    pub live: bool,
}

/// Where token signing keys come from.
#[derive(Clone)]
pub enum KeyConfig {
    /// The product API's JWK Set (`JWKS_URL`), fetched lazily.
    Url(String),
    /// DEVELOPMENT ONLY: a fixed JWK Set from `DEV_JWKS_JSON`.
    DevJwks(String),
}

impl std::fmt::Debug for KeyConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Url(url) => f.debug_tuple("Url").field(url).finish(),
            Self::DevJwks(_) => f.write_str("DevJwks"),
        }
    }
}

fn var(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn required(name: &str) -> anyhow::Result<String> {
    var(name).with_context(|| format!("{name} is not set (docs/development.md lists the values)"))
}

/// `on` or `off`, or `default` when unset.
fn switch(name: &str, default: bool) -> anyhow::Result<bool> {
    match var(name).map(|value| value.to_ascii_lowercase()).as_deref() {
        None => Ok(default),
        Some("on") => Ok(true),
        Some("off") => Ok(false),
        Some(_) => bail!("{name} must be on or off"),
    }
}

/// A whole number of at least 1, or `default` when unset.
fn count(name: &str, default: usize) -> anyhow::Result<usize> {
    match var(name) {
        Some(value) => match value.parse::<usize>() {
            Ok(n) if n >= 1 => Ok(n),
            _ => bail!("{name} must be a whole number of at least 1"),
        },
        None => Ok(default),
    }
}

/// A whole number of bytes of at least 1: unset is None.
fn bytes(name: &str) -> anyhow::Result<Option<u64>> {
    match var(name) {
        Some(value) => match value.replace('_', "").parse::<u64>() {
            Ok(n) if n >= 1 => Ok(Some(n)),
            _ => bail!("{name} must be a whole number of bytes, at least 1 (5000000000 is 5 GB)"),
        },
        None => Ok(None),
    }
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let port = match var("STORAGE_PORT") {
            Some(port) => port.parse().context("STORAGE_PORT must be a port number")?,
            None => 4303,
        };
        let keys = match (var("DEV_JWKS_JSON"), var("JWKS_URL")) {
            (Some(_), _) if !cfg!(debug_assertions) => {
                bail!("DEV_JWKS_JSON is for development and only honored by debug builds; unset it")
            }
            (Some(jwks), _) => KeyConfig::DevJwks(jwks),
            (None, Some(url)) => KeyConfig::Url(url),
            (None, None) => bail!("JWKS_URL is not set (docs/development.md lists the values)"),
        };
        Ok(Self {
            port,
            database_url: required("DATABASE_URL")?,
            redis_url: var("REDIS_URL"),
            storage: Storage::from_env()?,
            keys,
            token_issuer: var("TOKEN_ISSUER").unwrap_or_else(|| "otterflo-api".into()),
            token_audience: var("TOKEN_AUDIENCE").unwrap_or_else(|| "otterflo-storage".into()),
            service_token: required("SERVICE_TOKEN")?,
            cors_origins: var("CORS_ORIGINS")
                .map(|v| {
                    v.split(',')
                        .map(|o| o.trim().trim_end_matches('/').to_string())
                        .filter(|o| !o.is_empty())
                        .collect()
                })
                .unwrap_or_default(),
            commit_limits: CommitLimits {
                total: count("COMMIT_READBACK_LIMIT", CommitLimits::default().total)?,
                per_workspace: count(
                    "COMMIT_READBACK_LIMIT_PER_WORKSPACE",
                    CommitLimits::default().per_workspace,
                )?,
                bytes_per_minute: bytes("COMMIT_READBACK_BYTES_PER_MINUTE")?
                    .unwrap_or(CommitLimits::default().bytes_per_minute),
            },
            workspace_storage_limit: bytes("WORKSPACE_STORAGE_LIMIT_BYTES")?,
            live: switch("LIVE", true)?,
        })
    }
}
