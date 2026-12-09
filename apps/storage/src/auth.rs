//! Access tokens and move tickets (`contracts/access-token.md`), and the service token for
//! `/internal`.

use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use jsonwebtoken::errors::ErrorKind;
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use uuid::Uuid;

use crate::AppState;
use crate::error::ApiError;
use crate::model::{Agent, Author};

/// Allowed clock skew for `exp` and `nbf`.
pub const LEEWAY_SECS: u64 = 30;

/// At most one key-set fetch per this interval when a token names an unknown key, or after a
/// fetch failed.
const REFETCH_INTERVAL: Duration = Duration::from_secs(30);

/// A fetched key set is used for this long, then fetched again: a key the product API drops
/// (rotated out, or revoked) stops working within this time.
pub const KEYS_MAX_AGE: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    List,
    Read,
    Write,
}

/// What a token may do in one share root.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Actions {
    pub list: bool,
    pub read: bool,
    pub write: bool,
}

impl Actions {
    pub const ALL: Self = Self {
        list: true,
        read: true,
        write: true,
    };

    fn parse(names: &[String]) -> Self {
        let mut actions = Self::default();
        for name in names {
            match name.as_str() {
                "list" => actions.list = true,
                "read" => actions.read = true,
                "write" => actions.write = true,
                // Unknown actions come from newer API versions: ignore them.
                _ => {}
            }
        }
        actions
    }

    pub fn allows(self, action: Action) -> bool {
        match action {
            Action::List => self.list,
            Action::Read => self.read,
            Action::Write => self.write,
        }
    }

    pub fn union(self, other: Self) -> Self {
        Self {
            list: self.list || other.list,
            read: self.read || other.read,
            write: self.write || other.write,
        }
    }
}

/// Whether a share root is private (contracts/access-token.md, "Private roots"): a version-8 UUID,
/// which the product API makes only for private roots (a chat's files, a person's My files). A
/// token reaches one only by naming it; `"*"` never does. Kept in step with the SQL function
/// `storage.is_private_root` (migrations/0008_private_roots.sql).
pub fn is_private_root(root: &Uuid) -> bool {
    root.get_version_num() == 8
}

/// The most items one token may name (`contracts/access-token.md`, "Items"); more are ignored.
pub const MAX_ITEMS: usize = 100;

/// The top folder that items shared with a person are under, for them, their clients and their
/// agents (`contracts/person-shares.md`): `/Shared with you/<as>/…`.
pub const SHARED_WITH_YOU: &str = "Shared with you";

/// One item of a private root shared with the token's person (`contracts/person-shares.md`): the
/// node and everything in it, while the node is live in `root`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemGrant {
    pub node: Uuid,
    pub root: Uuid,
    pub actions: Actions,
    /// Its name for this person: paths through it are `/Shared with you/<as>/…`.
    pub name: String,
}

/// The `roots` claim: share root id → allowed actions, with `"*"` for every root but private ones;
/// and the `items` claim: single items shared with the person.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Grants {
    pub every_root: Actions,
    pub roots: HashMap<Uuid, Actions>,
    pub items: Vec<ItemGrant>,
}

/// One entry of the `items` claim, as sent. Entries that don't fit are dropped, never guessed at.
#[derive(Debug, Deserialize)]
struct ItemClaim {
    node: Uuid,
    root: Uuid,
    #[serde(default)]
    actions: Vec<String>,
    #[serde(rename = "as")]
    name: String,
}

/// Whether `name` may stand for an item in its paths: a node name (1 to 255 bytes, no `/`, no
/// control characters, not `.` or `..`).
fn valid_item_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= crate::names::MAX_NAME_BYTES
        && !name.contains('/')
        && !name.chars().any(char::is_control)
        && name != "."
        && name != ".."
}

/// The `items` claim's entries that fit, at most [`MAX_ITEMS`]. Each needs a node, a root, at
/// least `list`, and a name that fits; two entries with the same name (compared as names are)
/// keep the first.
fn parse_items(value: Option<serde_json::Value>) -> Vec<ItemGrant> {
    let Some(serde_json::Value::Array(entries)) = value else {
        return Vec::new();
    };
    let mut items: Vec<ItemGrant> = Vec::new();
    let mut names = std::collections::HashSet::new();
    for entry in entries {
        if items.len() >= MAX_ITEMS {
            break;
        }
        let Ok(claim) = serde_json::from_value::<ItemClaim>(entry) else {
            continue;
        };
        let actions = Actions::parse(&claim.actions);
        if !actions.list || !valid_item_name(&claim.name) {
            continue;
        }
        if !names.insert(crate::names::name_key(&claim.name)) {
            continue;
        }
        items.push(ItemGrant {
            node: claim.node,
            root: claim.root,
            actions,
            name: claim.name,
        });
    }
    items
}

