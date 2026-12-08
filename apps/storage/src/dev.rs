//! DEVELOPMENT ONLY: mint access tokens without the product API.
//!
//! In production the product API signs access tokens and the storage service fetches its public
//! keys from `JWKS_URL`. For working on the storage service alone:
//!
//! 1. `cargo run -p otterflo-storage -- dev-keygen` prints a fresh key pair as two env lines,
//!    `DEV_SIGNING_KEY` (private) and `DEV_JWKS_JSON` (public). Put them in the repository's root
//!    `.env` (`ENV_FILE`).
//! 2. Restart the service. With `DEV_JWKS_JSON` set it trusts that key set instead of fetching
//!    `JWKS_URL`.
//! 3. `cargo run -p otterflo-storage -- dev-token --ws <workspace id>` prints a token.
//!
//! The service honors `DEV_JWKS_JSON`, and the `dev-*` commands run, only in debug builds.
//! Release builds refuse to start with `DEV_JWKS_JSON` set.

use std::collections::BTreeMap;

use anyhow::{Context, bail};
use aws_lc_rs::encoding::{AsDer, Pkcs8V1Der};
use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde::Serialize;
use uuid::Uuid;

use crate::model::Agent;

/// An Ed25519 key that signs development tokens.
pub struct DevSigner {
    seed: [u8; 32],
    public_key: [u8; 32],
    encoding_key: EncodingKey,
    kid: String,
}

impl DevSigner {
    /// A new random key.
    pub fn generate() -> anyhow::Result<Self> {
        let mut seed = [0u8; 32];
        aws_lc_rs::rand::fill(&mut seed).map_err(|_| anyhow::anyhow!("no secure random source"))?;
        Self::from_seed(seed)
    }

    /// The key from `DEV_SIGNING_KEY` (base64url of the 32-byte seed).
    pub fn from_env_value(value: &str) -> anyhow::Result<Self> {
        let raw = URL_SAFE_NO_PAD
            .decode(value.trim().trim_end_matches('='))
            .context("DEV_SIGNING_KEY is not base64url")?;
        let seed: [u8; 32] = raw
            .try_into()
            .map_err(|_| anyhow::anyhow!("DEV_SIGNING_KEY must be 32 bytes"))?;
        Self::from_seed(seed)
    }

    pub fn from_seed(seed: [u8; 32]) -> anyhow::Result<Self> {
        let pair = Ed25519KeyPair::from_seed_unchecked(&seed)
            .map_err(|err| anyhow::anyhow!("invalid Ed25519 seed: {err}"))?;
        let public_key: [u8; 32] = pair
            .public_key()
            .as_ref()
            .try_into()
            .context("unexpected public key length")?;
        let der: Pkcs8V1Der<'static> = pair
            .as_der()
            .map_err(|_| anyhow::anyhow!("could not encode the key"))?;
        let kid = format!("dev-{}", &blake3::hash(&public_key).to_hex()[..16]);
        Ok(Self {
            seed,
            public_key,
            encoding_key: EncodingKey::from_ed_der(der.as_ref()),
            kid,
        })
    }

    pub fn kid(&self) -> &str {
        &self.kid
    }

    /// The value for `DEV_SIGNING_KEY`.
    pub fn env_value(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.seed)
    }

    /// The public key as a JWK Set, the value for `DEV_JWKS_JSON`.
    pub fn jwks_json(&self) -> String {
        serde_json::json!({
            "keys": [{
                "kty": "OKP",
                "crv": "Ed25519",
                "x": URL_SAFE_NO_PAD.encode(self.public_key),
                "kid": self.kid,
                "alg": "EdDSA",
                "use": "sig",
            }]
        })
        .to_string()
    }

    /// The `.env` lines for this key. The JSON is single-quoted: dotenv syntax would strip the
    /// double quotes out of an unquoted value.
    pub fn env_lines(&self) -> String {
        format!(
            "# Development only: never use these outside your machine.\n\
             DEV_SIGNING_KEY={}\n\
             DEV_JWKS_JSON='{}'\n",
            self.env_value(),
            self.jwks_json()
        )
    }

    /// Signs `claims` the way the product API does.
    pub fn sign(&self, claims: &impl Serialize) -> anyhow::Result<String> {
        let mut header = Header::new(Algorithm::EdDSA);
        header.typ = Some("JWT".into());
        header.kid = Some(self.kid.clone());
        Ok(jsonwebtoken::encode(&header, claims, &self.encoding_key)?)
    }

    /// Mints an access token in the format of `contracts/access-token.md`.
    pub fn mint(&self, spec: &TokenSpec) -> anyhow::Result<String> {
        self.sign(&spec.claims())
    }
}

