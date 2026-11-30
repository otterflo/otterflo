//! `STORAGE_BACKEND=otterflo-cloud` (`contracts/object-storage.md`, "Otterflo Cloud
//! credentials"): the bucket, endpoint and short-lived S3 credentials come from the product API's
//! `POST /internal/cloud/storage-credentials`, which asks Otterflo Cloud. They live only in
//! memory, and are asked for again 5 minutes before they expire. While the API can't answer, the
//! service keeps the ones it has until they expire; after that, requests fail with
//! [`CredentialsUnavailable`] (`503` to clients).

use std::fmt;
use std::sync::{Arc, RwLock, Weak};
use std::time::Duration;

use anyhow::bail;
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use object_store::CredentialProvider;
use object_store::aws::AwsCredential;
use serde::Deserialize;

use crate::backend::{self, Tuning};
use crate::objects::Objects;

/// Where the storage service asks for credentials unless `API_INTERNAL_URL` says otherwise.
pub const DEFAULT_API_URL: &str = "http://api:4302";

/// The product API's route.
pub const ROUTE: &str = "/internal/cloud/storage-credentials";

/// The `store` of the error a request gets once the credentials have run out.
pub const STORE: &str = "OtterfloCloud";

/// `STORAGE_BACKEND=otterflo-cloud`'s settings.
#[derive(Clone, PartialEq, Eq)]
pub struct CloudSettings {
    /// `API_INTERNAL_URL`, without a trailing slash.
    pub api_url: String,
    /// `SERVICE_TOKEN`, which the API takes on this route as on its others.
    pub service_token: String,
}

/// Never shows the token.
impl fmt::Debug for CloudSettings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CloudSettings")
            .field("api_url", &self.api_url)
            .field("service_token", &"<redacted>")
            .finish()
    }
}

/// How patient the credentials are.
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// Ask again this long before the credentials expire.
    pub margin: Duration,
    /// After a failed refresh, and at least this long after any answer, ask again.
    pub retry: Duration,
    /// At start, ask until the API answers, for at most this long.
    pub start_wait: Duration,
    /// At start, between tries.
    pub start_retry: Duration,
}

impl Timing {
    /// Serving: 5 minutes' margin, 30 seconds between refreshes, up to 5 minutes at start.
    pub const SERVE: Self = Self {
        margin: Duration::from_secs(5 * 60),
        retry: Duration::from_secs(30),
        start_wait: Duration::from_secs(5 * 60),
        start_retry: Duration::from_secs(2),
    };

    /// Commands (`check`, `migrate`, `rekey`): the same, but they give up after 20 seconds.
    pub const COMMAND: Self = Self {
        start_wait: Duration::from_secs(20),
        ..Self::SERVE
    };
}

/// The route's answer.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    endpoint: String,
    bucket: String,
    region: String,
    access_key_id: String,
    secret_access_key: String,
    session_token: Option<String>,
    expires_at: DateTime<Utc>,
}

/// Credentials for one bucket, until `expires_at`.
#[derive(Clone)]
pub struct Grant {
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
    credential: Arc<AwsCredential>,
    pub expires_at: DateTime<Utc>,
}

/// Never shows a key.
impl fmt::Debug for Grant {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Grant")
            .field("endpoint", &self.endpoint)
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

impl Grant {
    /// The access key ID (not a secret), for logs and tests.
    pub fn access_key_id(&self) -> &str {
        &self.credential.key_id
    }
}

/// Why the API gave no credentials.
#[derive(Debug, thiserror::Error)]
enum FetchError {
    /// An answer that won't change by asking again soon.
    #[error("{0}")]
    Refused(String),
    /// No answer, or one worth trying again.
    #[error("{0}")]
    Unavailable(String),
}

/// Requests fail with this once the credentials have expired and the API has given no new ones.
#[derive(Debug, thiserror::Error)]
#[error(
    "the Otterflo Cloud storage credentials expired and the product API hasn't given new ones \
     (last: {0})"
)]
pub struct CredentialsUnavailable(pub String);

