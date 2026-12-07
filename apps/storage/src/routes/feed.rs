//! `GET /v1/feed`: the live change feed over a WebSocket.

use axum::extract::State;
use axum::extract::ws::{WebSocketUpgrade, rejection::WebSocketUpgradeRejection};
use axum::http::HeaderMap;
use axum::http::header::SEC_WEBSOCKET_PROTOCOL;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;

use super::ApiQuery;
use crate::AppState;
use crate::auth::TokenError;
use crate::error::ApiError;
use crate::feed;
use crate::model::parse_cursor;

/// The subprotocol the feed speaks, and the only one the server answers with.
pub const FEED_PROTOCOL: &str = "otterflo.feed";

/// Browsers can't set headers on a WebSocket, so the client offers its access token as a second
/// subprotocol: `Sec-WebSocket-Protocol: otterflo.feed, bearer.<token>`. That keeps it out of
/// the URL, and so out of proxies' logs.
const BEARER_PROTOCOL: &str = "bearer.";

#[derive(Deserialize)]
pub struct FeedQuery {
    since: Option<String>,
    /// Deprecated: the token in the URL. Accepted for one more release, with a warning.
    access_token: Option<String>,
}

/// The token offered as a `bearer.<token>` subprotocol, if any (the feed's and the live view's).
pub(super) fn offered_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(SEC_WEBSOCKET_PROTOCOL)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .find_map(|protocol| protocol.trim().strip_prefix(BEARER_PROTOCOL))
}

/// Browsers can't read the HTTP status of a refused WebSocket, so problems with the token or
/// the cursor are reported by accepting the connection and closing it with a code:
/// `4401` (token missing, invalid or expired), `4410` (cursor unusable: reload the tree) and
/// `1013` (signing keys unavailable: try again).
pub async fn feed(
    State(state): State<AppState>,
    ApiQuery(query): ApiQuery<FeedQuery>,
    headers: HeaderMap,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let upgrade = match upgrade {
        // Answers with `otterflo.feed` when the client offers it, never with the token.
        Ok(upgrade) => upgrade
            .max_message_size(64 * 1024)
            .protocols([FEED_PROTOCOL]),
        Err(rejection) => {
            return ApiError::new(rejection.status(), "invalid", rejection.body_text())
                .into_response();
        }
    };
    let token = match (offered_token(&headers), query.access_token.as_deref()) {
        (Some(token), _) => token,
        (None, Some(token)) => {
            tracing::warn!(
                "a feed client sent its access token in the URL; offer it as the subprotocol \
                 `bearer.<token>` instead (the access_token parameter goes in the next release)"
            );
            token
        }
        (None, None) => "",
    };
    let access = match state.tokens.verify(token).await {
        Ok(access) => access,
        Err(err) => {
            let code = feed::rejection_code(err == TokenError::KeysUnavailable);
            let reason = ApiError::from(err).message;
            return upgrade.on_upgrade(move |socket| feed::reject(socket, code, reason));
        }
    };
    let since = match query.since.as_deref().map(parse_cursor) {
        None => None,
        Some(Some(seq)) => Some(seq),
        Some(None) => {
            return upgrade.on_upgrade(|socket| {
                feed::reject(
                    socket,
                    feed::CLOSE_RELOAD,
                    "not a cursor; reload the tree".into(),
                )
            });
        }
    };
    upgrade.on_upgrade(move |socket| feed::run(state, access, since, socket))
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    #[test]
    fn token_from_the_subprotocols() {
        let mut headers = HeaderMap::new();
        assert_eq!(offered_token(&headers), None);
        headers.insert(
            SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("otterflo.feed, bearer.abc.def-ghi_jkl"),
        );
        assert_eq!(offered_token(&headers), Some("abc.def-ghi_jkl"));
        let mut split = HeaderMap::new();
        split.append(
            SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("otterflo.feed"),
        );
        split.append(
            SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("bearer.xyz"),
        );
        assert_eq!(offered_token(&split), Some("xyz"));
    }
}
