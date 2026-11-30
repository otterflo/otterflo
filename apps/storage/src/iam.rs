//! IAM database authentication for Amazon RDS and Aurora (docs/self-hosting/database.md, "IAM
//! database auth"), as the API has it: with `DATABASE_IAM_AUTH=true`, every new Postgres
//! connection sends a token signed with the instance's AWS role in place of a password, so no
//! database password exists anywhere.
//!
//! - **The token** is a SigV4 presigned `connect` request for the database user (`rds-db`), good
//!   for 15 minutes; RDS checks it only as a connection opens. It is signed here, with no call to
//!   AWS beyond the role's credentials, which come from the default chain (environment, web
//!   identity, the container's endpoint, then the instance's metadata service), through
//!   `object_store`'s providers, which the S3 backend already uses.
//! - **Reuse:** one token serves every new connection for 10 minutes (`TOKEN_REUSE`), then the
//!   pool's options get a fresh one, so a connection never opens with a token about to end.
//! - **The URL** names the server, the user and the database, and no password. The token goes as
//!   the password, so the connection must check the server: `sslmode=verify-full` (the default)
//!   or `verify-ca`, with Amazon's bundle in `sslrootcert`. Errors never repeat the URL.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, bail};
use aws_lc_rs::{digest, hmac};
use chrono::{DateTime, Utc};
use object_store::aws::{AmazonS3Builder, AwsCredential};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgSslMode};

/// How long one signed token serves new connections: RDS takes it for 15 minutes.
pub const TOKEN_REUSE: Duration = Duration::from_secs(10 * 60);
/// What the token's signature is good for, in seconds: RDS's own limit.
pub const TOKEN_SECONDS: u64 = 900;
/// A failed signing is tried again this soon: the last token still has a few minutes.
const RETRY: Duration = Duration::from_secs(30);

/// IAM database auth, when it is on: the region its tokens are signed for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IamAuth {
    pub region: String,
}

/// `DATABASE_IAM_AUTH` (`true` or `false`, default `false`) and the region: `DATABASE_IAM_REGION`,
/// else `AWS_REGION`, else `AWS_DEFAULT_REGION`. None: off.
pub fn from_vars(var: &dyn Fn(&str) -> Option<String>) -> anyhow::Result<Option<IamAuth>> {
    let value = |name: &str| {
        var(name)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    match value("DATABASE_IAM_AUTH")
        .map(|v| v.to_ascii_lowercase())
        .as_deref()
    {
        None | Some("false") => return Ok(None),
        Some("true") => {}
        Some(_) => bail!("DATABASE_IAM_AUTH must be true or false"),
    }
    let region = value("DATABASE_IAM_REGION")
        .or_else(|| value("AWS_REGION"))
        .or_else(|| value("AWS_DEFAULT_REGION"))
        .context("IAM database auth needs a region: DATABASE_IAM_REGION, or AWS_REGION")?;
    let plain = region.len() <= 32
        && region.split('-').count() >= 3
        && region
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !plain {
        bail!("DATABASE_IAM_REGION must be an AWS region, such as us-east-2");
    }
    Ok(Some(IamAuth { region }))
}

/// From the process's environment.
pub fn from_env() -> anyhow::Result<Option<IamAuth>> {
    from_vars(&|name| std::env::var(name).ok())
}

/// What a token is signed for: the server and the database user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Target {
    pub host: String,
    pub port: u16,
    pub user: String,
}