/// The claims of a development token.
#[derive(Debug, Clone)]
pub struct TokenSpec {
    pub issuer: String,
    pub audience: String,
    pub workspace_id: Uuid,
    pub user_id: String,
    pub name: String,
    pub agent: Option<Agent>,
    /// The agent run the token is for (the `run` claim); kept only with `agent`.
    pub run_id: Option<Uuid>,
    /// The device the token is for (the `dev` claim), such as "Alex's Mac".
    pub device: Option<String>,
    /// Share root id (or `"*"`) → actions.
    pub roots: BTreeMap<String, Vec<String>>,
    /// The `items` claim, as sent: items of private roots shared with the person.
    pub items: Option<serde_json::Value>,
    pub ttl_secs: u64,
    /// Seconds since the epoch; `None` for now.
    pub issued_at: Option<u64>,
}

impl TokenSpec {
    pub fn new(workspace_id: Uuid) -> Self {
        Self {
            issuer: "otterflo-api".into(),
            audience: "otterflo-storage".into(),
            workspace_id,
            user_id: "u_dev".into(),
            name: "Dev User".into(),
            agent: None,
            run_id: None,
            device: None,
            roots: [("*".to_string(), all_actions())].into(),
            items: None,
            ttl_secs: 600,
            issued_at: None,
        }
    }

    pub fn claims(&self) -> serde_json::Value {
        let iat = self
            .issued_at
            .unwrap_or_else(jsonwebtoken::get_current_timestamp);
        let mut claims = serde_json::json!({
            "iss": self.issuer,
            "aud": self.audience,
            "sub": self.user_id,
            "ws": self.workspace_id,
            "name": self.name,
            "roots": self.roots,
            "iat": iat,
            "exp": iat + self.ttl_secs,
            "jti": Uuid::new_v4(),
        });
        if let Some(agent) = &self.agent {
            claims["act"] =
                serde_json::json!({ "type": "agent", "id": agent.id, "name": agent.name });
        }
        if let Some(run_id) = self.run_id {
            claims["run"] = serde_json::json!(run_id);
        }
        if let Some(device) = &self.device {
            claims["dev"] = serde_json::json!(device);
        }
        if let Some(items) = &self.items {
            claims["items"] = items.clone();
        }
        claims
    }
}

/// The development settings file debug builds read first: the repository's root `.env`
/// (docs/development.md, "Environment variables").
pub const ENV_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../.env");

/// The old per-app file, read after the root one as a fallback. Remove once nobody keeps
/// apps/storage/.env (settings moved to the root .env on 2026-11-30).
pub const OLD_ENV_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/.env");

/// Debug builds: the root `.env`, then the old per-app one. A value already in the environment
/// wins, and the root file wins over the old one. The root file is skipped with
/// `OTTERFLO_ROOT_ENV=off`, which the dev stack's containers set: they get their settings by name,
/// never the whole root file.
pub fn load_env_files() {
    if !cfg!(debug_assertions) {
        return;
    }
    if !std::env::var("OTTERFLO_ROOT_ENV").is_ok_and(|v| v.trim().eq_ignore_ascii_case("off")) {
        let _ = dotenvy::from_path(ENV_FILE);
    }
    let _ = dotenvy::from_path(OLD_ENV_FILE);
}

pub fn all_actions() -> Vec<String> {
    vec!["list".into(), "read".into(), "write".into()]
}

const USAGE: &str = "\
otterflo-storage [serve]
      Run the storage service (the default). It checks its object storage first.

  check
      Check the object storage settings (STORAGE_BACKEND and the rest): with encryption on, open
      every key version's key check object; then write, read, read a range of, and delete a
      probe object. docs/self-hosting/storage.md lists the settings.

  migrate --to <file or KEY=VALUE> [--to …] [options]
      Copy every chunk from the current object storage to the one --to describes. Each --to is
      a file of storage settings (the .env format; keep secrets there) or one KEY=VALUE; the
      target reads nothing else from the environment. Safe to stop and run again: chunks the
      target already has are skipped.
        --dry-run           count what would be copied, copy nothing
        --workspace <id>    only this workspace's chunks; repeatable (default: every workspace)
        --jobs <n>          chunks copied at once, default 16
        --sample <n>        chunks read back from the target and checked by hash, default 100
      Either side may be encrypted (STORAGE_ENCRYPTION, its own STORAGE_ENCRYPTION_KEY_FILE): an
      encrypted source is listed from the storage schema (DATABASE_URL) and decrypted, an
      encrypted target encrypts. Hashes are checked on the plaintext.

  key create
      Make STORAGE_ENCRYPTION_KEY_FILE (default /var/lib/otterflo/storage-key) with version 1,
      readable only by this user. Refuses to replace a file.

  key export
      Print the key file, to back it up outside the server. Without it, nobody can read the
      files in encrypted storage.

  key rotate
      Add the next key version: new chunks use it (the service reads the file again within
      10 seconds). Then run rekey and key drop for the old version.

  key drop <version>
      Remove an old version from the key file, after reading every chunk's header to check
      none uses it. Needs the service's settings, DATABASE_URL included.

  rekey --from <version> [--jobs <n>] [--dry-run]
      Rewrite every chunk sealed with <version> with the current version. Lists the chunks from
      the storage schema (DATABASE_URL). Safe to stop and run again.

