//! HTTP routes (contracts/storage-api.yaml).

mod downloads;
mod feed;
mod files;
mod grep;
mod internal;
mod live;
mod nodes;
mod storage_key;
mod sync;
mod tree;

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, FromRequest, FromRequestParts};
use axum::http::{HeaderValue, Request, StatusCode};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use otterflo_chunk::MIN_CHUNK_SIZE;
use serde_json::{Value, json};
use tower_http::trace::{DefaultOnResponse, TraceLayer};
use tracing::Level;

use crate::AppState;
use crate::error::{ApiError, ApiResult};

/// JSON bodies that list chunks (`/v1/uploads`, `/v1/commit`) may be this large.
pub const MAX_JSON_BODY: usize = 32 * 1024 * 1024;

/// Largest file (one version): 16 GiB.
pub const MAX_FILE_SIZE: u64 = 16 * 1024 * 1024 * 1024;

/// Most chunks one request may list: a file of [`MAX_FILE_SIZE`] cut at the chunker's smallest
/// chunk size, plus a shorter last one (65,537).
pub const MAX_CHUNKS_PER_REQUEST: usize = (MAX_FILE_SIZE / MIN_CHUNK_SIZE as u64) as usize + 1;

pub(crate) fn file_too_large() -> ApiError {
    ApiError::too_large("A file is at most 16 GiB")
}

/// `axum::Json` with errors in the API's format.
#[derive(FromRequest)]
#[from_request(via(axum::Json), rejection(ApiError))]
pub struct ApiJson<T>(pub T);

/// `axum::extract::Path` with errors in the API's format.
#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Path), rejection(ApiError))]
pub struct ApiPath<T>(pub T);

/// `axum::extract::Query` with errors in the API's format.
#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Query), rejection(ApiError))]
pub struct ApiQuery<T>(pub T);

pub fn router(state: AppState) -> Router {
    let chunk_lists = DefaultBodyLimit::max(MAX_JSON_BODY);
    Router::new()
        .route("/v1/tree", get(tree::tree))
        .route("/v1/resolve", get(tree::resolve))
        .route("/v1/nodes", post(nodes::create))
        .route(
            "/v1/nodes/{node_id}",
            get(nodes::get).patch(nodes::update).delete(nodes::delete),
        )
        .route("/v1/nodes/{node_id}/undelete", post(nodes::undelete))
        .route("/v1/nodes/{node_id}/content", get(files::read).put(files::write))
        .route("/v1/nodes/{node_id}/versions", get(files::versions))
        .route("/v1/nodes/{node_id}/restore", post(files::restore))
        .route("/v1/nodes/{node_id}/manifest", get(files::manifest))
        .route("/v1/nodes/{node_id}/download-link", post(downloads::create))
        .route("/v1/downloads/{ticket}", get(downloads::download))
        .route("/v1/files", post(files::create))
        .route("/v1/uploads", post(sync::uploads).layer(chunk_lists))
        .route("/v1/chunks/{hash}", get(sync::get_chunk).put(sync::put_chunk))
        .route("/v1/commit", post(sync::commit).layer(chunk_lists))
        .route("/v1/feed", get(feed::feed))
        .route("/v1/live", get(live::socket))
        .route("/v1/grep", post(grep::grep))
        .route("/v1/grep/plan", post(grep::plan))
        .route("/internal/v1/workspaces", post(internal::create_workspace))
        .route(
            "/internal/v1/workspaces/{workspace_id}/roots",
            get(internal::roots).post(internal::create_root),
        )
        .route(
            "/internal/v1/workspaces/{workspace_id}/roots/{root_id}",
            patch(internal::rename_root).delete(internal::archive_root),
        )
        .route("/internal/v1/workspaces/{workspace_id}/usage", get(internal::usage))
        .route(
            "/internal/v1/workspaces/{workspace_id}/repo-folders/{node_id}",
            put(internal::mark_repo_folder).delete(internal::unmark_repo_folder),
        )
        .route("/internal/v1/storage-key", get(storage_key::versions))
        .route("/internal/v1/storage-key/export", post(storage_key::export))
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .layer(
            TraceLayer::new_for_http()
                // The path only: the feed's query string holds the access token. A download
                // link's ticket is left out of it too.
                .make_span_with(|request: &Request<Body>| {
                    tracing::info_span!("request", method = %request.method(), path = %logged_path(request.uri().path()))
                })
                .on_response(DefaultOnResponse::new().level(Level::INFO)),
        )
        // Added after the trace layer, so the healthcheck every few seconds isn't logged.
        .route("/health", get(health))
        .with_state(state)
}

