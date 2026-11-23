//! Configuration from the environment (docs/development.md lists the values).

use anyhow::{Context, bail};

use crate::gates::CommitLimits;

#[derive(Debug, Clone)]
pub struct Config {
    pub port: u16,
    pub database_url: String,
    /// Unset: change events are not added to the Redis Stream.
    pub redis_url: Option<String>,
    pub s3: S3Config,
    pub keys: KeyConfig,
    pub token_issuer: String,
    pub token_audience: String,
    pub service_token: String,
    pub cors_origins: Vec<String>,
    /// `COMMIT_READBACK_LIMIT` and `COMMIT_READBACK_LIMIT_PER_WORKSPACE`.
    pub commit_limits: CommitLimits,
}

#[derive(Debug, Clone)]
pub struct S3Config {
    /// Unset: AWS S3. Set for R2 (`https://<account>.r2.cloudflarestorage.com`) or versitygw.
    pub endpoint: Option<String>,
    pub bucket: String,
    pub region: String,
    pub access_key_id: Option<String>,
    pub secret_access_key: Option<String>,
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

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let port = match var("STORAGE_PORT") {
            Some(port) => port.parse().context("STORAGE_PORT must be a port number")?,
            None => 4303,
        };
        let keys = match (var("DEV_JWKS_JSON"), var("JWKS_URL")) {
            (Some(_), _) if !cfg!(debug_assertions) => {
                bail!(
                    "DEV_JWKS_JSON is for development and only honoured by debug builds; unset it"
                )
            }
            (Some(jwks), _) => KeyConfig::DevJwks(jwks),
            (None, Some(url)) => KeyConfig::Url(url),
            (None, None) => bail!("JWKS_URL is not set (docs/development.md lists the values)"),
        };
        Ok(Self {
            port,
            database_url: required("DATABASE_URL")?,
            redis_url: var("REDIS_URL"),
            s3: S3Config {
                endpoint: var("S3_ENDPOINT"),
                bucket: required("S3_BUCKET")?,
                region: var("S3_REGION").unwrap_or_else(|| "auto".into()),
                access_key_id: var("S3_ACCESS_KEY_ID"),
                secret_access_key: var("S3_SECRET_ACCESS_KEY"),
            },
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
            },
        })
    }
}
