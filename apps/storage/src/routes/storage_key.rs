//! The storage key for Settings › Otterflo Cloud (contracts/object-storage.md, "For Settings ›
//! Otterflo Cloud"): its versions, never key material, and its file for a server admin's backup.
//! Called only by the product API, with the service token; the API checks who asks, and records
//! every download, before it calls `export`. Nothing here logs the key or puts it in an error.

use axum::Json;
use axum::extract::State;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use crate::AppState;
use crate::auth::Service;
use crate::encryption::keys::{self, KeyFileError, StorageKey};
use crate::error::{ApiError, ApiResult};

fn load(state: &AppState) -> ApiResult<Option<StorageKey>> {
    let Some(path) = state.encryption.key_file() else {
        return Ok(None);
    };
    match keys::load(path) {
        Ok(key) => Ok(Some(key)),
        // Only the path is ever reported, never the file's text.
        Err(KeyFileError::Missing(path)) => {
            tracing::error!(file = %path.display(), "the storage key file is missing");
            Err(ApiError::new(
                StatusCode::CONFLICT,
                "conflict",
                "This server's storage key file is missing. Restore it from its backup.",
            ))
        }
        Err(err) => {
            tracing::error!("the storage key file can't be read: {err}");
            Err(ApiError::internal())
        }
    }
}

/// `GET /internal/v1/storage-key`: whether chunks are encrypted, and the key's versions.
pub async fn versions(_: Service, State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let Some(key) = load(&state)? else {
        return Ok(Json(json!({ "encryption": "off", "versions": [] })));
    };
    let current = key.current();
    // Newest first.
    let mut versions: Vec<Value> = key
        .versions()
        .map(|(number, version)| {
            json!({ "version": number, "madeAt": version.made.to_rfc3339(), "current": number == current })
        })
        .collect();
    versions.reverse();
    Ok(Json(json!({ "encryption": "on", "versions": versions })))
}

/// `POST /internal/v1/storage-key/export`: the key file's text, for a backup. `409` with
/// encryption off.
pub async fn export(_: Service, State(state): State<AppState>) -> ApiResult<Response> {
    let Some(key) = load(&state)? else {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "conflict",
            "Encryption is off on this server: there is no storage key.",
        ));
    };
    let mut response = key.to_text().into_response();
    let headers = response.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}
