//! JSON types of the storage API (`contracts/storage-api.yaml`) and change events
//! (`contracts/change-events.md`).

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Who made a change: a person, the agent acting for them if any, the agent run whose storage
/// token made it, and the device it was made on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    pub user_id: String,
    pub name: String,
    #[serde(default)]
    pub agent: Option<Agent>,
    /// The run, from the access token's `run` claim and from nowhere else: the product API sets
    /// it when it mints a run's token. `None` for everything else, and for changes recorded
    /// before runs were.
    #[serde(default)]
    pub run_id: Option<Uuid>,
    /// The device, such as "Alex's Mac", from the access token's `dev` claim and from nowhere
    /// else: the product API sets it for the desktop app. `None` for everything else, and for
    /// changes recorded before devices were.
    #[serde(default)]
    pub device: Option<String>,
}

impl Author {
    /// The author recorded for changes made by the product API itself, when it doesn't say
    /// who asked for them (renaming or archiving a share root).
    pub fn system() -> Self {
        Self {
            user_id: "system".into(),
            name: "Otterflo".into(),
            agent: None,
            run_id: None,
            device: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Agent {
    pub id: String,
    pub name: String,
}

/// A person who edited a version together with others in a live page (`contracts/live.md`,
/// "Flush").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Editor {
    pub user_id: String,
    pub name: String,
}

impl From<&Author> for Editor {
    fn from(author: &Author) -> Self {
        Self {
            user_id: author.user_id.clone(),
            name: author.name.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Hash)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Folder,
    File,
}

impl NodeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Folder => "folder",
            Self::File => "file",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "folder" => Some(Self::Folder),
            "file" => Some(Self::File),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub root_id: Uuid,
    pub kind: NodeKind,
    pub name: String,
    pub path: String,
    pub size: Option<i64>,
    pub version: Option<i32>,
    pub media_type: Option<String>,
    pub content_hash: Option<String>,
    #[serde(with = "timestamp")]
    pub created_at: DateTime<Utc>,
    #[serde(with = "timestamp")]
    pub updated_at: DateTime<Utc>,
    pub updated_by: Author,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub node_id: Uuid,
    pub version: i32,
    pub size: i64,
    pub content_hash: String,
    pub media_type: Option<String>,
    #[serde(with = "timestamp")]
    pub created_at: DateTime<Utc>,
    pub created_by: Author,
    pub restored_from: Option<i32>,
    /// People who edited this version together in a live page, most recent first; empty for
    /// saves that didn't come from a room.
    #[serde(default)]
    pub editors: Vec<Editor>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitResult {
    pub node: Node,
    pub version: Version,
}

/// `POST /v1/nodes/{nodeId}/download-link` (`contracts/access-token.md`, "Download links").
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadLink {
    pub ticket: String,
    /// `/v1/downloads/<ticket>`, on the storage service.
    pub path: String,
    pub name: String,
    pub media_type: String,
    pub size: i64,
    pub version: i32,
    #[serde(with = "timestamp")]
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeResponse {
    pub cursor: String,
    pub full: bool,
    pub nodes: Vec<Node>,
    pub removed: Vec<Uuid>,
}

/// `GET /v1/tree` with `under`, `depth`, `match` or `limit`: live nodes with their paths,
/// shallowest first.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeListing {
    pub cursor: String,
    pub nodes: Vec<Node>,
    /// More nodes matched than `limit` allowed.
    pub truncated: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Create,
    Update,
    Rename,
    Move,
    Delete,
    Restore,
}

impl ChangeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Update => "update",
            Self::Rename => "rename",
            Self::Move => "move",
            Self::Delete => "delete",
            Self::Restore => "restore",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "create" => Self::Create,
            "update" => Self::Update,
            "rename" => Self::Rename,
            "move" => Self::Move,
            "delete" => Self::Delete,
            "restore" => Self::Restore,
            _ => return None,
        })
    }
}

/// One committed change (`contracts/change-events.md`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub seq: i64,
    pub workspace_id: Uuid,
    pub node_id: Uuid,
    pub root_id: Uuid,
    /// The share root the node left, on a `move` into another root; `None` on every other event.
    #[serde(default)]
    pub from_root_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub kind: ChangeKind,
    pub node_kind: NodeKind,
    pub name: String,
    pub path: String,
    /// The file's version after the change; `None` for folders.
    pub version: Option<i32>,
    /// The file's size in bytes after the change; `None` for folders.
    pub size: Option<i64>,
    /// The file's media type after the change; `None` for folders.
    pub media_type: Option<String>,
    pub by: Author,
    #[serde(with = "timestamp")]
    pub at: DateTime<Utc>,
}

/// Messages on the WebSocket feed.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum FeedMessage<'a> {
    Event { event: &'a Event },
    Ping,
}

