//! Postgres access. Every table lives in the `storage` schema, and every query names it.

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Utc};
use otterflo_chunk::{CHUNKER, Content, Hash, Layout, ManifestChunk};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::types::Json;
use sqlx::{AssertSqlSafe, Connection, FromRow, PgConnection, PgPool};
use uuid::Uuid;

use crate::auth::RootFilter;
use crate::error::{ApiError, ApiResult};
use crate::model::{Author, ChangeKind, Editor, Event, Node, NodeKind, Version};
use crate::names::MAX_DEPTH;

/// Name of the Postgres channel that carries change notifications between instances.
pub const NOTIFY_CHANNEL: &str = "otterflo_changes";

/// `NOTIFY` payloads are limited to 8000 bytes. Bigger events are announced by number only
/// and read back from the journal.
const MAX_NOTIFY_PAYLOAD: usize = 7900;

/// Longest any one statement may run, so a runaway query can't hold a connection for good.
/// Changes set shorter limits of their own (`ops.rs`); migrations lift it.
pub const STATEMENT_TIMEOUT: Duration = Duration::from_secs(60);

/// Key of the advisory lock held while creating the schema ("schema" in ASCII).
const SCHEMA_LOCK: i64 = 0x7363_6865_6d61;

pub fn connect_options(url: &str) -> anyhow::Result<PgConnectOptions> {
    Ok(storage_settings(PgConnectOptions::from_str(url)?))
}

/// The service's own settings on a connection: its name, its schema and the statement limit.
fn storage_settings(options: PgConnectOptions) -> PgConnectOptions {
    options
        .application_name("otterflo-storage")
        // Puts sqlx's migration bookkeeping in `storage` too, out of the API's schema.
        .options([
            ("search_path", "storage".to_string()),
            (
                "statement_timeout",
                format!("{}ms", STATEMENT_TIMEOUT.as_millis()),
            ),
        ])
}

/// How the service reaches `DATABASE_URL`: with its password, as it is, or with IAM database
/// auth (`iam.rs`), with a token signed for each new connection in place of one.
pub struct Database {
    options: PgConnectOptions,
    tokens: Option<Arc<crate::iam::Tokens>>,
}

impl Database {
    /// From the URL and, when it is on, IAM auth. Errors with IAM on never repeat the URL.
    pub fn from_url(url: &str, iam: Option<&crate::iam::IamAuth>) -> anyhow::Result<Database> {
        match iam {
            None => Ok(Database {
                options: connect_options(url)?,
                tokens: None,
            }),
            Some(iam) => {
                let (options, target) = crate::iam::connect_options(url)?;
                Ok(Database {
                    options: storage_settings(options),
                    tokens: Some(Arc::new(crate::iam::Tokens::new(target, iam)?)),
                })
            }
        }
    }

    /// From `DATABASE_URL`'s value and the environment's IAM settings.
    pub fn from_env_url(url: &str) -> anyhow::Result<Database> {
        Database::from_url(url, crate::iam::from_env()?.as_ref())
    }

    /// A pool. With IAM auth it opens with a fresh token, and gets a new one every 10 minutes for
    /// the connections it opens next (`iam::keep_signing`).
    pub async fn connect(&self, max_connections: u32) -> anyhow::Result<PgPool> {
        let Some(tokens) = &self.tokens else {
            return Ok(connect(self.options.clone(), max_connections).await?);
        };
        let token = tokens.sign().await?;
        let pool = connect(self.options.clone().password(&token), max_connections).await?;
        crate::iam::keep_signing(pool.clone(), self.options.clone(), tokens.clone());
        Ok(pool)
    }
}

pub async fn connect(options: PgConnectOptions, max_connections: u32) -> sqlx::Result<PgPool> {
    PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await
}

/// Creates the schema and applies the migrations in `migrations/` (embedded at build time).
///
/// Migrations only add (tables, columns, indexes; nothing is dropped or renamed), so a binary
/// older than the database runs against it: migrations it doesn't know are skipped. Rolling
/// back is deploying the previous binary.
pub async fn migrate(pool: &PgPool) -> anyhow::Result<()> {
    // A connection of its own, without the statement timeout: a migration may take a while.
    let mut conn = PgConnection::connect_with(&pool.connect_options()).await?;
    sqlx::query("SET statement_timeout = 0")
        .execute(&mut conn)
        .await?;
    // Instances that start together would race on CREATE SCHEMA; sqlx locks only its own part.
    let mut tx = conn.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(SCHEMA_LOCK)
        .execute(&mut *tx)
        .await?;
    sqlx::query("CREATE SCHEMA IF NOT EXISTS storage")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut migrator = sqlx::migrate!("./migrations");
    migrator.set_ignore_missing(true);
    migrator.run(&mut conn).await?;
    conn.close().await?;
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

/// The node columns, each prefixed with a table alias (`n.id, n.workspace_id, …`).
pub fn node_columns(alias: &str) -> String {
    NODE_COLUMNS
        .split(", ")
        .map(|c| format!("{alias}.{}", c.trim()))
        .collect::<Vec<_>>()
        .join(", ")
}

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
    /// Who edited it together in a live page (`contracts/live.md`); empty otherwise.
    pub editors: Json<Vec<Editor>>,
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
            editors: self.editors.0.clone(),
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
/// serializes writes per workspace and keeps the sequence gap-free.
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
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL"
    )))
    .bind(id)
    .bind(workspace_id)
    .fetch_optional(conn)
    .await
}

