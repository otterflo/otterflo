//! Which headers go on to the provider and come back from it. A call goes out with only the
//! headers the provider needs (never the agent's own key, cookies or client headers); the
//! provider's answer comes back without hop-by-hop headers and cookies.

use crate::calls::{self, Allowance};

/// Response headers not passed back: hop-by-hop ones, and cookies.
pub const DROPPED_RESPONSE_HEADERS: [&str; 6] = [
    "connection",
    "keep-alive",
    "transfer-encoding",
    "content-length",
    "set-cookie",
    "upgrade",
];

/// Whether a provider's response header goes back to the agent.
pub fn passes_back(name: &str) -> bool {
    !DROPPED_RESPONSE_HEADERS.contains(&name.to_ascii_lowercase().as_str())
}

/// The Anthropic headers a call goes out with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AnthropicHeaders {
    /// `anthropic-version`: the agent's, when well formed, else the proxy's default.
    pub version: String,
    /// `anthropic-beta`: the betas it may use, or None.
    pub betas: Option<String>,
    /// Every beta the agent asked for, comma-separated (for a debug line when some are left out).
    pub asked: String,
}

/// From the agent's `anthropic-version` and every `anthropic-beta` header it sent.
pub fn anthropic_headers<'a>(
    version: Option<&str>,
    betas: impl IntoIterator<Item = &'a str>,
    allowance: Allowance,
) -> AnthropicHeaders {
    let asked = betas.into_iter().collect::<Vec<_>>().join(",");
    AnthropicHeaders {
        version: calls::anthropic_version(version).to_string(),
        betas: calls::anthropic_betas(&asked, allowance),
        asked,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_hop_by_hop_headers_and_cookies() {
        assert!(passes_back("content-type"));
        assert!(passes_back("request-id"));
        assert!(!passes_back("Set-Cookie"));
        assert!(!passes_back("transfer-encoding"));
    }

    #[test]
    fn keeps_prompt_caching_betas_and_leaves_out_others() {
        let headers = anthropic_headers(
            None,
            ["prompt-caching-2024-07-31", "files-api-2025-04-14"],
            Allowance::default(),
        );
        assert_eq!(headers.betas.as_deref(), Some("prompt-caching-2024-07-31"));
        assert_eq!(
            headers.asked,
            "prompt-caching-2024-07-31,files-api-2025-04-14"
        );
        assert!(!headers.version.is_empty());
    }
}
