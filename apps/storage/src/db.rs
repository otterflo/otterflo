//! Postgres access. Every table lives in the `storage` schema, and every query names it.

use std::collections::HashMap;
use std::str::FromStr;
use std::time::Duration;

use chrono::{DateTime, Utc};
use otterflo_chunk::{CHUNKER, Content, Hash, Layout, ManifestChunk};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::types::Json;
use sqlx::{FromRow, PgConnection, PgPool};
use uuid::Uuid;

use crate::auth::RootFilter;
use crate::error::{ApiError, ApiResult};
use crate::model::{Author, ChangeKind, Event, Node, NodeKind, Version};

/// Name of the Postgres channel that carries change notifications between instances.
pub const NOTIFY_CHANNEL: &str = "otterflo_changes";

/// `NOTIFY` payloads are limited to 8000 bytes. Bigger events are announced by number only
/// and read back from the journal.
const MAX_NOTIFY_PAYLOAD: usize = 7900;

pub fn connect_options(url: &str) -> anyhow::Result<PgConnectOptions> {
    Ok(PgConnectOptions::from_str(url)?
        .application_name("otterflo-storage")
        // Puts sqlx's migration bookkeeping in `storage` too, out of the API's schema.
        .options([("search_path", "storage")]))
}

pub async fn connect(options: PgConnectOptions, max_connections: u32) -> sqlx::Result<PgPool> {
    PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await
}

/// Creates the schema and applies the migrations in `migrations/` (embedded at build time).
pub async fn migrate(pool: &PgPool) -> anyhow::Result<()> {
    sqlx::query("CREATE SCHEMA IF NOT EXISTS storage")
        .execute(pool)
        .await?;
    sqlx::migrate!("./migrations").run(pool).await?;
    Ok(())
}

#[derive(Debug, Clone, FromRow)]
pub struct NodeRow {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub root_id: Uuid,
    pub parent_id: Option<Uuid>,
    pub kind: String,
    pub name: String,
    pub version: Option<i32>,
    pub size: Option<i64>,
    pub media_type: Option<String>,
    pub content_hash: Option<Vec<u8>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub updated_by: Json<Author>,
    pub change_seq: i64,
    pub deleted_at: Option<DateTime<Utc>>,
}

const NODE_COLUMNS: &str = "id, workspace_id, root_id, parent_id, kind, name, version, size, media_type, \
     content_hash, created_at, updated_at, updated_by, change_seq, deleted_at";

impl NodeRow {
    pub fn kind(&self) -> NodeKind {
        NodeKind::parse(&self.kind).unwrap_or(NodeKind::Folder)
    }

    pub fn is_file(&self) -> bool {
        self.kind() == NodeKind::File
    }

    pub fn is_folder(&self) -> bool {
        self.kind() == NodeKind::Folder
    }

    pub fn is_root(&self) -> bool {
        self.parent_id.is_none()
    }

    pub fn to_node(&self, path: String) -> Node {
        Node {
            id: self.id,
            parent_id: self.parent_id,
            root_id: self.root_id,
            kind: self.kind(),
            name: self.name.clone(),
            path,
            size: self.size,
            version: self.version,
            media_type: self.media_type.clone(),
            content_hash: self.content_hash.as_deref().map(hex),
            created_at: self.created_at,
            updated_at: self.updated_at,
            updated_by: self.updated_by.0.clone(),
        }
    }