/// A node, deleted or not.
pub async fn any_node(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<NodeRow>> {
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes WHERE id = $1"
    )))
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
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes WHERE parent_id = $1 AND name_key = $2 AND deleted_at IS NULL"
    )))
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
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND parent_id IS NULL AND name_key = $2 AND deleted_at IS NULL \
             AND NOT storage.is_private_root(id)"
    )))
    .bind(workspace_id)
    .bind(name_key)
    .fetch_optional(conn)
    .await
}

/// The live share roots with a name, private ones included (every person's own root is named
/// "My files"): for finding the one a token reaches by path.
pub async fn roots_by_key(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    name_key: &str,
) -> sqlx::Result<Vec<NodeRow>> {
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND parent_id IS NULL AND name_key = $2 AND deleted_at IS NULL \
         ORDER BY id"
    )))
    .bind(workspace_id)
    .bind(name_key)
    .fetch_all(conn)
    .await
}

/// The workspace's live team folders: its share roots but private ones.
pub async fn live_roots(conn: &mut PgConnection, workspace_id: Uuid) -> sqlx::Result<Vec<NodeRow>> {
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND parent_id IS NULL AND deleted_at IS NULL \
             AND NOT storage.is_private_root(id) ORDER BY name_key, id"
    )))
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
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND deleted_at IS NULL AND (($2 AND NOT storage.is_private_root(root_id)) OR root_id = ANY($3))"
    )))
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
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {NODE_COLUMNS} FROM storage.nodes \
         WHERE workspace_id = $1 AND change_seq > $2 AND (($3 AND NOT storage.is_private_root(root_id)) OR root_id = ANY($4))"
    )))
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
    // Nodes are at most MAX_DEPTH levels below their share root, and a walk that comes back to a
    // node stops: a damaged tree gives a wrong path, never an endless query.
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "WITH RECURSIVE up (start, id, parent_id, name, depth) AS ( \
             SELECT id, id, parent_id, name, 0 FROM storage.nodes WHERE id = ANY($1) \
             UNION ALL \
             SELECT up.start, n.id, n.parent_id, n.name, up.depth + 1 \
             FROM storage.nodes n JOIN up ON n.id = up.parent_id WHERE up.depth < $2 \
         ) CYCLE id SET looped USING trail \
         SELECT start, '/' || string_agg(name, '/' ORDER BY depth DESC) FROM up WHERE NOT looped GROUP BY start",
    )
    .bind(ids)
    .bind(MAX_DEPTH)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().collect())
}

/// The chain from `id` up to its share root, as `(id, parent_id)`: `id` first, the root last.
/// At most `limit` nodes; the walk also stops at a node it has already seen (a damaged tree).
/// The chain reaches the share root only if its last node has no parent.
pub async fn ancestry(
    conn: &mut PgConnection,
    id: Uuid,
    limit: i32,
) -> sqlx::Result<Vec<(Uuid, Option<Uuid>)>> {
    sqlx::query_as(
        "WITH RECURSIVE up (id, parent_id, depth) AS ( \
             SELECT id, parent_id, 1 FROM storage.nodes WHERE id = $1 \
             UNION ALL \
             SELECT n.id, n.parent_id, up.depth + 1 FROM storage.nodes n JOIN up ON n.id = up.parent_id \
             WHERE up.depth < $2 \
         ) CYCLE id SET looped USING trail \
         SELECT id, parent_id FROM up WHERE NOT looped ORDER BY depth",
    )
    .bind(id)
    .bind(limit)
    .fetch_all(conn)
    .await
}