/// Cursors are the last `seq` a client has seen, as a decimal string.
pub fn parse_cursor(text: &str) -> Option<i64> {
    if text.is_empty() || text.len() > 19 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// The current time at the database's precision (microseconds), so values read back from
/// Postgres equal the ones written.
pub fn now() -> DateTime<Utc> {
    let now = Utc::now();
    DateTime::from_timestamp_micros(now.timestamp_micros()).unwrap_or(now)
}

/// RFC 3339 timestamps in UTC with milliseconds: `2026-11-21T12:00:00.000Z`.
pub mod timestamp {
    use super::*;
    use serde::{Deserializer, Serializer};

    pub fn serialize<S: Serializer>(
        value: &DateTime<Utc>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&value.to_rfc3339_opts(SecondsFormat::Millis, true))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<DateTime<Utc>, D::Error> {
        let text = String::deserialize(deserializer)?;
        DateTime::parse_from_rfc3339(&text)
            .map(|t| t.with_timezone(&Utc))
            .map_err(serde::de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors() {
        assert_eq!(parse_cursor("0"), Some(0));
        assert_eq!(parse_cursor("1042"), Some(1042));
        assert_eq!(parse_cursor(""), None);
        assert_eq!(parse_cursor("-1"), None);
        assert_eq!(parse_cursor("+1"), None);
        assert_eq!(parse_cursor("1.5"), None);
        assert_eq!(parse_cursor("99999999999999999999"), None);
    }

    #[test]
    fn event_wire_format() {
        let at = DateTime::parse_from_rfc3339("2026-11-21T12:00:00.123456Z")
            .unwrap()
            .with_timezone(&Utc);
        let event = Event {
            seq: 1042,
            workspace_id: Uuid::nil(),
            node_id: Uuid::nil(),
            root_id: Uuid::nil(),
            from_root_id: None,
            parent_id: None,
            kind: ChangeKind::Update,
            node_kind: NodeKind::File,
            name: "plan.md".into(),
            path: "/Marketing/plan.md".into(),
            version: Some(3),
            size: Some(2048),
            media_type: Some("text/markdown".into()),
            by: Author {
                user_id: "u_1".into(),
                name: "Alex Morgan".into(),
                agent: Some(Agent {
                    id: "claude-code".into(),
                    name: "Claude Code".into(),
                }),
                run_id: Some(Uuid::from_u128(7)),
                device: Some("Alex's Mac".into()),
            },
            at,
        };
        let json = serde_json::to_value(FeedMessage::Event { event: &event }).unwrap();
        assert_eq!(json["type"], "event");
        assert_eq!(json["event"]["kind"], "update");
        assert_eq!(json["event"]["nodeKind"], "file");
        assert_eq!(json["event"]["parentId"], serde_json::Value::Null);
        assert_eq!(json["event"]["by"]["agent"]["id"], "claude-code");
        assert_eq!(
            json["event"]["by"]["runId"],
            "00000000-0000-0000-0000-000000000007"
        );
        // Present and null when no run made the change.
        let mut no_run = event.clone();
        no_run.by.run_id = None;
        let no_run = serde_json::to_value(&no_run).unwrap();
        assert_eq!(no_run["by"]["runId"], serde_json::Value::Null);
        assert!(no_run["by"].as_object().unwrap().contains_key("runId"));
        assert_eq!(json["event"]["by"]["device"], "Alex's Mac");
        // Present and null when no device was named.
        let mut no_device = event.clone();
        no_device.by.device = None;
        let no_device = serde_json::to_value(&no_device).unwrap();
        assert_eq!(no_device["by"]["device"], serde_json::Value::Null);
        assert!(no_device["by"].as_object().unwrap().contains_key("device"));
        assert_eq!(json["event"]["at"], "2026-11-21T12:00:00.123Z");
        assert_eq!(json["event"]["size"], 2048);
        assert_eq!(json["event"]["mediaType"], "text/markdown");
        // Present and null when the event is not a move between share roots.
        assert_eq!(json["event"]["fromRootId"], serde_json::Value::Null);
        assert_eq!(
            serde_json::to_value(FeedMessage::Ping).unwrap(),
            serde_json::json!({"type": "ping"})
        );

        // Events from instances that predate `fromRootId`, `by.runId` and `by.device` still read.
        let mut older = serde_json::to_value(&event).unwrap();
        older.as_object_mut().unwrap().remove("fromRootId");
        older["by"].as_object_mut().unwrap().remove("runId");
        older["by"].as_object_mut().unwrap().remove("device");
        let read: Event = serde_json::from_value(older).unwrap();
        assert_eq!(
            (read.seq, read.from_root_id, read.by.run_id, read.by.device),
            (1042, None, None, None)
        );
    }
}
