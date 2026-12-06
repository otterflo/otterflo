//! The live view's messages (contracts/live.md, "Messages"): JSON text frames with a `t` field,
//! and binary frames `[channel: 1 byte][node: 16 bytes][payload]` carrying Yjs.

use std::sync::Arc;

use axum::extract::ws::Utf8Bytes;
use base64::Engine;
use base64::alphabet;
use base64::engine::DecodePaddingMode;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use bytes::{BufMut, Bytes, BytesMut};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use super::Limits;
use crate::model::{Author, Editor};

/// Channel 0: a Yjs sync message as `y-protocols/sync` writes it. Page rooms only.
pub const SYNC: u8 = 0;
/// Channel 1: a Yjs awareness update as `y-protocols/awareness` writes it. Any room.
pub const AWARENESS: u8 = 1;
/// A binary frame's channel and node.
pub const FRAME_HEADER: usize = 17;

/// The server is restarting: reconnect with backoff.
pub const CLOSE_RESTARTING: u16 = 1001;
/// A newer connection of the same tab took this session over.
pub const CLOSE_REPLACED: u16 = 1000;
/// Overloaded (or too far behind): reconnect after 10 to 30 seconds.
pub const CLOSE_OVERLOADED: u16 = 1013;
/// No `hello`, or a bad one.
pub const CLOSE_BAD_HELLO: u16 = 4400;
/// The token is invalid or expired: get a new one and reconnect.
pub const CLOSE_UNAUTHORIZED: u16 = 4401;
/// A token for another workspace or person.
pub const CLOSE_FORBIDDEN: u16 = 4403;
/// Another storage instance holds this workspace's rooms.
pub const CLOSE_HELD_ELSEWHERE: u16 = 4409;
/// Too many messages: reconnect after 10 seconds.
pub const CLOSE_TOO_MANY: u16 = 4429;

/// A binary frame for `node`.
pub fn frame(channel: u8, node: Uuid, payload: &[u8]) -> Bytes {
    let mut out = BytesMut::with_capacity(FRAME_HEADER + payload.len());
    out.put_u8(channel);
    out.put_slice(node.as_bytes());
    out.put_slice(payload);
    out.freeze()
}

/// A binary frame's channel, node and payload.
pub fn parse_frame(data: &Bytes) -> Option<(u8, Uuid, Bytes)> {
    if data.len() < FRAME_HEADER {
        return None;
    }
    let node = Uuid::from_slice(&data[1..FRAME_HEADER]).ok()?;
    Some((data[0], node, data.slice(FRAME_HEADER..)))
}

/// Base64 as clients send it: the standard or URL-safe alphabet, padded or not.
pub fn decode_base64(text: &str) -> Option<Vec<u8>> {
    const CONFIG: GeneralPurposeConfig =
        GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent);
    const STANDARD: GeneralPurpose = GeneralPurpose::new(&alphabet::STANDARD, CONFIG);
    const URL_SAFE: GeneralPurpose = GeneralPurpose::new(&alphabet::URL_SAFE, CONFIG);
    STANDARD
        .decode(text)
        .or_else(|_| URL_SAFE.decode(text))
        .ok()
}

// ---------------------------------------------------------------------------------------------
// Client to server
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ClientMessage {
    Hello(Hello),
    View(ViewUpdate),
    Token(TokenRefresh),
    Join(Join),
    Leave(Leave),
    Seed(Seed),
    Flush(Flush),
    Merged(Merged),
    /// A `t` this server doesn't know (a newer client): ignored.
    #[serde(other)]
    Unknown,
}

/// A text frame, read.
#[derive(Debug)]
pub enum Parsed {
    Message(ClientMessage),
    /// Not a message this server can read: answered with `error` `invalid`.
    Invalid {
        node: Option<Uuid>,
        message: String,
    },
}

