//! `GET /v1/feed`: the live change feed over a WebSocket.

use axum::extract::State;
use axum::extract::ws::{WebSocketUpgrade, rejection::WebSocketUpgradeRejection};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;

use super::ApiQuery;
use crate::AppState;
use crate::auth::TokenError;
use crate::error::ApiError;
use crate::feed;
use crate::model::parse_cursor;

#[derive(Deserialize)]
pub struct FeedQuery {
    since: Option<String>,
    access_token: Option<String>,
}

/// Browsers can't read the HTTP status of a refused WebSocket, so problems with the token or
/// the cursor are reported by accepting the connection and closing it with a code:
/// `4401` (token missing, invalid or expired), `4410` (cursor unusable: reload the tree) and
/// `1013` (signing keys unavailable: try again).
pub async fn feed(
    State(state): State<AppState>,
    ApiQuery(query): ApiQuery<FeedQuery>,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let upgrade = match upgrade {
        Ok(upgrade) => upgrade.max_message_size(64 * 1024),
        Err(rejection) => {
            return ApiError::new(rejection.status(), "invalid", rejection.body_text())
                .into_response();
        }
    };
    let access = match state
        .tokens
        .verify(query.access_token.as_deref().unwrap_or(""))
        .await
    {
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
