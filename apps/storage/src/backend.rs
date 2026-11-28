//! Where chunks are kept: `STORAGE_BACKEND` and its presets (`contracts/object-storage.md`,
//! `docs/self-hosting/storage.md`).
//!
//! | `STORAGE_BACKEND` | Where | Settings |
//! |---|---|---|
//! | `local` | A folder on this machine | `STORAGE_LOCAL_DIR` |
//! | `s3` (the default) | AWS S3, or any S3-compatible service at `S3_ENDPOINT` | `S3_BUCKET`, `S3_REGION`, keys optional on AWS |
//! | `r2` | Cloudflare R2 | `R2_ACCOUNT_ID`, `S3_BUCKET`, keys |
//! | `b2` | Backblaze B2 | `S3_REGION`, `S3_BUCKET`, keys |
//! | `otterflo-cloud` | Otterflo Cloud storage | `SERVICE_TOKEN`, `API_INTERNAL_URL`; credentials from the product API (`cloud.rs`) |
//!
//! R2 and B2 speak the S3 API, so the three cloud backends share the `S3_*` names; the presets
//! only work out the endpoint and region.

use std::fmt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, bail};
use object_store::aws::{AmazonS3Builder, AmazonS3ConfigKey};
use object_store::local::LocalFileSystem;
use object_store::{BackoffConfig, ClientOptions, RetryConfig};

use crate::cloud::CloudSettings;
use crate::objects::Objects;

/// Where the settings are explained, for error messages.
pub const DOCS: &str = "docs/self-hosting/storage.md";

/// Every variable [`StorageSettings::from_lookup`] reads.
pub const VARIABLES: &[&str] = &[
    "STORAGE_BACKEND",
    "STORAGE_LOCAL_DIR",
    "S3_ENDPOINT",
    "S3_BUCKET",
    "S3_REGION",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "R2_ACCOUNT_ID",
    "R2_JURISDICTION",
    "API_INTERNAL_URL",
    "SERVICE_TOKEN",
];

/// The standard AWS variables `s3` honors when `S3_ACCESS_KEY_ID` is unset: keys, a web identity
/// (EKS service accounts), container credentials (ECS tasks, EKS Pod Identity). Without any of
/// them, the EC2 instance role (IMDSv2). `AWS_REGION` and `AWS_DEFAULT_REGION` stand in for
/// `S3_REGION`. object_store reads no `~/.aws` files and no `AWS_PROFILE`.
pub const AWS_VARIABLES: &[&str] = &[
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "AWS_WEB_IDENTITY_TOKEN_FILE",
    "AWS_ROLE_ARN",
    "AWS_ROLE_SESSION_NAME",
    "AWS_ENDPOINT_URL_STS",
    "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
    "AWS_CONTAINER_CREDENTIALS_FULL_URI",
    "AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
];

/// What `STORAGE_BACKEND` names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackendKind {
    Local,
    S3,
    R2,
    B2,
    /// Otterflo Cloud storage (`otterflo-cloud`).
    Cloud,
}

impl BackendKind {
    /// The `STORAGE_BACKEND` value.
    pub fn name(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::S3 => "s3",
            Self::R2 => "r2",
            Self::B2 => "b2",
            Self::Cloud => "otterflo-cloud",
        }
    }
}

/// Where chunks are kept, worked out from the environment.
#[derive(Clone, PartialEq, Eq)]
pub enum StorageSettings {
    /// A folder on this machine (`STORAGE_LOCAL_DIR`).
    Local { dir: PathBuf },
    /// A bucket over the S3 API: AWS S3, R2, B2 or another S3-compatible service.
    Bucket(BucketSettings),
    /// Otterflo Cloud storage: a bucket and short-lived keys from the product API.
    Cloud(CloudSettings),
}

#[derive(Clone, PartialEq, Eq)]
pub struct BucketSettings {
    /// `S3`, `R2` or `B2`.
    pub kind: BackendKind,
    /// The address requests go to, without the bucket. `None`: AWS S3 for `region`.
    pub endpoint: Option<String>,
    pub bucket: String,
    /// The region requests are signed for.
    pub region: String,
    pub credentials: Credentials,
    /// Path-style URLs (`endpoint/bucket/key`) instead of virtual-hosted ones
    /// (`bucket.endpoint/key`).
    pub path_style: bool,
}

