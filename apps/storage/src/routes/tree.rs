//! `GET /v1/tree` and `GET /v1/resolve`.

use std::collections::{HashMap, HashSet};

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use uuid::Uuid;

use super::ApiQuery;
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db::{self, ListingQuery, NodeRow};
use crate::error::{ApiError, ApiResult};
use crate::items;
use crate::model::{Node, TreeListing, TreeResponse, parse_cursor};
use crate::names::{self, MAX_DEPTH};
use crate::ops::{self, Caller};

#[derive(Deserialize)]
pub struct TreeQuery {
    since: Option<String>,
    /// List what is in this folder instead of the whole tree.
    under: Option<Uuid>,
    /// Levels below `under`, or below the top of the workspace (the share roots are level 1).
    depth: Option<i32>,
    /// Only nodes whose name contains this, compared the way names in a folder are.
    #[serde(rename = "match")]
    name_part: Option<String>,
    /// At most this many nodes.
    limit: Option<i64>,
}

impl TreeQuery {
    fn is_listing(&self) -> bool {
        self.under.is_some()
            || self.depth.is_some()
            || self.name_part.is_some()
            || self.limit.is_some()
    }
}

/// The whole visible tree, or what changed since a cursor. Nodes deleted since the cursor, or
/// moved to where the token can't list them, are in `removed`.
///
/// A cursor ahead of the journal (from another database, say) can't be replayed: the reply is
/// then the full tree (`full: true`), as if `since` were absent.
///
/// With `under`, `depth`, `match` or `limit` the reply is a [`TreeListing`] instead.
pub async fn tree(
    State(state): State<AppState>,
    access: Access,
    ApiQuery(query): ApiQuery<TreeQuery>,
) -> ApiResult<Response> {
    if query.is_listing() {
        if query.since.is_some() {
            return Err(ApiError::invalid(
                "since can't be combined with under, depth, match or limit",
            ));
        }
        return Ok(Json(listing(&state, &access, &query).await?).into_response());
    }
    let since = query
        .since
        .as_deref()
        .map(|text| {
            parse_cursor(text)
                .ok_or_else(|| ApiError::invalid("since is a cursor from GET /v1/tree"))
        })
        .transpose()?;
    let roots = access.grants.roots_with(Action::List);
    // One snapshot, so the cursor matches the nodes exactly.
    let mut tx = state
        .db
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .await?;
    let cursor = db::current_seq(&mut tx, access.workspace_id).await?;
    let since = since.filter(|&since| since <= cursor);
    let (mut nodes, mut removed) = match since {
        None => {
            let rows = db::tree_nodes(&mut tx, access.workspace_id, &roots).await?;
            (with_paths(rows), Vec::new())
        }
        Some(since) => {
            let rows = db::changed_nodes(&mut tx, access.workspace_id, since, &roots).await?;
            let (live, gone): (Vec<NodeRow>, Vec<NodeRow>) =
                rows.into_iter().partition(|r| r.deleted_at.is_none());
            let ids: Vec<Uuid> = live.iter().map(|r| r.id).collect();
            let paths = db::paths_of(&mut tx, &ids).await?;
            let nodes = live
                .into_iter()
                .map(|row| {
                    let path = paths.get(&row.id).cloned().unwrap_or_default();
                    row.to_node(path)
                })
                .collect();
            let mut removed: Vec<Uuid> = gone.into_iter().map(|row| row.id).collect();
            if !roots.is_all() {
                let ids = roots.ids();
                removed.extend(db::moved_out(&mut tx, access.workspace_id, since, &ids).await?);
            }
            (nodes, removed)
        }
    };
    // Items shared with the person, after the roots: each with what is in it, at
    // `/Shared with you/<as>/…` (`contracts/person-shares.md`).
    if !access.grants.items.is_empty() {
        let known: HashSet<Uuid> = nodes.iter().map(|node| node.id).collect();
        for row in items::subtrees(&mut tx, access.workspace_id, &access.grants, since).await? {
            if known.contains(&row.node.id) {
                continue;
            }
            if row.node.deleted_at.is_some() {
                removed.push(row.node.id);
            } else {
                nodes.push(row.node.to_node(row.path));
            }
        }
        // What moved out of a root the token lists and into an item is still there, at another
        // path. Clients drop what is in `removed` last, so it can't be in both.
        let listed: HashSet<Uuid> = nodes.iter().map(|node| node.id).collect();
        removed.retain(|id| !listed.contains(id));
    }
    tx.commit().await?;
    // Parents before children, so clients can apply the list in order.
    nodes.sort_by(|a, b| (depth(&a.path), &a.path, a.id).cmp(&(depth(&b.path), &b.path, b.id)));
    Ok(Json(TreeResponse {
        cursor: cursor.to_string(),
        full: since.is_none(),
        nodes,
        removed,
    })
    .into_response())
}