/// The connection's options from `DATABASE_URL` with IAM auth on: the server, user and database,
/// TLS that checks the server, and no password yet (`password` takes each token). Errors never
/// repeat the URL, which may hold more than it should.
pub fn connect_options(url: &str) -> anyhow::Result<(PgConnectOptions, Target)> {
    let parsed = reqwest::Url::parse(url)
        .ok()
        .filter(|u| matches!(u.scheme(), "postgres" | "postgresql"))
        .context("DATABASE_URL is not a postgres:// URL")?;
    if parsed.password().is_some() {
        bail!(
            "DATABASE_URL has a password, but DATABASE_IAM_AUTH is on: leave the password out, the token takes its place"
        );
    }
    let user = percent_decode(parsed.username());
    if user.is_empty() {
        bail!("DATABASE_URL names no user: IAM database auth signs its token for one");
    }
    let host = parsed
        .host_str()
        .map(|h| h.trim_start_matches('[').trim_end_matches(']').to_string())
        .filter(|h| !h.is_empty())
        .context("DATABASE_URL names no host")?;
    let port = parsed.port().unwrap_or(5432);
    let database = percent_decode(parsed.path().trim_start_matches('/'));
    let mut sslmode = None;
    let mut root_cert: Option<PathBuf> = None;
    let mut unknown = Vec::new();
    for (key, value) in parsed.query_pairs() {
        match key.as_ref() {
            "sslmode" => sslmode = Some(value.into_owned()),
            "sslrootcert" => root_cert = Some(PathBuf::from(value.as_ref())),
            other => unknown.push(other.to_string()),
        }
    }
    if !unknown.is_empty() {
        bail!(
            "With IAM database auth, DATABASE_URL takes only sslmode and sslrootcert, not {}",
            unknown.join(", ")
        );
    }
    let mode = match sslmode.as_deref().unwrap_or("verify-full") {
        "verify-full" => PgSslMode::VerifyFull,
        "verify-ca" => PgSslMode::VerifyCa,
        other => bail!(
            "IAM database auth sends a token as the password, so DATABASE_URL needs sslmode=verify-full or verify-ca, not {other}"
        ),
    };
    let mut options = PgConnectOptions::new()
        .host(&host)
        .port(port)
        .username(&user)
        .database(if database.is_empty() {
            &user
        } else {
            &database
        })
        .ssl_mode(mode);
    if let Some(path) = root_cert {
        std::fs::metadata(&path).map_err(|e| {
            anyhow::anyhow!("DATABASE_URL's sslrootcert can't be read ({})", e.kind())
        })?;
        options = options.ssl_root_cert(path);
    }
    Ok((options, Target { host, port, user }))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(byte) = u8::from_str_radix(&text[i + 1..i + 3], 16)
        {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// SigV4's encoding of a query value: unreserved characters kept, the rest `%XX`.
fn uri_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_hex(text: &str) -> String {
    hex(digest::digest(&digest::SHA256, text.as_bytes()).as_ref())
}

fn hmac_sha256(key: &[u8], data: &str) -> Vec<u8> {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), data.as_bytes())
        .as_ref()
        .to_vec()
}

/// SigV4's signing key for a day, region and service.
pub fn signing_key(secret: &str, date: &str, region: &str, service: &str) -> Vec<u8> {
    let day = hmac_sha256(format!("AWS4{secret}").as_bytes(), date);
    let region = hmac_sha256(&day, region);
    let service = hmac_sha256(&region, service);
    hmac_sha256(&service, "aws4_request")
}

/// A SigV4 presigned GET of `path` on `host` (as it goes in the `host` header), with `params`
/// signed in the query: the query, ending with its signature. `payload` is the payload's hash as
/// the service expects it (`UNSIGNED-PAYLOAD` for S3, the empty body's for RDS).
#[allow(clippy::too_many_arguments)]
pub fn presign(
    credential: &AwsCredential,
    region: &str,
    service: &str,
    host: &str,
    path: &str,
    params: &[(&str, String)],
    expires_seconds: u64,
    payload: &str,
    at: DateTime<Utc>,
) -> String {
    let date = at.format("%Y%m%d").to_string();
    let stamp = at.format("%Y%m%dT%H%M%SZ").to_string();
    let scope = format!("{date}/{region}/{service}/aws4_request");
    let mut query: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (k.to_string(), v.clone()))
        .collect();
    query.extend([
        ("X-Amz-Algorithm".into(), "AWS4-HMAC-SHA256".into()),
        (
            "X-Amz-Credential".into(),
            format!("{}/{scope}", credential.key_id),
        ),
        ("X-Amz-Date".into(), stamp.clone()),
        ("X-Amz-Expires".into(), expires_seconds.to_string()),
        ("X-Amz-SignedHeaders".into(), "host".into()),
    ]);
    if let Some(token) = &credential.token {
        query.push(("X-Amz-Security-Token".into(), token.clone()));
    }
    let mut encoded: Vec<(String, String)> = query
        .iter()
        .map(|(k, v)| (uri_encode(k), uri_encode(v)))
        .collect();
    encoded.sort();
    let canonical_query = encoded
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&");
    let canonical_request =
        format!("GET\n{path}\n{canonical_query}\nhost:{host}\n\nhost\n{payload}");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{}",
        sha256_hex(&canonical_request)
    );
    let key = signing_key(&credential.secret_key, &date, region, service);
    let signature = hex(&hmac_sha256(&key, &string_to_sign));
    format!("{canonical_query}&X-Amz-Signature={signature}")
}

/// The hash of an empty payload, as RDS's tokens sign it.
const EMPTY_PAYLOAD: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/// An RDS token for `target`, signed at `at`: what goes as the password.
pub fn rds_token(
    target: &Target,
    region: &str,
    credential: &AwsCredential,
    at: DateTime<Utc>,
) -> String {
    let host = format!("{}:{}", target.host, target.port);
    let query = presign(
        credential,
        region,
        "rds-db",
        &host,
        "/",
        &[
            ("Action", "connect".to_string()),
            ("DBUser", target.user.clone()),
        ],
        TOKEN_SECONDS,
        EMPTY_PAYLOAD,
        at,
    );
    format!("{host}/?{query}")
}