#[derive(Clone, PartialEq, Eq)]
pub enum Credentials {
    /// `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.
    Keys {
        access_key_id: String,
        secret_access_key: String,
    },
    /// The machine's own (`s3` only): the [`AWS_VARIABLES`] that are set, then the instance role.
    Machine { aws: Vec<(String, String)> },
}

impl fmt::Debug for StorageSettings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Local { dir } => f.debug_struct("Local").field("dir", dir).finish(),
            Self::Bucket(bucket) => f.debug_tuple("Bucket").field(bucket).finish(),
            Self::Cloud(cloud) => f.debug_tuple("Cloud").field(cloud).finish(),
        }
    }
}

impl fmt::Debug for BucketSettings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BucketSettings")
            .field("kind", &self.kind)
            .field("endpoint", &self.endpoint)
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("credentials", &self.credentials)
            .field("path_style", &self.path_style)
            .finish()
    }
}

/// Never prints a secret.
impl fmt::Debug for Credentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Keys { access_key_id, .. } => f
                .debug_struct("Keys")
                .field("access_key_id", access_key_id)
                .field("secret_access_key", &"<redacted>")
                .finish(),
            Self::Machine { aws } => {
                let names: Vec<&str> = aws.iter().map(|(name, _)| name.as_str()).collect();
                f.debug_struct("Machine").field("aws", &names).finish()
            }
        }
    }
}

/// How patient a store is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tuning {
    /// Serving requests and migrating: object_store's retries (up to 10, within 3 minutes).
    Serve,
    /// The storage check: a few quick retries, so a wrong address fails in seconds.
    Check,
}

impl StorageSettings {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// The settings from `get` (an environment, or a migration target's settings). Values are
    /// trimmed, and an empty one counts as unset.
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> anyhow::Result<Self> {
        let get = |name: &str| {
            get(name)
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        };
        let backend = get("STORAGE_BACKEND").map(|value| value.to_ascii_lowercase());
        // More backends fit in here as another arm (and another `BackendKind`).
        match backend.as_deref().unwrap_or("s3") {
            "local" => {
                let dir = get("STORAGE_LOCAL_DIR").context(
                    "STORAGE_BACKEND=local needs STORAGE_LOCAL_DIR: the folder chunks are kept in",
                )?;
                Ok(Self::Local {
                    dir: PathBuf::from(dir),
                })
            }
            "s3" => s3(&get).map(Self::Bucket),
            "r2" => r2(&get).map(Self::Bucket),
            "b2" => b2(&get).map(Self::Bucket),
            "otterflo-cloud" => Ok(Self::Cloud(CloudSettings {
                api_url: get("API_INTERNAL_URL")
                    .unwrap_or_else(|| crate::cloud::DEFAULT_API_URL.into())
                    .trim_end_matches('/')
                    .to_string(),
                service_token: get("SERVICE_TOKEN").context(
                    "STORAGE_BACKEND=otterflo-cloud needs SERVICE_TOKEN: the storage service asks \
                     the product API for Otterflo Cloud storage credentials with it",
                )?,
            })),
            other => bail!(
                "STORAGE_BACKEND={other} isn't a storage backend: pick local, s3, r2, b2 or \
                 otterflo-cloud ({DOCS})"
            ),
        }
    }

    pub fn kind(&self) -> BackendKind {
        match self {
            Self::Local { .. } => BackendKind::Local,
            Self::Bucket(bucket) => bucket.kind,
            Self::Cloud(_) => BackendKind::Cloud,
        }
    }

    /// Where the chunks are, for logs and messages: "the B2 bucket `acme-files` in us-west-004".
    pub fn describe(&self) -> String {
        match self {
            Self::Local { dir } => format!("the local folder {}", dir.display()),
            Self::Bucket(bucket) => bucket.describe(),
            Self::Cloud(_) => "Otterflo Cloud storage".into(),
        }
    }

    /// Two settings with the same place keep their chunks in the same place.
    pub fn place(&self) -> String {
        match self {
            Self::Local { dir } => {
                let dir = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.clone());
                format!("file://{}", dir.display())
            }
            Self::Bucket(bucket) => format!("{}/{}", bucket.endpoint_url(), bucket.bucket),
            Self::Cloud(cloud) => format!("otterflo-cloud:{}", cloud.api_url),
        }
    }
}

