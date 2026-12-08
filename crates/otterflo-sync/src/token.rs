//! Storage tokens. The engine never sees an account's session: it asks [`Credentials`] (Swift's
//! side, with the session from the shared Keychain) for a storage token when it needs one, and
//! keeps it until a minute before it expires (`contracts/desktop.md`, "The sync engine").

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;

use crate::error::SyncError;
use crate::shared::{ItemClaim, SharedItems};

/// What the engine asks a storage token for. Send both fields as the body of
/// `POST /v1/workspaces/:id/storage-token` (`contracts/desktop.md`, "Agent and device labels").
#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct TokenRequest {
    /// `"claude-code"` when the change being committed was Claude Code's.
    pub agent: Option<String>,
    /// The Mac's name, such as "Alex's Mac" (at most 64 characters), from the engine's config.
    pub device: Option<String>,
}

/// The API's answer to `POST /v1/workspaces/:id/storage-token`: `{ token, storageUrl }`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StorageToken {
    pub token: String,
    pub storage_url: String,
}

/// Why credentials couldn't be had.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum CredentialsError {
    /// The account is signed out or its session is no longer valid.
    #[error("{message}")]
    NotSignedIn { message: String },
    /// The API couldn't be reached or refused for another reason.
    #[error("{message}")]
    Failed { message: String },
}

impl From<uniffi::UnexpectedUniFFICallbackError> for CredentialsError {
    fn from(err: uniffi::UnexpectedUniFFICallbackError) -> Self {
        Self::Failed {
            message: err.reason,
        }
    }
}

impl From<CredentialsError> for SyncError {
    fn from(err: CredentialsError) -> Self {
        match err {
            CredentialsError::NotSignedIn { message } => SyncError::NotSignedIn { message },
            CredentialsError::Failed { message } => SyncError::Offline { message },
        }
    }
}

/// Mints what the engine can't: storage tokens and move tickets, with the account's session.
/// Swift implements it in the File Provider extension; Rust callers can use
/// [`crate::ApiCredentials`].
#[uniffi::export(foreign)]
#[async_trait::async_trait]
pub trait Credentials: Send + Sync {
    /// `POST /v1/workspaces/:id/storage-token` with `request` as the body.
    async fn storage_token(&self, request: TokenRequest) -> Result<StorageToken, CredentialsError>;

    /// `POST /v1/workspaces/:id/move-tickets` with `{ nodeId, parentId }`: the answer's `ticket`.
    /// Only moves into another team folder need one.
    async fn move_ticket(
        &self,
        node_id: String,
        parent_id: String,
    ) -> Result<String, CredentialsError>;
}

/// A token in use.
#[derive(Debug, Clone)]
pub(crate) struct Token {
    pub token: String,
    pub storage_url: String,
    /// Seconds since the epoch.
    pub expires_at: i64,
}

/// The claims the engine reads, without checking the signature (the storage service does).
#[derive(Debug, Deserialize)]
struct Claims {
    #[serde(default)]
    ws: String,
    #[serde(default)]
    exp: Option<i64>,
    #[serde(default)]
    roots: HashMap<String, Vec<String>>,
    /// Items of others' Private shared with the person (`contracts/access-token.md`, "Items").
    /// A malformed claim reads as none: the storage service has the last word.
    #[serde(default, deserialize_with = "lenient_items")]
    items: Vec<ItemClaim>,
}

fn lenient_items<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<ItemClaim>, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    let serde_json::Value::Array(entries) = value else {
        return Ok(Vec::new());
    };
    Ok(entries
        .into_iter()
        .filter_map(|entry| serde_json::from_value(entry).ok())
        .collect())
}

/// Actions a token allows per team folder (`roots`), for item capabilities.
#[derive(Debug, Clone, Default)]
pub(crate) struct Roots(HashMap<String, Vec<String>>);

#[cfg(test)]
impl From<HashMap<String, Vec<String>>> for Roots {
    fn from(roots: HashMap<String, Vec<String>>) -> Self {
        Self(roots)
    }
}

impl Roots {
    /// Whether the token named no roots (or there is no token yet).
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Whether `action` is allowed on the team folder `root_id`. Without a token yet, assume yes:
    /// the storage service has the last word.
    pub fn allows(&self, root_id: &str, action: &str) -> bool {
        if self.0.is_empty() {
            return true;
        }
        [root_id, "*"].iter().any(|key| {
            self.0
                .get(*key)
                .is_some_and(|actions| actions.iter().any(|a| a == action))
        })
    }
}