    /// The change event for this node's state after a change.
    pub fn event(
        &self,
        seq: i64,
        kind: ChangeKind,
        path: String,
        by: &Author,
        at: DateTime<Utc>,
    ) -> Event {
        Event {
            seq,
            workspace_id: self.workspace_id,
            node_id: self.id,
            root_id: self.root_id,
            from_root_id: None,
            parent_id: self.parent_id,
            kind,
            node_kind: self.kind(),
            name: self.name.clone(),
            path,
            version: self.version,
            size: self.size,
            media_type: if self.is_file() {
                self.media_type.clone()
            } else {
                None
            },
            by: by.clone(),
            at,
        }
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct VersionRow {
    pub id: i64,
    pub node_id: Uuid,
    pub version: i32,
    pub size: i64,
    pub content_hash: Vec<u8>,
    pub media_type: Option<String>,
    pub inline_data: Option<Vec<u8>>,
    pub chunker: Option<String>,
    pub restored_from: Option<i32>,
    pub created_at: DateTime<Utc>,
    pub created_by: Json<Author>,
}

impl VersionRow {
    pub fn to_version(&self) -> Version {
        Version {
            node_id: self.node_id,
            version: self.version,
            size: self.size,
            content_hash: hex(&self.content_hash),
            media_type: self.media_type.clone(),
            created_at: self.created_at,
            created_by: self.created_by.0.clone(),
            restored_from: self.restored_from,
        }
    }

    pub fn hash(&self) -> Hash {
        Hash::from_slice(&self.content_hash).unwrap_or(Hash::from_bytes([0; 32]))
    }
}

pub fn hex(bytes: &[u8]) -> String {
    match Hash::from_slice(bytes) {
        Some(hash) => hash.to_hex(),
        None => bytes.iter().map(|b| format!("{b:02x}")).collect(),
    }
}

// ---------------------------------------------------------------------------------------------
// Workspaces and the change sequence
// ---------------------------------------------------------------------------------------------

/// Creates the workspace. `false` if it already existed.
pub async fn create_workspace(conn: &mut PgConnection, id: Uuid, name: &str) -> sqlx::Result<bool> {
    let created = sqlx::query(
        "INSERT INTO storage.workspaces (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
    )
    .bind(id)
    .bind(name)
    .execute(conn)
    .await?
    .rows_affected();
    Ok(created == 1)
}

pub async fn workspace_exists(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM storage.workspaces WHERE id = $1)")
        .bind(id)
        .fetch_one(conn)
        .await
}

/// The last `seq` handed out in the workspace: the current cursor.
pub async fn current_seq(conn: &mut PgConnection, workspace_id: Uuid) -> ApiResult<i64> {
    sqlx::query_scalar("SELECT last_seq FROM storage.workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(ApiError::workspace_not_found)
}

/// Takes the next `seq`. The row lock this takes is held until the transaction ends, which
/// serialises writes per workspace and keeps the sequence gap-free.
pub async fn next_seq(conn: &mut PgConnection, workspace_id: Uuid) -> ApiResult<i64> {
    sqlx::query_scalar(
        "UPDATE storage.workspaces SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq",
    )
    .bind(workspace_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(ApiError::workspace_not_found)
}

// ---------------------------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------------------------

/// A node that is not deleted.
pub async fn live_node(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL"
    ))
    .bind(id)
    .bind(workspace_id)
    .fetch_optional(conn)
    .await
}

/// A node, deleted or not.
pub async fn any_node(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes WHERE id = $1"
    ))
    .bind(id)
    .fetch_optional(conn)
    .await
}

/// The live child of `parent_id` with this name (compared by key).
pub async fn child_by_key(
    conn: &mut PgConnection,
    parent_id: Uuid,
    name_key: &str,
) -> sqlx::Result<Option<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes WHERE parent_id = $1 AND name_key = $2 AND deleted_at IS NULL"
    ))
    .bind(parent_id)
    .bind(name_key)
    .fetch_optional(conn)
    .await
}

/// The live share root with this name (compared by key).
pub async fn root_by_key(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    name_key: &str,
) -> sqlx::Result<Option<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND parent_id IS NULL AND name_key = $2 AND deleted_at IS NULL"
    ))
    .bind(workspace_id)
    .bind(name_key)
    .fetch_optional(conn)
    .await
}

pub async fn live_roots(conn: &mut PgConnection, workspace_id: Uuid) -> sqlx::Result<Vec<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND parent_id IS NULL AND deleted_at IS NULL ORDER BY name_key, id"
    ))
    .bind(workspace_id)
    .fetch_all(conn)
    .await
}

/// Every live node in the visible roots.
pub async fn tree_nodes(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    roots: &RootFilter,
) -> sqlx::Result<Vec<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND deleted_at IS NULL AND ($2 OR root_id = ANY($3))"
    ))
    .bind(workspace_id)
    .bind(roots.is_all())
    .bind(roots.ids())
    .fetch_all(conn)
    .await
}