/// Which roots a query may see.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootFilter {
    /// Every root but private ones, and the private roots listed (the ones the token names
    /// beside `"*"`: a person's own My files in their session's token).
    All(Vec<Uuid>),
    Only(Vec<Uuid>),
}

impl RootFilter {
    pub fn is_all(&self) -> bool {
        matches!(self, Self::All(_))
    }

    /// The listed roots, for binding as `uuid[]`: queries see `(all AND NOT private) OR listed`.
    pub fn ids(&self) -> Vec<Uuid> {
        match self {
            Self::All(ids) | Self::Only(ids) => ids.clone(),
        }
    }
}

impl Grants {
    pub fn from_claim(claim: &HashMap<String, Vec<String>>) -> Self {
        let mut grants = Self::default();
        for (key, names) in claim {
            let actions = Actions::parse(names);
            if key == "*" {
                grants.every_root = grants.every_root.union(actions);
            } else if let Ok(root) = key.parse::<Uuid>() {
                let entry = grants.roots.entry(root).or_default();
                *entry = entry.union(actions);
            }
        }
        grants
    }

    /// The grants with the `items` claim's entries added.
    pub fn with_items(mut self, items: Vec<ItemGrant>) -> Self {
        self.items = items;
        self
    }

    pub fn full() -> Self {
        Self {
            every_root: Actions::ALL,
            roots: HashMap::new(),
            items: Vec::new(),
        }
    }

    /// The items whose node is in `root`: the only ones that can reach a node there.
    pub fn items_in(&self, root: Uuid) -> impl Iterator<Item = &ItemGrant> {
        self.items.iter().filter(move |item| item.root == root)
    }

    pub fn can(&self, root: Uuid, action: Action) -> bool {
        (self.every_root.allows(action) && !is_private_root(&root))
            || self.roots.get(&root).is_some_and(|a| a.allows(action))
    }

    /// Whether the token may do `action` in at least one root.
    pub fn can_anywhere(&self, action: Action) -> bool {
        self.every_root.allows(action)
            || self.roots.values().any(|a| a.allows(action))
            || self.items.iter().any(|item| item.actions.allows(action))
    }

    /// The roots a query may see. [`RootFilter::All`] is every root but private ones (queries leave
    /// those out, `storage.is_private_root`), plus the private roots the token names beside `"*"`
    /// for this action: an owner's or admin's session token names their own My files that way.
    pub fn roots_with(&self, action: Action) -> RootFilter {
        let named = |private_only: bool| {
            let mut ids: Vec<Uuid> = self
                .roots
                .iter()
                .filter(|(id, a)| a.allows(action) && (!private_only || is_private_root(id)))
                .map(|(id, _)| *id)
                .collect();
            ids.sort();
            ids
        };
        if self.every_root.allows(action) {
            RootFilter::All(named(true))
        } else {
            RootFilter::Only(named(false))
        }
    }
}

/// A verified access token: who is acting, in which workspace, with which grants.
#[derive(Debug, Clone)]
pub struct Access {
    pub workspace_id: Uuid,
    pub author: Author,
    pub grants: Grants,
    /// `exp`, in seconds since the epoch.
    pub expires_at: u64,
}

impl Access {
    pub fn can(&self, root: Uuid, action: Action) -> bool {
        self.grants.can(root, action)
    }
}

/// The longest device name a token's `dev` claim may carry, in characters.
pub const DEVICE_MAX_CHARS: usize = 64;

/// Whether `name` may be recorded as a device: 1 to [`DEVICE_MAX_CHARS`] characters, none of them
/// control characters.
pub fn valid_device(name: &str) -> bool {
    let count = name.chars().count();
    (1..=DEVICE_MAX_CHARS).contains(&count) && !name.chars().any(char::is_control)
}

