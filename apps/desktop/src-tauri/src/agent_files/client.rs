//! The product API calls of the generated files (contracts/agents-anywhere.md, "REST"), each
//! with one account's desktop session token: the files with their ETag, the app-made clients,
//! the event stream, and the person's own instructions (for "Add to my instructions").

use std::time::Duration;

use serde::Deserialize;
use serde_json::json;
use url::Url;

use crate::api::ApiError;

/// A generated file as the API sends it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ApiFile {
    pub path: String,
    pub content: String,
}

/// One of the person's skills, as the agent-files answer lists it (contracts/skills.md, "On a
/// Mac"): copied into the root's skills folders (`skills.rs`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSkill {
    #[serde(default)]
    pub id: String,
    /// The copies' folder name, `launch-email`.
    pub name: String,
    /// What people see: `Launch email`.
    #[serde(default)]
    pub title: String,
    /// `workspace`, `team`, `project` or `personal`.
    #[serde(default)]
    pub scope: String,
    /// The workspace path of its folder: `/Fernway/Skills/Launch email`.
    #[serde(default)]
    pub path: String,
    /// The workspace's own skill, stored by Otterflo: its files come in the answer.
    #[serde(default)]
    pub workspace: bool,
    /// `SKILL.md` as agents get it.
    pub skill_md: String,
    /// Every other file, relative to the skill's folder.
    #[serde(default)]
    pub files: Vec<ApiSkillFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSkillFile {
    pub path: String,
    #[serde(default)]
    pub size: Option<u64>,
    /// Base64: a workspace skill's files only. Any other's is read from its synced copy.
    #[serde(default)]
    pub content: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct FilesBody {
    generation: u64,
    files: Vec<ApiFile>,
    /// Missing: an API from before skills. Present, `null` included: see `skills_of`.
    #[serde(default, deserialize_with = "present")]
    skills: Option<serde_json::Value>,
}

/// A field that is there, `null` included, as `Some`.
fn present<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<serde_json::Value>, D::Error> {
    serde_json::Value::deserialize(deserializer).map(Some)
}

/// The answer's skills: `None` when it has no `skills` (an API from before skills: the copies stay
/// as they are), none for `null`, and each entry that reads, one that doesn't skipped.
fn skills_of(value: Option<serde_json::Value>) -> Option<Vec<ApiSkill>> {
    match value? {
        serde_json::Value::Null => Some(Vec::new()),
        serde_json::Value::Array(entries) => Some(
            entries
                .into_iter()
                .filter_map(|entry| serde_json::from_value::<ApiSkill>(entry).map_err(|error| tracing::warn!("a skill in the agent files: {error}")).ok())
                .collect(),
        ),
        _ => {
            tracing::warn!("the agent files' skills aren't a list: the copies stay as they are");
            None
        }
    }
}

/// `GET …/agent-files`, against the files the app has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetched {
    /// `304`: the files the app has are the ones.
    NotModified,
    /// `skills` is `None` when the answer has none (an API from before skills).
    Files { etag: Option<String>, generation: u64, files: Vec<ApiFile>, skills: Option<Vec<ApiSkill>> },
    /// `404`: the person isn't in the workspace any more.
    Gone,
}

/// The client the app made for an agent's pointer file (`POST …/agent-clients`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppClient {
    pub client_id: String,
    pub agent: String,
    #[serde(default)]
    pub device: String,
    #[serde(default)]
    pub callback_port: Option<u16>,
    /// `waiting` or `signedIn`.
    #[serde(default)]
    pub state: Option<String>,
}

/// An access token for an app-made client (`POST …/agent-clients/:clientId/token`).
#[derive(Clone, PartialEq, Eq)]
pub struct IssuedToken {
    pub access_token: String,
    /// Unix seconds.
    pub expires_at: u64,
}

/// Never prints the token.
impl std::fmt::Debug for IssuedToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("IssuedToken").field("expires_at", &self.expires_at).finish_non_exhaustive()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IssuedBody {
    access_token: String,
    expires_at: serde_json::Value,
}

/// `expiresAt` as Unix seconds: a number of seconds (or milliseconds), or an RFC 3339 time.
fn expiry_secs(value: &serde_json::Value) -> Option<u64> {
    match value {
        serde_json::Value::Number(number) => number.as_u64().map(|at| if at > 100_000_000_000 { at / 1000 } else { at }),
        serde_json::Value::String(text) => chrono::DateTime::parse_from_rfc3339(text).ok().and_then(|at| u64::try_from(at.timestamp()).ok()),
        _ => None,
    }
}

#[derive(Debug, Clone, Deserialize)]
struct Layer {
    #[serde(default)]
    content: String,
    #[serde(default)]
    version: u64,
}