/// What is in a folder (or from the top of the workspace), level by level, without fetching the
/// whole tree.
async fn listing(state: &AppState, access: &Access, query: &TreeQuery) -> ApiResult<TreeListing> {
    if query.depth.is_some_and(|depth| depth < 1) {
        return Err(ApiError::invalid("depth counts from 1"));
    }
    if query.limit.is_some_and(|limit| limit < 1) {
        return Err(ApiError::invalid("limit is at least 1"));
    }
    let name_part = match query.name_part.as_deref().map(str::trim) {
        Some("") => return Err(ApiError::invalid("match is part of a name")),
        Some(text) => Some(names::name_key(text)),
        None => None,
    };
    let roots = access.grants.roots_with(Action::List);
    // One snapshot, so the cursor matches the nodes exactly.
    let mut tx = state
        .db
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .await?;
    let cursor = db::current_seq(&mut tx, access.workspace_id).await?;
    let under = match query.under {
        Some(id) => {
            let caller = Caller::token(access);
            let folder = ops::node_for(&mut tx, &caller, id, Action::List).await?;
            if !folder.is_folder() {
                return Err(ApiError::invalid("under is a file; give a folder"));
            }
            let path = db::path_of(&mut tx, folder.id).await?;
            // A folder reached through an item lists at `/Shared with you/<as>/…`.
            let path = caller.shown_path(&mut tx, &folder, path).await?;
            Some((folder.id, path))
        }
        None => None,
    };
    let rows = db::listing(
        &mut tx,
        access.workspace_id,
        &roots,
        ListingQuery {
            under: under.as_ref().map(|(id, path)| (*id, path.as_str())),
            depth: query.depth.map(|depth| depth.min(MAX_DEPTH + 1)),
            name_part: name_part.as_deref(),
            // One more than asked for, to tell whether there are more.
            limit: query.limit.map(|limit| limit.saturating_add(1)),
        },
    )
    .await?;
    tx.commit().await?;
    let mut nodes: Vec<Node> = rows
        .into_iter()
        .map(|row| row.node.to_node(row.path))
        .collect();
    let truncated = query
        .limit
        .is_some_and(|limit| nodes.len() as u64 > limit as u64);
    if let Some(limit) = query.limit
        && truncated
    {
        nodes.truncate(limit as usize);
    }
    Ok(TreeListing {
        cursor: cursor.to_string(),
        nodes,
        truncated,
    })
}

fn depth(path: &str) -> usize {
    path.bytes().filter(|&b| b == b'/').count()
}

/// Paths for a set of live nodes that includes every node's ancestors (a whole share root).
fn with_paths(rows: Vec<NodeRow>) -> Vec<Node> {
    let by_id: HashMap<Uuid, &NodeRow> = rows.iter().map(|row| (row.id, row)).collect();
    let mut paths: HashMap<Uuid, String> = HashMap::with_capacity(rows.len());
    for row in &rows {
        if paths.contains_key(&row.id) {
            continue;
        }
        // Walk up to a node whose path is known (or the root), then fill in on the way down.
        let mut chain = Vec::new();
        let mut seen = HashSet::new();
        let mut base = String::new();
        let mut at = Some(row.id);
        while let Some(id) = at {
            if let Some(known) = paths.get(&id) {
                base = known.clone();
                break;
            }
            // Back at a node of this walk: the tree is damaged (a cycle), so stop.
            if !seen.insert(id) {
                break;
            }
            let Some(node) = by_id.get(&id) else {
                break;
            };
            chain.push(id);
            at = node.parent_id;
        }
        for id in chain.into_iter().rev() {
            base = names::join(&base, &by_id[&id].name);
            paths.insert(id, base.clone());
        }
    }
    rows.iter()
        .map(|row| row.to_node(paths.get(&row.id).cloned().unwrap_or_default()))
        .collect()
}

