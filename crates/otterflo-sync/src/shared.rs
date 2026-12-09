//! Shared with you on the Mac (`contracts/person-shares.md`, "On the Mac"): items others shared
//! with the person from their Private, shown in a folder at the drive's (and the workspace
//! folder's) root, beside the team folders, only while something is shared.
//!
//! - **The storage token names them** in `items` (`[{ node, root, actions, as }]`,
//!   `contracts/access-token.md`, "Items"). [`SharedItems`] is that list, as the person's last
//!   token had it.
//! - **"Shared with you" is a view, not a node.** It has no id in storage, so the engine keeps it
//!   as an item of its own with the fixed id [`SHARED_FOLDER_ID`], `"shared-with-you"`: never a
//!   node's (node ids are UUIDs) and the same after a restart, so File Provider keeps it as one
//!   item. Its parent is the root, like a team folder's.
//! - **Each item is the live shared item.** The storage service answers an item's own node with its
//!   real `parentId` (a folder of the owner's this person can't see) and the path
//!   `/Shared with you/<as>`. [`SharedItems::place`] makes it a child of the folder, named `<as>`,
//!   so its path in the engine is the storage path, and what is in it follows as usual.
//! - **What may change**: an item given to view, and everything in it, is read only; the items
//!   themselves are never renamed, moved or deleted from the Mac; nothing is added at the folder's
//!   top (the storage service refuses all of it too).
//! - **Leaving the folder**: when the token's items change (a share revoked or left, an item moved
//!   into a teamspace or deleted, a name changed on a clash), the engine reads the whole tree again
//!   (`Engine::enumerate_changes` answers `AnchorExpired`), which drops what is gone; the folder
//!   goes with its last item.

use serde::Deserialize;

use crate::model::{Node, NodeKind};

/// The engine's id for the "Shared with you" folder: not a UUID, so never a node's.
pub const SHARED_FOLDER_ID: &str = "shared-with-you";

/// The folder's name, and the first part of every path through an item.
pub const SHARED_FOLDER_NAME: &str = "Shared with you";

/// The state's `meta` key holding the items the tree was last read whole with.
pub(crate) const ITEMS_META: &str = "shared_items";

/// One entry of a token's `items` claim.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub(crate) struct ItemClaim {
    #[serde(default)]
    pub node: String,
    #[serde(default)]
    pub root: String,
    #[serde(default)]
    pub actions: Vec<String>,
    #[serde(default, rename = "as")]
    pub name: String,
}

/// An item shared with the person, as their token names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharedItem {
    /// The shared node's id.
    pub node: String,
    /// Its owner's Private (a private root).
    pub root: String,
    /// Its name for this person: the folder's child of that name is the item.
    pub name: String,
    pub read: bool,
    pub write: bool,
}

/// The items the person's last token named (empty before the first token, and when none).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SharedItems(Vec<SharedItem>);

