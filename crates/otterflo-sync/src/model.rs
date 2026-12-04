//! The engine's public records (they cross to Swift through UniFFI) and the storage API's JSON.

use serde::{Deserialize, Serialize};

use crate::marks::{FolderMark, ItemLock};

/// The identifier of a drive's root item, the workspace itself. Swift maps
/// `NSFileProviderItemIdentifier.rootContainer` to it and back. Its children are the team
/// folders.
pub const ROOT_ITEM_ID: &str = "root";

/// A file or a folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ItemKind {
    File,
    Folder,
}

/// File Provider's `NSFileProviderItemVersion`, as text (Swift stores it as UTF-8 `Data`).
///
/// - `content`: a file's storage version (`"3"`); a folder's change counter, bumped when
///   something directly in it is added, removed or renamed.
/// - `metadata`: bumped when the item's name, folder or media type changes.
#[derive(Debug, Clone, PartialEq, Eq, Hash, uniffi::Record)]
pub struct ItemVersion {
    pub content: String,
    pub metadata: String,
}

/// What may be done with an item, from the storage token's actions on its team folder and the
/// drive's rules (team folders are made, renamed and removed in Otterflo, never from a drive).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ItemCapabilities {
    pub read: bool,
    pub write: bool,
    pub rename: bool,
    pub reparent: bool,
    pub delete: bool,
    pub add_children: bool,
}

/// One item of a drive: a team folder, a folder or a file.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SyncItem {
    /// The node id ([`ROOT_ITEM_ID`] for the drive's root).
    pub id: String,
    /// The folder it is in: [`ROOT_ITEM_ID`] for team folders (and for the root itself).
    pub parent_id: String,
    pub name: String,
    pub kind: ItemKind,
    /// The storage path, such as `/Marketing/plan.md`; `/` for the root.
    pub path: String,
    /// Bytes; 0 for folders.
    pub size: u64,
    /// The file's storage version; `None` for folders.
    pub server_version: Option<u64>,
    pub version: ItemVersion,
    /// BLAKE3 of the content, 64 hex characters; `None` for folders.
    pub content_hash: Option<String>,
    pub media_type: Option<String>,
    pub created_at_ms: Option<i64>,
    pub updated_at_ms: Option<i64>,
    /// Who made the latest change: the person's name.
    pub updated_by: Option<String>,
    /// The agent that made it for them, such as "Claude Code".
    pub updated_by_agent: Option<String>,
    /// The device it was made on, such as "Alex's Mac".
    pub updated_on_device: Option<String>,
    /// A team folder (a share root): it can't be renamed, moved or deleted from a drive.
    pub is_team_folder: bool,
    pub capabilities: ItemCapabilities,
    /// The glyph Finder draws on a folder: tasks, projects, a project or a design
    /// (`contracts/desktop.md`, "Marks and locks on the drive"; [`crate::marks`]).
    pub mark: Option<FolderMark>,
    /// Otterflo's own: a design's `design.json` and `index.html`, a team's `tasks` and `projects`
    /// folders. `capabilities` already leave out what it can't do; a change that reaches the
    /// extension anyway is put back.
    pub lock: Option<ItemLock>,
}

impl SyncItem {
    pub fn is_folder(&self) -> bool {
        self.kind == ItemKind::Folder
    }
}

/// One page of a folder's (or the working set's) items.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ItemPage {
    pub items: Vec<SyncItem>,
    /// Pass back for the next page; `None` on the last page.
    pub next_page: Option<String>,
}

/// What changed since an anchor.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct ChangeSet {
    /// Created or changed items, parents before what is in them.
    pub updated: Vec<SyncItem>,
    /// Ids of items deleted, or moved where this drive can't see them.
    pub deleted: Vec<String>,
    /// The anchor to ask from next time.
    pub anchor: String,
    /// Always false today: the storage service answers in one piece. Swift may still report
    /// `updated` to the observer in batches.
    pub more_coming: bool,
}

/// A downloaded file.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FetchedContents {
    /// A new file in the engine's temporary folder, which the caller now owns (File Provider
    /// moves or clones it).
    pub path: String,
    /// The item at the version downloaded.
    pub item: SyncItem,
}

/// What a `modify_item` changes. Fields left `None` stay as they are; File Provider fields the
/// storage service doesn't keep (dates, tags, extended attributes) aren't here and are accepted
/// without a change.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct ItemChanges {
    pub name: Option<String>,
    pub parent_id: Option<String>,
    /// New content, from this file.
    pub contents_path: Option<String>,
}