#[derive(Debug, Deserialize)]
struct Claims {
    sub: String,
    ws: Uuid,
    name: String,
    #[serde(default)]
    act: Option<Actor>,
    /// The agent run the token was minted for. Only the product API sets it; a value that isn't
    /// a UUID makes the token invalid.
    #[serde(default)]
    run: Option<Uuid>,
    /// The device the token was minted for, such as "Alex's Mac". Only the product API sets it,
    /// for the desktop app; a value that isn't a string of 1 to [`DEVICE_MAX_CHARS`] characters
    /// without control characters makes the token invalid.
    #[serde(default)]
    dev: Option<String>,
    #[serde(default)]
    roots: HashMap<String, Vec<String>>,
    /// Single items shared with the person (`contracts/access-token.md`, "Items"). Read loosely:
    /// an entry that doesn't fit is dropped, the token stays valid.
    #[serde(default)]
    items: Option<serde_json::Value>,
    exp: u64,
}

#[derive(Debug, Deserialize)]
struct Actor {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    name: String,
}

/// A verified move ticket: the product API allows `user_id` to move `node_id` (in `from_root`)
/// into the folder `to` (in `to_root`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MoveTicket {
    pub user_id: String,
    pub workspace_id: Uuid,
    pub node_id: Uuid,
    pub from_root: Uuid,
    pub to: Uuid,
    pub to_root: Uuid,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TicketClaims {
    sub: String,
    ws: Option<Uuid>,
    node: Option<Uuid>,
    from_root: Option<Uuid>,
    to: Option<Uuid>,
    to_root: Option<Uuid>,
}

impl TicketClaims {
    fn ticket(self) -> Result<MoveTicket, TokenError> {
        fn claim(value: Option<Uuid>, name: &str) -> Result<Uuid, TokenError> {
            value.ok_or_else(|| TokenError::Invalid(format!("missing claim {name}")))
        }
        Ok(MoveTicket {
            workspace_id: claim(self.ws, "ws")?,
            node_id: claim(self.node, "node")?,
            from_root: claim(self.from_root, "fromRoot")?,
            to: claim(self.to, "to")?,
            to_root: claim(self.to_root, "toRoot")?,
            user_id: self.sub,
        })
    }
}

/// The audience of move tickets, for access tokens with `audience`. Neither works as the other.
pub fn ticket_audience(audience: &str) -> String {
    format!("{audience}:move")
}

/// Why a token was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TokenError {
    Missing,
    Expired,
    UnknownKey,
    Invalid(String),
    /// The key set could not be fetched, so the token could not be checked.
    KeysUnavailable,
}

impl From<TokenError> for ApiError {
    fn from(err: TokenError) -> Self {
        match err {
            TokenError::Missing => ApiError::unauthorized("An access token is required"),
            TokenError::Expired => ApiError::unauthorized("The access token has expired"),
            TokenError::UnknownKey => {
                ApiError::unauthorized("The access token is signed with an unknown key")
            }
            TokenError::Invalid(why) => {
                ApiError::unauthorized(format!("Invalid access token: {why}"))
            }
            TokenError::KeysUnavailable => {
                ApiError::unavailable("The signing keys are not available; try again shortly")
            }
        }
    }
}

impl TokenError {
    /// The answer to a refused move ticket: `403 invalid_move_ticket`, or `503` when the keys to
    /// check it could not be fetched.
    pub fn into_ticket_error(self) -> ApiError {
        match self {
            TokenError::Missing => ApiError::invalid_move_ticket("The move ticket is empty"),
            TokenError::Expired => ApiError::invalid_move_ticket("The move ticket has expired"),
            TokenError::UnknownKey => {
                ApiError::invalid_move_ticket("The move ticket is signed with an unknown key")
            }
            TokenError::Invalid(why) => {
                ApiError::invalid_move_ticket(format!("Invalid move ticket: {why}"))
            }
            TokenError::KeysUnavailable => self.into(),
        }
    }
}

enum KeySource {
    /// Fetched from the product API's JWKS endpoint.
    Remote { url: String, http: reqwest::Client },
    /// A fixed set (`DEV_JWKS_JSON` and tests).
    Fixed,
}

#[derive(Default)]
struct FetchState {
    last_attempt: Option<Instant>,
    last_failed: bool,
}

/// The keys tokens are checked against.
struct KeySet {
    keys: HashMap<String, DecodingKey>,
    /// When they were fetched; `None` before the first fetch, and for a fixed set.
    fetched_at: Option<Instant>,
}