#[derive(Debug, Clone, Deserialize)]
struct Layers {
    personal: Layer,
}

#[derive(Clone)]
pub struct FilesClient {
    base: Url,
    http: reqwest::Client,
}

const CALL_TIMEOUT: Duration = Duration::from_secs(30);

impl FilesClient {
    /// No overall timeout on the client: the event stream stays open. Each call has its own.
    pub fn new(base: Url, user_agent: &str) -> anyhow::Result<Self> {
        let http = reqwest::Client::builder().user_agent(user_agent).connect_timeout(Duration::from_secs(10)).build()?;
        Ok(Self { base, http })
    }

    fn url(&self, parts: &[&str]) -> Url {
        let mut url = self.base.clone();
        url.path_segments_mut().expect("an http(s) base").clear().extend(parts);
        url
    }

    async fn call(&self, request: reqwest::RequestBuilder) -> Result<(u16, reqwest::header::HeaderMap, Vec<u8>), ApiError> {
        let response = request
            .timeout(CALL_TIMEOUT)
            .header("accept", "application/json")
            .send()
            .await
            .map_err(|error| ApiError::Network(error.without_url().to_string()))?;
        let status = response.status().as_u16();
        let headers = response.headers().clone();
        let body = response.bytes().await.map_err(|error| ApiError::Network(error.to_string()))?;
        Ok((status, headers, body.to_vec()))
    }

    fn json<T: for<'de> Deserialize<'de>>(status: u16, body: &[u8]) -> Result<T, ApiError> {
        if !(200..300).contains(&status) {
            return Err(error_from(status, body));
        }
        let body: &[u8] = if body.is_empty() { b"null" } else { body };
        serde_json::from_slice(body).map_err(|error| ApiError::Status {
            status,
            code: "invalid_response".into(),
            message: format!("Otterflo answered something unexpected ({error})."),
        })
    }

    /// `GET /v1/workspaces/:id/agent-files?target=&device=`, with `If-None-Match`.
    pub async fn agent_files(&self, token: &str, workspace_id: &str, target: &str, device: &str, etag: Option<&str>) -> Result<Fetched, ApiError> {
        let mut url = self.url(&["v1", "workspaces", workspace_id, "agent-files"]);
        url.query_pairs_mut().append_pair("target", target).append_pair("device", device);
        let mut request = self.http.get(url).bearer_auth(token);
        if let Some(etag) = etag {
            request = request.header("if-none-match", etag);
        }
        let (status, headers, body) = self.call(request).await?;
        match status {
            304 => Ok(Fetched::NotModified),
            404 => Ok(Fetched::Gone),
            _ => {
                let parsed: FilesBody = Self::json(status, &body)?;
                let etag = headers.get("etag").and_then(|value| value.to_str().ok()).map(str::to_string);
                Ok(Fetched::Files { etag, generation: parsed.generation, files: parsed.files, skills: skills_of(parsed.skills) })
            }
        }
    }

