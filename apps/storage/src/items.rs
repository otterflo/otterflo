//! Items of private roots shared with a person (`contracts/person-shares.md`; the `items` claim in
//! `contracts/access-token.md`, "Items").
//!
//! A token can name single items of a private root (a person's My files): a node, the root it was
//! shared from, the actions, and its name for the token's person. A node is **reached through an
//! item** when the item's node is live, still in that root, and the node is the item's node or
//! inside it (every node between them live too). Everything is checked against the tree as it is
//! now, so an item moved out of its root, or deleted, reaches nothing at once.
//!
//! Nodes reached only through an item answer paths under `/Shared with you/<as>/…`, never the
//! owner's own path. The item's own node can't be renamed, moved or deleted through an item, and
//! nothing moves out of one.

use std::collections::HashSet;

use sqlx::{AssertSqlSafe, PgConnection};
use uuid::Uuid;

use crate::auth::{Action, Actions, Grants, ItemGrant, SHARED_WITH_YOU};
use crate::db::{self, ListedRow, NodeRow};
use crate::names::{self, MAX_DEPTH};

/// How a token reaches a node through its items.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemReach {
    /// The union of the actions of every item it is reached through.
    pub actions: Actions,
    /// The nodes of the items it is reached through, innermost first.
    pub items: Vec<Uuid>,
    /// The node is the node of one of those items itself.
    pub is_item: bool,
    /// The path the token sees it at: `/Shared with you/<as>/<path below the outermost item>`.
    pub path: String,
}

impl ItemReach {
    pub fn allows(&self, action: Action) -> bool {
        self.actions.allows(action)
    }

    /// Whether both are reached through a common item, with `write` (a move inside one item).
    pub fn shares_item_with(&self, other: &ItemReach) -> bool {
        self.items.iter().any(|item| other.items.contains(item))
    }
}

/// The path a node reached through `item` is at: `/Shared with you/<as>` and the names below it.
pub fn item_path(item: &ItemGrant, below: &[&str]) -> String {
    let mut path = format!("/{SHARED_WITH_YOU}/{}", item.name);
    for name in below {
        path = names::join(&path, name);
    }
    path
}

/// One step of the chain from a node up to its share root.
#[derive(Debug, sqlx::FromRow)]
struct Up {
    id: Uuid,
    name: String,
    deleted: bool,
}

/// The chain from `id` up to its share root (`id` first), with names and whether each is deleted.
async fn chain(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<Up>> {
    sqlx::query_as(
        "WITH RECURSIVE up (id, parent_id, name, deleted, depth) AS ( \
             SELECT id, parent_id, name, deleted_at IS NOT NULL, 1 FROM storage.nodes WHERE id = $1 \
             UNION ALL \
             SELECT n.id, n.parent_id, n.name, n.deleted_at IS NOT NULL, up.depth + 1 \
             FROM storage.nodes n JOIN up ON n.id = up.parent_id WHERE up.depth < $2 \
         ) CYCLE id SET looped USING trail \
         SELECT id, name, deleted FROM up WHERE NOT looped ORDER BY depth",
    )
    .bind(id)
    .bind(MAX_DEPTH + 1)
    .fetch_all(conn)
    .await
}

/// How `grants` reach `node` through their items, or `None` when no item reaches it (or the node
/// is deleted). Roots aren't looked at: the caller checks those first.
pub async fn reach(
    conn: &mut PgConnection,
    grants: &Grants,
    node: &NodeRow,
) -> sqlx::Result<Option<ItemReach>> {
    if node.deleted_at.is_some() {
        return Ok(None);
    }
    let candidates: Vec<&ItemGrant> = grants.items_in(node.root_id).collect();
    if candidates.is_empty() {
        return Ok(None);
    }
    let chain = chain(conn, node.id).await?;
    let mut actions = Actions::default();
    let mut items = Vec::new();
    let mut is_item = false;
    let mut outer: Option<(usize, &ItemGrant)> = None;
    for (at, up) in chain.iter().enumerate() {
        // Everything from the node up to an item must be live: a deleted folder hides what is in it.
        if up.deleted {
            break;
        }
        for item in candidates.iter().filter(|item| item.node == up.id) {
            actions = actions.union(item.actions);
            items.push(item.node);
            is_item |= at == 0;
            outer = Some((at, item));
        }
    }
    let Some((at, item)) = outer else {
        return Ok(None);
    };
    let below: Vec<&str> = chain[..at]
        .iter()
        .rev()
        .map(|up| up.name.as_str())
        .collect();
    Ok(Some(ItemReach {
        actions,
        items,
        is_item,
        path: item_path(item, &below),
    }))
}

/// The items of `grants` whose root the token doesn't reach through `roots` for `action`: the
/// ones whose nodes show at `/Shared with you`.
fn shown_items(grants: &Grants, action: Action) -> impl Iterator<Item = &ItemGrant> {
    grants
        .items
        .iter()
        .filter(move |item| item.actions.allows(action) && !grants.can(item.root, action))
}

/// Every live node of the token's items whose roots it doesn't otherwise list, with the paths it
/// sees them at, for `GET /v1/tree`. An item inside another the token names shows once, under
/// the outer one. With `since`, only nodes changed after it, deleted ones included (for
/// `removed`); a node that moved out of an item since then isn't reported (clients read the
/// whole tree again when their items change, `contracts/person-shares.md`).
pub async fn subtrees(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    grants: &Grants,
    since: Option<i64>,
) -> sqlx::Result<Vec<ListedRow>> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in shown_items(grants, Action::List) {
        let Some(top) = db::live_node(conn, workspace_id, item.node).await? else {
            if let Some(since) = since
                && let Some(gone) = db::any_node(conn, item.node).await?
                && gone.workspace_id == workspace_id
                && gone.root_id == item.root
                && gone.change_seq > since
            {
                // The item itself was deleted since: the client drops it.
                let path = item_path(item, &[]);
                if seen.insert(gone.id) {
                    out.push(ListedRow { node: gone, path });
                }
            }
            continue;
        };
        if top.root_id != item.root {
            continue;
        }
        // An item inside another the token names is walked with the outer one, at its paths.
        match reach(conn, grants, &top).await? {
            Some(reached) if reached.items.iter().all(|node| *node == item.node) => {}
            _ => continue,
        }
        for row in item_subtree(conn, workspace_id, item, since).await? {
            if seen.insert(row.node.id) {
                out.push(row);
            }
        }
    }
    Ok(out)
}