/// Nodes in the visible roots changed (or deleted) after `since`.
pub async fn changed_nodes(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    since: i64,
    roots: &RootFilter,
) -> sqlx::Result<Vec<NodeRow>> {
    sqlx::query_as(&format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND change_seq > $2 AND ($3 OR root_id = ANY($4))"
    ))
    .bind(workspace_id)
    .bind(since)
    .bind(roots.is_all())
    .bind(roots.ids())
    .fetch_all(conn)
    .await
}

/// Nodes that moved out of `roots` (the visible roots) after `since` and are in none of them
/// now: the nodes that moved, and what is in them now.
pub async fn moved_out(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    since: i64,
    roots: &[Uuid],
) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar(
        "WITH RECURSIVE sub AS ( \
             SELECT id, root_id FROM storage.nodes WHERE id IN ( \
                 SELECT node_id FROM storage.changes \
                 WHERE workspace_id = $1 AND seq > $2 AND from_root_id IS NOT NULL AND from_root_id = ANY($3)) \
             UNION \
             SELECT n.id, n.root_id FROM storage.nodes n JOIN sub ON n.parent_id = sub.id \
             WHERE n.deleted_at IS NULL \
         ) \
         SELECT id FROM sub WHERE NOT (root_id = ANY($3))",
    )
    .bind(workspace_id)
    .bind(since)
    .bind(roots)
    .fetch_all(conn)
    .await
}

/// A node's path, from the parent chain.
pub async fn path_of(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<String> {
    let paths = paths_of(conn, &[id]).await?;
    Ok(paths.get(&id).cloned().unwrap_or_default())
}

/// Paths of several nodes, from their parent chains.
pub async fn paths_of(
    conn: &mut PgConnection,
    ids: &[Uuid],
) -> sqlx::Result<HashMap<Uuid, String>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "WITH RECURSIVE up AS ( \
             SELECT id AS start, parent_id, name, 0 AS depth FROM storage.nodes WHERE id = ANY($1) \
             UNION ALL \
             SELECT up.start, n.parent_id, n.name, up.depth + 1 \
             FROM storage.nodes n JOIN up ON n.id = up.parent_id WHERE up.depth < 10000 \
         ) \
         SELECT start, '/' || string_agg(name, '/' ORDER BY depth DESC) FROM up GROUP BY start",
    )
    .bind(ids)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

/// Whether `ancestor` is `id` or one of its ancestors.
pub async fn is_self_or_ancestor(
    conn: &mut PgConnection,
    ancestor: Uuid,
    id: Uuid,
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "WITH RECURSIVE up AS ( \
             SELECT id, parent_id, 0 AS depth FROM storage.nodes WHERE id = $2 \
             UNION ALL \
             SELECT n.id, n.parent_id, up.depth + 1 FROM storage.nodes n JOIN up ON n.id = up.parent_id \
             WHERE up.depth < 10000 \
         ) \
         SELECT EXISTS (SELECT 1 FROM up WHERE id = $1)",
    )
    .bind(ancestor)
    .bind(id)
    .fetch_one(conn)
    .await
}

/// When, by whom and under which change number a write happens.
#[derive(Debug, Clone, Copy)]
pub struct Stamp<'a> {
    pub seq: i64,
    pub at: DateTime<Utc>,
    pub by: &'a Author,
}

/// A node to insert. Files also get a first version via [`insert_version`].
pub struct NewNode<'a> {
    pub id: Uuid,
    pub workspace_id: Uuid,
    /// `None` for a share root.
    pub parent: Option<&'a NodeRow>,
    pub kind: NodeKind,
    pub name: &'a str,
    pub name_key: &'a str,
    pub file: Option<FileState<'a>>,
}

/// The latest version of a file, as recorded on its node.
#[derive(Debug, Clone, Copy)]
pub struct FileState<'a> {
    pub version: i32,
    pub size: i64,
    pub content_hash: &'a Hash,
    pub media_type: Option<&'a str>,
}

