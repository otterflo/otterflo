//! Download links (`contracts/access-token.md`, "Download links"): tickets the storage service
//! signs itself, each letting anyone who holds it fetch one version of one file for 2 minutes,
//! without an access token.

use jsonwebtoken::errors::ErrorKind;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;
use uuid::Uuid;

use crate::error::ApiError;

/// The BLAKE3 `derive_key` context of the key tickets are signed with.
pub const KEY_CONTEXT: &str = "otterflo-storage 2026-11-24 download links";

/// A ticket's `iss`.
pub const ISSUER: &str = "otterflo-storage";

/// A ticket's `aud`: neither an access token's nor a move ticket's.
pub const AUDIENCE: &str = "otterflo-storage:download";

/// How long a link works.
pub const LINK_TTL_SECS: u64 = 120;

/// Allowed clock skew for `exp`.
pub const LEEWAY_SECS: u64 = 5;

/// Where a ticket is served, before the ticket itself.
pub const PATH_PREFIX: &str = "/v1/downloads/";

/// What a ticket allows: `user_id` asked to download `version` of `node_id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadTicket {
    pub user_id: String,
    pub workspace_id: Uuid,
    pub node_id: Uuid,
    pub version: i32,
    /// `exp`, in seconds since the epoch.
    pub expires_at: u64,
    /// For a link made through items shared with the person (`contracts/person-shares.md`): the
    /// root and the items' nodes it was reached through. The file must still be inside one of them
    /// when it is fetched, so moving it out ends the link at once.
    pub through: Option<Through>,
}

/// The items a download link was made through.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Through {
    pub root: Uuid,
    pub items: Vec<Uuid>,
}

#[derive(Serialize)]
struct MintClaims<'a> {
    iss: &'static str,
    aud: &'static str,
    sub: &'a str,
    ws: Uuid,
    node: Uuid,
    ver: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    via: Option<&'a Through>,
    iat: u64,
    exp: u64,
    jti: Uuid,
}

/// The claims read back; `iss`, `aud` and `exp` are checked by the validation.
#[derive(Deserialize)]
struct Claims {
    sub: String,
    ws: Uuid,
    node: Uuid,
    ver: i32,
    #[serde(default)]
    via: Option<Through>,
    exp: u64,
}

/// Why a ticket was refused. Every reason is `403 invalid_download_link`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkError {
    Expired,
    Invalid(&'static str),
}

impl From<LinkError> for ApiError {
    fn from(err: LinkError) -> Self {
        match err {
            LinkError::Expired => ApiError::invalid_download_link("The download link has expired"),
            LinkError::Invalid(why) => {
                ApiError::invalid_download_link(format!("Invalid download link: {why}"))
            }
        }
    }
}

/// Signs and checks download tickets with HS256, keyed by the service token.
pub struct DownloadLinks {
    encoding: EncodingKey,
    decoding: DecodingKey,
    validation: Validation,
}

impl DownloadLinks {
    /// Derives the key from `SERVICE_TOKEN`. Changing the service token ends every link.
    pub fn new(service_token: &str) -> Self {
        let key = blake3::derive_key(KEY_CONTEXT, service_token.as_bytes());
        let mut validation = Validation::new(Algorithm::HS256);
        validation.leeway = LEEWAY_SECS;
        validation.set_issuer(&[ISSUER]);
        validation.set_audience(&[AUDIENCE]);
        validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        Self {
            encoding: EncodingKey::from_secret(&key).expect("the key is 32 bytes"),
            decoding: DecodingKey::from_secret(&key).expect("the key is 32 bytes"),
            validation,
        }
    }

    /// A ticket for `version` of `node_id`, valid for [`LINK_TTL_SECS`] from now, and its `exp`.
    pub fn mint(
        &self,
        user_id: &str,
        workspace_id: Uuid,
        node_id: Uuid,
        version: i32,
        through: Option<&Through>,
    ) -> anyhow::Result<(String, u64)> {
        let now = jsonwebtoken::get_current_timestamp();
        let exp = now + LINK_TTL_SECS;
        let claims = MintClaims {
            iss: ISSUER,
            aud: AUDIENCE,
            sub: user_id,
            ws: workspace_id,
            node: node_id,
            ver: version,
            via: through,
            iat: now,
            exp,
            jti: Uuid::new_v4(),
        };
        let mut header = Header::new(Algorithm::HS256);
        header.typ = Some("JWT".into());
        let ticket = jsonwebtoken::encode(&header, &claims, &self.encoding)?;
        Ok((ticket, exp))
    }

