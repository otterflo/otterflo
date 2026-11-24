//! Download links (`contracts/access-token.md`, "Download links"; `contracts/storage-api.yaml`,
//! `POST /v1/nodes/{nodeId}/download-link` and `GET /v1/downloads/{ticket}`).

mod common;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use common::*;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use otterflo_chunk::{Hash, Layout, scan};
use serde_json::{Value, json};
use uuid::Uuid;

/// The key the contract says tickets are signed with, derived here on its own.
fn link_key() -> [u8; 32] {
    blake3::derive_key(
        "otterflo-storage 2026-11-24 download links",
        SERVICE_TOKEN.as_bytes(),
    )
}

fn sign_hs256(key: &[u8], claims: &Value) -> String {
    let mut header = Header::new(Algorithm::HS256);
    header.typ = Some("JWT".into());
    jsonwebtoken::encode(&header, claims, &EncodingKey::from_secret(key).unwrap()).unwrap()
}

/// The claims of a download ticket as the storage service makes them.
fn link_claims(app: &TestApp, node: Uuid, version: i32) -> Value {
    let now = jsonwebtoken::get_current_timestamp();
    json!({
        "iss": "otterflo-storage",
        "aud": "otterflo-storage:download",
        "sub": app.spec().user_id,
        "ws": app.workspace_id,
        "node": node,
        "ver": version,
        "iat": now,
        "exp": now + 120,
        "jti": Uuid::new_v4(),
    })
}

async fn mint(app: &TestApp, token: &str, node: Uuid, query: &str) -> TestResponse {
    app.send(
        Method::POST,
        &format!("/v1/nodes/{node}/download-link{query}"),
        Some(token),
        None,
        Body::empty(),
    )
    .await
}

/// Mints a link and returns its ticket.
async fn new_ticket(app: &TestApp, token: &str, node: Uuid) -> String {
    let response = mint(app, token, node, "").await;
    assert_eq!(response.status, StatusCode::OK, "{}", response.text());
    response.json()["ticket"].as_str().unwrap().to_string()
}

/// `GET /v1/downloads/{ticket}` with no token.
async fn download(app: &TestApp, ticket: &str) -> TestResponse {
    app.send(
        Method::GET,
        &format!("/v1/downloads/{ticket}"),
        None,
        None,
        Body::empty(),
    )
    .await
}

fn refused(response: &TestResponse, what: &str) {
    assert_eq!(response.status, StatusCode::FORBIDDEN, "{what}");
    assert_eq!(response.error_code(), "invalid_download_link", "{what}");
}

