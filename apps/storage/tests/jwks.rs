//! Signing keys fetched from the product API (`JWKS_URL`): a key it stops publishing stops
//! working, and while the keys can't be fetched the ones fetched before stay in use.

mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::extract::State;
use axum::routing::get;
use common::{AUDIENCE, ISSUER};
use otterflo_storage::auth::{TokenError, TokenVerifier};
use otterflo_storage::dev::{DevSigner, TokenSpec};
use uuid::Uuid;

type Published = Arc<Mutex<String>>;

/// Serves whatever is in `published` as the key set; returns its URL.
async fn serve(published: Published) -> String {
    let app = Router::new()
        .route(
            "/jwks",
            get(|State(keys): State<Published>| async move { keys.lock().unwrap().clone() }),
        )
        .with_state(published);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/jwks", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

#[tokio::test]
async fn keys_the_api_drops_stop_working() {
    let old = DevSigner::generate().unwrap();
    let new = DevSigner::generate().unwrap();
    let published: Published = Arc::new(Mutex::new(old.jwks_json()));
    let url = serve(published.clone()).await;
    let verifier = TokenVerifier::remote(url, ISSUER, AUDIENCE)
        .unwrap()
        .with_max_key_age(Duration::from_millis(300));
    let spec = TokenSpec::new(Uuid::new_v4());
    let old_token = old.mint(&spec).unwrap();
    let new_token = new.mint(&spec).unwrap();
    assert!(verifier.verify(&old_token).await.is_ok());

    // The API rotates the old key out. The cached set is used until it is old enough.
    *published.lock().unwrap() = new.jwks_json();
    assert!(verifier.verify(&old_token).await.is_ok());
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(
        verifier.verify(&old_token).await.unwrap_err(),
        TokenError::UnknownKey
    );
    assert!(verifier.verify(&new_token).await.is_ok());

    // The key set can't be fetched: the keys fetched before keep working.
    *published.lock().unwrap() = "not a key set".into();
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(verifier.verify(&new_token).await.is_ok());
}