/// Refreshing this long before expiry keeps a token from expiring in flight.
const REFRESH_BEFORE_SECS: i64 = 60;

pub(crate) struct Tokens {
    credentials: Arc<dyn Credentials>,
    workspace_id: String,
    device: Option<String>,
    /// By agent label (`None` for the person's own changes).
    cache: tokio::sync::Mutex<HashMap<Option<String>, Token>>,
    roots: std::sync::Mutex<Roots>,
    /// The items the person's last token named; `None` before the first token.
    items: std::sync::Mutex<Option<SharedItems>>,
}

impl Tokens {
    pub fn new(
        credentials: Arc<dyn Credentials>,
        workspace_id: String,
        device: Option<String>,
    ) -> Self {
        Self {
            credentials,
            workspace_id,
            device,
            cache: tokio::sync::Mutex::new(HashMap::new()),
            roots: std::sync::Mutex::new(Roots::default()),
            items: std::sync::Mutex::new(None),
        }
    }

    pub fn credentials(&self) -> &Arc<dyn Credentials> {
        &self.credentials
    }

    /// A token that is good for at least another minute, labeled for `agent` if given.
    pub async fn get(&self, agent: Option<&str>) -> Result<Token, SyncError> {
        let key = agent.map(str::to_string);
        let mut cache = self.cache.lock().await;
        if let Some(token) = cache.get(&key)
            && token.expires_at - now_secs() > REFRESH_BEFORE_SECS
        {
            return Ok(token.clone());
        }
        let minted = self
            .credentials
            .storage_token(TokenRequest {
                agent: key.clone(),
                device: self.device.clone(),
            })
            .await?;
        let claims = decode_claims(&minted.token)?;
        if claims.ws != self.workspace_id {
            return Err(SyncError::NotSignedIn {
                message: format!(
                    "the storage token is for workspace {}, not {}",
                    claims.ws, self.workspace_id
                ),
            });
        }
        if minted.storage_url.trim().is_empty() {
            return Err(SyncError::invalid(
                "the storage token came without storageUrl",
            ));
        }
        let token = Token {
            token: minted.token,
            storage_url: minted.storage_url.trim_end_matches('/').to_string(),
            // Tokens live 10 minutes; one without `exp` is used for 5.
            expires_at: claims.exp.unwrap_or_else(|| now_secs() + 300),
        };
        if key.is_none() {
            if let Ok(mut roots) = self.roots.lock() {
                *roots = Roots(claims.roots);
            }
            if let Ok(mut items) = self.items.lock() {
                *items = Some(SharedItems::from_claims(&claims.items));
            }
        }
        cache.insert(key, token.clone());
        Ok(token)
    }

    /// Forgets `token` after the storage service refused it, so the next call mints another.
    pub async fn invalidate(&self, agent: Option<&str>, token: &str) {
        let key = agent.map(str::to_string);
        let mut cache = self.cache.lock().await;
        if cache.get(&key).is_some_and(|t| t.token == token) {
            cache.remove(&key);
        }
    }

    /// The items shared with the person, as their last token named them; `None` before the
    /// first token (`shared.rs`).
    pub fn items(&self) -> Option<SharedItems> {
        self.items.lock().ok().and_then(|items| items.clone())
    }

    pub fn roots(&self) -> Roots {
        self.roots
            .lock()
            .map(|roots| roots.clone())
            .unwrap_or_default()
    }
}

fn decode_claims(token: &str) -> Result<Claims, SyncError> {
    let payload = token
        .split('.')
        .nth(1)
        .ok_or_else(|| SyncError::NotSignedIn {
            message: "the storage token is not a JWT".into(),
        })?;
    let bytes = URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .map_err(|_| SyncError::NotSignedIn {
            message: "the storage token's claims are not base64url".into(),
        })?;
    serde_json::from_slice(&bytes).map_err(|_| SyncError::NotSignedIn {
        message: "the storage token's claims are not JSON".into(),
    })
}

