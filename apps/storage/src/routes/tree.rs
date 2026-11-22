//! `GET /v1/tree` and `GET /v1/resolve`.

use std::collections::HashMap;

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use uuid::Uuid;

use super::ApiQuery;
use crate::AppState;
use crate::auth::{Access, Action};
use crate::db::{self, NodeRow};
use crate::error::{ApiError, ApiResult};
use crate::model::{Node, TreeResponse, parse_cursor};
use crate::names;

#[derive(Deserialize)]
pub struct TreeQuery {
    since: Option<String>,
}

/// The whole visible tree, or what changed since a cursor. Nodes deleted since the cursor, or
/// moved into a share root the token can't list, are in `removed`.
///
/// A cursor ahead of the journal (from another database, say) can't be replayed: the reply is
/// then the full tree (`full: true`), as if `since` were absent.
pub async fn tree(
    State(state): State<AppState>,
    access: Access,
    ApiQuery(query): ApiQuery<TreeQuery>,
) -> ApiResult<Json<TreeResponse>> {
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
    let (mut nodes, removed) = match since {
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
    tx.commit().await?;
    // Parents before children, so clients can apply the list in order.
    nodes.sort_by(|a, b| (depth(&a.path), &a.path, a.id).cmp(&(depth(&b.path), &b.path, b.id)));
    Ok(Json(TreeResponse {
        cursor: cursor.to_string(),
        full: since.is_none(),
        nodes,
        removed,
    }))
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
        let mut base = String::new();
        let mut at = Some(row.id);
        while let Some(id) = at {
            if let Some(known) = paths.get(&id) {
                base = known.clone();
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
    let mut node = db::root_by_key(&mut conn, access.workspace_id, &names::name_key(names[0]))
        .await?
        .ok_or_else(missing)?;
    if !access.can(node.root_id, Action::List) {
        return Err(missing());
    }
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