pub fn parse(text: &str) -> Parsed {
    let value: Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(_) => {
            return Parsed::Invalid {
                node: None,
                message: "Messages are JSON".into(),
            };
        }
    };
    let node = value
        .get("node")
        .and_then(Value::as_str)
        .and_then(|node| node.parse().ok());
    if !value.get("t").is_some_and(Value::is_string) {
        return Parsed::Invalid {
            node,
            message: "A message is a JSON object with a \"t\" field".into(),
        };
    }
    match serde_json::from_value(value) {
        Ok(message) => Parsed::Message(message),
        Err(err) => Parsed::Invalid {
            node,
            message: format!("Not a valid message: {err}"),
        },
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum App {
    Web,
    Desktop,
}

/// Where a person's tab is: `active` (input in the last 60 seconds, tab visible), `idle`, `away`
/// (tab hidden), and `reconnecting`, which only the server sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PresenceState {
    Active,
    Idle,
    Away,
    Reconnecting,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ViewIn {
    pub activity: String,
    #[serde(default)]
    pub node: Option<Uuid>,
}

impl ViewIn {
    /// An activity is a shell activity's id (`files`, `design`, `tasks`…): checked for its
    /// shape, not against a list, so newer clients' activities pass.
    pub fn check(&self) -> Result<(), String> {
        let ok = (1..=32).contains(&self.activity.len())
            && self
                .activity
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
        if ok {
            Ok(())
        } else {
            Err("view.activity is an activity's id, such as \"files\"".into())
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct Hello {
    pub tab: String,
    pub app: App,
    pub state: PresenceState,
    pub view: ViewIn,
}

impl Hello {
    pub fn check(&self) -> Result<(), String> {
        if !(8..=64).contains(&self.tab.chars().count()) || self.tab.chars().any(char::is_control) {
            return Err("tab is 8 to 64 characters, stable per tab".into());
        }
        check_state(self.state)?;
        self.view.check()
    }
}

/// Clients send `active`, `idle` or `away`; `reconnecting` is the server's.
pub fn check_state(state: PresenceState) -> Result<(), String> {
    if state == PresenceState::Reconnecting {
        Err("state is active, idle or away".into())
    } else {
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
pub struct ViewUpdate {
    pub state: PresenceState,
    pub view: ViewIn,
}

#[derive(Debug, Deserialize)]
pub struct TokenRefresh {
    pub token: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Presence,
    Page,
}

/// What a page room edits: the whole file, or a task file's description (the text after its
/// front matter).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Body {
    Whole,
    Description,
}

impl Body {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Whole => "whole",
            Self::Description => "description",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "whole" => Some(Self::Whole),
            "description" => Some(Self::Description),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Have {
    pub generation: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct Join {
    pub node: Uuid,
    pub kind: Kind,
    #[serde(default)]
    pub body: Option<Body>,
    #[serde(default)]
    pub have: Option<Have>,
}

#[derive(Debug, Deserialize)]
pub struct Leave {
    pub node: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct Seed {
    pub node: Uuid,
    pub generation: Uuid,
    /// The document, base64.
    pub update: String,
}

#[derive(Debug, Deserialize)]
pub struct Flush {
    pub node: Uuid,
    pub generation: Uuid,
    pub base: i32,
    pub text: String,
}

#[derive(Debug, Deserialize)]
pub struct Merged {
    pub node: Uuid,
    pub generation: Uuid,
    pub version: i32,
    /// The merge as one change, base64; may be empty.
    #[serde(default)]
    pub update: String,
}

// ---------------------------------------------------------------------------------------------
// Server to client
// ---------------------------------------------------------------------------------------------

/// One session as a viewer sees it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub session: Arc<str>,
    pub user_id: String,
    pub name: String,
    pub app: App,
    pub device: Option<String>,
    pub state: PresenceState,
    pub color: u8,
    pub view: PersonView,
    #[serde(with = "crate::model::timestamp")]
    pub since: DateTime<Utc>,
}

/// `node` and `title` only for viewers whose token may list the node's root.
#[derive(Debug, Clone, Serialize)]
pub struct PersonView {
    pub activity: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitsOut {
    pub rooms_per_session: usize,
    pub sessions_per_room: usize,
    pub frame_bytes: usize,
    pub page_bytes: usize,
    pub state_bytes: usize,
    pub people_listed: usize,
}

impl From<Limits> for LimitsOut {
    fn from(limits: Limits) -> Self {
        Self {
            rooms_per_session: limits.rooms_per_session,
            sessions_per_room: limits.sessions_per_room,
            frame_bytes: limits.frame_bytes,
            page_bytes: limits.page_bytes,
            state_bytes: limits.state_bytes,
            people_listed: limits.people_listed,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Build the document from `version` and send `seed`.
    Seed,
    Sync,
}

/// Where a room stands, for one of its sessions.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomOut {
    pub node: Uuid,
    pub kind: Kind,
    pub generation: Option<Uuid>,
    pub version: Option<i32>,
    pub role: Role,
    pub seeding: bool,
    pub writer: bool,
    pub read_only: bool,
    pub body: Option<Body>,
    pub dirty: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OutsideKind {
    Update,
    Restore,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Forbidden,
    Deleted,
    TooLarge,
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    Invalid,
    Forbidden,
    NotFound,
    NotPage,
    RoomFull,
    TooManyRooms,
    BodyMismatch,
    WrongGeneration,
    NotWriter,
    Conflict,
    RateLimited,
    TooLarge,
    /// The database or object storage couldn't be reached, or the workspace was busy: try
    /// again.
    Unavailable,
}

#[derive(Debug, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum ServerMessage<'a> {
    Welcome {
        session: &'a str,
        people: &'a [Person],
        limits: LimitsOut,
    },
    People {
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        upsert: &'a [Person],
        #[serde(skip_serializing_if = "<[_]>::is_empty")]
        remove: &'a [Arc<str>],
    },
    Room(&'a RoomOut),
    Writer {
        node: Uuid,
        writer: bool,
        /// The room's version, the `base` of the writer's next flush.
        version: i32,
    },
    Outside {
        node: Uuid,
        version: i32,
        kind: OutsideKind,
        by: &'a Author,
    },
    Saved {
        node: Uuid,
        version: i32,
        by: &'a Author,
        editors: &'a [Editor],
    },
    Left {
        node: Uuid,
        reason: Reason,
    },
    Error {
        #[serde(skip_serializing_if = "Option::is_none")]
        node: Option<Uuid>,
        code: Code,
        message: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        version: Option<i32>,
    },
    /// Every 25 seconds, so the client sees a frame; it needs no answer.
    Ping,
}

impl ServerMessage<'_> {
    pub fn text(&self) -> Utf8Bytes {
        Utf8Bytes::from(serde_json::to_string(self).unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames() {
        let node = Uuid::new_v4();
        let data = frame(AWARENESS, node, b"\x01\x02");
        assert_eq!(data.len(), FRAME_HEADER + 2);
        let (channel, read, payload) = parse_frame(&data).unwrap();
        assert_eq!(
            (channel, read, payload.as_ref()),
            (AWARENESS, node, &b"\x01\x02"[..])
        );
        assert!(parse_frame(&Bytes::from_static(b"\x00short")).is_none());
        let empty = frame(SYNC, node, b"");
        assert_eq!(parse_frame(&empty).unwrap().2.len(), 0);
    }

    #[test]
    fn client_messages() {
        let node = Uuid::new_v4();
        let join = format!(
            r#"{{"t":"join","node":"{node}","kind":"page","body":"description","have":{{"generation":"{node}"}}}}"#
        );
        match parse(&join) {
            Parsed::Message(ClientMessage::Join(join)) => {
                assert_eq!(join.node, node);
                assert_eq!(join.kind, Kind::Page);
                assert_eq!(join.body, Some(Body::Description));
                assert_eq!(join.have.unwrap().generation, node);
            }
            other => panic!("{other:?}"),
        }
        // Newer clients' messages are ignored, not refused.
        assert!(matches!(
            parse(r#"{"t":"wave","at":1}"#),
            Parsed::Message(ClientMessage::Unknown)
        ));
        // A known message that doesn't validate is refused, naming its node when it has one.
        match parse(&format!(r#"{{"t":"flush","node":"{node}","base":"x"}}"#)) {
            Parsed::Invalid {
                node: Some(named), ..
            } => assert_eq!(named, node),
            other => panic!("{other:?}"),
        }
        assert!(matches!(parse("[1,2]"), Parsed::Invalid { node: None, .. }));
        assert!(matches!(parse("not json"), Parsed::Invalid { .. }));
        assert!(matches!(parse(r#"{"t":3}"#), Parsed::Invalid { .. }));

        let hello = r#"{"t":"hello","tab":"tab-0001","app":"web","state":"active","view":{"activity":"files"}}"#;
        match parse(hello) {
            Parsed::Message(ClientMessage::Hello(hello)) => {
                assert!(hello.check().is_ok());
                assert_eq!(hello.view.node, None);
            }
            other => panic!("{other:?}"),
        }
        let short =
            r#"{"t":"hello","tab":"tab","app":"web","state":"active","view":{"activity":"files"}}"#;
        match parse(short) {
            Parsed::Message(ClientMessage::Hello(hello)) => assert!(hello.check().is_err()),
            other => panic!("{other:?}"),
        }
        let server_state = r#"{"t":"hello","tab":"tab-0001","app":"web","state":"reconnecting","view":{"activity":"files"}}"#;
        match parse(server_state) {
            Parsed::Message(ClientMessage::Hello(hello)) => assert!(hello.check().is_err()),
            other => panic!("{other:?}"),
        }
        let odd_activity = ViewIn {
            activity: "Files!".into(),
            node: None,
        };
        assert!(odd_activity.check().is_err());
    }

    #[test]
    fn server_messages() {
        let node = Uuid::nil();
        let room = RoomOut {
            node,
            kind: Kind::Page,
            generation: Some(node),
            version: Some(3),
            role: Role::Seed,
            seeding: true,
            writer: false,
            read_only: false,
            body: Some(Body::Whole),
            dirty: false,
        };
        let json: Value = serde_json::from_str(&ServerMessage::Room(&room).text()).unwrap();
        assert_eq!(json["t"], "room");
        assert_eq!(json["readOnly"], false);
        assert_eq!(json["role"], "seed");
        assert_eq!(json["body"], "whole");
        let error = ServerMessage::Error {
            node: None,
            code: Code::WrongGeneration,
            message: "x",
            version: None,
        };
        assert_eq!(
            error.text().as_str(),
            r#"{"t":"error","code":"wrong_generation","message":"x"}"#
        );
        assert_eq!(ServerMessage::Ping.text().as_str(), r#"{"t":"ping"}"#);
        let people = ServerMessage::People {
            upsert: &[],
            remove: &[Arc::from("s_1")],
        };
        assert_eq!(people.text().as_str(), r#"{"t":"people","remove":["s_1"]}"#);
        let left = ServerMessage::Left {
            node,
            reason: Reason::TooLarge,
        };
        let json: Value = serde_json::from_str(&left.text()).unwrap();
        assert_eq!(json["reason"], "too_large");
    }

    #[test]
    fn base64_either_way() {
        assert_eq!(decode_base64("AAE=").unwrap(), vec![0, 1]);
        assert_eq!(decode_base64("AAE").unwrap(), vec![0, 1]);
        assert_eq!(decode_base64("-_8").unwrap(), vec![0xfb, 0xff]);
        assert_eq!(decode_base64("").unwrap(), Vec::<u8>::new());
        assert!(decode_base64("!!").is_none());
    }
}
