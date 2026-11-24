//! Source requests from the API and the runner's replies, as contracts/data-sources.md has them
//! under "API to runner". Both travel through Redis sealed with AES-256-GCM, under a key derived
//! from AGENTS_SERVICE_TOKEN: Redis is shared and keeps an append-only file, and a request holds
//! the source's password while a reply holds rows.

use super::mask::Mask;
use aws_lc_rs::aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey};
use aws_lc_rs::hkdf::{HKDF_SHA256, Salt};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fmt;

/// API → runners: `id` and `sealed`, read with the runners' consumer group.
pub const REQUESTS_STREAM: &str = "otterflo:source-requests";
/// How long a reply waits in Redis for the API.
pub const REPLY_TTL_SECONDS: u64 = 60;

/// runner → API: the list the API waits on for request `id`.
pub fn reply_key(id: &str) -> String {
    format!("otterflo:source-replies:{id}")
}

const SALT: &[u8] = b"otterflo-sources";
const INFO: &[u8] = b"otterflo/source-requests/v1";
const VERSION: &str = "v1";

/// Seals and opens requests and replies. No Debug: it holds the key.
pub struct Sealer {
    key: LessSafeKey,
}

impl Sealer {
    pub fn new(service_token: &str) -> Sealer {
        let prk = Salt::new(HKDF_SHA256, SALT).extract(service_token.as_bytes());
        let okm = prk
            .expand(&[INFO], &AES_256_GCM)
            .expect("32 bytes are a valid HKDF output");
        let key = UnboundKey::from(okm);
        Sealer {
            key: LessSafeKey::new(key),
        }
    }

    /// `v1.<nonce>.<ciphertext and tag>`, base64url without padding.
    pub fn seal(&self, aad: &str, plaintext: &[u8]) -> String {
        let mut nonce = [0u8; NONCE_LEN];
        aws_lc_rs::rand::fill(&mut nonce).expect("the system's random source works");
        let mut sealed = plaintext.to_vec();
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(aad.as_bytes()),
                &mut sealed,
            )
            .expect("AES-GCM seals any message this size");
        format!(
            "{VERSION}.{}.{}",
            URL_SAFE_NO_PAD.encode(nonce),
            URL_SAFE_NO_PAD.encode(sealed)
        )
    }

    /// None when it was sealed with another key, for another id, or was altered.
    pub fn open(&self, aad: &str, sealed: &str) -> Option<Vec<u8>> {
        let mut parts = sealed.split('.');
        let (Some(VERSION), Some(nonce), Some(body), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return None;
        };
        let nonce: [u8; NONCE_LEN] = URL_SAFE_NO_PAD.decode(nonce).ok()?.try_into().ok()?;
        let mut body = URL_SAFE_NO_PAD.decode(body).ok()?;
        let opened = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(aad.as_bytes()),
                &mut body,
            )
            .ok()?;
        Some(opened.to_vec())
    }
}

pub fn request_aad(id: &str) -> String {
    format!("request:{id}")
}