pub async fn insert_node(
    conn: &mut PgConnection,
    node: NewNode<'_>,
    stamp: Stamp<'_>,
) -> ApiResult<NodeRow> {
    let root_id = node.parent.map_or(node.id, |p| p.root_id);
    let file = node.file;
    let row = sqlx::query_as(&format!(
        "INSERT INTO storage.nodes (id, workspace_id, root_id, parent_id, kind, name, name_key, version, size, \
             media_type, content_hash, created_at, updated_at, updated_by, change_seq) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14) \
         RETURNING {NODE_COLUMNS}"
    ))
    .bind(node.id)
    .bind(node.workspace_id)
    .bind(root_id)
    .bind(node.parent.map(|p| p.id))
    .bind(node.kind.as_str())
    .bind(node.name)
    .bind(node.name_key)
    .bind(file.map(|f| f.version))
    .bind(file.map(|f| f.size))
    .bind(file.and_then(|f| f.media_type))
    .bind(file.map(|f| f.content_hash.as_bytes().to_vec()))
    .bind(stamp.at)
    .bind(Json(stamp.by))
    .bind(stamp.seq)
    .fetch_one(conn)
    .await?;
    Ok(row)
}

/// Renames and/or moves a node.
pub async fn rename_node(
    conn: &mut PgConnection,
    id: Uuid,
    parent_id: Option<Uuid>,
    name: &str,
    name_key: &str,
    stamp: Stamp<'_>,
) -> ApiResult<NodeRow> {
    let row = sqlx::query_as(&format!(
        "UPDATE storage.nodes SET parent_id = $2, name = $3, name_key = $4, updated_at = $5, updated_by = $6, \
             change_seq = $7 \
         WHERE id = $1 RETURNING {NODE_COLUMNS}"
    ))
    .bind(id)
    .bind(parent_id)
    .bind(name)
    .bind(name_key)
    .bind(stamp.at)
    .bind(Json(stamp.by))
    .bind(stamp.seq)
    .fetch_one(conn)
    .await?;
    Ok(row)
}