/// Checks access tokens and move tickets against the product API's public keys.
///
/// The key set is fetched on first use (the service starts without the API running) and
/// cached. Once it is older than [`KEYS_MAX_AGE`] it is fetched again in the background while
/// requests go on using it, so a slow API never holds requests up. A token naming an unknown
/// `kid` waits for one fetch (at most once every 30 seconds). While fetches fail, the keys
/// already fetched stay in use.
pub struct TokenVerifier {
    source: KeySource,
    keys: Arc<RwLock<KeySet>>,
    max_age: Duration,
    fetch: Arc<tokio::sync::Mutex<FetchState>>,
    validation: Validation,
    /// Like `validation`, with the tickets' audience.
    ticket_validation: Validation,
}

impl TokenVerifier {
    pub fn remote(
        jwks_url: impl Into<String>,
        issuer: &str,
        audience: &str,
    ) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()?;
        Ok(Self::with_source(
            KeySource::Remote {
                url: jwks_url.into(),
                http,
            },
            HashMap::new(),
            issuer,
            audience,
            LEEWAY_SECS,
        ))
    }

    /// A verifier with a fixed key set, given as JWKS JSON.
    pub fn fixed(jwks_json: &str, issuer: &str, audience: &str) -> anyhow::Result<Self> {
        Self::fixed_with_leeway(jwks_json, issuer, audience, LEEWAY_SECS)
    }

    pub fn fixed_with_leeway(
        jwks_json: &str,
        issuer: &str,
        audience: &str,
        leeway: u64,
    ) -> anyhow::Result<Self> {
        let keys = parse_jwks(jwks_json)?;
        anyhow::ensure!(!keys.is_empty(), "the key set has no Ed25519 signing keys");
        Ok(Self::with_source(
            KeySource::Fixed,
            keys,
            issuer,
            audience,
            leeway,
        ))
    }

    fn with_source(
        source: KeySource,
        keys: HashMap<String, DecodingKey>,
        issuer: &str,
        audience: &str,
        leeway: u64,
    ) -> Self {
        let validation = |audience: &str| {
            let mut validation = Validation::new(Algorithm::EdDSA);
            validation.leeway = leeway;
            validation.validate_nbf = true;
            validation.set_issuer(&[issuer]);
            validation.set_audience(&[audience]);
            validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
            validation
        };
        Self {
            source,
            keys: Arc::new(RwLock::new(KeySet {
                keys,
                fetched_at: None,
            })),
            max_age: KEYS_MAX_AGE,
            fetch: Arc::new(tokio::sync::Mutex::new(FetchState::default())),
            validation: validation(audience),
            ticket_validation: validation(&ticket_audience(audience)),
        }
    }

    /// Fetches the key set again once it is `max_age` old instead of [`KEYS_MAX_AGE`].
    pub fn with_max_key_age(mut self, max_age: Duration) -> Self {
        self.max_age = max_age;
        self
    }

    pub fn leeway(&self) -> u64 {
        self.validation.leeway
    }

    /// Checks a JWT's algorithm, key, signature and standard claims, and reads its claims.
    async fn decode<T: DeserializeOwned>(
        &self,
        token: &str,
        validation: &Validation,
    ) -> Result<T, TokenError> {
        if token.is_empty() {
            return Err(TokenError::Missing);
        }
        let header = jsonwebtoken::decode_header(token)
            .map_err(|_| TokenError::Invalid("malformed".into()))?;
        if header.alg != Algorithm::EdDSA {
            return Err(TokenError::Invalid("not signed with EdDSA".into()));
        }
        let kid = header
            .kid
            .ok_or_else(|| TokenError::Invalid("no key id".into()))?;
        let key = self.key(&kid).await?;
        let data =
            jsonwebtoken::decode::<T>(token, &key, validation).map_err(|err| match err.kind() {
                ErrorKind::ExpiredSignature => TokenError::Expired,
                ErrorKind::InvalidSignature => TokenError::Invalid("bad signature".into()),
                ErrorKind::InvalidIssuer => TokenError::Invalid("wrong issuer".into()),
                ErrorKind::InvalidAudience => TokenError::Invalid("wrong audience".into()),
                ErrorKind::ImmatureSignature => TokenError::Invalid("not valid yet".into()),
                ErrorKind::MissingRequiredClaim(claim) => {
                    TokenError::Invalid(format!("missing claim {claim}"))
                }
                ErrorKind::Json(_) => TokenError::Invalid("unexpected claims".into()),
                _ => TokenError::Invalid("rejected".into()),
            })?;
        Ok(data.claims)
    }

    pub async fn verify(&self, token: &str) -> Result<Access, TokenError> {
        let claims: Claims = self.decode(token, &self.validation).await?;
        let agent = claims
            .act
            .filter(|act| act.kind == "agent")
            .map(|act| Agent {
                id: act.id,
                name: act.name,
            });
        // A run's changes are its agent's: `run` without an agent in `act` is ignored. This claim
        // is the only place a change's run comes from (`contracts/access-token.md`).
        let run_id = claims.run.filter(|_| agent.is_some());
        // The device is recorded for a person as for an agent. A bad one is never cut down or
        // cleaned up: the token is refused.
        if claims.dev.as_deref().is_some_and(|dev| !valid_device(dev)) {
            return Err(TokenError::Invalid("invalid dev claim".into()));
        }
        Ok(Access {
            workspace_id: claims.ws,
            author: Author {
                user_id: claims.sub,
                name: claims.name,
                agent,
                run_id,
                device: claims.dev,
            },
            grants: Grants::from_claim(&claims.roots).with_items(parse_items(claims.items)),
            expires_at: claims.exp,
        })
    }

    /// Checks a move ticket's signature and claims. Whether it allows a given move is up to the
    /// caller.
    pub async fn verify_ticket(&self, ticket: &str) -> Result<MoveTicket, TokenError> {
        let claims: TicketClaims = self.decode(ticket, &self.ticket_validation).await?;
        claims.ticket()
    }

    /// The cached key named `kid`, and whether the set it comes from is fresh: fetched less than
    /// `max_age` ago, or fixed.
    fn cached(&self, kid: &str) -> (Option<DecodingKey>, bool) {
        let Ok(set) = self.keys.read() else {
            return (None, false);
        };
        let fresh = match &self.source {
            KeySource::Fixed => true,
            KeySource::Remote { .. } => {
                set.fetched_at.is_some_and(|at| at.elapsed() < self.max_age)
            }
        };
        (set.keys.get(kid).cloned(), fresh)
    }

    async fn key(&self, kid: &str) -> Result<DecodingKey, TokenError> {
        let (cached, fresh) = self.cached(kid);
        if let Some(key) = cached {
            if !fresh {
                self.refresh_in_background();
            }
            return Ok(key);
        }
        let KeySource::Remote { url, http } = &self.source else {
            return Err(TokenError::UnknownKey);
        };
        // An unknown key: one fetch at a time; requests waiting here see its result.
        let mut state = self.fetch.lock().await;
        if let (Some(key), _) = self.cached(kid) {
            return Ok(key);
        }
        if let Some(at) = state.last_attempt
            && at.elapsed() < REFETCH_INTERVAL
        {
            return Err(if state.last_failed {
                TokenError::KeysUnavailable
            } else {
                TokenError::UnknownKey
            });
        }
        state.last_attempt = Some(Instant::now());
        state.last_failed = !store_fetched(&self.keys, fetch_jwks(http, url).await, url);
        match self.cached(kid).0 {
            Some(key) => Ok(key),
            None if state.last_failed => Err(TokenError::KeysUnavailable),
            None => Err(TokenError::UnknownKey),
        }
    }

    /// Fetches the key set again without holding up the request that noticed it was old. Does
    /// nothing while a fetch runs, or for a while after one failed.
    fn refresh_in_background(&self) {
        let KeySource::Remote { url, http } = &self.source else {
            return;
        };
        let Ok(mut state) = self.fetch.clone().try_lock_owned() else {
            return;
        };
        if state.last_failed
            && state
                .last_attempt
                .is_some_and(|at| at.elapsed() < REFETCH_INTERVAL)
        {
            return;
        }
        state.last_attempt = Some(Instant::now());
        let (url, http, keys) = (url.clone(), http.clone(), self.keys.clone());
        tokio::spawn(async move {
            state.last_failed = !store_fetched(&keys, fetch_jwks(&http, &url).await, &url);
        });
    }
}