impl SharedItems {
    /// From a token's claim: entries without a node, a name or `list` are left out, as the
    /// storage service leaves them out.
    pub(crate) fn from_claims(claims: &[ItemClaim]) -> Self {
        let mut items: Vec<SharedItem> = claims
            .iter()
            .filter(|claim| {
                !claim.node.trim().is_empty()
                    && !claim.name.trim().is_empty()
                    && !claim.name.contains('/')
                    && claim.actions.iter().any(|action| action == "list")
            })
            .map(|claim| SharedItem {
                node: claim.node.clone(),
                root: claim.root.clone(),
                name: claim.name.clone(),
                read: claim.actions.iter().any(|action| action == "read"),
                write: claim.actions.iter().any(|action| action == "write"),
            })
            .collect();
        items.sort_by(|a, b| a.node.cmp(&b.node));
        Self(items)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn items(&self) -> &[SharedItem] {
        &self.0
    }

    /// The item whose own node this is.
    pub fn by_node(&self, id: &str) -> Option<&SharedItem> {
        self.0.iter().find(|item| item.node == id)
    }

    /// The item named `name` in the folder (names compare without case, as in storage).
    pub fn by_name(&self, name: &str) -> Option<&SharedItem> {
        let wanted = name.to_lowercase();
        self.0
            .iter()
            .find(|item| item.name.to_lowercase() == wanted)
    }

    /// The item a storage path is in (`/Shared with you/<as>/…`), if it is in one.
    pub fn of_path(&self, path: &str) -> Option<&SharedItem> {
        let name = item_name_of(path)?;
        self.by_name(name)
    }

    /// What the items are, in one line: when it changes, the tree is read whole again.
    pub fn signature(&self) -> String {
        self.0
            .iter()
            .map(|item| {
                format!(
                    "{}|{}|{}{}|{}",
                    item.node,
                    item.root,
                    if item.read { "r" } else { "" },
                    if item.write { "w" } else { "" },
                    item.name
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Makes an item's own node a child of the folder, named as the person sees it. Only a node
    /// the storage service answered at `/Shared with you/<as>` itself: an item inside another
    /// item stays where it is in the outer one.
    pub fn place(&self, node: &mut Node) {
        let Some(item) = self.by_node(&node.id) else {
            return;
        };
        let at_top = item_name_of(&node.path).is_some_and(|name| {
            node.path.trim_end_matches('/').matches('/').count() == 2
                && name.eq_ignore_ascii_case(&item.name)
        });
        // A path the engine filled itself (none from the server) counts as at the top.
        if !at_top && !node.path.is_empty() {
            return;
        }
        node.parent_id = Some(SHARED_FOLDER_ID.into());
        node.name = item.name.clone();
        node.path = format!("/{SHARED_FOLDER_NAME}/{}", item.name);
    }

    pub fn place_all(&self, nodes: &mut [Node]) {
        if self.0.is_empty() {
            return;
        }
        for node in nodes {
            self.place(node);
        }
    }
}

/// The `<as>` of a path through an item: its second part, under `/Shared with you`.
pub fn item_name_of(path: &str) -> Option<&str> {
    let mut parts = path.trim_start_matches('/').split('/');
    let first = parts.next()?;
    if !first.eq_ignore_ascii_case(SHARED_FOLDER_NAME) {
        return None;
    }
    parts.next().filter(|name| !name.is_empty())
}

/// Whether a path is the folder itself or in it.
pub fn in_shared_folder(path: &str) -> bool {
    path.trim_start_matches('/')
        .split('/')
        .next()
        .is_some_and(|first| first.eq_ignore_ascii_case(SHARED_FOLDER_NAME))
}

/// The folder, as a node the state can keep. Its root is itself: no token names it.
pub(crate) fn folder_node() -> Node {
    Node {
        id: SHARED_FOLDER_ID.into(),
        parent_id: None,
        root_id: SHARED_FOLDER_ID.into(),
        kind: NodeKind::Folder,
        name: SHARED_FOLDER_NAME.into(),
        path: format!("/{SHARED_FOLDER_NAME}"),
        size: None,
        version: None,
        media_type: None,
        content_hash: None,
        created_at: None,
        updated_at: None,
        updated_by: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn claim(node: &str, actions: &[&str], name: &str) -> ItemClaim {
        ItemClaim {
            node: node.into(),
            root: "root-p".into(),
            actions: actions.iter().map(|a| a.to_string()).collect(),
            name: name.into(),
        }
    }

    fn node(id: &str, parent: &str, name: &str, path: &str) -> Node {
        Node {
            parent_id: Some(parent.into()),
            name: name.into(),
            path: path.into(),
            id: id.into(),
            ..folder_node()
        }
    }

    #[test]
    fn claims_keep_what_the_storage_service_takes() {
        let items = SharedItems::from_claims(&[
            claim("n1", &["list", "read"], "Offsite plan.md"),
            claim("n2", &["list", "read", "write"], "Rate card"),
            claim("n3", &["read"], "No list"),
            claim("", &["list"], "No node"),
            claim("n5", &["list"], ""),
            claim("n6", &["list"], "a/b"),
        ]);
        assert_eq!(items.items().len(), 2);
        let view = items.by_node("n1").unwrap();
        assert!(view.read && !view.write);
        assert!(items.by_name("rate CARD").unwrap().write);
        assert_eq!(
            items
                .of_path("/Shared with you/Rate card/q1.csv")
                .unwrap()
                .node,
            "n2"
        );
        assert!(items.of_path("/Sales/Rate card").is_none());
        assert_ne!(items.signature(), SharedItems::default().signature());
    }

    #[test]
    fn an_items_own_node_goes_into_the_folder_under_its_name() {
        let items = SharedItems::from_claims(&[
            claim("n1", &["list", "read"], "Offsite plan (Sam Taylor).md"),
            claim("n2", &["list", "read"], "Inner"),
        ]);
        let mut top = node(
            "n1",
            "owners-folder",
            "Offsite plan.md",
            "/Shared with you/Offsite plan (Sam Taylor).md",
        );
        items.place(&mut top);
        assert_eq!(top.parent_id.as_deref(), Some(SHARED_FOLDER_ID));
        assert_eq!(top.name, "Offsite plan (Sam Taylor).md");
        // An item inside another item the person has: it stays in the outer one.
        let mut inner = node("n2", "outer", "Inner", "/Shared with you/Outer/Inner");
        items.place(&mut inner);
        assert_eq!(inner.parent_id.as_deref(), Some("outer"));
        // Anything else is untouched.
        let mut other = node("n9", "p", "x.md", "/Sales/x.md");
        items.place(&mut other);
        assert_eq!(other.parent_id.as_deref(), Some("p"));
        assert!(in_shared_folder("/shared with you/x"));
        assert!(!in_shared_folder("/Sales/x"));
        assert_eq!(item_name_of("/Shared with you"), None);
    }
}