/// Puts a node and every live node under it in another share root, as part of change `seq`.
pub async fn set_subtree_root(
    conn: &mut PgConnection,
    id: Uuid,
    root_id: Uuid,
    seq: i64,
) -> sqlx::Result<u64> {
    let done = sqlx::query(
        "WITH RECURSIVE sub AS ( \
             SELECT id FROM storage.nodes WHERE id = $1 AND deleted_at IS NULL \
             UNION ALL \
             SELECT n.id FROM storage.nodes n JOIN sub ON n.parent_id = sub.id WHERE n.deleted_at IS NULL \
         ) \
         UPDATE storage.nodes SET root_id = $2, change_seq = $3 WHERE id IN (SELECT id FROM sub)",
    )
    .bind(id)
    .bind(root_id)
    .bind(seq)
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// Points a file at its new latest version.
pub async fn set_latest_version(
    conn: &mut PgConnection,
    id: Uuid,
    file: FileState<'_>,
    stamp: Stamp<'_>,
) -> ApiResult<NodeRow> {
    let row = sqlx::query_as(&format!(
        "UPDATE storage.nodes SET version = $2, size = $3, content_hash = $4, media_type = $5, updated_at = $6, \
             updated_by = $7, change_seq = $8 \
         WHERE id = $1 RETURNING {NODE_COLUMNS}"
    ))
    .bind(id)
    .bind(file.version)
    .bind(file.size)
    .bind(file.content_hash.as_bytes().to_vec())
    .bind(file.media_type)
    .bind(stamp.at)
    .bind(Json(stamp.by))
    .bind(stamp.seq)
    .fetch_one(conn)
    .await?;
    Ok(row)
}

/// Soft-deletes a node and everything under it.
pub async fn delete_subtree(
    conn: &mut PgConnection,
    id: Uuid,
    stamp: Stamp<'_>,
) -> sqlx::Result<u64> {
    let done = sqlx::query(
        "WITH RECURSIVE sub AS ( \
             SELECT id FROM storage.nodes WHERE id = $1 AND deleted_at IS NULL \
             UNION ALL \
             SELECT n.id FROM storage.nodes n JOIN sub ON n.parent_id = sub.id WHERE n.deleted_at IS NULL \
         ) \
         UPDATE storage.nodes SET deleted_at = $2, updated_at = $2, updated_by = $3, change_seq = $4 \
         WHERE id IN (SELECT id FROM sub)",
    )
    .bind(id)
    .bind(stamp.at)
    .bind(Json(stamp.by))
    .bind(stamp.seq)
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// Files and their bytes (latest versions of live files).
pub async fn usage(conn: &mut PgConnection, workspace_id: Uuid) -> sqlx::Result<(i64, i64)> {
    sqlx::query_as(
        "SELECT COALESCE(SUM(size), 0)::bigint, COUNT(*) FROM storage.nodes \
         WHERE workspace_id = $1 AND kind = 'file' AND deleted_at IS NULL",
    )
    .bind(workspace_id)
    .fetch_one(conn)
    .await
}

// ---------------------------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------------------------

const VERSION_COLUMNS: &str = "id, node_id, version, size, content_hash, media_type, inline_data, chunker, \
     restored_from, created_at, created_by";

pub struct NewVersion<'a> {
    pub workspace_id: Uuid,
    pub node_id: Uuid,
    pub version: i32,
    pub content: &'a Content,
    pub media_type: Option<&'a str>,
    pub restored_from: Option<i32>,
}

pub async fn insert_version(
    conn: &mut PgConnection,
    new: NewVersion<'_>,
    stamp: Stamp<'_>,
) -> ApiResult<VersionRow> {
    let (inline, chunker) = match &new.content.layout {
        Layout::Inline(data) => (Some(data.as_slice()), None),
        Layout::Chunks(_) => (None, Some(CHUNKER)),
    };
    let row: VersionRow = sqlx::query_as(&format!(
        "INSERT INTO storage.versions (node_id, workspace_id, version, size, content_hash, media_type, \
             inline_data, chunker, restored_from, created_at, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING {VERSION_COLUMNS}"
    ))
    .bind(new.node_id)
    .bind(new.workspace_id)
    .bind(new.version)
    .bind(new.content.size as i64)
    .bind(new.content.hash.as_bytes().to_vec())
    .bind(new.media_type)
    .bind(inline)
    .bind(chunker)
    .bind(new.restored_from)
    .bind(stamp.at)
    .bind(Json(stamp.by))
    .fetch_one(&mut *conn)
    .await?;
    let chunks = new.content.manifest_chunks();
    if !chunks.is_empty() {
        sqlx::query(
            "INSERT INTO storage.version_chunks (version_id, ordinal, workspace_id, hash, size, byte_offset) \
             SELECT $1, t.ord - 1, $2, t.hash, t.size, t.byte_offset \
             FROM unnest($3::bytea[], $4::int[], $5::bigint[]) WITH ORDINALITY AS t(hash, size, byte_offset, ord)",
        )
        .bind(row.id)
        .bind(new.workspace_id)
        .bind(chunks.iter().map(|c| c.hash.as_bytes().to_vec()).collect::<Vec<_>>())
        .bind(chunks.iter().map(|c| c.size as i32).collect::<Vec<_>>())
        .bind(chunks.iter().map(|c| c.offset as i64).collect::<Vec<_>>())
        .execute(conn)
        .await?;
    }
    Ok(row)
}

/// One version of a file, with its inline bytes.
pub async fn version(
    conn: &mut PgConnection,
    node_id: Uuid,
    version: i32,
) -> sqlx::Result<Option<VersionRow>> {
    sqlx::query_as(&format!(
        "SELECT {VERSION_COLUMNS} FROM storage.versions WHERE node_id = $1 AND version = $2"
    ))
    .bind(node_id)
    .bind(version)
    .fetch_optional(conn)
    .await
}

/// A file's versions, newest first, without their bytes.
pub async fn versions(conn: &mut PgConnection, node_id: Uuid) -> sqlx::Result<Vec<VersionRow>> {
    sqlx::query_as(
        "SELECT id, node_id, version, size, content_hash, media_type, NULL::bytea AS inline_data, chunker, \
             restored_from, created_at, created_by \
         FROM storage.versions WHERE node_id = $1 ORDER BY version DESC",
    )
    .bind(node_id)
    .fetch_all(conn)
    .await
}

pub async fn version_chunks(
    conn: &mut PgConnection,
    version_id: i64,
) -> sqlx::Result<Vec<ManifestChunk>> {
    let rows: Vec<(Vec<u8>, i32, i64)> = sqlx::query_as(
        "SELECT hash, size, byte_offset FROM storage.version_chunks WHERE version_id = $1 ORDER BY ordinal",
    )
    .bind(version_id)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(hash, size, offset)| {
            Some(ManifestChunk {
                hash: Hash::from_slice(&hash)?,
                size: size as u64,
                offset: offset as u64,
            })
        })
        .collect())
}