    /// Checks a ticket's algorithm, signature, `iss`, `aud` and `exp`, and reads its claims.
    pub fn verify(&self, ticket: &str) -> Result<DownloadTicket, LinkError> {
        if ticket.is_empty() {
            return Err(LinkError::Invalid("empty"));
        }
        let data = jsonwebtoken::decode::<Claims>(ticket, &self.decoding, &self.validation)
            .map_err(|err| match err.kind() {
                ErrorKind::ExpiredSignature => LinkError::Expired,
                ErrorKind::InvalidSignature => LinkError::Invalid("bad signature"),
                ErrorKind::InvalidAlgorithm => LinkError::Invalid("not signed with HS256"),
                ErrorKind::InvalidIssuer => LinkError::Invalid("wrong issuer"),
                ErrorKind::InvalidAudience => LinkError::Invalid("not a download link"),
                ErrorKind::MissingRequiredClaim(_) => LinkError::Invalid("missing a claim"),
                ErrorKind::Json(_) => LinkError::Invalid("unexpected claims"),
                _ => LinkError::Invalid("malformed"),
            })?;
        let claims = data.claims;
        if claims.ver < 1 {
            return Err(LinkError::Invalid("unexpected claims"));
        }
        Ok(DownloadTicket {
            user_id: claims.sub,
            workspace_id: claims.ws,
            node_id: claims.node,
            version: claims.ver,
            expires_at: claims.exp,
            through: claims.via,
        })
    }
}

/// `Content-Disposition` for saving a file called `name`: an ASCII `filename` for old clients
/// and the exact name in `filename*` (RFC 6266, RFC 8187). Only visible ASCII comes out, so no
/// name (quotes, backslashes, control characters, any Unicode) can break the header.
pub fn content_disposition(name: &str) -> String {
    format!(
        "attachment; filename=\"{}\"; filename*=UTF-8''{}",
        ascii_fallback(name),
        percent_encode(name)
    )
}

/// The name in visible ASCII, for a quoted `filename`: accents dropped ("Café" is "Cafe"), and
/// `_` for anything else outside ASCII, control characters, the quoted string's `"` and `\`,
/// `%` (some clients decode it) and characters file systems refuse (`/ : * ? < > |`).
fn ascii_fallback(name: &str) -> String {
    name.nfd()
        .filter(|c| !is_combining_mark(*c))
        .map(|c| match c {
            '"' | '\\' | '%' | '/' | ':' | '*' | '?' | '<' | '>' | '|' => '_',
            ' '..='~' => c,
            _ => '_',
        })
        .collect()
}

/// RFC 8187's `value-chars`: `attr-char` as is, every other byte of the UTF-8 as `%XX`.
fn percent_encode(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tickets_round_trip() {
        let links = DownloadLinks::new("test-service-token");
        let (ws, node) = (Uuid::new_v4(), Uuid::new_v4());
        let (ticket, exp) = links.mint("u_acme", ws, node, 3, None).unwrap();
        let read = links.verify(&ticket).unwrap();
        assert_eq!(
            read,
            DownloadTicket {
                user_id: "u_acme".into(),
                workspace_id: ws,
                node_id: node,
                version: 3,
                expires_at: exp,
                through: None,
            }
        );
        // Made through shared items: they come back with it.
        let through = Through {
            root: Uuid::new_v4(),
            items: vec![Uuid::new_v4()],
        };
        let (ticket, _) = links.mint("u_acme", ws, node, 3, Some(&through)).unwrap();
        assert_eq!(links.verify(&ticket).unwrap().through, Some(through));
        // Another service token, another key.
        assert_eq!(
            DownloadLinks::new("another-token").verify(&ticket),
            Err(LinkError::Invalid("bad signature"))
        );
        assert_eq!(
            links.verify("not.a.ticket"),
            Err(LinkError::Invalid("malformed"))
        );
        assert_eq!(links.verify(""), Err(LinkError::Invalid("empty")));
    }

    #[test]
    fn dispositions() {
        for (name, expected) in [
            (
                "plan.md",
                "attachment; filename=\"plan.md\"; filename*=UTF-8''plan.md",
            ),
            (
                "Acme \"Q3\" plan.md",
                "attachment; filename=\"Acme _Q3_ plan.md\"; \
                 filename*=UTF-8''Acme%20%22Q3%22%20plan.md",
            ),
            (
                "Café menu.pdf",
                "attachment; filename=\"Cafe menu.pdf\"; filename*=UTF-8''Caf%C3%A9%20menu.pdf",
            ),
            (
                "計画.txt",
                "attachment; filename=\"__.txt\"; filename*=UTF-8''%E8%A8%88%E7%94%BB.txt",
            ),
            (
                "10:30 notes.txt",
                "attachment; filename=\"10_30 notes.txt\"; filename*=UTF-8''10%3A30%20notes.txt",
            ),
            (
                "a\\b\r\n;c=d'e%f.txt",
                "attachment; filename=\"a_b__;c=d'e_f.txt\"; \
                 filename*=UTF-8''a%5Cb%0D%0A%3Bc%3Dd%27e%25f.txt",
            ),
        ] {
            let header = content_disposition(name);
            assert_eq!(header, expected, "{name:?}");
            assert!(
                axum::http::HeaderValue::from_str(&header).is_ok(),
                "{name:?}"
            );
        }
    }
}