#[tokio::test]
async fn minting_a_link() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plan = app
        .upload(&token, marketing, "plan.md", None, b"# Plan")
        .await;
    let plan_id = id(&plan["node"]["id"]);
    let budget = app
        .upload(&token, finance, "budget.csv", None, b"a,b")
        .await;
    let budget_id = id(&budget["node"]["id"]);

    // Every field of DownloadLink.
    let before = jsonwebtoken::get_current_timestamp();
    let response = mint(&app, &token, plan_id, "").await;
    assert_eq!(response.status, StatusCode::OK, "{}", response.text());
    let link = response.json();
    let ticket = link["ticket"].as_str().unwrap();
    assert_eq!(link["path"], format!("/v1/downloads/{ticket}"));
    assert_eq!(link["name"], "plan.md");
    assert_eq!(link["mediaType"], "text/markdown");
    assert_eq!(link["size"], 6);
    assert_eq!(link["version"], 1);
    let expires = chrono::DateTime::parse_from_rfc3339(link["expiresAt"].as_str().unwrap())
        .unwrap()
        .timestamp() as u64;
    assert!(
        (before + 119..=before + 122).contains(&expires),
        "{expires}"
    );

    // The ticket is the contract's JWT: HS256 with the derived key, and its claims.
    let header = jsonwebtoken::decode_header(ticket).unwrap();
    assert_eq!(header.alg, Algorithm::HS256);
    let mut validation = Validation::new(Algorithm::HS256);
    validation.set_issuer(&["otterflo-storage"]);
    validation.set_audience(&["otterflo-storage:download"]);
    let claims = jsonwebtoken::decode::<Value>(
        ticket,
        &DecodingKey::from_secret(&link_key()).unwrap(),
        &validation,
    )
    .unwrap()
    .claims;
    assert_eq!(claims["sub"], "u_dev");
    assert_eq!(id(&claims["ws"]), app.workspace_id);
    assert_eq!(id(&claims["node"]), plan_id);
    assert_eq!(claims["ver"], 1);
    assert_eq!(claims["exp"].as_u64().unwrap(), expires);
    assert_eq!(
        claims["exp"].as_u64().unwrap() - claims["iat"].as_u64().unwrap(),
        120
    );
    id(&claims["jti"]);
    // Two links for the same file are different tickets.
    assert_ne!(ticket, new_ticket(&app, &token, plan_id).await);

    // `read` on the file's root is needed: listing alone is 403, a root the token can't see 404.
    let lister = app.token_for(marketing, &["list"]);
    let response = mint(&app, &lister, plan_id, "").await;
    assert_eq!(response.status, StatusCode::FORBIDDEN);
    assert_eq!(response.error_code(), "forbidden");
    let reader = app.token_for(marketing, &["list", "read"]);
    assert_eq!(
        mint(&app, &reader, plan_id, "").await.status,
        StatusCode::OK
    );
    let response = mint(&app, &reader, budget_id, "").await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);
    assert_eq!(response.error_code(), "not_found");
    let none = app
        .send(
            Method::POST,
            &format!("/v1/nodes/{plan_id}/download-link"),
            None,
            None,
            Body::empty(),
        )
        .await;
    assert_eq!(none.status, StatusCode::UNAUTHORIZED);

    // Folders, unknown nodes, nodes in another workspace and unknown versions are 404.
    let folder = id(&app.folder(&token, marketing, "Drafts").await["id"]);
    for node in [folder, marketing, Uuid::new_v4()] {
        let response = mint(&app, &token, node, "").await;
        assert_eq!(response.status, StatusCode::NOT_FOUND, "{node}");
        assert_eq!(response.error_code(), "not_found");
    }
    let mut elsewhere = app.spec();
    elsewhere.workspace_id = Uuid::new_v4();
    let elsewhere = app.signer.mint(&elsewhere).unwrap();
    assert_eq!(
        mint(&app, &elsewhere, plan_id, "").await.status,
        StatusCode::NOT_FOUND
    );
    let response = mint(&app, &token, plan_id, "?version=2").await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);
    assert_eq!(
        mint(&app, &token, plan_id, "?version=0").await.status,
        StatusCode::BAD_REQUEST
    );

    // A deleted file has no link.
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{budget_id}"),
            Some(&token),
            None,
            Body::empty(),
        )
        .await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT);
    let response = mint(&app, &token, budget_id, "").await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn downloading_through_a_link() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Marketing").await;
    let v1 = b"# Launch plan\n".to_vec();
    let plan = app.upload(&token, root, "plan.md", None, &v1).await;
    let plan_id = id(&plan["node"]["id"]);
    let pinned = new_ticket(&app, &token, plan_id).await;

    // The file, as an attachment, with every header the contract lists.
    let got = download(&app, &pinned).await;
    assert_eq!(got.status, StatusCode::OK, "{}", got.text());
    assert_eq!(got.body, v1);
    assert_eq!(got.header("content-type"), "text/markdown");
    assert_eq!(
        got.header("content-disposition"),
        "attachment; filename=\"plan.md\"; filename*=UTF-8''plan.md"
    );
    assert_eq!(got.header("cache-control"), "private, no-store");
    assert_eq!(got.header("x-content-type-options"), "nosniff");
    assert_eq!(
        got.header("content-security-policy"),
        "sandbox; default-src 'none'"
    );
    assert_eq!(got.header("referrer-policy"), "no-referrer");
    assert_eq!(got.header("etag"), format!("\"{}\"", Hash::of(&v1)));
    assert_eq!(got.header("x-otterflo-version"), "1");
    assert_eq!(got.header("content-length"), v1.len().to_string());

    // As often as asked. An Authorization header is ignored, even a bad one.
    let with_auth = app
        .send(
            Method::GET,
            &format!("/v1/downloads/{pinned}"),
            Some("not-a-token"),
            None,
            Body::empty(),
        )
        .await;
    assert_eq!(with_auth.status, StatusCode::OK);
    assert_eq!(with_auth.body, v1);

    // Pinned: a newer save doesn't change what the link serves.
    let v2 = b"# Launch plan\n\nShip on Friday.\n".to_vec();
    let saved = app
        .send(
            Method::PUT,
            &format!("/v1/nodes/{plan_id}/content?baseVersion=1"),
            Some(&token),
            Some("text/markdown"),
            v2.clone(),
        )
        .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.text());
    let got = download(&app, &pinned).await;
    assert_eq!(got.body, v1);
    assert_eq!(got.header("x-otterflo-version"), "1");
    assert_eq!(got.header("etag"), format!("\"{}\"", Hash::of(&v1)));
    // A new link takes the latest; `?version=` pins an older one.
    let latest = mint(&app, &token, plan_id, "").await.json();
    assert_eq!(latest["version"], 2);
    assert_eq!(latest["size"], v2.len());
    let got = download(&app, latest["ticket"].as_str().unwrap()).await;
    assert_eq!(got.body, v2);
    assert_eq!(got.header("x-otterflo-version"), "2");
    let older = mint(&app, &token, plan_id, "?version=1").await.json();
    assert_eq!(older["version"], 1);
    assert_eq!(older["size"], v1.len());
    assert_eq!(
        download(&app, older["ticket"].as_str().unwrap()).await.body,
        v1
    );

    // The name is the file's name now.
    let renamed = app
        .json(
            Method::PATCH,
            &format!("/v1/nodes/{plan_id}"),
            &token,
            json!({ "name": "launch.md" }),
        )
        .await;
    assert_eq!(renamed.status, StatusCode::OK);
    assert_eq!(
        download(&app, &pinned).await.header("content-disposition"),
        "attachment; filename=\"launch.md\"; filename*=UTF-8''launch.md"
    );

    // A single Range, across chunk boundaries of a chunked file too.
    let large = random_bytes(11, 3 * 1024 * 1024 + 777);
    let big = app
        .upload(&token, root, "deck.bin", Some("application/pdf"), &large)
        .await;
    let big_ticket = new_ticket(&app, &token, id(&big["node"]["id"])).await;
    let whole = download(&app, &big_ticket).await;
    assert_eq!(whole.status, StatusCode::OK);
    assert!(whole.body == large, "the chunked file reads back identical");
    assert_eq!(whole.header("content-type"), "application/pdf");
    assert_eq!(whole.header("accept-ranges"), "bytes");
    let Layout::Chunks(chunks) = scan(&large[..]).unwrap().layout else {
        panic!("expected chunks")
    };
    let boundary = chunks[0].size as usize;
    let ranged = |ticket: &str, range: String| {
        Request::get(format!("/v1/downloads/{ticket}"))
            .header("range", range)
            .body(Body::empty())
            .unwrap()
    };
    let part = app
        .request(ranged(
            &big_ticket,
            format!("bytes={}-{}", boundary - 5, boundary + 4),
        ))
        .await;
    assert_eq!(part.status, StatusCode::PARTIAL_CONTENT);
    assert!(part.body == large[boundary - 5..boundary + 5]);
    assert_eq!(
        part.header("content-range"),
        format!("bytes {}-{}/{}", boundary - 5, boundary + 4, large.len())
    );
    assert_eq!(part.header("content-length"), "10");
    assert_eq!(
        part.header("content-disposition"),
        "attachment; filename=\"deck.bin\"; filename*=UTF-8''deck.bin"
    );
    assert_eq!(part.header("cache-control"), "private, no-store");
    let part = app.request(ranged(&pinned, "bytes=2-7".into())).await;
    assert_eq!(part.status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.body, v1[2..8]);
    let beyond = app.request(ranged(&pinned, "bytes=1000-".into())).await;
    assert_eq!(beyond.status, StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(
        beyond.header("content-range"),
        format!("bytes */{}", v1.len())
    );

    // Deleted since the link was made: 404, and the link ends.
    let deleted = app
        .send(
            Method::DELETE,
            &format!("/v1/nodes/{plan_id}"),
            Some(&token),
            None,
            Body::empty(),
        )
        .await;
    assert_eq!(deleted.status, StatusCode::NO_CONTENT);
    let gone = download(&app, &pinned).await;
    assert_eq!(gone.status, StatusCode::NOT_FOUND);
    assert_eq!(gone.error_code(), "not_found");
    assert_eq!(gone.header("cache-control"), "private, no-store");
}