/// The stored [`Content`] of a version (chunk list or inline bytes).
pub async fn version_content(conn: &mut PgConnection, row: &VersionRow) -> sqlx::Result<Content> {
    let layout = match &row.inline_data {
        Some(data) => Layout::Inline(data.clone()),
        None => Layout::Chunks(
            version_chunks(conn, row.id)
                .await?
                .into_iter()
                .map(|c| otterflo_chunk::ChunkRef {
                    hash: c.hash,
                    size: c.size,
                })
                .collect(),
        ),
    };
    Ok(Content {
        size: row.size as u64,
        hash: row.hash(),
        layout,
    })
}

// ---------------------------------------------------------------------------------------------
// Chunks
// ---------------------------------------------------------------------------------------------

/// The stored size of each of `hashes` that the workspace has.
pub async fn stored_chunks(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hashes: &[Hash],
) -> sqlx::Result<HashMap<Hash, u64>> {
    let rows: Vec<(Vec<u8>, i32)> = sqlx::query_as(
        "SELECT hash, size FROM storage.chunks WHERE workspace_id = $1 AND hash = ANY($2)",
    )
    .bind(workspace_id)
    .bind(
        hashes
            .iter()
            .map(|h| h.as_bytes().to_vec())
            .collect::<Vec<_>>(),
    )
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(hash, size)| Some((Hash::from_slice(&hash)?, size as u64)))
        .collect())
}

pub async fn chunk_size(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
) -> sqlx::Result<Option<u64>> {
    let size: Option<i32> =
        sqlx::query_scalar("SELECT size FROM storage.chunks WHERE workspace_id = $1 AND hash = $2")
            .bind(workspace_id)
            .bind(hash.as_bytes().as_slice())
            .fetch_optional(conn)
            .await?;
    Ok(size.map(|s| s as u64))
}