impl BucketSettings {
    /// The address requests go to, without the bucket.
    pub fn endpoint_url(&self) -> String {
        match &self.endpoint {
            Some(endpoint) => endpoint.clone(),
            None => format!("https://s3.{}.amazonaws.com", self.region),
        }
    }

    /// Whether this is AWS S3 itself (no custom endpoint).
    pub fn is_aws(&self) -> bool {
        self.kind == BackendKind::S3 && self.endpoint.is_none()
    }

    /// The service by name: "B2", "R2", "AWS", or the endpoint's address.
    pub fn provider(&self) -> String {
        match self.kind {
            BackendKind::R2 => "R2".into(),
            BackendKind::B2 => "B2".into(),
            _ if self.is_aws() => "AWS".into(),
            _ => self.endpoint_url(),
        }
    }

    fn describe(&self) -> String {
        let bucket = &self.bucket;
        match self.kind {
            BackendKind::B2 => format!("the B2 bucket `{bucket}` in {}", self.region),
            BackendKind::R2 => format!("the R2 bucket `{bucket}` at {}", self.endpoint_url()),
            _ if self.is_aws() => format!("the S3 bucket `{bucket}` in {}", self.region),
            _ => format!("the bucket `{bucket}` at {}", self.endpoint_url()),
        }
    }
}

type Get<'a> = dyn Fn(&str) -> Option<String> + 'a;

fn endpoint(get: &Get) -> anyhow::Result<Option<String>> {
    let Some(endpoint) = get("S3_ENDPOINT") else {
        return Ok(None);
    };
    if !(endpoint.starts_with("https://") || endpoint.starts_with("http://")) {
        bail!(
            "S3_ENDPOINT must start with https:// (or http:// for a service on your own network): {endpoint}"
        );
    }
    Ok(Some(endpoint.trim_end_matches('/').to_string()))
}

fn bucket(get: &Get, backend: BackendKind) -> anyhow::Result<String> {
    get("S3_BUCKET").with_context(|| {
        format!(
            "S3_BUCKET is not set: the bucket chunks are kept in (STORAGE_BACKEND={}). \
             STORAGE_BACKEND picks where files go: local, s3, r2, b2 or otterflo-cloud ({DOCS})",
            backend.name()
        )
    })
}

/// `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`, both or neither.
fn keys(get: &Get) -> anyhow::Result<Option<Credentials>> {
    match (get("S3_ACCESS_KEY_ID"), get("S3_SECRET_ACCESS_KEY")) {
        (Some(access_key_id), Some(secret_access_key)) => Ok(Some(Credentials::Keys {
            access_key_id,
            secret_access_key,
        })),
        (Some(_), None) => {
            bail!("S3_ACCESS_KEY_ID is set but S3_SECRET_ACCESS_KEY isn't: set both")
        }
        (None, Some(_)) => {
            bail!("S3_SECRET_ACCESS_KEY is set but S3_ACCESS_KEY_ID isn't: set both")
        }
        (None, None) => Ok(None),
    }
}

fn s3(get: &Get) -> anyhow::Result<BucketSettings> {
    let endpoint = endpoint(get)?;
    let bucket = bucket(get, BackendKind::S3)?;
    let region = get("S3_REGION")
        .or_else(|| get("AWS_REGION"))
        .or_else(|| get("AWS_DEFAULT_REGION"));
    let region = match (region, &endpoint) {
        (Some(region), None) if region == "auto" => bail!(
            "S3_REGION=auto is Cloudflare R2's region: for R2 use STORAGE_BACKEND=r2 with R2_ACCOUNT_ID \
             ({DOCS}). For AWS S3, set S3_REGION to the bucket's region, such as us-east-1"
        ),
        (Some(region), _) => region,
        // MinIO, versitygw and most S3-compatible services sign for us-east-1 by default.
        (None, Some(_)) => "us-east-1".into(),
        (None, None) => bail!(
            "S3_REGION is not set: the AWS region the bucket is in, such as us-east-1 \
             (or set S3_ENDPOINT for another S3-compatible service)"
        ),
    };
    let credentials = match keys(get)? {
        Some(keys) => keys,
        None => Credentials::Machine {
            aws: AWS_VARIABLES
                .iter()
                .filter_map(|name| get(name).map(|value| (name.to_string(), value)))
                .collect(),
        },
    };
    Ok(BucketSettings {
        kind: BackendKind::S3,
        // AWS prefers virtual-hosted URLs, which can't carry a bucket name with dots over TLS.
        // Other services get path-style URLs, which MinIO and versitygw expect.
        path_style: endpoint.is_some() || bucket.contains('.'),
        endpoint,
        bucket,
        region,
        credentials,
    })
}