/// The path a request is logged with: a download link's (`/v1/downloads/<ticket>`, in any
/// letter case) without its ticket, which lets anyone fetch the file until it expires.
fn logged_path(path: &str) -> &str {
    let prefix = crate::downloads::PATH_PREFIX;
    match path.get(..prefix.len()) {
        Some(start) if start.eq_ignore_ascii_case(prefix) => "/v1/downloads/…",
        _ => path,
    }
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn not_found() -> ApiError {
    ApiError::not_found("No such route")
}

async fn method_not_allowed() -> ApiError {
    ApiError::new(
        StatusCode::METHOD_NOT_ALLOWED,
        "invalid",
        "Method not allowed",
    )
}

const OCTET_STREAM: &str = "application/octet-stream";

/// Checks a media type given by a client.
pub(crate) fn check_media_type(text: &str) -> ApiResult<String> {
    let text = text.trim();
    if text.len() > 255 || text.parse::<mime::Mime>().is_err() {
        return Err(ApiError::invalid(format!("\"{text}\" is not a media type")));
    }
    Ok(text.to_string())
}

/// Content types that say nothing about a file: what clients send when they don't know
/// (`application/octet-stream`), and curl's default for `--data-binary`.
const UNKNOWN_TYPES: [&str; 2] = [OCTET_STREAM, "application/x-www-form-urlencoded"];

const TYPESCRIPT: &str = "text/typescript";

/// TypeScript's endings are a video's too, and browsers and systems name that type. In a
/// workspace they are code: people read it and agents search it.
pub(crate) fn is_typescript(name: &str) -> bool {
    let extension = name.rsplit_once('.').map(|(_, extension)| extension);
    extension.is_some_and(|e| {
        ["ts", "mts", "cts"]
            .iter()
            .any(|each| e.eq_ignore_ascii_case(each))
    })
}

/// The media type of new content: the request's `Content-Type`, else a guess from the file
/// name, else the previous version's, else `application/octet-stream`. The types in
/// [`UNKNOWN_TYPES`] count as no `Content-Type`.
pub(crate) fn pick_media_type(
    content_type: Option<&HeaderValue>,
    name: &str,
    previous: Option<&str>,
) -> ApiResult<String> {
    if let Some(value) = content_type {
        let text = value
            .to_str()
            .map_err(|_| ApiError::invalid("Content-Type is not readable"))?;
        if !text.trim().is_empty() {
            let checked = check_media_type(text)?;
            let generic = checked
                .parse::<mime::Mime>()
                .is_ok_and(|m| UNKNOWN_TYPES.contains(&m.essence_str()));
            if !generic && !(checked.starts_with("video/") && is_typescript(name)) {
                return Ok(checked);
            }
        }
    }
    if is_typescript(name) {
        return Ok(TYPESCRIPT.to_string());
    }
    if let Some(guess) = mime_guess::from_path(name).first() {
        return Ok(guess.essence_str().to_string());
    }
    Ok(previous.unwrap_or(OCTET_STREAM).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logged_paths() {
        assert_eq!(
            logged_path("/v1/downloads/eyJhbGciOiJIUzI1NiJ9.e30.c2ln"),
            "/v1/downloads/…"
        );
        assert_eq!(logged_path("/V1/Downloads/eyJ.e30.c2ln"), "/v1/downloads/…");
        assert_eq!(logged_path("/v1/downloads/"), "/v1/downloads/…");
        assert_eq!(logged_path("/v1/downloads"), "/v1/downloads");
        assert_eq!(logged_path("/v1/tree"), "/v1/tree");
        assert_eq!(logged_path("/"), "/");
    }

    #[test]
    fn media_types() {
        let header = |v: &'static str| HeaderValue::from_static(v);
        assert_eq!(
            pick_media_type(Some(&header("text/plain")), "a.md", None).unwrap(),
            "text/plain"
        );
        assert_eq!(
            pick_media_type(None, "plan.md", None).unwrap(),
            "text/markdown"
        );
        assert_eq!(
            pick_media_type(Some(&header("application/octet-stream")), "photo.png", None).unwrap(),
            "image/png"
        );
        assert_eq!(
            pick_media_type(None, "Makefile", Some("text/x-makefile")).unwrap(),
            "text/x-makefile"
        );
        assert_eq!(pick_media_type(None, "blob", None).unwrap(), OCTET_STREAM);
        assert_eq!(
            pick_media_type(
                Some(&header("application/x-www-form-urlencoded")),
                "plan.md",
                None
            )
            .unwrap(),
            "text/markdown"
        );
        assert!(pick_media_type(Some(&header("not a type")), "a", None).is_err());
        // TypeScript, whatever its ending is taken for.
        for name in ["app.ts", "vite.config.mts", "Old.CTS"] {
            for given in [None, Some("video/mp2t"), Some("video/vnd.dlna.mpeg-tts")] {
                let given = given.map(header);
                assert_eq!(
                    pick_media_type(given.as_ref(), name, None).unwrap(),
                    "text/typescript"
                );
            }
        }
        assert_eq!(
            pick_media_type(Some(&header("text/plain")), "app.ts", None).unwrap(),
            "text/plain"
        );
        assert_eq!(
            pick_media_type(Some(&header("video/mp4")), "clip.mp4", None).unwrap(),
            "video/mp4"
        );
    }
}