/// Records a stored chunk. `false` if it was already recorded.
pub async fn insert_chunk(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
    size: u64,
) -> sqlx::Result<bool> {
    let done = sqlx::query(
        "INSERT INTO storage.chunks (workspace_id, hash, size) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    )
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .bind(size as i32)
    .execute(conn)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Whether some version of a file in one of `roots` uses the chunk.
pub async fn chunk_in_roots(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
    roots: &[Uuid],
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS ( \
             SELECT 1 FROM storage.version_chunks vc \
             JOIN storage.versions v ON v.id = vc.version_id \
             JOIN storage.nodes n ON n.id = v.node_id \
             WHERE vc.workspace_id = $1 AND vc.hash = $2 AND n.root_id = ANY($3))",
    )
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .bind(roots)
    .fetch_one(conn)
    .await
}

// ---------------------------------------------------------------------------------------------
// Change journal
// ---------------------------------------------------------------------------------------------

/// Appends the event to the journal, queues it for Redis (when `relay`), and notifies every
/// instance. Must run in the transaction that made the change.
pub async fn record_change(
    conn: &mut PgConnection,
    event: &Event,
    relay: bool,
) -> sqlx::Result<()> {
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO storage.changes (workspace_id, seq, node_id, root_id, from_root_id, parent_id, kind, node_kind, \
             name, path, version, size, media_type, author, at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id",
    )
    .bind(event.workspace_id)
    .bind(event.seq)
    .bind(event.node_id)
    .bind(event.root_id)
    .bind(event.from_root_id)
    .bind(event.parent_id)
    .bind(event.kind.as_str())
    .bind(event.node_kind.as_str())
    .bind(&event.name)
    .bind(&event.path)
    .bind(event.version)
    .bind(event.size)
    .bind(event.media_type.as_deref())
    .bind(Json(&event.by))
    .bind(event.at)
    .fetch_one(&mut *conn)
    .await?;
    if relay {
        sqlx::query("INSERT INTO storage.redis_outbox (change_id) VALUES ($1)")
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    sqlx::query("SELECT pg_notify($1, $2)")
        .bind(NOTIFY_CHANNEL)
        .bind(notify_payload(event))
        .execute(conn)
        .await?;
    Ok(())
}

/// What goes over `NOTIFY`: the whole event when it fits, otherwise just its number.
pub fn notify_payload(event: &Event) -> String {
    let full = serde_json::to_string(event).unwrap_or_default();
    if full.len() <= MAX_NOTIFY_PAYLOAD {
        full
    } else {
        serde_json::json!({ "workspaceId": event.workspace_id, "seq": event.seq }).to_string()
    }
}

#[derive(FromRow)]
struct ChangeRow {
    seq: i64,
    workspace_id: Uuid,
    node_id: Uuid,
    root_id: Uuid,
    from_root_id: Option<Uuid>,
    parent_id: Option<Uuid>,
    kind: String,
    node_kind: String,
    name: String,
    path: String,
    version: Option<i32>,
    size: Option<i64>,
    media_type: Option<String>,
    author: Json<Author>,
    at: DateTime<Utc>,
}

impl ChangeRow {
    fn into_event(self) -> Event {
        Event {
            seq: self.seq,
            workspace_id: self.workspace_id,
            node_id: self.node_id,
            root_id: self.root_id,
            from_root_id: self.from_root_id,
            parent_id: self.parent_id,
            kind: ChangeKind::parse(&self.kind).unwrap_or(ChangeKind::Update),
            node_kind: NodeKind::parse(&self.node_kind).unwrap_or(NodeKind::File),
            name: self.name,
            path: self.path,
            version: self.version,
            size: self.size,
            media_type: self.media_type,
            by: self.author.0,
            at: self.at,
        }
    }
}

const CHANGE_COLUMNS: &str = "seq, workspace_id, node_id, root_id, from_root_id, parent_id, kind, node_kind, name, path, version, size, \
     media_type, author, at";

/// Events after `seq`, oldest first.
pub async fn changes_after(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    seq: i64,
    limit: i64,
) -> sqlx::Result<Vec<Event>> {
    let rows: Vec<ChangeRow> = sqlx::query_as(&format!(
        "SELECT {CHANGE_COLUMNS} FROM storage.changes WHERE workspace_id = $1 AND seq > $2 ORDER BY seq LIMIT $3"
    ))
    .bind(workspace_id)
    .bind(seq)
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(ChangeRow::into_event).collect())
}

/// The oldest changes waiting for Redis, with their journal ids.
pub async fn outbox_batch(conn: &mut PgConnection, limit: i64) -> sqlx::Result<Vec<(i64, Event)>> {
    #[derive(FromRow)]
    struct Row {
        id: i64,
        #[sqlx(flatten)]
        change: ChangeRow,
    }
    let rows: Vec<Row> = sqlx::query_as(&format!(
        "SELECT c.id, {} FROM storage.redis_outbox o JOIN storage.changes c ON c.id = o.change_id \
         ORDER BY o.change_id LIMIT $1",
        CHANGE_COLUMNS
            .split(", ")
            .map(|c| format!("c.{c}"))
            .collect::<Vec<_>>()
            .join(", ")
    ))
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| (r.id, r.change.into_event()))
        .collect())
}

pub async fn outbox_remove(conn: &mut PgConnection, ids: &[i64]) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM storage.redis_outbox WHERE change_id = ANY($1)")
        .bind(ids)
        .execute(conn)
        .await?;
    Ok(())
}