fn r2(get: &Get) -> anyhow::Result<BucketSettings> {
    let endpoint = match endpoint(get)? {
        Some(endpoint) => endpoint,
        None => {
            let account = get("R2_ACCOUNT_ID")
                .context(
                    "STORAGE_BACKEND=r2 needs R2_ACCOUNT_ID: the account ID on the R2 overview \
                     page of the Cloudflare dashboard",
                )?
                .to_ascii_lowercase();
            if !account.chars().all(|c| c.is_ascii_alphanumeric()) {
                bail!(
                    "R2_ACCOUNT_ID is the account ID from the Cloudflare dashboard (32 letters and \
                     digits), not a URL: {account}"
                );
            }
            let jurisdiction = match get("R2_JURISDICTION").map(|j| j.to_ascii_lowercase()) {
                None => String::new(),
                Some(j) if j == "eu" || j == "fedramp" => format!(".{j}"),
                Some(other) => bail!(
                    "R2_JURISDICTION is eu or fedramp (leave it unset for other buckets): {other}"
                ),
            };
            r2_endpoint(&account, &jurisdiction)
        }
    };
    let credentials = keys(get)?.context(
        "STORAGE_BACKEND=r2 needs S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY: the Access Key ID \
         and Secret Access Key of an R2 API token with Object Read & Write on the bucket",
    )?;
    Ok(BucketSettings {
        kind: BackendKind::R2,
        endpoint: Some(endpoint),
        bucket: bucket(get, BackendKind::R2)?,
        // R2's region is `auto` (it takes `us-east-1` as an alias).
        region: get("S3_REGION").unwrap_or_else(|| "auto".into()),
        credentials,
        path_style: true,
    })
}

/// R2's S3 endpoint: `https://<account>.r2.cloudflarestorage.com`, or with a jurisdiction
/// (`.eu`, `.fedramp`) after the account. developers.cloudflare.com/r2/api/s3/api/ and
/// /r2/reference/data-location/ (checked 2026-11-28). TODO(verify): the FedRAMP host follows
/// the documented pattern, but the docs don't show it verbatim.
pub fn r2_endpoint(account: &str, jurisdiction: &str) -> String {
    format!("https://{account}{jurisdiction}.r2.cloudflarestorage.com")
}

fn b2(get: &Get) -> anyhow::Result<BucketSettings> {
    let explicit = endpoint(get)?;
    let region = get("S3_REGION").context(
        "STORAGE_BACKEND=b2 needs S3_REGION, such as us-west-004: the part between `s3.` and \
         `.backblazeb2.com` in the bucket's Endpoint (Buckets page)",
    )?;
    if explicit.is_none() && !is_b2_region(&region) {
        bail!(
            "S3_REGION={region} doesn't look like a B2 region, such as us-west-004: it is the part \
             between `s3.` and `.backblazeb2.com` in the bucket's Endpoint (Buckets page)"
        );
    }
    let credentials = keys(get)?.context(
        "STORAGE_BACKEND=b2 needs S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY: an application key's \
         keyID and applicationKey (Application Keys page)",
    )?;
    Ok(BucketSettings {
        kind: BackendKind::B2,
        endpoint: Some(explicit.unwrap_or_else(|| b2_endpoint(&region))),
        bucket: bucket(get, BackendKind::B2)?,
        region,
        credentials,
        path_style: true,
    })
}

/// B2's S3 endpoint: `https://s3.<region>.backblazeb2.com` (backblaze.com/docs,
/// "Call the S3-Compatible API", checked 2026-11-28).
pub fn b2_endpoint(region: &str) -> String {
    format!("https://s3.{region}.backblazeb2.com")
}

/// `us-west-004`, `eu-central-003`: two letters, a word, three digits.
fn is_b2_region(region: &str) -> bool {
    let parts: Vec<&str> = region.split('-').collect();
    matches!(parts.as_slice(), [area, place, number]
        if area.len() == 2
            && area.chars().all(|c| c.is_ascii_lowercase())
            && !place.is_empty()
            && place.chars().all(|c| c.is_ascii_lowercase())
            && number.len() == 3
            && number.chars().all(|c| c.is_ascii_digit()))
}

