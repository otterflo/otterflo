//! Storage tokens for the daemon (`contracts/workspace-view.md`, "Tokens"). The view never
//! holds a session or an API key: it asks a callback for each token, so whatever runs it (the
//! runner, in the end) decides what the token allows, and revoking is answering "not signed
//! in".
//!
//! - **A URL** (`--token-url`): `POST <url>` with `{}`; `200` `{ "token", "storageUrl"? }`.
//!   `401` or `403` means not signed in.
//! - **A file** (`--token-file`): `{ "token", "storageUrl"? }` or the bare token, read again
//!   on every refresh. Missing or empty means not signed in. Replace it whole (write a new file,
//!   then rename it over the old one).
//!
//! `--storage-url` replaces the answer's `storageUrl`: inside a sandbox, the storage proxy.

use std::path::PathBuf;
use std::time::Duration;

use otterflo_sync::{Credentials, CredentialsError, StorageToken, TokenRequest};
use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TokenSource {
    Url(String),
    File(PathBuf),
}

pub struct CallbackCredentials {
    source: TokenSource,
    storage_url: Option<String>,
    http: reqwest::Client,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    token: String,
    #[serde(default)]
    storage_url: Option<String>,
}

fn not_signed_in(message: impl Into<String>) -> CredentialsError {
    CredentialsError::NotSignedIn {
        message: message.into(),
    }
}

fn failed(message: impl Into<String>) -> CredentialsError {
    CredentialsError::Failed {
        message: message.into(),
    }
}

/// `{ token, storageUrl? }`, or a bare token.
fn parse(text: &str) -> Result<Answer, CredentialsError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(not_signed_in("no storage token"));
    }
    if text.starts_with('{') {
        return serde_json::from_str(text).map_err(|err| {
            failed(format!(
                "the token answer isn't {{ token, storageUrl }}: {err}"
            ))
        });
    }
    Ok(Answer {
        token: text.to_string(),
        storage_url: None,
    })
}

impl CallbackCredentials {
    pub fn new(source: TokenSource, storage_url: Option<String>) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("otterflo-fuse/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("an HTTP client");
        Self {
            source,
            storage_url: storage_url.map(|u| u.trim_end_matches('/').to_string()),
            http,
        }
    }

    async fn answer(&self) -> Result<Answer, CredentialsError> {
        match &self.source {
            TokenSource::File(path) => match tokio::fs::read_to_string(path).await {
                Ok(text) => parse(&text),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                    Err(not_signed_in(format!("{} is gone", path.display())))
                }
                Err(err) => Err(failed(format!("{}: {err}", path.display()))),
            },
            TokenSource::Url(url) => {
                let response = self
                    .http
                    .post(url)
                    .json(&serde_json::json!({}))
                    .send()
                    .await
                    .map_err(|err| {
                        failed(format!(
                            "the token callback can't be reached ({})",
                            err.without_url()
                        ))
                    })?;
                let status = response.status().as_u16();
                let text = response.text().await.unwrap_or_default();
                match status {
                    200..=299 => parse(&text),
                    401 | 403 => Err(not_signed_in(format!(
                        "the token callback answered {status}"
                    ))),
                    _ => Err(failed(format!("the token callback answered {status}"))),
                }
            }
        }
    }
}

#[async_trait::async_trait]
impl Credentials for CallbackCredentials {
    async fn storage_token(&self, _: TokenRequest) -> Result<StorageToken, CredentialsError> {
        let answer = self.answer().await?;
        let storage_url = self
            .storage_url
            .clone()
            .or(answer.storage_url)
            .ok_or_else(|| failed("no storage URL: pass --storage-url"))?;
        Ok(StorageToken {
            token: answer.token,
            storage_url,
        })
    }

    async fn move_ticket(&self, _: String, _: String) -> Result<String, CredentialsError> {
        Err(failed("the view never moves across team folders"))
    }
}

/// Other credentials, with `storageUrl` replaced (development: an API key's tokens name the
/// public storage address, which a container on the dev stack's network reaches by another).
pub struct WithStorageUrl {
    pub inner: std::sync::Arc<dyn Credentials>,
    pub storage_url: String,
}

#[async_trait::async_trait]
impl Credentials for WithStorageUrl {
    async fn storage_token(&self, request: TokenRequest) -> Result<StorageToken, CredentialsError> {
        let mut token = self.inner.storage_token(request).await?;
        token.storage_url = self.storage_url.trim_end_matches('/').to_string();
        Ok(token)
    }

    async fn move_ticket(&self, node: String, parent: String) -> Result<String, CredentialsError> {
        self.inner.move_ticket(node, parent).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> TokenRequest {
        TokenRequest {
            agent: None,
            device: None,
        }
    }

    #[tokio::test]
    async fn a_token_file_is_read_again_each_time() {
        let dir = crate::testing::scratch();
        let file = dir.join("token.json");
        let credentials = CallbackCredentials::new(
            TokenSource::File(file.clone()),
            Some("http://storage.test/".into()),
        );
        assert!(matches!(
            credentials.storage_token(request()).await,
            Err(CredentialsError::NotSignedIn { .. })
        ));
        std::fs::write(
            &file,
            r#"{"token":"a.b.c","storageUrl":"http://elsewhere"}"#,
        )
        .unwrap();
        let token = credentials.storage_token(request()).await.unwrap();
        assert_eq!(token.token, "a.b.c");
        assert_eq!(
            token.storage_url, "http://storage.test",
            "--storage-url wins"
        );
        std::fs::write(&file, "d.e.f\n").unwrap();
        assert_eq!(
            credentials.storage_token(request()).await.unwrap().token,
            "d.e.f"
        );
        std::fs::write(&file, "").unwrap();
        assert!(matches!(
            credentials.storage_token(request()).await,
            Err(CredentialsError::NotSignedIn { .. })
        ));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_token_url_answers_or_refuses() {
        use axum::http::StatusCode;
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, Ordering};
        let revoked = Arc::new(AtomicBool::new(false));
        let flag = revoked.clone();
        let app = axum::Router::new().route(
            "/token",
            axum::routing::post(move || {
                let flag = flag.clone();
                async move {
                    if flag.load(Ordering::Relaxed) {
                        Err(StatusCode::FORBIDDEN)
                    } else {
                        Ok(axum::Json(serde_json::json!({
                            "token": "x.y.z", "storageUrl": "http://storage.test"
                        })))
                    }
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/token", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let credentials = CallbackCredentials::new(TokenSource::Url(url), None);
        let token = credentials.storage_token(request()).await.unwrap();
        assert_eq!(
            (token.token.as_str(), token.storage_url.as_str()),
            ("x.y.z", "http://storage.test")
        );
        revoked.store(true, Ordering::Relaxed);
        assert!(matches!(
            credentials.storage_token(request()).await,
            Err(CredentialsError::NotSignedIn { .. })
        ));
        let unreachable =
            CallbackCredentials::new(TokenSource::Url("http://127.0.0.1:9/token".into()), None);
        assert!(matches!(
            unreachable.storage_token(request()).await,
            Err(CredentialsError::Failed { .. })
        ));
    }
}