/// The nearest live node at `id` or above it: `id`'s own row when it is live, else the first
/// folder up its parent chain that is. `None` when even the share root is deleted.
pub async fn live_above(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<NodeRow>> {
    let columns = node_columns("n");
    sqlx::query_as(AssertSqlSafe(format!(
        "WITH RECURSIVE up (id, parent_id, live, depth) AS ( \
             SELECT id, parent_id, deleted_at IS NULL, 1 FROM storage.nodes WHERE id = $1 \
             UNION ALL \
             SELECT n.id, n.parent_id, n.deleted_at IS NULL, up.depth + 1 \
             FROM storage.nodes n JOIN up ON n.id = up.parent_id WHERE NOT up.live AND up.depth <= $2 \
         ) \
         SELECT {columns} FROM up JOIN storage.nodes n ON n.id = up.id WHERE up.live"
    )))
    .bind(id)
    .bind(MAX_DEPTH)
    .fetch_optional(conn)
    .await
}

/// Which of `keys` live nodes in a folder have ([`crate::names::name_key`]).
pub async fn taken_keys(
    conn: &mut PgConnection,
    parent_id: Uuid,
    keys: &[String],
) -> sqlx::Result<Vec<String>> {
    sqlx::query_scalar(
        "SELECT name_key FROM storage.nodes \
         WHERE parent_id = $1 AND name_key = ANY($2) AND deleted_at IS NULL",
    )
    .bind(parent_id)
    .bind(keys)
    .fetch_all(conn)
    .await
}

/// Whether some live node is more than `levels` levels below `id`.
pub async fn subtree_deeper_than(
    conn: &mut PgConnection,
    id: Uuid,
    levels: i32,
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "WITH RECURSIVE down (id, depth) AS ( \
             SELECT id, 0 FROM storage.nodes WHERE id = $1 \
             UNION ALL \
             SELECT n.id, down.depth + 1 FROM storage.nodes n JOIN down ON n.parent_id = down.id \
             WHERE n.deleted_at IS NULL AND down.depth <= $2 \
         ) CYCLE id SET looped USING trail \
         SELECT EXISTS (SELECT 1 FROM down WHERE depth > $2)",
    )
    .bind(id)
    .bind(levels)
    .fetch_one(conn)
    .await
}

/// What [`listing`] lists.
#[derive(Debug, Clone, Copy)]
pub struct ListingQuery<'a> {
    /// The folder whose contents are listed (without the folder itself), with its path. `None`
    /// lists from the top of the workspace, where the share roots are one level down.
    pub under: Option<(Uuid, &'a str)>,
    /// How many levels down; `None` for all of them.
    pub depth: Option<i32>,
    /// Only nodes whose name key contains this (see `names::name_key`).
    pub name_part: Option<&'a str>,
    /// At most this many nodes.
    pub limit: Option<i64>,
}

/// A live node with its path.
#[derive(Debug, FromRow)]
pub struct ListedRow {
    #[sqlx(flatten)]
    pub node: NodeRow,
    pub path: String,
}