    /// `POST /v1/workspaces/:id/agent-clients`: the app's client for an agent on this device, made once.
    pub async fn create_client(&self, token: &str, workspace_id: &str, agent: &str, device: &str) -> Result<AppClient, ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "agent-clients"]);
        let (status, _, body) = self.call(self.http.post(url).bearer_auth(token).json(&json!({ "agent": agent, "device": device }))).await?;
        Self::json(status, &body)
    }

    /// `GET /v1/workspaces/:id/agent-clients`: the person's app-made clients, with their state.
    pub async fn clients(&self, token: &str, workspace_id: &str) -> Result<Vec<AppClient>, ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "agent-clients"]);
        let (status, _, body) = self.call(self.http.get(url).bearer_auth(token)).await?;
        Self::json(status, &body)
    }

    /// `DELETE /v1/workspaces/:id/agent-clients/:clientId`: Connect off, its connections ended. Gone counts as done.
    pub async fn delete_client(&self, token: &str, workspace_id: &str, client_id: &str) -> Result<(), ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "agent-clients", client_id]);
        let (status, _, body) = self.call(self.http.delete(url).bearer_auth(token)).await?;
        match status {
            204 | 200 | 404 => Ok(()),
            _ => Err(error_from(status, &body)),
        }
    }

    /// `POST /v1/workspaces/:id/agent-clients/:clientId/token`: a short-lived access token for the
    /// app-made client, for `otterflo-mcp` (contracts/agents-anywhere.md, "The token route").
    pub async fn agent_client_token(&self, token: &str, workspace_id: &str, client_id: &str) -> Result<IssuedToken, ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "agent-clients", client_id, "token"]);
        let (status, _, body) = self.call(self.http.post(url).bearer_auth(token).json(&json!({}))).await?;
        let issued: IssuedBody = Self::json(status, &body)?;
        let expires_at = expiry_secs(&issued.expires_at).ok_or_else(|| ApiError::Status {
            status,
            code: "invalid_response".into(),
            message: "Otterflo answered a token without a valid expiry.".into(),
        })?;
        Ok(IssuedToken { access_token: issued.access_token, expires_at })
    }

    /// `GET /v1/me/events`, the open stream. `Last-Event-ID` when the app saw one.
    pub async fn events(&self, token: &str, last_event_id: Option<&str>) -> Result<reqwest::Response, ApiError> {
        let mut request = self.http.get(self.url(&["v1", "me", "events"])).bearer_auth(token).header("accept", "text/event-stream");
        if let Some(id) = last_event_id {
            request = request.header("last-event-id", id);
        }
        let response = request.send().await.map_err(|error| ApiError::Network(error.without_url().to_string()))?;
        let status = response.status().as_u16();
        if status != 200 {
            let body = response.bytes().await.unwrap_or_default();
            return Err(error_from(status, &body));
        }
        Ok(response)
    }

    /// The repo folders' paths the person can read (`GET …/plugins/repos`, `/Development/web`):
    /// read only on a drive. A server without GitHub (`503`) has none.
    pub async fn repo_folders(&self, token: &str, workspace_id: &str) -> Result<Vec<String>, ApiError> {
        #[derive(Deserialize)]
        struct Mount {
            path: String,
        }
        let url = self.url(&["v1", "workspaces", workspace_id, "plugins", "repos"]);
        let (status, _, body) = self.call(self.http.get(url).bearer_auth(token)).await?;
        if status == 503 {
            return Ok(Vec::new());
        }
        let mounts: Vec<Mount> = Self::json(status, &body)?;
        Ok(mounts.into_iter().map(|mount| mount.path).collect())
    }

    /// Whether the workspace allows MCP servers on people's computers: `allowLocal` on
    /// `GET /v1/workspaces/:id/plugin-policy`. None when the route or the field isn't there (an
    /// API from before it): allowed.
    pub async fn allow_local(&self, token: &str, workspace_id: &str) -> Result<Option<bool>, ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "plugin-policy"]);
        let (status, _, body) = self.call(self.http.get(url).bearer_auth(token)).await?;
        if status == 404 {
            return Ok(None);
        }
        let value: serde_json::Value = Self::json(status, &body)?;
        Ok(value.get("allowLocal").and_then(serde_json::Value::as_bool))
    }

    /// The person's own instructions and their version (`GET …/instructions`).
    pub async fn personal_instructions(&self, token: &str, workspace_id: &str) -> Result<(String, u64), ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "instructions"]);
        let (status, _, body) = self.call(self.http.get(url).bearer_auth(token)).await?;
        let layers: Layers = Self::json(status, &body)?;
        Ok((layers.personal.content, layers.personal.version))
    }

    /// `PUT …/instructions/personal`, against the version read.
    pub async fn put_personal_instructions(&self, token: &str, workspace_id: &str, content: &str, base_version: u64) -> Result<(), ApiError> {
        let url = self.url(&["v1", "workspaces", workspace_id, "instructions", "personal"]);
        let (status, _, body) = self.call(self.http.put(url).bearer_auth(token).json(&json!({ "content": content, "baseVersion": base_version }))).await?;
        Self::json::<serde_json::Value>(status, &body).map(|_| ())
    }
}

/// `{ "error": { "code", "message" } }`, as the product API answers.
pub fn error_from(status: u16, body: &[u8]) -> ApiError {
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let detail = value.get("error").filter(|error| error.is_object()).unwrap_or(&value);
    let code = detail.get("code").and_then(|code| code.as_str()).unwrap_or("").to_string();
    let message = detail.get("message").and_then(|message| message.as_str()).unwrap_or("Otterflo turned the request down.").to_string();
    if status == 401 { ApiError::Unauthorized } else { ApiError::Status { status, code, message } }
}

/// One server-sent event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseEvent {
    pub id: Option<String>,
    pub event: String,
    pub data: String,
}

/// Server-sent events from a stream's text, as it comes: whole frames only. `last_id` follows
/// every `id:` field, an `id:`-only frame's included, as browsers' Last-Event-ID does.
#[derive(Debug, Default)]
pub struct SseParser {
    buffer: String,
    pub last_id: Option<String>,
}

impl SseParser {
    /// A parser that goes on from the last event id a stream gave, for a reconnect.
    pub fn from_last(last_id: Option<String>) -> Self {
        Self { buffer: String::new(), last_id }
    }