pub fn reply_aad(id: &str) -> String {
    format!("reply:{id}")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Op {
    Test,
    Introspect,
    Query,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SslMode {
    Disable,
    #[default]
    Prefer,
    Require,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Enforcement {
    /// The column check alone (b).
    #[default]
    Checker,
    /// Database roles and masked views (a), under the column check.
    Database,
}

/// How to reach the database. It holds the password: never log it.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    pub database: String,
    pub user: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub ssl_mode: SslMode,
}

fn default_port() -> u16 {
    5432
}

impl fmt::Debug for Connection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Connection")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("database", &self.database)
            .field("user", &self.user)
            .field("password", &self.password.as_ref().map(|_| "[hidden]"))
            .field("ssl_mode", &self.ssl_mode)
            .finish()
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSpec {
    pub id: String,
    #[serde(default)]
    pub workspace_id: String,
    pub kind: String,
    pub connection: Connection,
    #[serde(default = "default_schemas")]
    pub schemas: Vec<String>,
    #[serde(default)]
    pub enforcement: Enforcement,
}

fn default_schemas() -> Vec<String> {
    vec!["public".into()]
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Visible,
    Masked,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ColumnRule {
    pub access: Access,
    #[serde(default)]
    pub mask: Option<Mask>,
}

/// The asker's levels for one table. A column it leaves out is hidden.
#[derive(Clone, Debug, Deserialize)]
pub struct TableRules {
    pub schema: String,
    pub table: String,
    #[serde(default)]
    pub columns: BTreeMap<String, ColumnRule>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudienceSpec {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    /// The audience's database role (and schema of masked views), under database roles.
    #[serde(default)]
    pub db_role: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuerySpec {
    pub sql: String,
    #[serde(default = "default_max_rows")]
    pub max_rows: usize,
    pub audience: AudienceSpec,
    #[serde(default)]
    pub tables: Vec<TableRules>,
}

fn default_max_rows() -> usize {
    100
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub id: String,
    pub op: Op,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub source: SourceSpec,
    /// The audience roles a test checks, under database roles.
    #[serde(default)]
    pub roles: Vec<String>,
    #[serde(default)]
    pub query: Option<QuerySpec>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// The column check refused the query.
    Rejected,
    /// Postgres refused it.
    QueryFailed,
    /// The database can't be reached, or refused the source's credentials.
    Unreachable,
    Timeout,
    Internal,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ReplyError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sqlstate: Option<String>,
}

impl ReplyError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> ReplyError {
        ReplyError {
            code,
            message: message.into(),
            sqlstate: None,
        }
    }
}

/// `{ ok: true, result }` or `{ ok: false, error }`.
pub fn reply_json(outcome: &Result<Value, ReplyError>) -> Value {
    match outcome {
        Ok(result) => serde_json::json!({ "ok": true, "result": result }),
        Err(error) => serde_json::json!({ "ok": false, "error": error }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_what_it_sealed_for_that_id() {
        let sealer = Sealer::new("local-only-agents-service-token");
        let sealed = sealer.seal(&request_aad("r1"), b"{\"secret\":1}");
        assert!(sealed.starts_with("v1."));
        assert_eq!(
            sealer.open(&request_aad("r1"), &sealed).as_deref(),
            Some(&b"{\"secret\":1}"[..])
        );
        // Another id, the other direction, another key, or a changed byte: nothing.
        assert!(sealer.open(&request_aad("r2"), &sealed).is_none());
        assert!(sealer.open(&reply_aad("r1"), &sealed).is_none());
        assert!(
            Sealer::new("another-service-token-entirely")
                .open(&request_aad("r1"), &sealed)
                .is_none()
        );
        let mut altered = sealed.clone();
        altered.pop();
        altered.push(if sealed.ends_with('A') { 'B' } else { 'A' });
        assert!(sealer.open(&request_aad("r1"), &altered).is_none());
        assert!(sealer.open(&request_aad("r1"), "v2.x.y").is_none());
    }

    /// The API seals with Node's crypto (apps/api/src/sources/lib/envelope.ts); this is one of its
    /// envelopes, for the token "e2e-agents-service-token" and id "fixed-id".
    #[test]
    fn opens_what_the_api_sealed() {
        let sealer = Sealer::new("e2e-agents-service-token");
        let from_api = include_str!("testdata/api-envelope.txt").trim();
        assert_eq!(
            sealer.open(&request_aad("fixed-id"), from_api).as_deref(),
            Some(&b"{\"hello\":\"runner\"}"[..])
        );
    }

    /// Writes the envelope the API's test opens (apps/api/src/sources/lib/__tests__/envelope.spec.ts):
    /// `cargo test -p otterflo-runner -- --ignored writes_an_envelope_for_the_api`.
    #[test]
    #[ignore]
    fn writes_an_envelope_for_the_api() {
        let sealer = Sealer::new("e2e-agents-service-token");
        let sealed = sealer.seal(
            &reply_aad("fixed-id"),
            b"{\"ok\":true,\"result\":{\"hello\":\"api\"}}",
        );
        std::fs::write(
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../api/src/sources/lib/__tests__/runner-envelope.txt"
            ),
            format!("{sealed}\n"),
        )
        .unwrap();
    }

    #[test]
    fn reads_a_request_and_keeps_the_password_out_of_debug() {
        let request: Request = serde_json::from_value(serde_json::json!({
            "id": "r1",
            "op": "query",
            "expiresAt": "2026-11-23T10:00:00Z",
            "source": {
                "id": "s1",
                "kind": "postgres",
                "connection": { "host": "demo-db", "database": "larkspur", "user": "otterflo_reader", "password": "local-only", "sslMode": "disable" },
                "enforcement": "database"
            },
            "query": {
                "sql": "SELECT 1",
                "audience": { "id": "a1", "name": "Support", "dbRole": "otterflo_support" },
                "tables": [{ "schema": "public", "table": "contacts", "columns": { "email": { "access": "masked", "mask": "email" }, "id": { "access": "visible" } } }]
            }
        }))
        .unwrap();
        assert_eq!(request.op, Op::Query);
        assert_eq!(request.source.connection.port, 5432);
        assert_eq!(request.source.schemas, vec!["public".to_string()]);
        assert_eq!(request.source.enforcement, Enforcement::Database);
        let query = request.query.as_ref().unwrap();
        assert_eq!(query.max_rows, 100);
        assert_eq!(query.tables[0].columns["email"].mask, Some(Mask::Email));
        let shown = format!("{:?}", request.source.connection);
        assert!(
            !shown.contains("local-only") && shown.contains("[hidden]"),
            "{shown}"
        );
    }
}