/// Whether `err` (or anything it wraps) is [`CredentialsUnavailable`].
pub fn credentials_ran_out(err: &(dyn std::error::Error + 'static)) -> bool {
    let mut current = Some(err);
    while let Some(error) = current {
        if error.is::<CredentialsUnavailable>() {
            return true;
        }
        current = error.source();
    }
    false
}

/// What the storage gateway says, in its S3 error, when the plan's storage is full: puts are
/// refused (`403`, `<Code>plan_limit</Code>`); reads and deletes still work.
const PLAN_LIMIT_CODE: &str = "<Code>plan_limit</Code>";

/// Whether `err` (or anything it wraps) is the storage gateway refusing a put at the plan's limit.
pub fn plan_limit_reached(err: &(dyn std::error::Error + 'static)) -> bool {
    let mut current = Some(err);
    while let Some(error) = current {
        if error.to_string().contains(PLAN_LIMIT_CODE) {
            return true;
        }
        current = error.source();
    }
    false
}

struct State {
    grant: Grant,
    /// Why the last refresh failed, if it did.
    last_error: Option<String>,
}

/// Otterflo Cloud storage's credentials: the ones the API gave last, refreshed in the background.
pub struct Credentials {
    settings: CloudSettings,
    client: reqwest::Client,
    timing: Timing,
    state: RwLock<State>,
}

impl fmt::Debug for Credentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Credentials")
            .field("api_url", &self.settings.api_url)
            .field("grant", &self.grant())
            .finish()
    }
}

impl Credentials {
    /// Asks the API until it answers (for up to `timing.start_wait`), then keeps the credentials
    /// fresh in the background until the last handle is dropped.
    pub async fn start(settings: &CloudSettings, timing: Timing) -> anyhow::Result<Arc<Self>> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let started = tokio::time::Instant::now();
        let grant = loop {
            match fetch(&client, settings).await {
                Ok(grant) => break grant,
                Err(FetchError::Refused(why)) => bail!("{why}"),
                Err(FetchError::Unavailable(why)) => {
                    if started.elapsed() + timing.start_retry > timing.start_wait {
                        bail!(
                            "the product API at {} gave no Otterflo Cloud storage credentials in \
                             {}: {why}. Is the API running, and is API_INTERNAL_URL right?",
                            settings.api_url,
                            span(timing.start_wait)
                        );
                    }
                    tracing::warn!(reason = %why, "waiting for Otterflo Cloud storage credentials");
                    tokio::time::sleep(timing.start_retry).await;
                }
            }
        };
        tracing::info!(
            bucket = %grant.bucket,
            expires_at = %grant.expires_at,
            "got Otterflo Cloud storage credentials"
        );
        let credentials = Arc::new(Self {
            settings: settings.clone(),
            client,
            timing,
            state: RwLock::new(State {
                grant,
                last_error: None,
            }),
        });
        tokio::spawn(refresh(Arc::downgrade(&credentials)));
        Ok(credentials)
    }

    /// The credentials in use.
    pub fn grant(&self) -> Grant {
        self.state.read().expect("not poisoned").grant.clone()
    }

    /// An object store for the bucket, signing with these credentials.
    pub fn store(self: &Arc<Self>, tuning: Tuning) -> anyhow::Result<Objects> {
        let grant = self.grant();
        let store = backend::tuned(tuning)
            .with_endpoint(&grant.endpoint)
            .with_allow_http(grant.endpoint.starts_with("http://"))
            .with_bucket_name(&grant.bucket)
            .with_region(&grant.region)
            .with_virtual_hosted_style_request(false)
            .with_credentials(self.clone())
            .build()?;
        Ok(Arc::new(store))
    }

    /// When to ask again after getting `grant`.
    fn next_refresh(&self, grant: &Grant) -> Duration {
        let wait = (grant.expires_at - Utc::now())
            .to_std()
            .unwrap_or_default()
            .saturating_sub(self.timing.margin);
        wait.max(self.timing.retry)
    }
}

#[async_trait]
impl CredentialProvider for Credentials {
    type Credential = AwsCredential;

    async fn get_credential(&self) -> object_store::Result<Arc<AwsCredential>> {
        let state = self.state.read().expect("not poisoned");
        if Utc::now() < state.grant.expires_at {
            return Ok(state.grant.credential.clone());
        }
        Err(object_store::Error::Generic {
            store: STORE,
            source: Box::new(CredentialsUnavailable(
                state
                    .last_error
                    .clone()
                    .unwrap_or_else(|| "no refresh has run yet".into()),
            )),
        })
    }
}

