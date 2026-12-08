//! The product API calls the app makes itself (contracts/product-api.md, contracts/desktop.md),
//! each with one account's session token as a bearer token.

use serde::{Deserialize, Serialize};
use serde_json::json;
use url::Url;

use crate::accounts::store::Workspace;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    /// `401`: the session ended; the person signs in again.
    #[error("signed out")]
    Unauthorized,
    /// `400 invalid_grant` from `/v1/desktop/token`.
    #[error("the sign-in link expired or was already used")]
    InvalidGrant,
    #[error("{message}")]
    Status { status: u16, code: String, message: String },
    #[error("can't reach Otterflo: {0}")]
    Network(String),
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct User {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub email: String,
    #[serde(default)]
    pub image: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Me {
    pub user: User,
    pub workspaces: Vec<Workspace>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopToken {
    pub token: String,
    #[serde(default)]
    pub expires_at: Option<String>,
    pub user: User,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedKey {
    pub id: String,
    pub key: String,
}

/// A GitHub repo mounted in the workspace's tree (contracts/github.md, "Repo mounts"): what a
/// workspace folder clones. Fields the app doesn't use are ignored.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoMount {
    pub id: String,
    /// The workspace path, `/Development/web`.
    pub path: String,
    /// `owner/name`.
    pub repo: String,
    pub default_branch: String,
    #[serde(default)]
    pub status: String,
}

/// A starred item (contracts/side-panel.md, "Favorites"), as the app needs it: only files and
/// folders have a place on this Mac, so only `node` favorites are read. Other fields are ignored.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Favorite {
    pub kind: String,
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub node: Option<FavoriteNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteNode {
    /// The workspace path, `/Marketing/plan.md`.
    pub path: String,
    /// `file` or `folder`.
    #[serde(default)]
    pub node_kind: String,
}

#[derive(Debug, Deserialize)]
struct FavoriteList {
    items: Vec<Favorite>,
}

#[derive(Clone)]
pub struct Api {
    base: Url,
    http: reqwest::Client,
}

impl Api {
    pub fn new(base: Url, user_agent: &str) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder()
            .user_agent(user_agent)
            .timeout(std::time::Duration::from_secs(30))
            .connect_timeout(std::time::Duration::from_secs(10))
            .build()?;
        Ok(Self { base, http })
    }

    fn url(&self, path: &str) -> Url {
        self.base.join(path).expect("a valid API path")
    }

    /// `/v1/workspaces/<id>/api-keys/<key>` with each part percent-encoded.
    fn url_parts(&self, parts: &[&str]) -> Url {
        let mut url = self.base.clone();
        url.path_segments_mut().expect("an http(s) base").clear().extend(parts);
        url
    }

    async fn send<T: for<'de> Deserialize<'de>>(&self, request: reqwest::RequestBuilder) -> Result<T, ApiError> {
        let response = request
            .header("accept", "application/json")
            .send()
            .await
            .map_err(|error| ApiError::Network(error.without_url().to_string()))?;
        let status = response.status();
        let body = response.bytes().await.map_err(|error| ApiError::Network(error.to_string()))?;
        if status.is_success() {
            let body: &[u8] = if body.is_empty() { b"null" } else { &body };
            return serde_json::from_slice(body).map_err(|error| ApiError::Status {
                status: status.as_u16(),
                code: "invalid_response".into(),
                message: format!("Otterflo answered something unexpected ({error})."),
            });
        }
        Err(error_from(status.as_u16(), &body))
    }

    /// `GET /v1/me`: the person and their workspaces.
    pub async fn me(&self, token: &str) -> Result<Me, ApiError> {
        self.send(self.http.get(self.url("/v1/me")).bearer_auth(token)).await
    }

    /// `POST /v1/desktop/token`: a sign-in code and its verifier for a session token.
    pub async fn desktop_token(&self, code: &str, verifier: &str) -> Result<DesktopToken, ApiError> {
        self.send(self.http.post(self.url("/v1/desktop/token")).json(&json!({ "code": code, "verifier": verifier })))
            .await
    }

    /// `POST /v1/workspaces/:id/api-keys`: a key for Claude Code, shown once.
    pub async fn create_api_key(&self, token: &str, workspace_id: &str, name: &str) -> Result<CreatedKey, ApiError> {
        let url = self.url_parts(&["v1", "workspaces", workspace_id, "api-keys"]);
        self.send(self.http.post(url).bearer_auth(token).json(&json!({ "name": name }))).await
    }

    /// `DELETE /v1/workspaces/:id/api-keys/:keyId`. A key already gone counts as deleted.
    pub async fn delete_api_key(&self, token: &str, workspace_id: &str, key_id: &str) -> Result<(), ApiError> {
        let url = self.url_parts(&["v1", "workspaces", workspace_id, "api-keys", key_id]);
        match self.send::<serde_json::Value>(self.http.delete(url).bearer_auth(token)).await {
            Ok(_) => Ok(()),
            Err(ApiError::Status { status: 404, .. }) => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// `GET /v1/workspaces/:id/plugins/repos`: the repo mounts whose folders the person can read. A
    /// server without GitHub (`503 unavailable`) has none.
    pub async fn repos(&self, token: &str, workspace_id: &str) -> Result<Vec<RepoMount>, ApiError> {
        let url = self.url_parts(&["v1", "workspaces", workspace_id, "plugins", "repos"]);
        match self.send(self.http.get(url).bearer_auth(token)).await {
            Err(ApiError::Status { status: 503, .. }) => Ok(Vec::new()),
            other => other,
        }
    }

    /// `GET /v1/workspaces/:id/favorites`: the person's favorites in their order, without the
    /// ones they can no longer open (contracts/side-panel.md, "Favorites").
    pub async fn favorites(&self, token: &str, workspace_id: &str) -> Result<Vec<Favorite>, ApiError> {
        let url = self.url_parts(&["v1", "workspaces", workspace_id, "favorites"]);
        self.send::<FavoriteList>(self.http.get(url).bearer_auth(token)).await.map(|list| list.items)
    }

    /// `DELETE /v1/workspaces/:id/favorites/node/:nodeId`: unstars a file or folder. One that
    /// wasn't starred counts as unstarred.
    pub async fn unstar_node(&self, token: &str, workspace_id: &str, node_id: &str) -> Result<(), ApiError> {
        let url = self.url_parts(&["v1", "workspaces", workspace_id, "favorites", "node", node_id]);
        match self.send::<serde_json::Value>(self.http.delete(url).bearer_auth(token)).await {
            Ok(_) | Err(ApiError::Status { status: 404, .. }) => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// `GET /v1/workspaces/:id/map` (contracts/workspace-map.md): the map as the person can open
    /// it, as JSON, `depth` levels deep.
    pub async fn workspace_map(&self, token: &str, workspace_id: &str, depth: u8) -> Result<serde_json::Value, ApiError> {
        let mut url = self.url_parts(&["v1", "workspaces", workspace_id, "map"]);
        url.query_pairs_mut().append_pair("depth", &depth.clamp(1, 10).to_string());
        self.send(self.http.get(url).bearer_auth(token)).await
    }

    /// The same map as Markdown: the inline map an agent gets.
    pub async fn workspace_map_markdown(&self, token: &str, workspace_id: &str) -> Result<String, ApiError> {
        let mut url = self.url_parts(&["v1", "workspaces", workspace_id, "map"]);
        url.query_pairs_mut().append_pair("format", "markdown");
        let response = self
            .http
            .get(url)
            .bearer_auth(token)
            .header("accept", "text/markdown")
            .send()
            .await
            .map_err(|error| ApiError::Network(error.without_url().to_string()))?;
        let status = response.status();
        let body = response.bytes().await.map_err(|error| ApiError::Network(error.to_string()))?;
        if status.is_success() {
            return Ok(String::from_utf8_lossy(&body).into_owned());
        }
        Err(error_from(status.as_u16(), &body))
    }

    /// Better Auth's sign-out, with this session's token. An already ended session is signed out.
    pub async fn sign_out(&self, token: &str) -> Result<(), ApiError> {
        let request = self.http.post(self.url("/api/auth/sign-out")).bearer_auth(token).json(&json!({}));
        match self.send::<serde_json::Value>(request).await {
            Ok(_) | Err(ApiError::Unauthorized) => Ok(()),
            Err(error) => Err(error),
        }
    }
}

/// `{ "error": { "code", "message" } }`, or Better Auth's `{ "code", "message" }`.
fn error_from(status: u16, body: &[u8]) -> ApiError {
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let detail = value.get("error").filter(|error| error.is_object()).unwrap_or(&value);
    let code = detail.get("code").and_then(|code| code.as_str()).unwrap_or("").to_string();
    let message = detail
        .get("message")
        .and_then(|message| message.as_str())
        .unwrap_or("Otterflo turned the request down.")
        .to_string();
    match (status, code.as_str()) {
        (401, _) => ApiError::Unauthorized,
        (400, "invalid_grant") => ApiError::InvalidGrant,
        _ => ApiError::Status { status, code, message },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_error_shapes() {
        assert!(matches!(error_from(401, b""), ApiError::Unauthorized));
        assert!(matches!(
            error_from(400, br#"{"error":{"code":"invalid_grant","message":"Used"}}"#),
            ApiError::InvalidGrant
        ));
        match error_from(403, br#"{"code":"FORBIDDEN","message":"Nope"}"#) {
            ApiError::Status { status, code, message } => {
                assert_eq!((status, code.as_str(), message.as_str()), (403, "FORBIDDEN", "Nope"));
            }
            other => panic!("{other:?}"),
        }
        match error_from(500, b"<html>") {
            ApiError::Status { message, .. } => assert_eq!(message, "Otterflo turned the request down."),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn reads_repo_mounts_as_the_api_lists_them() {
        let mounts: Vec<RepoMount> = serde_json::from_str(
            r#"[{"kind":"repo","id":"m1","workspaceId":"w1","teamId":"t1","path":"/Development/web","subpath":"web","name":"web","repo":"acme/web","defaultBranch":"main","installationId":7,"private":true,"status":"connected","createdBy":null,"createdAt":"2026-11-27T10:00:00.000Z"}]"#,
        )
        .unwrap();
        assert_eq!(mounts[0].path, "/Development/web");
        assert_eq!(mounts[0].repo, "acme/web");
        assert_eq!(mounts[0].default_branch, "main");
    }

    #[test]
    fn reads_favorites_as_the_api_lists_them() {
        let list: FavoriteList = serde_json::from_str(
            r#"{"items":[{"kind":"node","id":"n1","name":"plan.md","node":{"rootId":"r1","path":"/Marketing/plan.md","nodeKind":"file","mediaType":"text/markdown"},"teamspace":{"teamId":"t1","name":"Marketing","color":"red","icon":"megaphone"},"private":false,"starredAt":"2026-12-08T09:30:00.000Z"},{"kind":"chat","id":"c1","name":"Spring launch","node":null,"teamspace":null,"private":false,"starredAt":"2026-12-08T09:31:00.000Z"}]}"#,
        )
        .unwrap();
        assert_eq!(list.items.len(), 2);
        assert_eq!(list.items[0].node.as_ref().unwrap().path, "/Marketing/plan.md");
        assert_eq!(list.items[1].node, None);
    }

    #[test]
    fn path_parts_are_encoded() {
        let api = Api::new(Url::parse("http://api.otterflo.localhost:4300").unwrap(), "test").unwrap();
        assert_eq!(
            api.url_parts(&["v1", "workspaces", "a/b c", "api-keys"]).as_str(),
            "http://api.otterflo.localhost:4300/v1/workspaces/a%2Fb%20c/api-keys"
        );
    }
}