/// The object store for `settings`. A local folder is created when it is missing.
/// `otterflo-cloud` needs its credentials first: [`crate::store::open`] gets them.
pub fn build(settings: &StorageSettings, tuning: Tuning) -> anyhow::Result<Objects> {
    match settings {
        StorageSettings::Local { dir } => {
            std::fs::create_dir_all(dir).with_context(|| {
                format!(
                    "can't create STORAGE_LOCAL_DIR {}: the service's user needs to be able to \
                     create and write that folder",
                    dir.display()
                )
            })?;
            let store = LocalFileSystem::new_with_prefix(dir)
                .with_context(|| format!("can't open STORAGE_LOCAL_DIR {}", dir.display()))?
                // A stored chunk survives a power cut, as it would in a bucket.
                .with_fsync(true);
            Ok(Arc::new(store))
        }
        StorageSettings::Bucket(bucket) => Ok(Arc::new(s3_builder(bucket, tuning)?.build()?)),
        StorageSettings::Cloud(_) => {
            bail!("Otterflo Cloud storage needs its credentials from the product API first")
        }
    }
}

/// An S3 builder with the retries `tuning` asks for.
pub(crate) fn tuned(tuning: Tuning) -> AmazonS3Builder {
    let mut builder = AmazonS3Builder::new();
    if tuning == Tuning::Check {
        builder = builder
            .with_retry(RetryConfig {
                backoff: BackoffConfig::default(),
                max_retries: 2,
                retry_timeout: Duration::from_secs(20),
            })
            .with_client_options(
                ClientOptions::new()
                    .with_connect_timeout(Duration::from_secs(5))
                    .with_timeout(Duration::from_secs(20)),
            );
    }
    builder
}