/// Puts a fetched key set in the cache. `false` if the fetch failed: the keys fetched before
/// stay in use.
fn store_fetched(
    cache: &RwLock<KeySet>,
    fetched: anyhow::Result<HashMap<String, DecodingKey>>,
    url: &str,
) -> bool {
    match fetched {
        Ok(keys) => {
            tracing::info!(keys = keys.len(), "fetched the token signing keys");
            if let Ok(mut set) = cache.write() {
                *set = KeySet {
                    keys,
                    fetched_at: Some(Instant::now()),
                };
            }
            true
        }
        Err(err) => {
            tracing::warn!(error = %err, url, "could not fetch the token signing keys");
            false
        }
    }
}

async fn fetch_jwks(
    http: &reqwest::Client,
    url: &str,
) -> anyhow::Result<HashMap<String, DecodingKey>> {
    let response = http.get(url).send().await?.error_for_status()?;
    let text = response.text().await?;
    parse_jwks(&text)
}

/// Reads the Ed25519 keys of a JWK Set. Keys of other types are skipped.
pub fn parse_jwks(json: &str) -> anyhow::Result<HashMap<String, DecodingKey>> {
    #[derive(Deserialize)]
    struct Set {
        keys: Vec<serde_json::Value>,
    }
    #[derive(Deserialize)]
    struct Okp {
        kty: String,
        crv: String,
        x: String,
        kid: String,
        #[serde(default)]
        alg: Option<String>,
        #[serde(default, rename = "use")]
        usage: Option<String>,
    }
    let set: Set = serde_json::from_str(json)?;
    let mut keys = HashMap::new();
    for value in set.keys {
        let Ok(key) = serde_json::from_value::<Okp>(value) else {
            continue;
        };
        if key.kty != "OKP"
            || key.crv != "Ed25519"
            || key.alg.as_deref().is_some_and(|alg| alg != "EdDSA")
            || key.usage.as_deref().is_some_and(|usage| usage != "sig")
        {
            continue;
        }
        // An Ed25519 public key is 32 bytes. Checked here because a shorter key would make
        // signature verification panic.
        let raw = URL_SAFE_NO_PAD
            .decode(key.x.trim_end_matches('='))
            .map_err(|_| anyhow::anyhow!("key {} has an invalid x", key.kid))?;
        anyhow::ensure!(raw.len() == 32, "key {} is not 32 bytes", key.kid);
        keys.insert(key.kid, DecodingKey::from_ed_der(&raw));
    }
    Ok(keys)
}

