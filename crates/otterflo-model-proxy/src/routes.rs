//! Which calls a model proxy forwards (contracts/agent-runs.md, "Model proxy"): Anthropic
//! `POST /v1/messages`, `POST /v1/messages/count_tokens`, `GET /v1/models`; OpenAI-style
//! `POST /chat/completions`, `POST /responses` (and `/responses/compact`, `GET /responses/:id`,
//! `POST /responses/:id/cancel`), `GET /models`; with or without a `/v1` prefix. Anything else
//! is refused.

use crate::calls::Shape;

/// The API an agent speaks to its model.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Api {
    /// Anthropic Messages. The base URL is the API root, without /v1.
    Anthropic,
    /// OpenAI-style: Chat Completions and Responses. The base URL ends in /v1.
    OpenAi,
}

/// What a proxy does with a call it forwards.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Forward {
    /// The shape of its body, which the proxy checks; None: it sends none.
    pub shape: Option<Shape>,
    /// A model call: it costs tokens, so it is reserved and counted.
    pub model_call: bool,
}

/// A URL path with `.` and `..` segments resolved (also when written as `%2e`), as a URL
/// parser does, and without any leading `/v1`.
pub fn normalize_path(raw: &str) -> String {
    let mut segments: Vec<&str> = Vec::new();
    let parts: Vec<&str> = raw.split('/').skip(1).collect();
    let dots = |segment: &str| segment.replace("%2e", ".").replace("%2E", ".");
    let mut trailing = false;
    for (i, segment) in parts.iter().enumerate() {
        let last = i + 1 == parts.len();
        match dots(segment).as_str() {
            "." => trailing = last,
            ".." => {
                segments.pop();
                trailing = last;
            }
            _ => {
                segments.push(segment);
                trailing = false;
            }
        }
    }
    let mut path = format!("/{}", segments.join("/"));
    if trailing && !path.ends_with('/') {
        path.push('/');
    }
    // Agents add /v1 or not depending on their convention; both reach the same call.
    loop {
        if path == "/v1" {
            return "/".into();
        }
        match path.strip_prefix("/v1/") {
            Some(rest) => path = format!("/{rest}"),
            None => return path,
        }
    }
}

fn id_chars(value: &str, extra: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

/// The calls a proxy forwards, by `method` (`GET`, `POST`) and a path from [`normalize_path`].
/// Everything else is refused.
pub fn route(api: Api, method: &str, path: &str) -> Option<Forward> {
    let post = method == "POST";
    let get = method == "GET";
    let plain = Forward {
        shape: None,
        model_call: false,
    };
    match api {
        Api::Anthropic => match path {
            "/messages" if post => Some(Forward {
                shape: Some(Shape::Messages),
                model_call: true,
            }),
            "/messages/count_tokens" if post => Some(Forward {
                shape: Some(Shape::Messages),
                model_call: false,
            }),
            "/models" if get => Some(plain),
            _ if get => path
                .strip_prefix("/models/")
                .filter(|id| id_chars(id, "._:-"))
                .map(|_| plain),
            _ => None,
        },
        Api::OpenAi => match path {
            "/chat/completions" if post => Some(Forward {
                shape: Some(Shape::ChatCompletions),
                model_call: true,
            }),
            "/responses" | "/responses/compact" if post => Some(Forward {
                shape: Some(Shape::Responses),
                model_call: true,
            }),
            "/models" if get => Some(plain),
            _ => {
                if let Some(rest) = path.strip_prefix("/responses/") {
                    if get && id_chars(rest, "_-") {
                        return Some(plain);
                    }
                    if post
                        && let Some(id) = rest.strip_suffix("/cancel")
                        && id_chars(id, "_-")
                    {
                        return Some(plain);
                    }
                    return None;
                }
                if get {
                    path.strip_prefix("/models/")
                        .filter(|id| id_chars(id, "._:/-"))
                        .map(|_| plain)
                } else {
                    None
                }
            }
        },
    }
}

/// A run's token from a call's headers: `x-api-key` (Anthropic's SDKs) or `Authorization:
/// Bearer` (OpenAI-style ones), when it starts with `prefix`.
pub fn token_of(
    x_api_key: Option<&str>,
    authorization: Option<&str>,
    prefix: &str,
) -> Option<String> {
    if let Some(key) = x_api_key
        && key.starts_with(prefix)
    {
        return Some(key.trim().to_string());
    }
    let (scheme, token) = authorization?.split_once(char::is_whitespace)?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && token.starts_with(prefix)).then(|| token.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_paths_like_a_url_parser() {
        assert_eq!(normalize_path("/v1/messages"), "/messages");
        assert_eq!(normalize_path("/v1/v1/messages"), "/messages");
        assert_eq!(normalize_path("/v1"), "/");
        assert_eq!(normalize_path("/v1x/messages"), "/v1x/messages");
        assert_eq!(normalize_path("/v1/chat/completions/../../files"), "/files");
        assert_eq!(
            normalize_path("/v1/./chat/completions"),
            "/chat/completions"
        );
        assert_eq!(normalize_path("/v1/models/a/.."), "/models/");
        assert_eq!(normalize_path("/v1/x/%2e%2e/messages"), "/messages");
    }

    #[test]
    fn forwards_only_model_routes() {
        let call = route(Api::Anthropic, "POST", "/messages").unwrap();
        assert!(call.model_call);
        assert_eq!(call.shape, Some(Shape::Messages));
        assert!(
            !route(Api::Anthropic, "POST", "/messages/count_tokens")
                .unwrap()
                .model_call
        );
        assert!(route(Api::Anthropic, "GET", "/models/claude-sonnet-5-5").is_some());
        assert!(route(Api::Anthropic, "POST", "/files").is_none());
        assert!(route(Api::Anthropic, "DELETE", "/messages").is_none());
        assert!(
            route(Api::OpenAi, "POST", "/responses/compact")
                .unwrap()
                .model_call
        );
        assert!(route(Api::OpenAi, "GET", "/responses/resp_1").is_some());
        assert!(route(Api::OpenAi, "POST", "/responses/resp_1/cancel").is_some());
        assert!(route(Api::OpenAi, "POST", "/responses/resp_1/other").is_none());
        assert!(route(Api::OpenAi, "POST", "/embeddings").is_none());
    }

    #[test]
    fn reads_the_token_from_either_header() {
        assert_eq!(
            token_of(Some("ofp_a"), None, "ofp_").as_deref(),
            Some("ofp_a")
        );
        assert_eq!(
            token_of(None, Some("Bearer ofp_b"), "ofp_").as_deref(),
            Some("ofp_b")
        );
        assert_eq!(token_of(Some("sk-real"), None, "ofp_"), None);
        assert_eq!(token_of(None, Some("Basic ofp_b"), "ofp_"), None);
        assert_eq!(token_of(None, Some("Bearer ofcm_c"), "ofp_"), None);
    }
}