/// Live nodes in the visible roots, shallowest first: what is in a folder, or from the top of
/// the workspace. Paths are built on the way down.
pub async fn listing(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    roots: &RootFilter,
    query: ListingQuery<'_>,
) -> sqlx::Result<Vec<ListedRow>> {
    let columns = node_columns("n");
    // Where the walk starts: the folder (level 0, not listed), or the visible share roots
    // (level 1). $1 to $3 differ between the two; $4 to $6 are the same.
    let start = match query.under {
        Some(_) => {
            "SELECT id, 0, $2::text FROM storage.nodes \
             WHERE id = $1 AND workspace_id = $3 AND deleted_at IS NULL"
        }
        None => {
            "SELECT id, 1, '/' || name FROM storage.nodes \
             WHERE workspace_id = $1 AND parent_id IS NULL AND deleted_at IS NULL \
                 AND (($2 AND NOT storage.is_private_root(id)) OR id = ANY($3))"
        }
    };
    let sql = format!(
        "WITH RECURSIVE sub (id, depth, path) AS ( \
             {start} \
             UNION ALL \
             SELECT n.id, sub.depth + 1, sub.path || '/' || n.name \
             FROM storage.nodes n JOIN sub ON n.parent_id = sub.id \
             WHERE n.deleted_at IS NULL AND sub.depth < $4 \
         ) CYCLE id SET looped USING trail \
         SELECT {columns}, sub.path FROM sub JOIN storage.nodes n ON n.id = sub.id \
         WHERE NOT sub.looped AND sub.depth >= 1 AND ($5::text IS NULL OR strpos(n.name_key, $5) > 0) \
         ORDER BY sub.depth, n.name_key, n.id LIMIT $6"
    );
    let rows = sqlx::query_as(AssertSqlSafe(sql));
    let rows = match query.under {
        Some((id, path)) => rows.bind(id).bind(path).bind(workspace_id),
        None => rows
            .bind(workspace_id)
            .bind(roots.is_all())
            .bind(roots.ids()),
    };
    rows.bind(query.depth.unwrap_or(MAX_DEPTH + 1))
        .bind(query.name_part)
        .bind(query.limit)
        .fetch_all(conn)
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
    let row = sqlx::query_as(AssertSqlSafe(format!(
        "INSERT INTO storage.nodes (id, workspace_id, root_id, parent_id, kind, name, name_key, version, size, \
             media_type, content_hash, created_at, updated_at, updated_by, change_seq) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $14) \
         RETURNING {NODE_COLUMNS}"
    )))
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
    let row = sqlx::query_as(AssertSqlSafe(format!(
        "UPDATE storage.nodes SET parent_id = $2, name = $3, name_key = $4, updated_at = $5, updated_by = $6, \
             change_seq = $7 \
         WHERE id = $1 RETURNING {NODE_COLUMNS}"
    )))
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

/// Puts a node and every node under it, deleted ones included, in another share root, as part
/// of change `seq`.
pub async fn set_subtree_root(
    conn: &mut PgConnection,
    id: Uuid,
    root_id: Uuid,
    seq: i64,
) -> sqlx::Result<u64> {
    // Deleted nodes in it move too: who may see a deleted file's history follows the folder it
    // was in. UNION, not UNION ALL: a node seen twice (a damaged tree) ends the walk.
    let done = sqlx::query(
        "WITH RECURSIVE sub AS ( \
             SELECT id FROM storage.nodes WHERE id = $1 \
             UNION \
             SELECT n.id FROM storage.nodes n JOIN sub ON n.parent_id = sub.id \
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
    let row = sqlx::query_as(AssertSqlSafe(format!(
        "UPDATE storage.nodes SET version = $2, size = $3, content_hash = $4, media_type = $5, updated_at = $6, \
             updated_by = $7, change_seq = $8 \
         WHERE id = $1 RETURNING {NODE_COLUMNS}"
    )))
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
    // UNION, not UNION ALL: a node seen twice (a damaged tree) ends the walk.
    let done = sqlx::query(
        "WITH RECURSIVE sub AS ( \
             SELECT id FROM storage.nodes WHERE id = $1 AND deleted_at IS NULL \
             UNION \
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

/// The share root a deleted node was in when it was deleted. Not always the one it is in now: a
/// folder that moves to another root takes what was deleted in it along ([`set_subtree_root`]).
pub async fn deleted_in(conn: &mut PgConnection, node: &NodeRow) -> sqlx::Result<Option<Uuid>> {
    // The change the node carries is its delete, unless such a move came after.
    let last: Option<(String, Uuid)> = sqlx::query_as(
        "SELECT kind, root_id FROM storage.changes WHERE workspace_id = $1 AND seq = $2",
    )
    .bind(node.workspace_id)
    .bind(node.change_seq)
    .fetch_optional(&mut *conn)
    .await?;
    match last {
        Some((kind, root)) if kind == ChangeKind::Delete.as_str() => Ok(Some(root)),
        // Then its delete is the one of the same moment, further back. A page at a time: asked for
        // one line of a long journal, the planner reads the whole table.
        _ => {
            sqlx::query_scalar(
                "SELECT found.root_id FROM generate_series($2 - 1, 1, -1000) AS page (last) \
                 CROSS JOIN LATERAL ( \
                     SELECT root_id FROM storage.changes \
                     WHERE workspace_id = $1 AND seq > page.last - 1000 AND seq <= page.last \
                         AND kind = 'delete' AND at = $3 LIMIT 1 \
                 ) AS found LIMIT 1",
            )
            .bind(node.workspace_id)
            .bind(node.change_seq)
            .bind(node.deleted_at)
            .fetch_optional(conn)
            .await
        }
    }
}

/// A deleted node ($1) and what was deleted with it: everything in it that carries the same
/// change ($3) and moment ($2). Both, since a move into another root renumbers all that was
/// deleted in the folder ([`set_subtree_root`]), whenever that was. UNION, not UNION ALL: a node
/// seen twice (a damaged tree) ends the walk.
///
/// `OFFSET 0` has it read one folder at a time (`nodes_by_parent`). Left to itself, the planner
/// takes a change for one row and compares all that carry it with every folder: seconds for a big
/// delete, while the workspace's other changes wait.
const DELETED_TOGETHER: &str = "WITH RECURSIVE gone (id, kind, version) AS ( \
         SELECT id, kind, version FROM storage.nodes WHERE id = $1 \
         UNION \
         SELECT n.id, n.kind, n.version FROM gone CROSS JOIN LATERAL ( \
             SELECT id, kind, version, deleted_at, change_seq FROM storage.nodes \
             WHERE parent_id = gone.id OFFSET 0 \
         ) n \
         WHERE gone.kind = 'folder' AND n.deleted_at = $2 AND n.change_seq = $3 \
     )";

/// How many files went with a deleted node, itself included. Counts no further than `limit`.
pub async fn files_deleted_with(
    conn: &mut PgConnection,
    node: &NodeRow,
    limit: i64,
) -> sqlx::Result<i64> {
    sqlx::query_scalar(AssertSqlSafe(format!(
        "{DELETED_TOGETHER} \
         SELECT count(*) FROM (SELECT 1 FROM gone WHERE kind = 'file' LIMIT $4) AS files"
    )))
    .bind(node.id)
    .bind(node.deleted_at)
    .bind(node.change_seq)
    .bind(limit)
    .fetch_one(conn)
    .await
}

/// Brings back a deleted node, as `name`, and what was deleted with it.
///
/// Deleting wrote its own author and time over a file's. A file gets back those of its last
/// version: bringing it back isn't writing it, and readers go by them (the skill index asks
/// whether an agent wrote a file, the memory index who vouches for its lines). Only a folder says
/// who brought it back.
pub async fn undelete_subtree(
    conn: &mut PgConnection,
    node: &NodeRow,
    name: &str,
    name_key: &str,
    stamp: Stamp<'_>,
) -> ApiResult<NodeRow> {
    let columns = node_columns("back");
    let row = sqlx::query_as(AssertSqlSafe(format!(
        "{DELETED_TOGETHER}, back AS ( \
             UPDATE storage.nodes n SET deleted_at = NULL, change_seq = $4, \
                 updated_at = COALESCE(v.created_at, $5), updated_by = COALESCE(v.created_by, $6), \
                 name = CASE n.id WHEN $1 THEN $7 ELSE n.name END, \
                 name_key = CASE n.id WHEN $1 THEN $8 ELSE n.name_key END \
             FROM gone LEFT JOIN storage.versions v ON v.node_id = gone.id AND v.version = gone.version \
             WHERE n.id = gone.id \
             RETURNING n.* \
         ) \
         SELECT {columns} FROM back WHERE back.id = $1"
    )))
    .bind(node.id)
    .bind(node.deleted_at)
    .bind(node.change_seq)
    .bind(stamp.seq)
    .bind(stamp.at)
    .bind(Json(stamp.by))
    .bind(name)
    .bind(name_key)
    .fetch_one(conn)
    .await?;
    Ok(row)
}

/// What a workspace keeps, for its storage limit (`quota.rs`): every chunk it has, once each,
/// and its versions' inline content.
pub async fn stored_bytes(conn: &mut PgConnection, workspace_id: Uuid) -> sqlx::Result<u64> {
    let bytes: i64 = sqlx::query_scalar(
        "SELECT (SELECT COALESCE(SUM(size), 0)::bigint FROM storage.chunks WHERE workspace_id = $1) \
              + (SELECT COALESCE(SUM(size), 0)::bigint FROM storage.versions \
                 WHERE workspace_id = $1 AND inline_data IS NOT NULL)",
    )
    .bind(workspace_id)
    .fetch_one(conn)
    .await?;
    Ok(bytes.max(0) as u64)
}

/// What a workspace stores: the bytes and number of the latest versions of live files, and the
/// bytes of uploaded chunks that no version uses yet.
pub async fn usage(conn: &mut PgConnection, workspace_id: Uuid) -> sqlx::Result<(i64, i64, i64)> {
    sqlx::query_as(
        "SELECT f.bytes, f.files, u.bytes FROM \
             (SELECT COALESCE(SUM(size), 0)::bigint AS bytes, COUNT(*) AS files FROM storage.nodes \
              WHERE workspace_id = $1 AND kind = 'file' AND deleted_at IS NULL) f, \
             (SELECT COALESCE(SUM(c.size), 0)::bigint AS bytes FROM storage.chunks c \
              WHERE c.workspace_id = $1 AND NOT c.committed AND NOT EXISTS ( \
                  SELECT 1 FROM storage.version_chunks vc \
                  WHERE vc.workspace_id = c.workspace_id AND vc.hash = c.hash)) u",
    )
    .bind(workspace_id)
    .fetch_one(conn)
    .await
}

// ---------------------------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------------------------

const VERSION_COLUMNS: &str = "id, node_id, version, size, content_hash, media_type, inline_data, chunker, \
     restored_from, created_at, created_by, editors";

pub struct NewVersion<'a> {
    pub workspace_id: Uuid,
    pub node_id: Uuid,
    pub version: i32,
    pub content: &'a Content,
    pub media_type: Option<&'a str>,
    pub restored_from: Option<i32>,
    /// Who edited it together in a live page; empty otherwise.
    pub editors: &'a [Editor],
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
    let row: VersionRow = sqlx::query_as(AssertSqlSafe(format!(
        "INSERT INTO storage.versions (node_id, workspace_id, version, size, content_hash, media_type, \
             inline_data, chunker, restored_from, created_at, created_by, editors) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING {VERSION_COLUMNS}"
    )))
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
    .bind(Json(new.editors))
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
        .execute(&mut *conn)
        .await?;
        // In use now: no longer uploads in flight, and never swept.
        let mut seen = std::collections::HashSet::new();
        let hashes: Vec<Vec<u8>> = chunks
            .iter()
            .filter(|c| seen.insert(c.hash))
            .map(|c| c.hash.as_bytes().to_vec())
            .collect();
        sqlx::query(
            "UPDATE storage.chunks SET committed = true \
             WHERE workspace_id = $1 AND hash = ANY($2) AND NOT committed",
        )
        .bind(new.workspace_id)
        .bind(hashes)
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
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {VERSION_COLUMNS} FROM storage.versions WHERE node_id = $1 AND version = $2"
    )))
    .bind(node_id)
    .bind(version)
    .fetch_optional(conn)
    .await
}