/// Keeps `credentials` fresh until it is dropped.
async fn refresh(credentials: Weak<Credentials>) {
    loop {
        let wait = {
            let Some(credentials) = credentials.upgrade() else {
                return;
            };
            let state = credentials.state.read().expect("not poisoned");
            if state.last_error.is_some() {
                credentials.timing.retry
            } else {
                credentials.next_refresh(&state.grant)
            }
        };
        tokio::time::sleep(wait).await;
        let Some(credentials) = credentials.upgrade() else {
            return;
        };
        let fetched = fetch(&credentials.client, &credentials.settings).await;
        let mut state = credentials.state.write().expect("not poisoned");
        match fetched {
            Ok(grant)
                if grant.endpoint != state.grant.endpoint || grant.bucket != state.grant.bucket =>
            {
                let why = format!(
                    "the product API moved Otterflo Cloud storage to the bucket `{}` at {}: \
                     restart the storage service to use it",
                    grant.bucket, grant.endpoint
                );
                tracing::error!("{why}; keeping the bucket it started with");
                state.last_error = Some(why);
            }
            Ok(grant) => {
                tracing::debug!(expires_at = %grant.expires_at, "refreshed Otterflo Cloud storage credentials");
                state.grant = grant;
                state.last_error = None;
            }
            Err(err) => {
                let expires_at = state.grant.expires_at;
                tracing::warn!(
                    reason = %err,
                    %expires_at,
                    "could not refresh Otterflo Cloud storage credentials; keeping the ones it has \
                     until they expire"
                );
                state.last_error = Some(err.to_string());
            }
        }
    }
}

/// `5 minutes`, `20 seconds`, `1 second`.
fn span(duration: Duration) -> String {
    let secs = duration.as_secs();
    match secs {
        1 => "1 second".into(),
        60 => "1 minute".into(),
        s if s >= 120 && s % 60 == 0 => format!("{} minutes", s / 60),
        s => format!("{s} seconds"),
    }
}

/// The API's error body: `{ "error": { "code", "message" } }`.
fn api_error(body: &str) -> (String, String) {
    let value: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
    let field = |name: &str| {
        value["error"][name]
            .as_str()
            .unwrap_or_default()
            .to_string()
    };
    (field("code"), field("message"))
}

async fn fetch(client: &reqwest::Client, settings: &CloudSettings) -> Result<Grant, FetchError> {
    let url = format!("{}{ROUTE}", settings.api_url);
    let response = client
        .post(&url)
        .bearer_auth(&settings.service_token)
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|err| {
            let mut why = format!("can't reach {url}");
            let mut source: Option<&(dyn std::error::Error + 'static)> = Some(&err);
            while let Some(error) = source {
                why.push_str(&format!(": {error}"));
                source = error.source();
            }
            FetchError::Unavailable(why)
        })?;
    let status = response.status().as_u16();
    let body = response.text().await.unwrap_or_default();
    let api = &settings.api_url;
    match status {
        200 => grant(&body).map_err(FetchError::Unavailable),
        401 => {
            let (code, message) = api_error(&body);
            if code == "instance_revoked" {
                Err(FetchError::Refused(format!(
                    "Otterflo Cloud storage isn't available to this server: {message} \
                     ({code}). Link the server again in Settings › Otterflo Cloud, or pick another \
                     STORAGE_BACKEND"
                )))
            } else {
                Err(FetchError::Refused(format!(
                    "the product API at {api} refused the storage service's token: SERVICE_TOKEN \
                     must match the API's STORAGE_SERVICE_TOKEN"
                )))
            }
        }
        403 | 409 | 426 => {
            let (code, message) = api_error(&body);
            let message = if message.is_empty() {
                format!("the product API answered {status}")
            } else {
                message
            };
            let code = if code.is_empty() {
                String::new()
            } else {
                format!(" ({code})")
            };
            Err(FetchError::Refused(format!(
                "Otterflo Cloud storage isn't available to this server: {message}{code}. Check \
                 Settings › Otterflo Cloud (is storage on?), or pick another STORAGE_BACKEND"
            )))
        }
        404 => Err(FetchError::Refused(format!(
            "the product API at {api} has no storage-credentials route ({ROUTE}): update it, or \
             pick another STORAGE_BACKEND"
        ))),
        _ => Err(FetchError::Unavailable(format!(
            "the product API answered {status}: {}",
            api_error(&body).1
        ))),
    }
}