#[derive(Deserialize)]
pub struct ResolveQuery {
    path: String,
}

/// The node at a path such as `/Marketing/plan.md` (names compared case-insensitively).
pub async fn resolve(
    State(state): State<AppState>,
    access: Access,
    ApiQuery(query): ApiQuery<ResolveQuery>,
) -> ApiResult<Json<Node>> {
    let names = names::split_path(&query.path)?;
    let missing = || ApiError::not_found("Nothing at that path");
    let mut conn = state.db.acquire().await?;
    // A token reaches at most one root of a name (private roots share theirs, "Private", but no
    // token names two of them).
    let found = db::roots_by_key(&mut conn, access.workspace_id, &names::name_key(names[0]))
        .await?
        .into_iter()
        .find(|root| access.can(root.root_id, Action::List));
    // A person's own root by its other name: `/My files/…` from before it was "Private", and
    // `/Private/…` while it is still "My files". Only a private root answers to the alias.
    let found = match (found, names::private_alias(names[0])) {
        (Some(root), _) => Some(root),
        (None, Some(alias)) => {
            db::roots_by_key(&mut conn, access.workspace_id, &names::name_key(alias))
                .await?
                .into_iter()
                .find(|root| {
                    crate::auth::is_private_root(&root.id) && access.can(root.root_id, Action::List)
                })
        }
        (None, None) => None,
    };
    let Some(mut node) = found else {
        // `/Shared with you/<as>/…`: through the items shared with the person.
        if items::is_shared_path(names[0]) {
            let (node, path) =
                items::resolve(&mut conn, access.workspace_id, &access.grants, &names[1..])
                    .await?
                    .ok_or_else(missing)?;
            return Ok(Json(node.to_node(path)));
        }
        return Err(missing());
    };
    let mut path = format!("/{}", node.name);
    for name in &names[1..] {
        if !node.is_folder() {
            return Err(missing());
        }
        node = db::child_by_key(&mut conn, node.id, &names::name_key(name))
            .await?
            .ok_or_else(missing)?;
        path = names::join(&path, &node.name);
    }
    Ok(Json(node.to_node(path)))
}

#[cfg(test)]
mod tests {
    use sqlx::types::Json;

    use super::*;
    use crate::model::Author;

    fn folder(id: Uuid, root: Uuid, parent: Option<Uuid>, name: &str) -> NodeRow {
        NodeRow {
            id,
            workspace_id: Uuid::nil(),
            root_id: root,
            parent_id: parent,
            kind: "folder".into(),
            name: name.into(),
            version: None,
            size: None,
            media_type: None,
            content_hash: None,
            created_at: crate::model::now(),
            updated_at: crate::model::now(),
            updated_by: Json(Author::system()),
            change_seq: 1,
            deleted_at: None,
        }
    }

    #[test]
    fn paths_end_at_a_cycle() {
        let (root, a, b) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        // `a` and `b` are each other's parent: a damaged tree that never reaches the root.
        let rows = vec![
            folder(root, root, None, "Marketing"),
            folder(a, root, Some(b), "a"),
            folder(b, root, Some(a), "b"),
        ];
        let nodes = with_paths(rows);
        let path = |id: Uuid| nodes.iter().find(|n| n.id == id).unwrap().path.clone();
        assert_eq!(path(root), "/Marketing");
        assert_eq!(path(a), "/b/a");
        assert_eq!(path(b), "/b");
    }
}
