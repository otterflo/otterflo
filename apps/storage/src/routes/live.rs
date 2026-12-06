//! `GET /v1/live`: presence and editing together over a WebSocket (contracts/live.md).

use axum::extract::State;
use axum::extract::ws::{WebSocketUpgrade, rejection::WebSocketUpgradeRejection};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};

use super::feed::offered_token;
use crate::AppState;
use crate::auth::TokenError;
use crate::error::ApiError;
use crate::feed;
use crate::live::{self, wire};

/// Frames may run this far past `frameBytes` before the socket refuses them, so a session can
/// answer a frame that is slightly too large with `too_large` instead of dropping.
const FRAME_SLACK: usize = 64 * 1024;

/// One socket per tab. With `LIVE=off` the route answers `404` before upgrading. The token
/// travels as the subprotocol `bearer.<token>` beside `otterflo.live`, the only one the server
/// answers with; problems with it close the socket with a code, which browsers can read.
pub async fn socket(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    if !state.live.enabled() {
        return ApiError::not_found("The live view is off on this server").into_response();
    }
    let most = state.live.config.limits.frame_bytes + FRAME_SLACK;
    let upgrade = match upgrade {
        Ok(upgrade) => upgrade
            .max_message_size(most)
            .max_frame_size(most)
            .protocols([live::PROTOCOL]),
        Err(rejection) => {
            return ApiError::new(rejection.status(), "invalid", rejection.body_text())
                .into_response();
        }
    };
    let token = offered_token(&headers).unwrap_or_default();
    match state.tokens.verify(token).await {
        // Agents don't join rooms in v1: they keep writing versions.
        Ok(access) if access.author.agent.is_some() => upgrade.on_upgrade(|socket| {
            feed::reject(
                socket,
                wire::CLOSE_FORBIDDEN,
                "agents don't join the live view".into(),
            )
        }),
        Ok(access) => upgrade.on_upgrade(move |socket| live::session::run(state, access, socket)),
        Err(err) => {
            let code = if err == TokenError::KeysUnavailable {
                wire::CLOSE_OVERLOADED
            } else {
                wire::CLOSE_UNAUTHORIZED
            };
            let reason = ApiError::from(err).message;
            upgrade.on_upgrade(move |socket| feed::reject(socket, code, reason))
        }
    }
}
