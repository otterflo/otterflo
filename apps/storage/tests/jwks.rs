//! Signing keys fetched from the product API (`JWKS_URL`): a key it stops publishing stops
//! working, a slow or failing key server holds no request up, and while the keys can't be
//! fetched the ones fetched before stay in use.

mod common;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::Router;
use axum::extract::State;
use axum::routing::get;
use common::{AUDIENCE, ISSUER};
use otterflo_storage::auth::{TokenError, TokenVerifier};
use otterflo_storage::dev::{DevSigner, TokenSpec};
use uuid::Uuid;

/// What the key server publishes, and whether it stops answering.
#[derive(Clone, Default)]
struct KeyServer {
    published: Arc<Mutex<String>>,
    hangs: Arc<AtomicBool>,
}

impl KeyServer {
    fn publish(&self, json: String) {
        *self.published.lock().unwrap() = json;
    }
}

/// Serves the key set; returns its URL.
async fn serve(server: KeyServer) -> String {
    let app = Router::new()
        .route(
            "/jwks",
            get(|State(server): State<KeyServer>| async move {
                if server.hangs.load(Ordering::SeqCst) {
                    std::future::pending::<()>().await;
                }
                server.published.lock().unwrap().clone()
            }),
        )
        .with_state(server);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/jwks", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

/// The verifier's answer for `token` once it settles (a refresh runs in the background).
async fn settles_to(verifier: &TokenVerifier, token: &str, expected: TokenError) {
    for _ in 0..40 {
        if verifier.verify(token).await.err() == Some(expected.clone()) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the token never got {expected:?}");
}

#[tokio::test]
async fn keys_the_api_drops_stop_working() {
    let old = DevSigner::generate().unwrap();
    let new = DevSigner::generate().unwrap();
    let server = KeyServer::default();
    server.publish(old.jwks_json());
    let verifier = TokenVerifier::remote(serve(server.clone()).await, ISSUER, AUDIENCE)
        .unwrap()
        .with_max_key_age(Duration::from_millis(300));
    let spec = TokenSpec::new(Uuid::new_v4());
    let old_token = old.mint(&spec).unwrap();
    let new_token = new.mint(&spec).unwrap();
    assert!(verifier.verify(&old_token).await.is_ok());

    // The API rotates the old key out. The cached set is used until it is old enough, then
    // fetched again, and the old key stops working.
    server.publish(new.jwks_json());
    assert!(verifier.verify(&old_token).await.is_ok());
    tokio::time::sleep(Duration::from_millis(400)).await;
    settles_to(&verifier, &old_token, TokenError::UnknownKey).await;
    assert!(verifier.verify(&new_token).await.is_ok());

    // The key set can't be fetched: the keys fetched before keep working.
    server.publish("not a key set".into());
    tokio::time::sleep(Duration::from_millis(400)).await;
    for _ in 0..3 {
        assert!(verifier.verify(&new_token).await.is_ok());
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn a_key_server_that_hangs_holds_no_request_up() {
    let signer = DevSigner::generate().unwrap();
    let server = KeyServer::default();
    server.publish(signer.jwks_json());
    let verifier = TokenVerifier::remote(serve(server.clone()).await, ISSUER, AUDIENCE)
        .unwrap()
        .with_max_key_age(Duration::from_millis(300));
    let token = signer.mint(&TokenSpec::new(Uuid::new_v4())).unwrap();
    assert!(verifier.verify(&token).await.is_ok());

    // The API accepts connections but stops answering, and the cached set gets old.
    server.hangs.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(400)).await;
    let started = Instant::now();
    for _ in 0..10 {
        assert!(verifier.verify(&token).await.is_ok());
    }
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "requests waited {:?} for the key server",
        started.elapsed()
    );
}
