//! A small S3 for the storage check's tests: PUT, GET (with Range), HEAD and DeleteObjects on
//! path-style URLs, kept in memory, answering with the failures a test asks for. It checks no
//! signatures, but records which access key and session token each request was signed with.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::header::{CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, LAST_MODIFIED, RANGE};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::Response;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Put,
    Get,
    Head,
    Delete,
}

#[derive(Default)]
pub struct FakeS3 {
    objects: Mutex<HashMap<String, Bytes>>,
    failures: Mutex<Vec<(Op, u16, String, String)>>,
    /// DeleteObjects answers 200 with a per-key error of this code.
    key_errors: Mutex<Option<String>>,
    /// GET answers a range request with the whole object (200).
    pub ignore_ranges: AtomicBool,
    /// GET flips the first byte.
    pub corrupt_reads: AtomicBool,
    /// Each request's access key ID and session token (`x-amz-security-token`).
    signed: Mutex<Vec<(String, Option<String>)>>,
}

impl FakeS3 {
    /// Starts one on a free port; returns it and its address (`http://127.0.0.1:<port>`).
    pub async fn start() -> (Arc<Self>, String) {
        let fake = Arc::new(Self::default());
        let app = Router::new().fallback(handle).with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (fake, format!("http://{address}"))
    }

    /// Every `op` request answers `status` with an S3 error body.
    pub fn fail(&self, op: Op, status: u16, code: &str, message: &str) {
        self.failures
            .lock()
            .unwrap()
            .push((op, status, code.into(), message.into()));
    }

    pub fn fail_delete_keys(&self, code: &str) {
        *self.key_errors.lock().unwrap() = Some(code.into());
    }

    /// The keys stored, `<bucket>/<key>`.
    pub fn keys(&self) -> Vec<String> {
        self.objects.lock().unwrap().keys().cloned().collect()
    }

    /// An object's bytes, by `<bucket>/<key>`.
    pub fn object(&self, key: &str) -> Option<Bytes> {
        self.objects.lock().unwrap().get(key).cloned()
    }

    /// The access key IDs and session tokens requests were signed with, oldest first; clears them.
    pub fn take_signed(&self) -> Vec<(String, Option<String>)> {
        std::mem::take(&mut *self.signed.lock().unwrap())
    }
}

fn error(status: u16, code: &str, message: &str) -> Response {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/xml")
        .body(Body::from(format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\
             <Error><Code>{code}</Code><Message>{message}</Message></Error>"
        )))
        .unwrap()
}

/// `bytes=<start>-<end>` (end inclusive), or `bytes=<start>-`.
fn range(headers: &HeaderMap, len: usize) -> Option<(usize, usize)> {
    let value = headers.get(RANGE)?.to_str().ok()?.strip_prefix("bytes=")?;
    let (start, end) = value.split_once('-')?;
    let start: usize = start.parse().ok()?;
    let end: usize = match end {
        "" => len.checked_sub(1)?,
        end => end.parse::<usize>().ok()?.min(len.checked_sub(1)?),
    };
    (start <= end).then_some((start, end))
}

async fn handle(
    State(fake): State<Arc<FakeS3>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let key = uri.path().trim_start_matches('/').to_string();
    let key_id = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split("Credential=").nth(1))
        .and_then(|v| v.split('/').next())
        .map(String::from);
    if let Some(key_id) = key_id {
        let token = headers
            .get("x-amz-security-token")
            .and_then(|v| v.to_str().ok())
            .map(String::from);
        fake.signed.lock().unwrap().push((key_id, token));
    }
    let op = match (&method, uri.query()) {
        (&Method::POST, Some(query)) if query.starts_with("delete") => Op::Delete,
        (&Method::PUT, _) => Op::Put,
        (&Method::GET, _) => Op::Get,
        (&Method::HEAD, _) => Op::Head,
        _ => return error(405, "MethodNotAllowed", "not in the fake"),
    };
    let failure = fake
        .failures
        .lock()
        .unwrap()
        .iter()
        .find(|(failing, ..)| *failing == op)
        .cloned();
    if let Some((_, status, code, message)) = failure {
        return error(status, &code, &message);
    }
    match op {
        Op::Put => {
            fake.objects.lock().unwrap().insert(key, body);
            Response::builder()
                .status(StatusCode::OK)
                .header(ETAG, "\"fake-etag\"")
                .body(Body::empty())
                .unwrap()
        }
        Op::Get | Op::Head => {
            let Some(mut data) = fake.objects.lock().unwrap().get(&key).cloned() else {
                return error(404, "NoSuchKey", "The specified key does not exist.");
            };
            if fake.corrupt_reads.load(Ordering::SeqCst) && !data.is_empty() {
                let mut flipped = data.to_vec();
                flipped[0] ^= 0xff;
                data = Bytes::from(flipped);
            }
            let total = data.len();
            let mut response = Response::builder()
                .header(ETAG, "\"fake-etag\"")
                .header(LAST_MODIFIED, "Sat, 28 Nov 2026 00:00:00 GMT");
            let wanted = (!fake.ignore_ranges.load(Ordering::SeqCst))
                .then(|| range(&headers, total))
                .flatten();
            if let Some((start, end)) = wanted {
                data = data.slice(start..end + 1);
                response = response
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(CONTENT_RANGE, format!("bytes {start}-{end}/{total}"));
            } else {
                response = response.status(StatusCode::OK);
            }
            response = response.header(CONTENT_LENGTH, data.len());
            if op == Op::Head {
                return response.body(Body::empty()).unwrap();
            }
            response.body(Body::from(data)).unwrap()
        }
        Op::Delete => {
            let text = String::from_utf8_lossy(&body).into_owned();
            let bucket = key.trim_end_matches('/').to_string();
            let mut result =
                String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?><DeleteResult>");
            let key_error = fake.key_errors.lock().unwrap().clone();
            for part in text.split("<Key>").skip(1) {
                let Some(name) = part.split("</Key>").next() else {
                    continue;
                };
                match &key_error {
                    Some(code) => result.push_str(&format!(
                        "<Error><Key>{name}</Key><Code>{code}</Code><Message>denied</Message></Error>"
                    )),
                    None => {
                        fake.objects
                            .lock()
                            .unwrap()
                            .remove(&format!("{bucket}/{name}"));
                        result.push_str(&format!("<Deleted><Key>{name}</Key></Deleted>"));
                    }
                }
            }
            result.push_str("</DeleteResult>");
            Response::builder()
                .status(StatusCode::OK)
                .header(CONTENT_TYPE, "application/xml")
                .body(Body::from(result))
                .unwrap()
        }
    }
}