fn s3_builder(settings: &BucketSettings, tuning: Tuning) -> anyhow::Result<AmazonS3Builder> {
    let mut builder = tuned(tuning)
        .with_bucket_name(&settings.bucket)
        .with_region(&settings.region)
        .with_virtual_hosted_style_request(!settings.path_style);
    if let Some(endpoint) = &settings.endpoint {
        builder = builder
            .with_endpoint(endpoint)
            .with_allow_http(endpoint.starts_with("http://"));
    }
    match &settings.credentials {
        Credentials::Keys {
            access_key_id,
            secret_access_key,
        } => {
            builder = builder
                .with_access_key_id(access_key_id)
                .with_secret_access_key(secret_access_key);
        }
        Credentials::Machine { aws } => {
            for (name, value) in aws {
                let key: AmazonS3ConfigKey = name
                    .to_ascii_lowercase()
                    .parse()
                    .with_context(|| format!("{name} is not an AWS setting object_store knows"))?;
                builder = builder.with_config(key, value);
            }
        }
    }
    Ok(builder)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn settings(vars: &[(&str, &str)]) -> anyhow::Result<StorageSettings> {
        let vars: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        StorageSettings::from_lookup(|name| vars.get(name).cloned())
    }

    fn bucket(vars: &[(&str, &str)]) -> BucketSettings {
        match settings(vars).unwrap() {
            StorageSettings::Bucket(bucket) => bucket,
            other => panic!("not a bucket: {other:?}"),
        }
    }

    fn error(vars: &[(&str, &str)]) -> String {
        format!("{:#}", settings(vars).unwrap_err())
    }

    const KEYS: [(&str, &str); 2] = [
        ("S3_ACCESS_KEY_ID", "key-id"),
        ("S3_SECRET_ACCESS_KEY", "key-secret"),
    ];

    fn keys() -> Credentials {
        Credentials::Keys {
            access_key_id: "key-id".into(),
            secret_access_key: "key-secret".into(),
        }
    }

    #[test]
    fn local_takes_a_folder() {
        let local = settings(&[
            ("STORAGE_BACKEND", "local"),
            ("STORAGE_LOCAL_DIR", " /var/lib/otterflo/objects "),
        ])
        .unwrap();
        assert_eq!(
            local,
            StorageSettings::Local {
                dir: "/var/lib/otterflo/objects".into()
            }
        );
        assert_eq!(local.kind(), BackendKind::Local);
        assert_eq!(
            local.describe(),
            "the local folder /var/lib/otterflo/objects"
        );
        assert!(error(&[("STORAGE_BACKEND", "local")]).contains("STORAGE_LOCAL_DIR"));
    }

    #[test]
    fn r2_works_out_its_endpoint() {
        let r2 = bucket(&[
            ("STORAGE_BACKEND", "R2"),
            ("R2_ACCOUNT_ID", "0123456789ABCDEF0123456789abcdef"),
            ("S3_BUCKET", "acme-files"),
            KEYS[0],
            KEYS[1],
        ]);
        assert_eq!(
            r2,
            BucketSettings {
                kind: BackendKind::R2,
                endpoint: Some(
                    "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com".into()
                ),
                bucket: "acme-files".into(),
                region: "auto".into(),
                credentials: keys(),
                path_style: true,
            }
        );
        let eu = bucket(&[
            ("STORAGE_BACKEND", "r2"),
            ("R2_ACCOUNT_ID", "abc123"),
            ("R2_JURISDICTION", "EU"),
            ("S3_BUCKET", "acme-files"),
            KEYS[0],
            KEYS[1],
        ]);
        assert_eq!(
            eu.endpoint.as_deref(),
            Some("https://abc123.eu.r2.cloudflarestorage.com")
        );
        assert_eq!(
            eu.describe(),
            "the R2 bucket `acme-files` at https://abc123.eu.r2.cloudflarestorage.com"
        );
    }

    #[test]
    fn r2_explains_what_is_missing() {
        let base = [("STORAGE_BACKEND", "r2"), ("S3_BUCKET", "acme-files")];
        assert!(error(&[base[0], base[1], KEYS[0], KEYS[1]]).contains("R2_ACCOUNT_ID"));
        let url = error(&[
            base[0],
            base[1],
            ("R2_ACCOUNT_ID", "https://abc.r2.cloudflarestorage.com"),
            KEYS[0],
            KEYS[1],
        ]);
        assert!(url.contains("not a URL"), "{url}");
        let no_keys = error(&[base[0], base[1], ("R2_ACCOUNT_ID", "abc")]);
        assert!(no_keys.contains("R2 API token"), "{no_keys}");
        let jurisdiction = error(&[
            base[0],
            base[1],
            ("R2_ACCOUNT_ID", "abc"),
            ("R2_JURISDICTION", "us"),
            KEYS[0],
            KEYS[1],
        ]);
        assert!(jurisdiction.contains("eu or fedramp"), "{jurisdiction}");
    }

    #[test]
    fn b2_works_out_its_endpoint() {
        let b2 = bucket(&[
            ("STORAGE_BACKEND", "b2"),
            ("S3_REGION", "us-west-004"),
            ("S3_BUCKET", "acme-files"),
            KEYS[0],
            KEYS[1],
        ]);
        assert_eq!(
            b2,
            BucketSettings {
                kind: BackendKind::B2,
                endpoint: Some("https://s3.us-west-004.backblazeb2.com".into()),
                bucket: "acme-files".into(),
                region: "us-west-004".into(),
                credentials: keys(),
                path_style: true,
            }
        );
        assert_eq!(b2.describe(), "the B2 bucket `acme-files` in us-west-004");
        assert_eq!(b2.provider(), "B2");
    }

    #[test]
    fn b2_explains_what_is_wrong() {
        let base = [("STORAGE_BACKEND", "b2"), ("S3_BUCKET", "acme-files")];
        assert!(error(&[base[0], base[1], KEYS[0], KEYS[1]]).contains("S3_REGION"));
        for wrong in ["us-west-2", "s3.us-west-004.backblazeb2.com", "auto"] {
            let message = error(&[base[0], base[1], ("S3_REGION", wrong), KEYS[0], KEYS[1]]);
            assert!(
                message.contains("doesn't look like a B2 region"),
                "{message}"
            );
        }
        let no_keys = error(&[base[0], base[1], ("S3_REGION", "eu-central-003")]);
        assert!(no_keys.contains("keyID and applicationKey"), "{no_keys}");
    }

    #[test]
    fn s3_on_aws_uses_virtual_hosted_urls() {
        let aws = bucket(&[
            ("STORAGE_BACKEND", "s3"),
            ("S3_BUCKET", "acme-files"),
            ("S3_REGION", "eu-west-1"),
            KEYS[0],
            KEYS[1],
        ]);
        assert_eq!(aws.endpoint, None);
        assert!(!aws.path_style);
        assert!(aws.is_aws());
        assert_eq!(aws.endpoint_url(), "https://s3.eu-west-1.amazonaws.com");
        assert_eq!(aws.describe(), "the S3 bucket `acme-files` in eu-west-1");
        // A bucket name with dots can't be a TLS host name.
        let dotted = bucket(&[
            ("S3_BUCKET", "files.acme.example"),
            ("S3_REGION", "eu-west-1"),
        ]);
        assert!(dotted.path_style);
    }

    #[test]
    fn s3_credentials_can_be_the_machines() {
        let machine = bucket(&[
            ("S3_BUCKET", "acme-files"),
            ("AWS_REGION", "us-east-2"),
            ("AWS_ROLE_ARN", "arn:aws:iam::123456789012:role/otterflo"),
            ("AWS_WEB_IDENTITY_TOKEN_FILE", "/var/run/token"),
            ("AWS_PROFILE", "ignored"),
        ]);
        assert_eq!(machine.region, "us-east-2");
        assert_eq!(
            machine.credentials,
            Credentials::Machine {
                aws: vec![
                    (
                        "AWS_WEB_IDENTITY_TOKEN_FILE".into(),
                        "/var/run/token".into()
                    ),
                    (
                        "AWS_ROLE_ARN".into(),
                        "arn:aws:iam::123456789012:role/otterflo".into()
                    ),
                ]
            }
        );
        // Every AWS variable it passes on is one object_store's builder knows.
        let aws: Vec<_> = AWS_VARIABLES
            .iter()
            .map(|name| (name.to_string(), "x".to_string()))
            .collect();
        for (name, _) in &aws {
            assert!(
                name.to_ascii_lowercase()
                    .parse::<AmazonS3ConfigKey>()
                    .is_ok(),
                "{name}"
            );
        }
        let half = error(&[("S3_BUCKET", "b"), ("S3_REGION", "us-east-1"), KEYS[0]]);
        assert!(half.contains("set both"), "{half}");
    }

    #[test]
    fn s3_with_an_endpoint_is_the_explicit_form() {
        // The dev stack's versitygw, and how R2 was configured before the presets.
        let versitygw = bucket(&[
            ("S3_ENDPOINT", "http://objects:7070/"),
            ("S3_BUCKET", "otterflo-dev"),
            ("S3_REGION", "us-east-1"),
            KEYS[0],
            KEYS[1],
        ]);
        assert_eq!(versitygw.kind, BackendKind::S3);
        assert_eq!(versitygw.endpoint.as_deref(), Some("http://objects:7070"));
        assert!(versitygw.path_style);
        assert_eq!(versitygw.provider(), "http://objects:7070");
        assert_eq!(
            versitygw.describe(),
            "the bucket `otterflo-dev` at http://objects:7070"
        );
        let minio = bucket(&[
            ("STORAGE_BACKEND", "s3"),
            ("S3_ENDPOINT", "https://minio.acme.example"),
            ("S3_BUCKET", "otterflo"),
        ]);
        assert_eq!(minio.region, "us-east-1");
        let legacy_r2 = bucket(&[
            ("S3_ENDPOINT", "https://abc.r2.cloudflarestorage.com"),
            ("S3_BUCKET", "otterflo"),
            ("S3_REGION", "auto"),
            KEYS[0],
            KEYS[1],
        ]);
        assert_eq!(legacy_r2.region, "auto");
    }

    #[test]
    fn s3_explains_what_is_wrong() {
        let no_bucket = error(&[]);
        assert!(no_bucket.contains("S3_BUCKET is not set"), "{no_bucket}");
        assert!(
            no_bucket.contains("local, s3, r2, b2 or otterflo-cloud"),
            "{no_bucket}"
        );
        assert!(error(&[("S3_BUCKET", "b")]).contains("S3_REGION is not set"));
        assert!(error(&[("S3_BUCKET", "b"), ("S3_REGION", "auto")]).contains("STORAGE_BACKEND=r2"));
        let scheme = error(&[("S3_ENDPOINT", "objects:7070"), ("S3_BUCKET", "b")]);
        assert!(scheme.contains("must start with https://"), "{scheme}");
    }

    #[test]
    fn unknown_backends_are_refused() {
        let message = error(&[("STORAGE_BACKEND", "gcs")]);
        assert!(
            message.contains("local, s3, r2, b2 or otterflo-cloud"),
            "{message}"
        );
    }

    #[test]
    fn otterflo_cloud_asks_the_product_api() {
        let cloud = settings(&[
            ("STORAGE_BACKEND", "otterflo-cloud"),
            ("SERVICE_TOKEN", "service-secret"),
        ])
        .unwrap();
        let StorageSettings::Cloud(inner) = &cloud else {
            panic!("not otterflo-cloud: {cloud:?}");
        };
        assert_eq!(inner.api_url, "http://api:4302");
        assert_eq!(cloud.kind(), BackendKind::Cloud);
        assert_eq!(cloud.describe(), "Otterflo Cloud storage");
        assert_eq!(cloud.place(), "otterflo-cloud:http://api:4302");
        assert!(!format!("{cloud:?}").contains("service-secret"));
        let elsewhere = settings(&[
            ("STORAGE_BACKEND", "Otterflo-Cloud"),
            ("API_INTERNAL_URL", "http://10.0.0.5:4302/"),
            ("SERVICE_TOKEN", "service-secret"),
        ])
        .unwrap();
        assert_eq!(elsewhere.place(), "otterflo-cloud:http://10.0.0.5:4302");
        let message = error(&[("STORAGE_BACKEND", "otterflo-cloud")]);
        assert!(message.contains("needs SERVICE_TOKEN"), "{message}");
        assert!(build(&cloud, Tuning::Serve).is_err());
    }

    #[test]
    fn debug_never_shows_a_secret() {
        let r2 = settings(&[
            ("STORAGE_BACKEND", "r2"),
            ("R2_ACCOUNT_ID", "abc"),
            ("S3_BUCKET", "b"),
            KEYS[0],
            KEYS[1],
        ])
        .unwrap();
        let shown = format!("{r2:?}");
        assert!(!shown.contains("key-secret"), "{shown}");
        assert!(shown.contains("<redacted>"), "{shown}");
        let machine = settings(&[
            ("S3_BUCKET", "b"),
            ("S3_REGION", "us-east-1"),
            ("AWS_SECRET_ACCESS_KEY", "aws-secret"),
            ("AWS_ACCESS_KEY_ID", "aws-id"),
        ])
        .unwrap();
        assert!(!format!("{machine:?}").contains("aws-secret"));
    }

    #[test]
    fn places_compare_where_the_chunks_are() {
        let a = settings(&[("S3_ENDPOINT", "http://objects:7070"), ("S3_BUCKET", "x")]).unwrap();
        let b = settings(&[
            ("S3_ENDPOINT", "http://objects:7070/"),
            ("S3_BUCKET", "x"),
            KEYS[0],
            KEYS[1],
        ])
        .unwrap();
        let c = settings(&[("S3_ENDPOINT", "http://objects:7070"), ("S3_BUCKET", "y")]).unwrap();
        assert_eq!(a.place(), b.place());
        assert_ne!(a.place(), c.place());
    }

    #[test]
    fn builds_every_backend() {
        let dir = std::env::temp_dir().join(format!("otterflo-backend-{}", uuid::Uuid::new_v4()));
        let local = StorageSettings::Local {
            dir: dir.join("objects"),
        };
        build(&local, Tuning::Serve).unwrap();
        assert!(dir.join("objects").is_dir(), "the folder is created");
        std::fs::remove_dir_all(&dir).unwrap();
        for vars in [
            vec![
                ("STORAGE_BACKEND", "r2"),
                ("R2_ACCOUNT_ID", "abc"),
                ("S3_BUCKET", "b"),
                KEYS[0],
                KEYS[1],
            ],
            vec![
                ("STORAGE_BACKEND", "b2"),
                ("S3_REGION", "us-west-004"),
                ("S3_BUCKET", "b"),
                KEYS[0],
                KEYS[1],
            ],
            vec![
                ("S3_BUCKET", "b"),
                ("S3_REGION", "us-east-1"),
                ("AWS_ROLE_ARN", "arn:aws:iam::123456789012:role/otterflo"),
                ("AWS_WEB_IDENTITY_TOKEN_FILE", "/var/run/token"),
            ],
        ] {
            let settings = settings(&vars).unwrap();
            build(&settings, Tuning::Serve).unwrap();
            build(&settings, Tuning::Check).unwrap();
        }
    }
}