/// Signs tokens for one target with the default credential chain.
pub struct Tokens {
    target: Target,
    region: String,
    credentials: object_store::aws::AwsCredentialProvider,
}

impl Tokens {
    /// The default AWS credential chain, as `object_store` resolves it: no call is made yet.
    pub fn new(target: Target, iam: &IamAuth) -> anyhow::Result<Tokens> {
        let store = AmazonS3Builder::from_env()
            .with_region(&iam.region)
            // A name the builder requires; nothing is read from it.
            .with_bucket_name("otterflo-rds-iam")
            .build()
            .context("the AWS credential chain couldn't be set up")?;
        Ok(Tokens {
            target,
            region: iam.region.clone(),
            credentials: store.credentials().clone(),
        })
    }

    /// A new token, with the chain's current credentials.
    pub async fn sign(&self) -> anyhow::Result<String> {
        let credential = self
            .credentials
            .get_credential()
            .await
            .map_err(|e| anyhow::anyhow!("AWS credentials for IAM database auth: {e}"))?;
        Ok(rds_token(
            &self.target,
            &self.region,
            &credential,
            Utc::now(),
        ))
    }
}

/// Gives the pool a fresh token every `TOKEN_REUSE` for the connections it opens next, until it
/// closes. A signing that fails is tried again soon; the last token holds until then.
pub fn keep_signing(pool: PgPool, base: PgConnectOptions, tokens: Arc<Tokens>) {
    tokio::spawn(async move {
        let mut wait = TOKEN_REUSE;
        loop {
            tokio::time::sleep(wait).await;
            if pool.is_closed() {
                return;
            }
            match tokens.sign().await {
                Ok(token) => {
                    pool.set_connect_options(base.clone().password(&token));
                    wait = TOKEN_REUSE;
                }
                Err(error) => {
                    tracing::warn!(error = %error, "couldn't sign a new database token; trying again soon");
                    wait = RETRY;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let pairs: Vec<(String, String)> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |name| {
            pairs
                .iter()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.clone())
        }
    }

    fn fake_credential(token: Option<&str>) -> AwsCredential {
        AwsCredential {
            key_id: "AKIDEXAMPLE".into(),
            secret_key: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY".into(),
            token: token.map(str::to_string),
        }
    }

    #[test]
    fn reads_whether_iam_auth_is_on_and_its_region() {
        assert_eq!(from_vars(&vars(&[])).unwrap(), None);
        assert_eq!(
            from_vars(&vars(&[("DATABASE_IAM_AUTH", "false")])).unwrap(),
            None
        );
        assert_eq!(
            from_vars(&vars(&[
                ("DATABASE_IAM_AUTH", "true"),
                ("AWS_REGION", "us-east-2")
            ]))
            .unwrap(),
            Some(IamAuth {
                region: "us-east-2".into()
            })
        );
        // Its own region first, then AWS_REGION, then AWS_DEFAULT_REGION.
        assert_eq!(
            from_vars(&vars(&[
                ("DATABASE_IAM_AUTH", "TRUE"),
                ("DATABASE_IAM_REGION", "eu-west-1"),
                ("AWS_REGION", "us-east-2"),
            ]))
            .unwrap()
            .unwrap()
            .region,
            "eu-west-1"
        );
        assert_eq!(
            from_vars(&vars(&[
                ("DATABASE_IAM_AUTH", "true"),
                ("AWS_DEFAULT_REGION", "us-west-2")
            ]))
            .unwrap()
            .unwrap()
            .region,
            "us-west-2"
        );
        for (given, says) in [
            (vec![("DATABASE_IAM_AUTH", "yes")], "true or false"),
            (vec![("DATABASE_IAM_AUTH", "true")], "needs a region"),
            (
                vec![("DATABASE_IAM_AUTH", "true"), ("AWS_REGION", "Ohio")],
                "an AWS region",
            ),
        ] {
            let error = from_vars(&vars(&given)).unwrap_err().to_string();
            assert!(error.contains(says), "{given:?}: {error}");
        }
    }

    #[test]
    fn takes_the_server_and_user_from_the_url_and_insists_on_checked_tls() {
        let (options, target) = connect_options(
            "postgres://otterflo@otterflo.cluster-abc.us-east-2.rds.amazonaws.com:5432/otterflo?sslmode=verify-ca",
        )
        .unwrap();
        assert_eq!(
            target,
            Target {
                host: "otterflo.cluster-abc.us-east-2.rds.amazonaws.com".into(),
                port: 5432,
                user: "otterflo".into(),
            }
        );
        assert_eq!(options.get_username(), "otterflo");
        assert_eq!(options.get_database(), Some("otterflo"));
        assert!(matches!(options.get_ssl_mode(), PgSslMode::VerifyCa));
        // verify-full unless the URL says verify-ca; the database is the user's when unnamed.
        let (options, _) = connect_options("postgresql://app%40acme@db.acme.example").unwrap();
        assert!(matches!(options.get_ssl_mode(), PgSslMode::VerifyFull));
        assert_eq!(options.get_username(), "app@acme");
        assert_eq!(options.get_database(), Some("app@acme"));
        assert_eq!(options.get_port(), 5432);
    }

    #[test]
    fn refuses_a_password_unchecked_tls_and_other_settings_without_repeating_the_url() {
        let secret = "s3cret-password";
        for (url, says) in [
            (
                format!("postgres://otterflo:{secret}@db.acme.example/otterflo"),
                "has a password",
            ),
            (
                "postgres://otterflo@db.acme.example/otterflo?sslmode=require".to_string(),
                "not require",
            ),
            (
                "postgres://otterflo@db.acme.example/otterflo?sslmode=disable".to_string(),
                "not disable",
            ),
            (
                "postgres://otterflo@db.acme.example/otterflo?application_name=x".to_string(),
                "not application_name",
            ),
            (
                "postgres://db.acme.example/otterflo".to_string(),
                "names no user",
            ),
            (
                "mysql://otterflo@db.acme.example/otterflo".to_string(),
                "not a postgres:// URL",
            ),
            (
                "postgres://otterflo@db.acme.example/otterflo?sslrootcert=/nowhere/bundle.pem"
                    .to_string(),
                "sslrootcert can't be read",
            ),
        ] {
            let error = connect_options(&url).unwrap_err().to_string();
            assert!(error.contains(says), "{url}: {error}");
            assert!(
                !error.contains(secret) && !error.contains("db.acme.example"),
                "{error}"
            );
        }
    }

    /// AWS's published example of a presigned URL (S3, "Authenticating Requests: Using Query
    /// Parameters"): the same signing, with S3's payload and path.
    #[test]
    fn signs_as_aws_documents_it() {
        let credential = AwsCredential {
            key_id: "AKIAIOSFODNN7EXAMPLE".into(),
            secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
            token: None,
        };
        let at = DateTime::parse_from_rfc3339("2013-05-24T00:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let query = presign(
            &credential,
            "us-east-1",
            "s3",
            "examplebucket.s3.amazonaws.com",
            "/test.txt",
            &[],
            86_400,
            "UNSIGNED-PAYLOAD",
            at,
        );
        assert!(
            query.ends_with(
                "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
            ),
            "{query}"
        );
    }

    #[test]
    fn an_rds_token_is_a_presigned_connect_for_the_user() {
        let target = Target {
            host: "otterflo.cluster-abc.us-east-2.rds.amazonaws.com".into(),
            port: 5432,
            user: "otterflo".into(),
        };
        let at = DateTime::parse_from_rfc3339("2026-11-29T18:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let token = rds_token(&target, "us-east-2", &fake_credential(None), at);
        let prefix = "otterflo.cluster-abc.us-east-2.rds.amazonaws.com:5432/?Action=connect&DBUser=otterflo&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDEXAMPLE%2F20261129%2Fus-east-2%2Frds-db%2Faws4_request&X-Amz-Date=20261129T180000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=";
        assert!(token.starts_with(prefix), "{token}");
        let signature = &token[prefix.len()..];
        assert_eq!(signature.len(), 64);
        assert!(
            signature
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        );
        // The same moment signs the same token; another minute, another.
        assert_eq!(
            token,
            rds_token(&target, "us-east-2", &fake_credential(None), at)
        );
        assert_ne!(
            token,
            rds_token(
                &target,
                "us-east-2",
                &fake_credential(None),
                at + chrono::Duration::minutes(1)
            )
        );
        // A role's session token is signed in the query too.
        let with_session = rds_token(
            &target,
            "us-east-2",
            &fake_credential(Some("FQoG/session+token=")),
            at,
        );
        assert!(
            with_session.contains(
                "&X-Amz-Security-Token=FQoG%2Fsession%2Btoken%3D&X-Amz-SignedHeaders=host&"
            ),
            "{with_session}"
        );
        // Nothing of the secret key in it.
        assert!(!token.contains("wJalrXUtnFEMI"));
    }
}