DEVELOPMENT ONLY (debug builds):

  dev-keygen
      Print a new DEV_SIGNING_KEY and the matching DEV_JWKS_JSON, for the repository's root .env.

  dev-jwks
      Print DEV_JWKS_JSON for the current DEV_SIGNING_KEY.

  dev-token --ws <workspace id> [options]
      Print an access token signed with DEV_SIGNING_KEY.
        --sub <user id>                 default u_dev
        --name <display name>           default \"Dev User\"
        --root <root id or *>[=actions] repeatable; actions are list,read,write (default all).
                                        Without --root the token gets every root (*)
        --agent <id>[=<name>]           act as an agent for the user
        --run <run id>                  the agent run the token is for (needs --agent)
        --device <name>                 the device the token is for, at most 64 characters
        --ttl <seconds>                 default 600
";

fn require_debug_build(command: &str) -> anyhow::Result<()> {
    if !cfg!(debug_assertions) {
        bail!("{command} is for development and only exists in debug builds");
    }
    Ok(())
}

fn signer_from_env() -> anyhow::Result<DevSigner> {
    let value = std::env::var("DEV_SIGNING_KEY").with_context(|| {
        format!(
            "DEV_SIGNING_KEY is not set. Run `cargo run -p otterflo-storage -- dev-keygen` and put \
             its output in {}",
            ENV_FILE
        )
    })?;
    DevSigner::from_env_value(&value)
}

/// Runs a `dev-*` command. Returns `Ok(false)` if `args` is not one.
pub fn run_command(args: &[String]) -> anyhow::Result<bool> {
    let Some(command) = args.first() else {
        return Ok(false);
    };
    match command.as_str() {
        "dev-keygen" => {
            require_debug_build(command)?;
            print!("{}", DevSigner::generate()?.env_lines());
        }
        "dev-jwks" => {
            require_debug_build(command)?;
            println!("{}", signer_from_env()?.jwks_json());
        }
        "dev-token" => {
            require_debug_build(command)?;
            let spec = parse_token_args(&args[1..])?;
            println!("{}", signer_from_env()?.mint(&spec)?);
        }
        "help" | "--help" | "-h" => print!("{USAGE}"),
        _ => return Ok(false),
    }
    Ok(true)
}