/// The item's node and everything in it (live only, or with `since` changed after it, deleted
/// ones included), with the paths the token sees them at.
///
/// A move inside one root changes only the row of what moved. A folder that changed after
/// `since` may have moved into the item, so what is in it is listed with it.
async fn item_subtree(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    item: &ItemGrant,
    since: Option<i64>,
) -> sqlx::Result<Vec<ListedRow>> {
    let columns = db::node_columns("n");
    let live = if since.is_some() {
        ""
    } else {
        "AND n.deleted_at IS NULL"
    };
    let live_top = if since.is_some() {
        ""
    } else {
        "AND deleted_at IS NULL"
    };
    let sql = format!(
        "WITH RECURSIVE sub (id, depth, path, moved) AS ( \
             SELECT id, 0, $2::text, change_seq > $6::bigint FROM storage.nodes \
             WHERE id = $1 AND workspace_id = $3 AND root_id = $4 {live_top} \
             UNION ALL \
             SELECT n.id, sub.depth + 1, sub.path || '/' || n.name, sub.moved OR n.change_seq > $6 \
             FROM storage.nodes n JOIN sub ON n.parent_id = sub.id \
             WHERE n.root_id = $4 AND sub.depth < $5 {live} \
         ) CYCLE id SET looped USING trail \
         SELECT {columns}, sub.path FROM sub JOIN storage.nodes n ON n.id = sub.id \
         WHERE NOT sub.looped AND ($6 IS NULL OR n.change_seq > $6 \
             OR (sub.moved AND n.deleted_at IS NULL)) \
         ORDER BY sub.depth, n.name_key, n.id"
    );
    sqlx::query_as(AssertSqlSafe(sql))
        .bind(item.node)
        .bind(item_path(item, &[]))
        .bind(workspace_id)
        .bind(item.root)
        .bind(MAX_DEPTH + 1)
        .bind(since)
        .fetch_all(conn)
        .await
}

/// The node at `/Shared with you/<as>/…` (`names` without the first), through the token's items:
/// the item by its name (compared as names are), then its children by name.
pub async fn resolve(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    grants: &Grants,
    names: &[&str],
) -> sqlx::Result<Option<(NodeRow, String)>> {
    let Some((first, rest)) = names.split_first() else {
        return Ok(None);
    };
    let key = names::name_key(first);
    let Some(item) = grants
        .items
        .iter()
        .find(|item| names::name_key(&item.name) == key)
    else {
        return Ok(None);
    };
    let Some(mut node) = db::live_node(conn, workspace_id, item.node).await? else {
        return Ok(None);
    };
    if node.root_id != item.root {
        return Ok(None);
    }
    for name in rest {
        if !node.is_folder() {
            return Ok(None);
        }
        match db::child_by_key(conn, node.id, &names::name_key(name)).await? {
            Some(child) => node = child,
            None => return Ok(None),
        }
    }
    let Some(reached) = reach(conn, grants, &node).await? else {
        return Ok(None);
    };
    Ok(Some((node, reached.path)))
}

/// Whether a path is under `/Shared with you` (compared as names are).
pub fn is_shared_path(first: &str) -> bool {
    names::name_key(first) == names::name_key(SHARED_WITH_YOU)
}