#[tokio::test]
async fn refused_tickets() {
    let app = TestApp::new().await;
    let token = app.token();
    let marketing = app.root("Marketing").await;
    let finance = app.root("Finance").await;
    let plan = app
        .upload(&token, marketing, "plan.md", None, b"# Plan")
        .await;
    let plan_id = id(&plan["node"]["id"]);
    let good = new_ticket(&app, &token, plan_id).await;

    // Within the 5-second leeway a link still works; past it, it has expired.
    let now = jsonwebtoken::get_current_timestamp();
    let mut claims = link_claims(&app, plan_id, 1);
    claims["iat"] = json!(now - 120);
    claims["exp"] = json!(now - 1);
    assert_eq!(
        download(&app, &sign_hs256(&link_key(), &claims))
            .await
            .status,
        StatusCode::OK
    );
    claims["iat"] = json!(now - 150);
    claims["exp"] = json!(now - 30);
    let expired = download(&app, &sign_hs256(&link_key(), &claims)).await;
    refused(&expired, "expired");
    assert!(expired.text().contains("expired"), "{}", expired.text());

    // Badly signed: another service token's key, the raw service token, a changed claim.
    let other_key = blake3::derive_key(
        "otterflo-storage 2026-11-24 download links",
        b"another-service-token",
    );
    let claims = link_claims(&app, plan_id, 1);
    refused(
        &download(&app, &sign_hs256(&other_key, &claims)).await,
        "another key",
    );
    refused(
        &download(&app, &sign_hs256(SERVICE_TOKEN.as_bytes(), &claims)).await,
        "the raw service token as the key",
    );
    let parts: Vec<&str> = good.split('.').collect();
    let mut forged = link_claims(&app, Uuid::new_v4(), 1);
    forged["node"] = json!(plan_id);
    forged["ver"] = json!(7);
    let tampered = format!(
        "{}.{}.{}",
        parts[0],
        URL_SAFE_NO_PAD.encode(forged.to_string()),
        parts[2]
    );
    refused(&download(&app, &tampered).await, "a changed claim");
    let unsigned = format!(
        "{}.{}.",
        URL_SAFE_NO_PAD.encode(r#"{"alg":"none","typ":"JWT"}"#),
        URL_SAFE_NO_PAD.encode(claims.to_string())
    );
    refused(&download(&app, &unsigned).await, "alg none");

    // Signed with the right key, but not a download link: wrong audience or issuer.
    for (claim, value) in [
        ("aud", "otterflo-storage"),
        ("aud", "otterflo-storage:move"),
        ("iss", "otterflo-api"),
    ] {
        let mut claims = link_claims(&app, plan_id, 1);
        claims[claim] = json!(value);
        refused(
            &download(&app, &sign_hs256(&link_key(), &claims)).await,
            &format!("{claim} {value}"),
        );
    }
    let mut claims = link_claims(&app, plan_id, 1);
    claims.as_object_mut().unwrap().remove("exp");
    refused(
        &download(&app, &sign_hs256(&link_key(), &claims)).await,
        "no exp",
    );

    // Malformed.
    for bad in ["not-a-ticket", "a.b.c", "%FF%FE", "eyJ"] {
        refused(&download(&app, bad).await, bad);
    }

    // An access token or a move ticket is not a download link.
    refused(&download(&app, &token).await, "an access token");
    let other = app.folder(&token, finance, "Archive").await;
    let move_ticket = app.ticket(plan_id, marketing, id(&other["id"]), finance);
    refused(&download(&app, &move_ticket).await, "a move ticket");

    // Nor is a download link an access token or a move ticket.
    let as_token = app.get("/v1/tree", &good).await;
    assert_eq!(as_token.status, StatusCode::UNAUTHORIZED);
    assert_eq!(as_token.error_code(), "unauthorized");
    let as_content = app
        .get(&format!("/v1/nodes/{plan_id}/content"), &good)
        .await;
    assert_eq!(as_content.status, StatusCode::UNAUTHORIZED);
    let as_move = app
        .move_node(&token, plan_id, id(&other["id"]), Some(&good))
        .await;
    assert_eq!(as_move.status, StatusCode::FORBIDDEN);
    assert_eq!(as_move.error_code(), "invalid_move_ticket");

    // The good one still works.
    assert_eq!(download(&app, &good).await.status, StatusCode::OK);
}

#[tokio::test]
async fn content_disposition_keeps_every_name_intact() {
    let app = TestApp::new().await;
    let token = app.token();
    let root = app.root("Fernway Software").await;
    for (name, expected) in [
        (
            "Fernway \"Q3\" plan.md",
            "attachment; filename=\"Fernway _Q3_ plan.md\"; \
             filename*=UTF-8''Fernway%20%22Q3%22%20plan.md",
        ),
        (
            "Café menu.pdf",
            "attachment; filename=\"Cafe menu.pdf\"; filename*=UTF-8''Caf%C3%A9%20menu.pdf",
        ),
        (
            "計画.txt",
            "attachment; filename=\"__.txt\"; filename*=UTF-8''%E8%A8%88%E7%94%BB.txt",
        ),
        (
            "10:30 standup.txt",
            "attachment; filename=\"10_30 standup.txt\"; \
             filename*=UTF-8''10%3A30%20standup.txt",
        ),
        (
            "back\\slash\ttab\r\nnew;line'.txt",
            "attachment; filename=\"back_slash_tab__new;line'.txt\"; \
             filename*=UTF-8''back%5Cslash%09tab%0D%0Anew%3Bline%27.txt",
        ),
        (
            "100% sure 😀.txt",
            "attachment; filename=\"100_ sure _.txt\"; \
             filename*=UTF-8''100%25%20sure%20%F0%9F%98%80.txt",
        ),
    ] {
        let file = app.upload(&token, root, name, None, b"Fernway").await;
        let node = id(&file["node"]["id"]);
        let link = mint(&app, &token, node, "").await.json();
        assert_eq!(link["name"], name);
        let got = download(&app, link["ticket"].as_str().unwrap()).await;
        assert_eq!(got.status, StatusCode::OK, "{name:?}");
        assert_eq!(got.body, "Fernway", "{name:?}");
        assert_eq!(got.header("content-disposition"), expected, "{name:?}");
    }
}