/// A file's versions, newest first, without their bytes.
pub async fn versions(conn: &mut PgConnection, node_id: Uuid) -> sqlx::Result<Vec<VersionRow>> {
    sqlx::query_as(
        "SELECT id, node_id, version, size, content_hash, media_type, NULL::bytea AS inline_data, chunker, \
             restored_from, created_at, created_by, editors \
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

/// The size of each of `hashes` that the workspace has and a token may know about: chunks of
/// files in the roots it can read (`readable`), and chunks its person (`user_id`) uploaded less
/// than `claim_age` ago. A token that reads every root (`"*"`) knows about the chunks of files in
/// every root but private ones: never that a private root holds a chunk.
pub async fn visible_chunks(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hashes: &[Hash],
    readable: &RootFilter,
    user_id: &str,
    claim_age: Duration,
) -> sqlx::Result<HashMap<Hash, u64>> {
    let rows: Vec<(Vec<u8>, i32)> = sqlx::query_as(
        "SELECT c.hash, c.size FROM storage.chunks c \
         WHERE c.workspace_id = $1 AND c.hash = ANY($2) AND ( \
             EXISTS ( \
                 SELECT 1 FROM storage.chunk_claims cl \
                 WHERE cl.workspace_id = c.workspace_id AND cl.hash = c.hash AND cl.user_id = $5 \
                     AND cl.claimed_at > now() - make_interval(secs => $6)) \
             OR EXISTS ( \
                 SELECT 1 FROM storage.version_chunks vc \
                 JOIN storage.versions v ON v.id = vc.version_id \
                 JOIN storage.nodes n ON n.id = v.node_id \
                 WHERE vc.workspace_id = c.workspace_id AND vc.hash = c.hash \
                     AND (($3 AND NOT storage.is_private_root(n.root_id)) OR n.root_id = ANY($4))))",
    )
    .bind(workspace_id)
    .bind(
        hashes
            .iter()
            .map(|h| h.as_bytes().to_vec())
            .collect::<Vec<_>>(),
    )
    .bind(readable.is_all())
    .bind(readable.ids())
    .bind(user_id)
    .bind(claim_age.as_secs_f64())
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(hash, size)| Some((Hash::from_slice(&hash)?, size as u64)))
        .collect())
}