/// The result of creating or changing an item.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct WriteOutcome {
    /// The item as Otterflo has it now. After a conflict on create, this is the local copy
    /// (`<name> (<device>).<ext>`), so the system renames its file to match.
    pub item: SyncItem,
    /// The system should download the item's content again: true after a conflict on modify,
    /// when Otterflo's version became the item.
    pub should_fetch_content: bool,
    /// Set when "Keep both" happened.
    pub conflict: Option<SyncConflict>,
}

/// A conflict "Keep both" resolved: Otterflo's version stayed as the item, and this device's
/// content was saved next to it as a copy. The app shows it so the person can pick one.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SyncConflict {
    pub id: i64,
    /// The item that changed in Otterflo too.
    pub item_id: String,
    pub item_path: String,
    /// The copy with this device's content.
    pub copy_id: String,
    pub copy_path: String,
    /// Otterflo's version of the item when the conflict happened (0 when the item was created
    /// on both sides at once).
    pub server_version: u64,
    pub at_ms: i64,
}

/// A summary for the app's "This Mac" page.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EngineStatus {
    /// The tree cursor the engine has seen up to, if any.
    pub cursor: Option<String>,
    pub items: u64,
    pub conflicts: u64,
    pub cache_bytes: u64,
    pub cache_max_bytes: u64,
}

// ---- The storage API's JSON (contracts/storage-api.yaml) ----

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    File,
    Folder,
}

impl From<NodeKind> for ItemKind {
    fn from(kind: NodeKind) -> Self {
        match kind {
            NodeKind::File => ItemKind::File,
            NodeKind::Folder => ItemKind::Folder,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRef {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
}

/// Who made a change (`Author`), with the device B1 adds (`by.device`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub agent: Option<AgentRef>,
    #[serde(default)]
    pub device: Option<String>,
}

/// A node (`Node`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    pub parent_id: Option<String>,
    pub root_id: String,
    pub kind: NodeKind,
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub version: Option<u64>,
    #[serde(default)]
    pub media_type: Option<String>,
    #[serde(default)]
    pub content_hash: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub updated_by: Option<Author>,
}

/// `GET /v1/tree`, whole or since a cursor.
#[derive(Debug, Clone, Deserialize)]
pub struct TreeResponse {
    pub cursor: String,
    pub full: bool,
    pub nodes: Vec<Node>,
    #[serde(default)]
    pub removed: Vec<String>,
}

/// `GET /v1/tree` with `under`, `depth`, `match` or `limit` (the engine lists one level at a
/// time and never sets `limit`, so the listing is never truncated).
#[derive(Debug, Clone, Deserialize)]
pub struct TreeListing {
    pub cursor: String,
    pub nodes: Vec<Node>,
}

/// `POST /v1/commit`: the node after the commit (its `version` is the new version).
#[derive(Debug, Clone, Deserialize)]
pub struct CommitResult {
    pub node: Node,
}

pub(crate) fn parse_time_ms(text: Option<&str>) -> Option<i64> {
    text.and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
        .map(|time| time.timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nodes_parse_with_and_without_device() {
        let node: Node = serde_json::from_value(serde_json::json!({
            "id": "4f0e2a77-0000-4000-8000-000000000001",
            "parentId": null,
            "rootId": "4f0e2a77-0000-4000-8000-000000000001",
            "kind": "folder",
            "name": "Marketing",
            "path": "/Marketing",
            "size": null,
            "version": null,
            "mediaType": null,
            "contentHash": null,
            "createdAt": "2026-11-21T12:00:00.000Z",
            "updatedAt": "2026-11-21T12:00:00.000Z",
            "updatedBy": { "userId": "u_1", "name": "Alex Morgan", "agent": null, "runId": null }
        }))
        .unwrap();
        assert_eq!(node.kind, NodeKind::Folder);
        assert_eq!(node.updated_by.as_ref().unwrap().device, None);
        let author: Author = serde_json::from_value(serde_json::json!({
            "userId": "u_1", "name": "Alex Morgan",
            "agent": { "id": "claude-code", "name": "Claude Code" },
            "device": "Alex's Mac"
        }))
        .unwrap();
        assert_eq!(author.device.as_deref(), Some("Alex's Mac"));
        assert_eq!(
            parse_time_ms(Some("2026-11-21T12:00:00.000Z")),
            Some(1_795_262_400_000)
        );
        assert_eq!(parse_time_ms(Some("yesterday")), None);
    }
}