fn grant(body: &str) -> Result<Grant, String> {
    let answer: Answer = serde_json::from_str(body)
        .map_err(|err| format!("the product API's credentials don't read: {err}"))?;
    let endpoint = answer.endpoint.trim_end_matches('/').to_string();
    if !(endpoint.starts_with("https://") || endpoint.starts_with("http://")) {
        return Err(format!(
            "the product API gave an endpoint that isn't https:// or http://: {endpoint}"
        ));
    }
    for (name, value) in [
        ("bucket", &answer.bucket),
        ("region", &answer.region),
        ("accessKeyId", &answer.access_key_id),
        ("secretAccessKey", &answer.secret_access_key),
    ] {
        if value.trim().is_empty() {
            return Err(format!("the product API's credentials have no {name}"));
        }
    }
    if answer.expires_at <= Utc::now() {
        return Err(format!(
            "the product API gave credentials that expired at {}",
            answer.expires_at
        ));
    }
    Ok(Grant {
        endpoint,
        bucket: answer.bucket,
        region: answer.region,
        credential: Arc::new(AwsCredential {
            key_id: answer.access_key_id,
            secret_key: answer.secret_access_key,
            token: answer.session_token.filter(|token| !token.is_empty()),
        }),
        expires_at: answer.expires_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(expires_at: DateTime<Utc>) -> serde_json::Value {
        serde_json::json!({
            "endpoint": "https://storage.otterflo.com/",
            "bucket": "ins_01h00000000000000000000000",
            "region": "auto",
            "accessKeyId": "OFAKID",
            "secretAccessKey": "storage-secret",
            "sessionToken": "session",
            "expiresAt": expires_at,
        })
    }

    #[test]
    fn reads_the_routes_answer() {
        let expires = Utc::now() + chrono::Duration::hours(1);
        let grant = grant(&body(expires).to_string()).unwrap();
        assert_eq!(grant.endpoint, "https://storage.otterflo.com");
        assert_eq!(grant.region, "auto");
        assert_eq!(grant.access_key_id(), "OFAKID");
        assert_eq!(grant.credential.token.as_deref(), Some("session"));
        let shown = format!("{grant:?}");
        assert!(
            !shown.contains("storage-secret") && !shown.contains("OFAKID"),
            "{shown}"
        );
    }

    #[test]
    fn refuses_answers_it_cant_use() {
        let mut expired = body(Utc::now() - chrono::Duration::seconds(1));
        assert!(grant(&expired.to_string()).unwrap_err().contains("expired"));
        expired["expiresAt"] = serde_json::json!(Utc::now() + chrono::Duration::hours(1));
        expired["bucket"] = serde_json::json!("");
        assert!(
            grant(&expired.to_string())
                .unwrap_err()
                .contains("no bucket")
        );
        expired["bucket"] = serde_json::json!("b");
        expired["endpoint"] = serde_json::json!("storage.otterflo.com");
        assert!(
            grant(&expired.to_string())
                .unwrap_err()
                .contains("https://")
        );
        assert!(grant("{}").unwrap_err().contains("don't read"));
    }

    #[test]
    fn spans_read_well() {
        assert_eq!(span(Duration::from_secs(300)), "5 minutes");
        assert_eq!(span(Duration::from_secs(20)), "20 seconds");
        assert_eq!(span(Duration::from_secs(1)), "1 second");
    }

    #[test]
    fn reads_the_gateways_plan_limit() {
        let full = object_store::Error::PermissionDenied {
            path: "ws/x/chunks/ab/abc".into(),
            source: "Server returned non-2xx status code: 403 Forbidden: <?xml version=\"1.0\" \
                     encoding=\"UTF-8\"?><Error><Code>plan_limit</Code><Message>Full</Message>\
                     </Error>"
                .into(),
        };
        assert!(plan_limit_reached(&full));
        let answer = crate::error::ApiError::from(full);
        assert_eq!((answer.status.as_u16(), answer.code), (403, "plan_limit"));
        let denied = object_store::Error::PermissionDenied {
            path: "ws/x/chunks/ab/abc".into(),
            source: "403 Forbidden: <Error><Code>AccessDenied</Code></Error>".into(),
        };
        assert!(!plan_limit_reached(&denied));
    }

    #[test]
    fn finds_the_error_wherever_it_is_wrapped() {
        let err = object_store::Error::Generic {
            store: STORE,
            source: Box::new(CredentialsUnavailable("down".into())),
        };
        assert!(credentials_ran_out(&err));
        let other = object_store::Error::Generic {
            store: "S3",
            source: "nope".into(),
        };
        assert!(!credentials_ran_out(&other));
    }
}