/// Records that `user_id` uploaded the chunk; see [`visible_chunks`].
pub async fn claim_chunk(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
    user_id: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO storage.chunk_claims (workspace_id, hash, user_id) VALUES ($1, $2, $3) \
         ON CONFLICT (workspace_id, hash, user_id) DO UPDATE SET claimed_at = now()",
    )
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .bind(user_id)
    .execute(conn)
    .await?;
    Ok(())
}

/// Restarts the clock of a chunk no version uses yet ([`doom_unused_chunks`]): uploading the
/// same bytes again counts as a new upload. The chunk's size, if the workspace has it; `None`
/// if it doesn't, or the sweeper deleted it while this waited for its row.
pub async fn touch_chunk(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
) -> sqlx::Result<Option<u64>> {
    let size: Option<i32> = sqlx::query_scalar(
        "WITH touched AS ( \
             UPDATE storage.chunks SET created_at = now() \
             WHERE workspace_id = $1 AND hash = $2 AND NOT committed RETURNING size) \
         SELECT size FROM touched \
         UNION ALL \
         SELECT size FROM storage.chunks WHERE workspace_id = $1 AND hash = $2 AND committed",
    )
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .fetch_optional(conn)
    .await?;
    Ok(size.map(|s| s as u64))
}

/// The chunk's size if the workspace has it, and whether it is being deleted (its row is gone
/// and its object may still be in the bucket).
pub async fn chunk_status(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
) -> sqlx::Result<(Option<u64>, bool)> {
    let (size, deleting): (Option<i32>, bool) = sqlx::query_as(
        "SELECT (SELECT size FROM storage.chunks WHERE workspace_id = $1 AND hash = $2), \
             EXISTS (SELECT 1 FROM storage.chunk_tombstones WHERE workspace_id = $1 AND hash = $2)",
    )
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .fetch_one(conn)
    .await?;
    Ok((size.map(|s| s as u64), deleting))
}