fn parse_token_args(args: &[String]) -> anyhow::Result<TokenSpec> {
    let mut ws = None;
    let mut spec = TokenSpec::new(Uuid::nil());
    if let Ok(issuer) = std::env::var("TOKEN_ISSUER") {
        spec.issuer = issuer;
    }
    if let Ok(audience) = std::env::var("TOKEN_AUDIENCE") {
        spec.audience = audience;
    }
    let mut roots = BTreeMap::new();
    let mut iter = args.iter();
    while let Some(flag) = iter.next() {
        let mut value = || {
            iter.next()
                .cloned()
                .with_context(|| format!("{flag} needs a value\n\n{USAGE}"))
        };
        match flag.as_str() {
            "--ws" => ws = Some(value()?.parse::<Uuid>().context("--ws must be a uuid")?),
            "--sub" => spec.user_id = value()?,
            "--name" => spec.name = value()?,
            "--ttl" => spec.ttl_secs = value()?.parse().context("--ttl must be seconds")?,
            "--run" => {
                spec.run_id = Some(value()?.parse::<Uuid>().context("--run must be a uuid")?)
            }
            "--device" => {
                let device = value()?;
                if !crate::auth::valid_device(&device) {
                    bail!("--device must be 1 to 64 characters, without control characters");
                }
                spec.device = Some(device);
            }
            "--agent" => {
                let value = value()?;
                let (id, name) = value
                    .split_once('=')
                    .unwrap_or((value.as_str(), value.as_str()));
                spec.agent = Some(Agent {
                    id: id.into(),
                    name: name.into(),
                });
            }
            "--root" => {
                let value = value()?;
                let (root, actions) = match value.split_once('=') {
                    Some((root, actions)) => (
                        root.to_string(),
                        actions.split(',').map(str::to_string).collect(),
                    ),
                    None => (value.clone(), all_actions()),
                };
                if root != "*" {
                    root.parse::<Uuid>().context("--root must be a uuid or *")?;
                }
                roots.insert(root, actions);
            }
            other => bail!("unknown option {other}\n\n{USAGE}"),
        }
    }
    spec.workspace_id = ws.with_context(|| format!("--ws is required\n\n{USAGE}"))?;
    if !roots.is_empty() {
        spec.roots = roots;
    }
    Ok(spec)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::TokenVerifier;

    #[tokio::test]
    async fn minted_tokens_verify() {
        let signer = DevSigner::generate().unwrap();
        let again = DevSigner::from_env_value(&signer.env_value()).unwrap();
        assert_eq!(again.kid(), signer.kid());

        let ws = Uuid::new_v4();
        let mut spec = TokenSpec::new(ws);
        spec.agent = Some(Agent {
            id: "claude-code".into(),
            name: "Claude Code".into(),
        });
        let token = signer.mint(&spec).unwrap();
        let verifier =
            TokenVerifier::fixed(&signer.jwks_json(), "otterflo-api", "otterflo-storage").unwrap();
        let access = verifier.verify(&token).await.unwrap();
        assert_eq!(access.workspace_id, ws);
        assert_eq!(access.author.user_id, "u_dev");
        assert_eq!(access.author.agent.unwrap().id, "claude-code");
        assert!(
            access
                .grants
                .can(Uuid::new_v4(), crate::auth::Action::Write)
        );

        // Wrong audience, other key, expired.
        let wrong =
            TokenVerifier::fixed(&signer.jwks_json(), "otterflo-api", "someone-else").unwrap();
        assert!(wrong.verify(&token).await.is_err());
        let other = DevSigner::generate().unwrap();
        let stranger =
            TokenVerifier::fixed(&other.jwks_json(), "otterflo-api", "otterflo-storage").unwrap();
        assert_eq!(
            stranger.verify(&token).await.unwrap_err(),
            crate::auth::TokenError::UnknownKey
        );
        spec.issued_at = Some(jsonwebtoken::get_current_timestamp() - 3600);
        let old = signer.mint(&spec).unwrap();
        assert_eq!(
            verifier.verify(&old).await.unwrap_err(),
            crate::auth::TokenError::Expired
        );
    }

    #[test]
    fn env_lines_survive_dotenv_parsing() {
        let signer = DevSigner::generate().unwrap();
        let lines = signer.env_lines();
        let vars: std::collections::HashMap<String, String> =
            dotenvy::from_read_iter(lines.as_bytes())
                .map(|item| item.unwrap())
                .collect();
        assert_eq!(vars["DEV_JWKS_JSON"], signer.jwks_json());
        assert_eq!(
            DevSigner::from_env_value(&vars["DEV_SIGNING_KEY"])
                .unwrap()
                .kid(),
            signer.kid()
        );
        crate::auth::parse_jwks(&vars["DEV_JWKS_JSON"]).unwrap();
    }

    #[test]
    fn token_args() {
        let ws = Uuid::new_v4();
        let root = Uuid::new_v4();
        let args: Vec<String> = [
            "--ws",
            &ws.to_string(),
            "--root",
            &format!("{root}=list,read"),
            "--agent",
            "codex=Codex",
            "--run",
            &root.to_string(),
            "--device",
            "Alex's Mac",
            "--ttl",
            "60",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let spec = parse_token_args(&args).unwrap();
        assert_eq!(spec.workspace_id, ws);
        assert_eq!(spec.roots[&root.to_string()], ["list", "read"]);
        assert_eq!(spec.agent.as_ref().unwrap().name, "Codex");
        assert_eq!(spec.run_id, Some(root));
        assert_eq!(spec.device.as_deref(), Some("Alex's Mac"));
        assert_eq!(spec.claims()["dev"], "Alex's Mac");
        assert_eq!(spec.ttl_secs, 60);
        assert!(parse_token_args(&["--sub".to_string()]).is_err());
        assert!(
            parse_token_args(&[
                "--ws".to_string(),
                ws.to_string(),
                "--run".to_string(),
                "run-1".to_string()
            ])
            .is_err()
        );
        for device in ["".to_string(), "x".repeat(65)] {
            assert!(
                parse_token_args(&[
                    "--ws".to_string(),
                    ws.to_string(),
                    "--device".to_string(),
                    device
                ])
                .is_err()
            );
        }
        assert!(parse_token_args(&[]).is_err());
    }
}