    pub fn feed(&mut self, chunk: &str) -> Vec<SseEvent> {
        self.buffer.push_str(&chunk.replace("\r\n", "\n"));
        let mut out = Vec::new();
        while let Some(at) = self.buffer.find("\n\n") {
            let frame: String = self.buffer.drain(..at + 2).collect();
            let (mut id, mut event, mut data) = (None, None, Vec::new());
            for line in frame.lines() {
                if line.is_empty() || line.starts_with(':') {
                    continue;
                }
                let (field, value) = line.split_once(':').map(|(field, value)| (field, value.strip_prefix(' ').unwrap_or(value))).unwrap_or((line, ""));
                match field {
                    "id" => id = Some(value.to_string()),
                    "event" => event = Some(value.to_string()),
                    "data" => data.push(value.to_string()),
                    _ => {}
                }
            }
            if let Some(id) = &id {
                self.last_id = Some(id.clone());
            }
            if !data.is_empty() {
                out.push(SseEvent { id, event: event.unwrap_or_else(|| "message".into()), data: data.join("\n") });
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_events_across_chunks_and_keeps_the_last_id() {
        let mut parser = SseParser::default();
        assert_eq!(parser.feed(": connected\nretry: 5000\nid: 12\n\n"), []);
        assert_eq!(parser.last_id.as_deref(), Some("12"));
        assert_eq!(parser.feed("id: 13\nevent: agent-files\ndata: {\"workspaceId\":"), []);
        let events = parser.feed("\"w1\",\"generation\":5}\n\n: ping\n\n");
        assert_eq!(events, [SseEvent { id: Some("13".into()), event: "agent-files".into(), data: "{\"workspaceId\":\"w1\",\"generation\":5}".into() }]);
        assert_eq!(parser.last_id.as_deref(), Some("13"));
        assert_eq!(parser.feed("event: approval\r\ndata: a\r\ndata: b\r\n\r\n")[0].data, "a\nb");
    }

    #[test]
    fn reads_a_tokens_expiry_either_way() {
        assert_eq!(expiry_secs(&json!(1_800_000_000)), Some(1_800_000_000));
        assert_eq!(expiry_secs(&json!(1_800_000_000_123u64)), Some(1_800_000_000));
        assert_eq!(expiry_secs(&json!("2027-01-15T08:00:00.000Z")), Some(1_800_000_000));
        assert_eq!(expiry_secs(&json!("soon")), None);
        assert!(!format!("{:?}", IssuedToken { access_token: "eyJ.secret".into(), expires_at: 1 }).contains("secret"));
    }

    #[test]
    fn reads_the_answers_skills_and_tells_an_api_from_before_them() {
        let body = |skills: &str| -> FilesBody { serde_json::from_str(&format!(r#"{{"generation":4,"builtAt":"2026-12-08T10:00:00Z","files":[]{skills}}}"#)).unwrap() };
        assert_eq!(skills_of(body("").skills), None, "an API from before skills");
        assert_eq!(skills_of(body(r#","skills":null"#).skills), Some(vec![]));
        assert_eq!(skills_of(body(r#","skills":[]"#).skills), Some(vec![]));
        assert_eq!(skills_of(body(r#","skills":{}"#).skills), None);
        let skills = skills_of(
            body(
                r#","skills":[
                    {"id":"s1","name":"launch-email","title":"Launch email","scope":"team","where":"Fernway","path":"/Fernway/Skills/Launch email","workspace":false,
                     "skillMd":"---\nname: launch-email\n---\n","files":[{"path":"template.md","nodeId":"n1","version":3,"size":12}]},
                    {"id":"s2","name":"broken"},
                    {"id":"s3","name":"client-kickoff","title":"Client kickoff","path":"/Skills/Client kickoff","workspace":true,"skillMd":"x",
                     "files":[{"path":"agenda.md","nodeId":null,"version":2,"size":3,"content":"YWJj"}]}
                ]"#,
            )
            .skills,
        )
        .unwrap();
        assert_eq!(skills.iter().map(|skill| skill.name.as_str()).collect::<Vec<_>>(), ["launch-email", "client-kickoff"], "one without skillMd is skipped");
        assert_eq!(skills[0].files, [ApiSkillFile { path: "template.md".into(), size: Some(12), content: None }]);
        assert!(skills[1].workspace);
        assert_eq!(skills[1].files[0].content.as_deref(), Some("YWJj"));
    }

    #[test]
    fn reads_the_apis_errors() {
        assert!(matches!(error_from(401, b""), ApiError::Unauthorized));
        match error_from(403, br#"{"error":{"code":"forbidden","message":"Desktop only."}}"#) {
            ApiError::Status { status, code, message } => assert_eq!((status, code.as_str(), message.as_str()), (403, "forbidden", "Desktop only.")),
            other => panic!("{other:?}"),
        }
    }
}
