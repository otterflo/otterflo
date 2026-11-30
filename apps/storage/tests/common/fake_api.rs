//! A fake of the product API's `POST /internal/cloud/storage-credentials`
//! (`contracts/object-storage.md`, "Otterflo Cloud credentials"), for `STORAGE_BACKEND=
//! otterflo-cloud`'s tests. It answers what the test sets: credentials, or an error.

use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use axum::Router;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use chrono::{DateTime, Utc};
use serde_json::{Value, json};

/// The token the fake takes (`SERVICE_TOKEN`).
pub const TOKEN: &str = "test-service-token";

/// What the route answers next.
#[derive(Clone)]
pub enum Answer {
    Grant {
        endpoint: String,
        bucket: String,
        key_id: String,
        token: String,
        expires_at: DateTime<Utc>,
    },
    Error {
        status: u16,
        code: String,
        message: String,
    },
}

pub struct FakeApi {
    answer: Mutex<Answer>,
    calls: AtomicUsize,
}

impl FakeApi {
    /// Starts one on a free port; returns it and its address (`http://127.0.0.1:<port>`).
    pub async fn start(answer: Answer) -> (Arc<Self>, String) {
        let fake = Arc::new(Self {
            answer: Mutex::new(answer),
            calls: AtomicUsize::new(0),
        });
        let app = Router::new()
            .route("/internal/cloud/storage-credentials", post(credentials))
            .with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (fake, format!("http://{address}"))
    }

    pub fn answer(&self, answer: Answer) {
        *self.answer.lock().unwrap() = answer;
    }

    /// Requests so far.
    pub fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

/// Credentials for `bucket` at `endpoint`, signed with `key_id`, until `expires_at`.
pub fn grant(endpoint: &str, bucket: &str, key_id: &str, expires_at: DateTime<Utc>) -> Answer {
    Answer::Grant {
        endpoint: endpoint.into(),
        bucket: bucket.into(),
        key_id: key_id.into(),
        token: format!("session-for-{key_id}"),
        expires_at,
    }
}

pub fn error(status: u16, code: &str, message: &str) -> Answer {
    Answer::Error {
        status,
        code: code.into(),
        message: message.into(),
    }
}

async fn credentials(
    State(fake): State<Arc<FakeApi>>,
    headers: HeaderMap,
    body: String,
) -> Response {
    fake.calls.fetch_add(1, Ordering::SeqCst);
    let authorized = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == format!("Bearer {TOKEN}"));
    if !authorized {
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(json!({ "error": { "code": "unauthorized", "message": "Send the storage service token." } })),
        )
            .into_response();
    }
    assert_eq!(
        serde_json::from_str::<Value>(&body).ok(),
        Some(json!({})),
        "the storage service sends an empty object"
    );
    match fake.answer.lock().unwrap().clone() {
        Answer::Grant {
            endpoint,
            bucket,
            key_id,
            token,
            expires_at,
        } => (
            [("cache-control", "no-store")],
            axum::Json(json!({
                "endpoint": endpoint,
                "bucket": bucket,
                "region": "auto",
                "accessKeyId": key_id,
                "secretAccessKey": "fake-secret",
                "sessionToken": token,
                "expiresAt": expires_at,
            })),
        )
            .into_response(),
        Answer::Error {
            status,
            code,
            message,
        } => (
            StatusCode::from_u16(status).unwrap(),
            axum::Json(json!({ "error": { "code": code, "message": message } })),
        )
            .into_response(),
    }
}