/// Sets `committed` on chunks older than `older_than` that a version uses but that don't say
/// so (versions saved by a binary from before the flag).
pub async fn mark_used_chunks(conn: &mut PgConnection, older_than: Duration) -> sqlx::Result<u64> {
    let done = sqlx::query(
        "UPDATE storage.chunks c SET committed = true \
         WHERE NOT c.committed AND c.created_at < now() - make_interval(secs => $1) \
             AND EXISTS (SELECT 1 FROM storage.version_chunks vc \
                         WHERE vc.workspace_id = c.workspace_id AND vc.hash = c.hash)",
    )
    .bind(older_than.as_secs_f64())
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// Deletes the rows of up to `limit` chunks that no version uses and that were uploaded more
/// than `older_than` ago, leaving a tombstone for each until its object is removed. Returns how
/// many. A version committed meanwhile makes the statement fail on its foreign key instead.
pub async fn doom_unused_chunks(
    conn: &mut PgConnection,
    older_than: Duration,
    limit: i64,
) -> sqlx::Result<u64> {
    let done = sqlx::query(
        "WITH doomed AS ( \
             DELETE FROM storage.chunks WHERE (workspace_id, hash) IN ( \
                 SELECT c.workspace_id, c.hash FROM storage.chunks c \
                 WHERE NOT c.committed AND c.created_at < now() - make_interval(secs => $1) \
                     AND NOT EXISTS (SELECT 1 FROM storage.version_chunks vc \
                                     WHERE vc.workspace_id = c.workspace_id AND vc.hash = c.hash) \
                 ORDER BY c.created_at LIMIT $2 FOR UPDATE SKIP LOCKED) \
             RETURNING workspace_id, hash) \
         INSERT INTO storage.chunk_tombstones (workspace_id, hash) \
         SELECT workspace_id, hash FROM doomed ON CONFLICT DO NOTHING",
    )
    .bind(older_than.as_secs_f64())
    .bind(limit)
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// Up to `limit` deleted chunks whose objects may still be in the bucket, oldest first.
pub async fn tombstones(conn: &mut PgConnection, limit: i64) -> sqlx::Result<Vec<(Uuid, Hash)>> {
    let rows: Vec<(Uuid, Vec<u8>)> = sqlx::query_as(
        "SELECT workspace_id, hash FROM storage.chunk_tombstones ORDER BY created_at LIMIT $1",
    )
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(workspace_id, hash)| Some((workspace_id, Hash::from_slice(&hash)?)))
        .collect())
}

/// Forgets deleted chunks once their objects are gone.
pub async fn remove_tombstones(
    conn: &mut PgConnection,
    chunks: &[(Uuid, Hash)],
) -> sqlx::Result<()> {
    sqlx::query(
        "DELETE FROM storage.chunk_tombstones t \
         USING unnest($1::uuid[], $2::bytea[]) AS d (workspace_id, hash) \
         WHERE t.workspace_id = d.workspace_id AND t.hash = d.hash",
    )
    .bind(chunks.iter().map(|(ws, _)| *ws).collect::<Vec<_>>())
    .bind(
        chunks
            .iter()
            .map(|(_, hash)| hash.as_bytes().to_vec())
            .collect::<Vec<_>>(),
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// Forgets who uploaded what more than `older_than` ago (see [`claim_chunk`]).
pub async fn forget_claims(conn: &mut PgConnection, older_than: Duration) -> sqlx::Result<u64> {
    let done = sqlx::query(
        "DELETE FROM storage.chunk_claims WHERE claimed_at < now() - make_interval(secs => $1)",
    )
    .bind(older_than.as_secs_f64())
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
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

/// Recorded chunks after `after`, in (workspace, hash) order, at most `limit`: of `workspaces`,
/// or of every workspace when it is empty. `migrate`, `rekey` and `key drop` page through them.
pub async fn chunk_page(
    conn: &mut PgConnection,
    workspaces: &[Uuid],
    after: Option<&(Uuid, Hash)>,
    limit: i64,
) -> sqlx::Result<Vec<(Uuid, Hash, u64)>> {
    let (after_workspace, after_hash) = match after {
        Some((workspace, hash)) => (Some(*workspace), Some(hash.as_bytes().to_vec())),
        None => (None, None),
    };
    let rows: Vec<(Uuid, Vec<u8>, i32)> = sqlx::query_as(
        "SELECT workspace_id, hash, size FROM storage.chunks \
         WHERE (cardinality($1::uuid[]) = 0 OR workspace_id = ANY($1)) \
           AND ($2::uuid IS NULL OR (workspace_id, hash) > ($2::uuid, $3::bytea)) \
         ORDER BY workspace_id, hash LIMIT $4",
    )
    .bind(workspaces)
    .bind(after_workspace)
    .bind(after_hash)
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(workspace, hash, size)| {
            Hash::from_slice(&hash).map(|hash| (workspace, hash, size as u64))
        })
        .collect())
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

/// Live files in one of `roots` with a version that uses the chunk, at most `limit`: for a token
/// that may read some of them through items shared with it (`items.rs`).
pub async fn chunk_files_in(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
    roots: &[Uuid],
    limit: i64,
) -> sqlx::Result<Vec<NodeRow>> {
    let columns = node_columns("n");
    sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {columns} FROM storage.nodes n WHERE n.workspace_id = $1 AND n.deleted_at IS NULL              AND n.root_id = ANY($3) AND EXISTS (                  SELECT 1 FROM storage.version_chunks vc JOIN storage.versions v ON v.id = vc.version_id                  WHERE v.node_id = n.id AND vc.workspace_id = $1 AND vc.hash = $2)          ORDER BY n.id LIMIT $4"
    )))
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .bind(roots)
    .bind(limit)
    .fetch_all(conn)
    .await
}

