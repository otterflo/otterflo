//! A download link's ticket never reaches the service's logs (`contracts/access-token.md`,
//! "Download links"). Alone in its test binary: tracing caches which log lines are on per call
//! site, and tests running on other threads at the same time can leave a line cached as off.

mod common;

use std::io;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Method, StatusCode};
use common::*;

/// Collects what the service logs.
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl io::Write for Captured {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// A `GET` with no token.
async fn get(app: &TestApp, uri: String) -> TestResponse {
    app.send(Method::GET, &uri, None, None, Body::empty()).await
}

#[tokio::test]
async fn tickets_stay_out_of_the_logs() {
    // Everything logged on this thread, at every level. A current-thread runtime runs the
    // service here too. Set before the service starts, so every call site sees it.
    let captured = Captured::default();
    let writer = captured.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || writer.clone())
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);

    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let plan = app.upload(&token, root, "plan.md", None, b"# Plan").await;
    let plan_id = id(&plan["node"]["id"]);

    let minted = app
        .send(
            Method::POST,
            &format!("/v1/nodes/{plan_id}/download-link"),
            Some(&token),
            None,
            Body::empty(),
        )
        .await;
    assert_eq!(minted.status, StatusCode::OK, "{}", minted.text());
    let good = minted.json()["ticket"].as_str().unwrap().to_string();
    assert_eq!(
        get(&app, format!("/v1/downloads/{good}")).await.status,
        StatusCode::OK
    );
    // A bad signature, refused.
    let (signed, signature) = good.rsplit_once('.').unwrap();
    let forged = format!("{signed}.{}", signature.chars().rev().collect::<String>());
    let refused = get(&app, format!("/v1/downloads/{forged}")).await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN);
    assert_eq!(refused.error_code(), "invalid_download_link");
    // Paths no route matches, still with the ticket in them.
    assert_eq!(
        get(&app, format!("/V1/DOWNLOADS/{good}")).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        get(&app, format!("/v1/downloads/{good}/more")).await.status,
        StatusCode::NOT_FOUND
    );
    drop(guard);

    let logs = String::from_utf8(captured.0.lock().unwrap().clone()).unwrap();
    assert!(
        logs.contains("path=/v1/downloads/…"),
        "the request span names the route:\n{logs}"
    );
    assert!(
        logs.contains(&format!("path=/v1/nodes/{plan_id}/download-link")),
        "the mint is logged:\n{logs}"
    );
    for part in good.split('.').chain(forged.split('.')) {
        assert!(
            !logs.contains(part),
            "part of a ticket is in the logs:\n{logs}"
        );
    }
}