pub(crate) fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Mutex;

    use super::*;

    /// A JWT-shaped token with these claims (unsigned: the engine doesn't check signatures).
    pub fn fake_token(claims: serde_json::Value) -> String {
        format!(
            "eyJhbGciOiJFZERTQSJ9.{}.c2ln",
            URL_SAFE_NO_PAD.encode(claims.to_string())
        )
    }

    pub struct Counting {
        pub ws: String,
        pub exp_in: i64,
        pub requests: Mutex<Vec<TokenRequest>>,
    }

    #[async_trait::async_trait]
    impl Credentials for Counting {
        async fn storage_token(
            &self,
            request: TokenRequest,
        ) -> Result<StorageToken, CredentialsError> {
            let mut requests = self.requests.lock().unwrap();
            requests.push(request);
            Ok(StorageToken {
                token: fake_token(serde_json::json!({
                    "ws": self.ws,
                    "exp": now_secs() + self.exp_in,
                    "roots": { "r1": ["list", "read"], "r2": ["list", "read", "write"] },
                    "n": requests.len(),
                })),
                storage_url: "http://storage.test/".into(),
            })
        }

        async fn move_ticket(&self, _: String, _: String) -> Result<String, CredentialsError> {
            Err(CredentialsError::Failed {
                message: "no tickets here".into(),
            })
        }
    }

    fn tokens(exp_in: i64, ws: &str) -> (Arc<Counting>, Tokens) {
        let creds = Arc::new(Counting {
            ws: "ws-1".into(),
            exp_in,
            requests: Mutex::new(Vec::new()),
        });
        let tokens = Tokens::new(creds.clone(), ws.into(), Some("Alex's Mac".into()));
        (creds, tokens)
    }

    #[tokio::test]
    async fn tokens_are_reused_until_a_minute_before_expiry() {
        let (creds, tokens) = tokens(600, "ws-1");
        let a = tokens.get(None).await.unwrap();
        let b = tokens.get(None).await.unwrap();
        assert_eq!(a.token, b.token);
        assert_eq!(a.storage_url, "http://storage.test");
        assert_eq!(creds.requests.lock().unwrap().len(), 1);

        let agent = tokens.get(Some("claude-code")).await.unwrap();
        assert_ne!(agent.token, a.token);
        let requests = creds.requests.lock().unwrap().clone();
        assert_eq!(
            requests,
            vec![
                TokenRequest {
                    agent: None,
                    device: Some("Alex's Mac".into())
                },
                TokenRequest {
                    agent: Some("claude-code".into()),
                    device: Some("Alex's Mac".into())
                },
            ]
        );

        tokens.invalidate(None, &a.token).await;
        let c = tokens.get(None).await.unwrap();
        assert_ne!(c.token, a.token);
    }

    #[tokio::test]
    async fn a_token_about_to_expire_is_replaced() {
        let (creds, tokens) = tokens(30, "ws-1");
        tokens.get(None).await.unwrap();
        tokens.get(None).await.unwrap();
        assert_eq!(creds.requests.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_token_for_another_workspace_is_refused() {
        let (_, tokens) = tokens(600, "ws-2");
        assert!(matches!(
            tokens.get(None).await,
            Err(SyncError::NotSignedIn { .. })
        ));
    }

    #[tokio::test]
    async fn roots_come_from_the_persons_token() {
        let (_, tokens) = tokens(600, "ws-1");
        assert!(tokens.roots().allows("anything", "write"));
        tokens.get(None).await.unwrap();
        let roots = tokens.roots();
        assert!(roots.allows("r1", "read"));
        assert!(!roots.allows("r1", "write"));
        assert!(roots.allows("r2", "write"));
        assert!(!roots.allows("r3", "list"));
        let all = Roots(HashMap::from([(
            "*".to_string(),
            vec!["list".to_string(), "write".to_string()],
        )]));
        assert!(all.allows("r9", "write"));
        assert!(decode_claims("not-a-jwt").is_err());
    }

    #[test]
    fn items_come_from_the_claim_and_a_bad_one_reads_as_none() {
        let token = fake_token(serde_json::json!({
            "ws": "ws-1",
            "items": [
                { "node": "n1", "root": "p1", "actions": ["list", "read"], "as": "Offsite plan.md" },
                { "node": 7 },
                { "node": "n2", "root": "p1", "actions": ["list", "read", "write"], "as": "Rate card" }
            ]
        }));
        let claims = decode_claims(&token).unwrap();
        let items = SharedItems::from_claims(&claims.items);
        assert_eq!(items.items().len(), 2);
        assert!(items.by_name("rate card").unwrap().write);
        let odd = fake_token(serde_json::json!({ "ws": "ws-1", "items": "nope" }));
        assert!(decode_claims(&odd).unwrap().items.is_empty());
    }
}
