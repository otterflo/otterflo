//! API errors: `{ "error": { "code": "not_found", "message": "…" } }` with the matching status.

use axum::Json;
use axum::extract::rejection::{JsonRejection, PathRejection, QueryRejection};
use axum::http::StatusCode;
use axum::http::header::RETRY_AFTER;
use axum::response::{IntoResponse, Response};
use serde_json::json;

use crate::model::Version;

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
    /// The current version, for `409 conflict` on a stale `baseVersion`.
    pub current: Option<Box<Version>>,
    /// Seconds to wait before trying again (`Retry-After`).
    pub retry_after: Option<u64>,
    /// More fields beside `code` and `message`, such as a repo folder's `repo` and `path`.
    pub details: Option<serde_json::Value>,
}

pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            current: None,
            retry_after: None,
            details: None,
        }
    }

    /// Adds fields beside `code` and `message` (an object's keys).
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    /// Tells the client to try again after `seconds` (`Retry-After`).
    pub fn with_retry_after(mut self, seconds: u64) -> Self {
        self.retry_after = Some(seconds);
        self
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", message)
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "invalid", message)
    }

    pub fn name_taken(name: &str) -> Self {
        Self::new(
            StatusCode::CONFLICT,
            "name_taken",
            format!("Something named \"{name}\" is already here"),
        )
    }

    /// Someone saved after `baseVersion`.
    pub fn conflict(current: Version) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code: "conflict",
            message: format!(
                "The file changed: the current version is {}",
                current.version
            ),
            current: Some(Box::new(current)),
            retry_after: None,
            details: None,
        }
    }

    pub fn missing_chunks(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNPROCESSABLE_ENTITY, "missing_chunks", message)
    }

    pub fn hash_mismatch(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNPROCESSABLE_ENTITY, "hash_mismatch", message)
    }

    pub fn too_large(message: impl Into<String>) -> Self {
        Self::new(StatusCode::PAYLOAD_TOO_LARGE, "too_large", message)
    }

    pub fn cross_root_move() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "cross_root_move",
            "Moving to another team folder needs a move ticket from the product API",
        )
    }

    /// A move ticket that is malformed, expired, badly signed or for another move.
    pub fn invalid_move_ticket(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "invalid_move_ticket", message)
    }

    /// A download link's ticket that is malformed, expired or badly signed.
    pub fn invalid_download_link(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "invalid_download_link", message)
    }

    /// A dependency (signing keys, database, object storage) is not reachable.
    pub fn unavailable(message: impl Into<String>) -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, "unavailable", message)
    }

    /// The workspace's other changes held this one up for too long.
    pub fn busy() -> Self {
        Self::unavailable("This workspace is busy; try again in a moment")
    }

    /// Something broke on our side. The details go to the log, not the client.
    pub fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "Something went wrong on our side",
        )
    }

    pub fn workspace_not_found() -> Self {
        Self::not_found("Workspace not found")
    }

    pub fn node_not_found() -> Self {
        Self::not_found("Node not found")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = json!({ "error": { "code": self.code, "message": self.message } });
        if let Some(serde_json::Value::Object(details)) = self.details {
            for (key, value) in details {
                if key != "code" && key != "message" {
                    body["error"][key] = value;
                }
            }
        }
        if let Some(current) = self.current {
            body["current"] = serde_json::to_value(*current).unwrap_or_default();
        }
        let mut response = (self.status, Json(body)).into_response();
        if let Some(seconds) = self.retry_after {
            response
                .headers_mut()
                .insert(RETRY_AFTER, axum::http::HeaderValue::from(seconds));
        }
        response
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} {}: {}",
            self.status.as_u16(),
            self.code,
            self.message
        )
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        if let Some(db) = err.as_database_error() {
            if db.is_unique_violation()
                && matches!(
                    db.constraint(),
                    Some("nodes_name_in_folder" | "nodes_root_name")
                )
            {
                return Self::new(
                    StatusCode::CONFLICT,
                    "name_taken",
                    "Something with that name is already here",
                );
            }
            if db.is_foreign_key_violation()
                && db.constraint() == Some("version_chunks_workspace_id_hash_fkey")
            {
                return Self::missing_chunks("Some chunks are not uploaded");
            }
            match db.code().as_deref() {
                // lock_not_available: lock_timeout ran out.
                Some("55P03") => return Self::busy(),
                // query_canceled: statement_timeout ran out.
                Some("57014") => {
                    tracing::warn!(error = %err, "a statement ran out of time");
                    return Self::unavailable("That took too long; try again in a moment");
                }
                _ => {}
            }
        }
        match err {
            sqlx::Error::PoolTimedOut | sqlx::Error::Io(_) => {
                tracing::error!(error = %err, "database unavailable");
                Self::unavailable("The database is not reachable")
            }
            err => {
                tracing::error!(error = %err, "database error");
                Self::internal()
            }
        }
    }
}

impl From<object_store::Error> for ApiError {
    fn from(err: object_store::Error) -> Self {
        if crate::cloud::credentials_ran_out(&err) {
            tracing::error!(error = %err, "object storage unavailable");
            return Self::unavailable("Otterflo Cloud storage can't be reached right now");
        }
        if crate::cloud::plan_limit_reached(&err) {
            tracing::warn!("Otterflo Cloud storage refused an upload: the plan's storage is full");
            return Self::new(
                StatusCode::FORBIDDEN,
                "plan_limit",
                "This plan's Otterflo Cloud storage is full, so new files can't be uploaded. \
                 A server admin can change the plan on app.otterflo.com.",
            );
        }
        if crate::encryption::store::sealing_error(&err).is_some() {
            tracing::error!(
                error = %err,
                "a stored object didn't open with the storage key: damaged, changed or another key"
            );
            return Self::internal();
        }
        tracing::error!(error = %err, "object storage error");
        Self::internal()
    }
}

impl From<JsonRejection> for ApiError {
    fn from(rejection: JsonRejection) -> Self {
        let status = match rejection.status() {
            StatusCode::PAYLOAD_TOO_LARGE => {
                return Self::too_large("The request body is too large");
            }
            StatusCode::UNSUPPORTED_MEDIA_TYPE => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            _ => StatusCode::BAD_REQUEST,
        };
        Self::new(status, "invalid", rejection.body_text())
    }
}

impl From<QueryRejection> for ApiError {
    fn from(rejection: QueryRejection) -> Self {
        Self::invalid(rejection.body_text())
    }
}

impl From<PathRejection> for ApiError {
    fn from(rejection: PathRejection) -> Self {
        match rejection {
            PathRejection::FailedToDeserializePathParams(_) => Self::invalid(rejection.body_text()),
            _ => Self::internal(),
        }
    }
}