fn bearer(parts: &Parts) -> Option<&str> {
    let value = parts.headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme.eq_ignore_ascii_case("bearer").then(|| token.trim())
}

impl FromRequestParts<AppState> for Access {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = bearer(parts).ok_or(TokenError::Missing)?;
        Ok(state.tokens.verify(token).await?)
    }
}

/// The caller presented the service token (`/internal/v1/*`).
#[derive(Debug, Clone, Copy)]
pub struct Service;

impl FromRequestParts<AppState> for Service {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token =
            bearer(parts).ok_or_else(|| ApiError::unauthorized("The service token is required"))?;
        // Comparing BLAKE3 hashes is constant-time and hides the token's length.
        if blake3::hash(token.as_bytes()) == blake3::hash(state.service_token.as_bytes()) {
            Ok(Service)
        } else {
            Err(ApiError::unauthorized("Invalid service token"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grants() {
        let root = Uuid::new_v4();
        let other = Uuid::new_v4();
        let claim: HashMap<String, Vec<String>> = [
            (root.to_string(), vec!["list".into(), "read".into()]),
            ("not-a-uuid".into(), vec!["write".into()]),
            (other.to_string(), vec!["list".into(), "fly".into()]),
        ]
        .into();
        let grants = Grants::from_claim(&claim);
        assert!(grants.can(root, Action::List));
        assert!(grants.can(root, Action::Read));
        assert!(!grants.can(root, Action::Write));
        assert!(grants.can(other, Action::List));
        assert!(!grants.can(other, Action::Read));
        assert!(!grants.can(Uuid::new_v4(), Action::List));
        assert!(!grants.can_anywhere(Action::Write));
        assert_eq!(
            grants.roots_with(Action::Read),
            RootFilter::Only(vec![root])
        );

        let all = Grants::from_claim(&[("*".to_string(), vec!["list".to_string()])].into());
        assert!(all.can(Uuid::new_v4(), Action::List));
        assert!(!all.can(Uuid::new_v4(), Action::Read));
        assert_eq!(all.roots_with(Action::List), RootFilter::All(vec![]));

        // A private root named beside "*" (a person's own My files) is listed with it; a team
        // folder named beside "*" adds nothing.
        let mine = uuid::Builder::from_custom_bytes(*Uuid::new_v4().as_bytes()).into_uuid();
        let team = Uuid::new_v4();
        let both = Grants::from_claim(
            &[
                (
                    "*".to_string(),
                    vec!["list".to_string(), "read".to_string()],
                ),
                (mine.to_string(), vec!["list".to_string()]),
                (team.to_string(), vec!["list".to_string()]),
            ]
            .into(),
        );
        assert!(both.can(mine, Action::List));
        assert!(!both.can(mine, Action::Read));
        assert_eq!(both.roots_with(Action::List), RootFilter::All(vec![mine]));
        assert_eq!(both.roots_with(Action::Read), RootFilter::All(vec![]));
    }

    #[test]
    fn items_claim() {
        let (node, root, other) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        let items = parse_items(Some(serde_json::json!([
            { "node": node, "root": root, "actions": ["list", "read", "fly"], "as": "Pitch" },
            // The same name again (as names compare): dropped.
            { "node": other, "root": root, "actions": ["list"], "as": "PITCH" },
            // No `list`, a slash, control characters, a dot, no name, not a UUID: dropped.
            { "node": other, "root": root, "actions": ["read"], "as": "a" },
            { "node": other, "root": root, "actions": ["list"], "as": "a/b" },
            { "node": other, "root": root, "actions": ["list"], "as": "a\u{0007}" },
            { "node": other, "root": root, "actions": ["list"], "as": ".." },
            { "node": other, "root": root, "actions": ["list"] },
            { "node": "nope", "root": root, "actions": ["list"], "as": "b" },
            { "node": other, "root": other, "actions": ["list", "write"], "as": "Rate card.md" },
        ])));
        assert_eq!(
            items,
            vec![
                ItemGrant {
                    node,
                    root,
                    actions: Actions {
                        list: true,
                        read: true,
                        write: false
                    },
                    name: "Pitch".into(),
                },
                ItemGrant {
                    node: other,
                    root: other,
                    actions: Actions {
                        list: true,
                        read: false,
                        write: true
                    },
                    name: "Rate card.md".into(),
                },
            ]
        );
        // Not an array: none. At most MAX_ITEMS.
        assert!(parse_items(Some(serde_json::json!({ "node": node }))).is_empty());
        assert!(parse_items(None).is_empty());
        let many: Vec<serde_json::Value> = (0..MAX_ITEMS + 5)
            .map(|i| serde_json::json!({ "node": Uuid::new_v4(), "root": root, "actions": ["list"], "as": format!("item {i}") }))
            .collect();
        assert_eq!(
            parse_items(Some(serde_json::Value::Array(many))).len(),
            MAX_ITEMS
        );

        // Items never reach a root, but writing through one is writing somewhere.
        let grants = Grants::default().with_items(items);
        assert!(!grants.can(root, Action::List));
        assert_eq!(grants.roots_with(Action::List), RootFilter::Only(vec![]));
        assert!(grants.can_anywhere(Action::Write));
        assert_eq!(grants.items_in(root).count(), 1);
        assert_eq!(grants.items_in(Uuid::new_v4()).count(), 0);
    }

    #[tokio::test]
    async fn run_claim() {
        use crate::dev::{DevSigner, TokenSpec};

        let signer = DevSigner::generate().unwrap();
        let verifier =
            TokenVerifier::fixed(&signer.jwks_json(), "otterflo-api", "otterflo-storage").unwrap();
        let mut spec = TokenSpec::new(Uuid::new_v4());
        spec.agent = Some(Agent {
            id: "opencode".into(),
            name: "OpenCode".into(),
        });
        let run = Uuid::new_v4();

        // A run's token: its changes carry the run.
        spec.run_id = Some(run);
        let access = verifier.verify(&signer.mint(&spec).unwrap()).await.unwrap();
        assert_eq!(access.author.run_id, Some(run));
        assert_eq!(access.author.agent.unwrap().id, "opencode");

        // A token from before the claim, or an agent outside a run: still valid, no run.
        spec.run_id = None;
        let access = verifier.verify(&signer.mint(&spec).unwrap()).await.unwrap();
        assert_eq!(access.author.run_id, None);
        assert!(access.grants.can(Uuid::new_v4(), Action::Write));

        // A run without an agent in `act` is ignored: a run's changes are its agent's.
        let mut person = TokenSpec::new(spec.workspace_id);
        person.run_id = Some(run);
        let access = verifier
            .verify(&signer.mint(&person).unwrap())
            .await
            .unwrap();
        assert_eq!((access.author.agent, access.author.run_id), (None, None));

        // A run that isn't a UUID: the token is refused, never recorded as some other run.
        let mut claims = spec.claims();
        claims["run"] = serde_json::json!("run-1");
        assert_eq!(
            verifier
                .verify(&signer.sign(&claims).unwrap())
                .await
                .unwrap_err(),
            TokenError::Invalid("unexpected claims".into())
        );
    }

    #[tokio::test]
    async fn dev_claim() {
        use crate::dev::{DevSigner, TokenSpec};

        let signer = DevSigner::generate().unwrap();
        let verifier =
            TokenVerifier::fixed(&signer.jwks_json(), "otterflo-api", "otterflo-storage").unwrap();
        let mut spec = TokenSpec::new(Uuid::new_v4());
        spec.agent = Some(Agent {
            id: "claude-code".into(),
            name: "Claude Code".into(),
        });

        // An agent on a device: both are recorded.
        spec.device = Some("Alex's Mac".into());
        let access = verifier.verify(&signer.mint(&spec).unwrap()).await.unwrap();
        assert_eq!(access.author.device.as_deref(), Some("Alex's Mac"));
        assert_eq!(access.author.agent.unwrap().id, "claude-code");

        // A person on a device, with no agent: the device is still recorded.
        let mut person = TokenSpec::new(spec.workspace_id);
        person.device = Some("Alex’s MacBook Pro (2)".into());
        let access = verifier
            .verify(&signer.mint(&person).unwrap())
            .await
            .unwrap();
        assert_eq!(
            (access.author.agent, access.author.device.as_deref()),
            (None, Some("Alex’s MacBook Pro (2)"))
        );

        // 64 characters is the most, counted as characters, not bytes.
        person.device = Some("é".repeat(64));
        let access = verifier
            .verify(&signer.mint(&person).unwrap())
            .await
            .unwrap();
        assert_eq!(access.author.device.unwrap().chars().count(), 64);

        // No claim: still valid, no device.
        person.device = None;
        let access = verifier
            .verify(&signer.mint(&person).unwrap())
            .await
            .unwrap();
        assert_eq!(access.author.device, None);

        // Too long, empty, with a control character, or not a string: the token is refused.
        for dev in [
            serde_json::json!("x".repeat(65)),
            serde_json::json!(""),
            serde_json::json!("Alex's\nMac"),
            serde_json::json!("Mac\u{7}"),
            serde_json::json!(42),
            serde_json::json!({ "name": "Alex's Mac" }),
        ] {
            let mut claims = spec.claims();
            claims["dev"] = dev.clone();
            let err = verifier
                .verify(&signer.sign(&claims).unwrap())
                .await
                .unwrap_err();
            assert!(matches!(err, TokenError::Invalid(_)), "{dev}: {err:?}");
            assert_eq!(
                ApiError::from(err).status,
                axum::http::StatusCode::UNAUTHORIZED,
                "{dev}"
            );
        }
    }

    #[test]
    fn jwks_parsing() {
        let x = URL_SAFE_NO_PAD.encode([7u8; 32]);
        let json = serde_json::json!({ "keys": [
            { "kty": "OKP", "crv": "Ed25519", "x": x, "kid": "k1", "alg": "EdDSA", "use": "sig" },
            { "kty": "RSA", "n": "abc", "e": "AQAB", "kid": "rsa" },
            { "kty": "OKP", "crv": "X25519", "x": x, "kid": "dh" },
        ]});
        let keys = parse_jwks(&json.to_string()).unwrap();
        assert_eq!(keys.len(), 1);
        assert!(keys.contains_key("k1"));

        let short = serde_json::json!({ "keys": [
            { "kty": "OKP", "crv": "Ed25519", "x": URL_SAFE_NO_PAD.encode([7u8; 31]), "kid": "k" },
        ]});
        assert!(parse_jwks(&short.to_string()).is_err());
    }
}