/// Whether some version of a file in one of `roots` uses the chunk.
pub async fn chunk_in_roots(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    hash: &Hash,
    roots: &RootFilter,
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS ( \
             SELECT 1 FROM storage.version_chunks vc \
             JOIN storage.versions v ON v.id = vc.version_id \
             JOIN storage.nodes n ON n.id = v.node_id \
             WHERE vc.workspace_id = $1 AND vc.hash = $2 \
                 AND (($3 AND NOT storage.is_private_root(n.root_id)) OR n.root_id = ANY($4)))",
    )
    .bind(workspace_id)
    .bind(hash.as_bytes().as_slice())
    .bind(roots.is_all())
    .bind(roots.ids())
    .fetch_one(conn)
    .await
}

// ---------------------------------------------------------------------------------------------
// Change journal
// ---------------------------------------------------------------------------------------------

/// Appends the event to the journal and queues it for Redis (when `relay`). Must run in the
/// transaction that made the change; [`notify`] announces it once that has committed.
pub async fn record_change(
    conn: &mut PgConnection,
    event: &Event,
    relay: bool,
) -> sqlx::Result<()> {
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO storage.changes (workspace_id, seq, node_id, root_id, from_root_id, parent_id, kind, node_kind, \
             name, path, version, size, media_type, author, run_id, at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id",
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
    .bind(event.by.run_id)
    .bind(event.at)
    .fetch_one(&mut *conn)
    .await?;
    if relay {
        sqlx::query("INSERT INTO storage.redis_outbox (change_id) VALUES ($1)")
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Tells every instance about a committed change (`NOTIFY otterflo_changes`, with
/// [`notify_payload`]). Sent once the change has committed, outside its transaction: a NOTIFY
/// inside one takes, at commit, a lock every committing transaction in the database shares.
pub async fn notify(conn: &mut PgConnection, payload: &str) -> sqlx::Result<()> {
    sqlx::query("SELECT pg_notify($1, $2)")
        .bind(NOTIFY_CHANNEL)
        .bind(payload)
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
    /// The run whose token made the change; null before runs were recorded.
    run_id: Option<Uuid>,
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
            // The column is the journal's record of the run, whatever the author's JSON says.
            by: Author {
                run_id: self.run_id,
                ..self.author.0
            },
            at: self.at,
        }
    }
}

const CHANGE_COLUMNS: &str = "seq, workspace_id, node_id, root_id, from_root_id, parent_id, kind, node_kind, name, path, version, size, \
     media_type, author, run_id, at";

/// Events after `seq`, oldest first.
pub async fn changes_after(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    seq: i64,
    limit: i64,
) -> sqlx::Result<Vec<Event>> {
    let rows: Vec<ChangeRow> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT {CHANGE_COLUMNS} FROM storage.changes WHERE workspace_id = $1 AND seq > $2 ORDER BY seq LIMIT $3"
    )))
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
    let rows: Vec<Row> = sqlx::query_as(AssertSqlSafe(format!(
        "SELECT c.id, {} FROM storage.redis_outbox o JOIN storage.changes c ON c.id = o.change_id \
         ORDER BY o.change_id LIMIT $1",
        CHANGE_COLUMNS
            .split(", ")
            .map(|c| format!("c.{c}"))
            .collect::<Vec<_>>()
            .join(", ")
    )))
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
