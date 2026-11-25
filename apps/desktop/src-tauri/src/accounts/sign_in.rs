//! Signing in through the browser (contracts/desktop.md, "Signing in"): a PKCE verifier and a
//! `state`, and the browser page. The `otterflo://signed-in` link that comes back is read by
//! src/deep_link.rs.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};
use url::Url;

/// One sign-in in progress. Only the latest counts: starting another replaces it.
#[derive(Debug, Clone)]
pub struct Pending {
    pub verifier: String,
    pub challenge: String,
    pub state: String,
    pub started: std::time::Instant,
}

/// How long a sign-in may take in the browser before its link is turned away.
pub const PENDING_FOR: std::time::Duration = std::time::Duration::from_secs(30 * 60);

impl Pending {
    /// A new verifier (32 random bytes, 43 characters) and `state` (16 random bytes).
    pub fn new(random: impl Fn(&mut [u8])) -> Self {
        let mut verifier = [0u8; 32];
        random(&mut verifier);
        let mut state = [0u8; 16];
        random(&mut state);
        let verifier = URL_SAFE_NO_PAD.encode(verifier);
        Self {
            challenge: challenge_for(&verifier),
            verifier,
            state: URL_SAFE_NO_PAD.encode(state),
            started: std::time::Instant::now(),
        }
    }

    pub fn expired(&self) -> bool {
        self.started.elapsed() > PENDING_FOR
    }
}

/// The S256 challenge: base64url(SHA-256(verifier)), without padding.
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// `<WEB_URL>/desktop/sign-in?challenge=…&state=…&device=…`
pub fn browser_url(web_url: &Url, pending: &Pending, device: &str) -> Url {
    let mut url = web_url.join("/desktop/sign-in").expect("a valid path");
    url.query_pairs_mut()
        .append_pair("challenge", &pending.challenge)
        .append_pair("state", &pending.state)
        .append_pair("device", device);
    url
}

/// Compares the `state` that came back with the one sent, in time independent of where they differ.
pub fn state_matches(expected: &str, got: &str) -> bool {
    expected.len() == got.len() && expected.bytes().zip(got.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_challenge_is_rfc_7636_s256() {
        // RFC 7636, appendix B.
        assert_eq!(
            challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn a_pending_sign_in_has_a_43_character_verifier_and_its_challenge() {
        let counter = std::cell::Cell::new(0u8);
        let pending = Pending::new(|buf| {
            for byte in buf.iter_mut() {
                *byte = counter.get();
                counter.set(counter.get().wrapping_add(1));
            }
        });
        assert_eq!(pending.verifier.len(), 43);
        assert_eq!(pending.challenge, challenge_for(&pending.verifier));
        assert_eq!(pending.state.len(), 22);
        assert_ne!(pending.state, pending.verifier);
        assert!(!pending.expired());
    }

    #[test]
    fn the_browser_page_carries_the_challenge_state_and_device() {
        let pending = Pending {
            verifier: "v".into(),
            challenge: "abc".into(),
            state: "xyz".into(),
            started: std::time::Instant::now(),
        };
        let web = Url::parse("http://app.otterflo.localhost:4300").unwrap();
        let url = browser_url(&web, &pending, "Priya's Mac");
        assert_eq!(
            url.as_str(),
            "http://app.otterflo.localhost:4300/desktop/sign-in?challenge=abc&state=xyz&device=Priya%27s+Mac"
        );
    }

    #[test]
    fn state_must_match_exactly() {
        assert!(state_matches("abc", "abc"));
        assert!(!state_matches("abc", "abd"));
        assert!(!state_matches("abc", "ab"));
    }
}
