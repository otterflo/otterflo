//! Local state: one SQLite file per drive (`state.sqlite3` in the drive's state folder, in the
//! App Group container on macOS). It holds the items the engine knows, the versions this device
//! holds, the tree cursor, the chunk cache's index, conflicts, and Claude Code's pending edits.
//!
//! The app and the File Provider extension may open the same file (WAL mode, a busy timeout),
//! which is how the app records Claude Code's edits and reads conflicts.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::error::{Result, SyncError};
use crate::marks::{DESIGN_FILE, Holds, PROJECT_FILE};
use crate::model::{Author, ItemKind, Node, NodeKind, SyncConflict};
use crate::token::now_ms;

/// 1: the first. 2: Claude Code's labels move to `agent-edits.json` (`labels.rs`); the state
/// keeps only the labels already used.
const SCHEMA_VERSION: i64 = 2;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
-- What the engine knows of the tree. parent_id is NULL for team folders.
CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    root_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    size INTEGER,
    version INTEGER,
    media_type TEXT,
    content_hash TEXT,
    created_at TEXT,
    updated_at TEXT,
    updated_by TEXT,
    meta_rev INTEGER NOT NULL DEFAULT 1,
    child_rev INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS items_by_parent ON items (parent_id, name);
-- The version of each item this device holds: what File Provider fetched, or what the mirror
-- has on disk (local_path, its size and modification time).
CREATE TABLE IF NOT EXISTS versions (
    item_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    version INTEGER,
    content_hash TEXT,
    size INTEGER,
    local_path TEXT,
    local_mtime_ns INTEGER,
    recorded_ms INTEGER NOT NULL
);
-- The chunk cache's index; the chunks are files next to this database.
CREATE TABLE IF NOT EXISTS chunks (
    hash TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    last_used INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_by_use ON chunks (last_used);
CREATE TABLE IF NOT EXISTS conflicts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL,
    item_path TEXT NOT NULL,
    copy_id TEXT NOT NULL,
    copy_path TEXT NOT NULL,
    server_version INTEGER NOT NULL,
    at_ms INTEGER NOT NULL,
    dismissed INTEGER NOT NULL DEFAULT 0
);
-- Claude Code's labels (agent-edits.json) already used for a commit, so a label the app writes
-- again isn't used twice. Kept 10 minutes.
CREATE TABLE IF NOT EXISTS used_labels (
    path_key TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (path_key, at)
);
DROP TABLE IF EXISTS agent_edits;
";

/// An item as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StoredItem {
    pub id: String,
    pub parent_id: Option<String>,
    pub root_id: String,
    pub kind: ItemKind,
    pub name: String,
    pub size: Option<u64>,
    pub version: Option<u64>,
    pub media_type: Option<String>,
    pub content_hash: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    pub updated_by: Option<Author>,
    pub meta_rev: i64,
    pub child_rev: i64,
}

impl StoredItem {
    pub fn is_team_folder(&self) -> bool {
        self.parent_id.is_none()
    }

    fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        let kind: String = row.get("kind")?;
        let updated_by: Option<String> = row.get("updated_by")?;
        Ok(Self {
            id: row.get("id")?,
            parent_id: row.get("parent_id")?,
            root_id: row.get("root_id")?,
            kind: if kind == "folder" {
                ItemKind::Folder
            } else {
                ItemKind::File
            },
            name: row.get("name")?,
            size: row.get::<_, Option<i64>>("size")?.map(|v| v as u64),
            version: row.get::<_, Option<i64>>("version")?.map(|v| v as u64),
            media_type: row.get("media_type")?,
            content_hash: row.get("content_hash")?,
            created_at: row.get("created_at")?,
            updated_at: row.get("updated_at")?,
            updated_by: updated_by.and_then(|json| serde_json::from_str(&json).ok()),
            meta_rev: row.get("meta_rev")?,
            child_rev: row.get("child_rev")?,
        })
    }
}

/// The version of an item this device holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Held {
    pub item_id: String,
    pub kind: ItemKind,
    pub version: Option<u64>,
    pub content_hash: Option<String>,
    pub size: Option<u64>,
    /// The mirror's copy: its storage-style path (`/Marketing/plan.md`) and modification time.
    pub local_path: Option<String>,
    pub local_mtime_ns: Option<i64>,
}

pub(crate) struct State {
    conn: Mutex<Connection>,
}

fn kind_text(kind: ItemKind) -> &'static str {
    match kind {
        ItemKind::File => "file",
        ItemKind::Folder => "folder",
    }
}

fn node_kind(kind: NodeKind) -> ItemKind {
    kind.into()
}

const ITEM_COLUMNS: &str = "id, parent_id, root_id, kind, name, size, version, media_type, \
     content_hash, created_at, updated_at, updated_by, meta_rev, child_rev";

impl State {
    /// Opens (or creates) the state in `dir`.
    pub fn open(dir: &Path) -> Result<Self> {
        std::fs::create_dir_all(dir)?;
        let conn = open_connection(dir)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        // A panic while holding the lock leaves SQLite consistent (transactions roll back).
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    // ---- meta ----

    pub fn meta(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn()
            .query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.conn().execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2) \
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    /// The tree cursor every change after which the engine will still report.
    pub fn cursor(&self) -> Result<Option<String>> {
        self.meta("cursor")
    }

    pub fn set_cursor(&self, cursor: &str) -> Result<()> {
        self.set_meta("cursor", cursor)
    }

    /// Moves the cursor forward to `cursor`, never back.
    pub fn advance_cursor(&self, cursor: &str) -> Result<()> {
        let current = self.cursor()?;
        let newer = match (
            current.as_deref().map(str::parse::<i64>),
            cursor.parse::<i64>(),
        ) {
            (Some(Ok(current)), Ok(new)) => new > current,
            _ => true,
        };
        if newer {
            self.set_cursor(cursor)?;
        }
        Ok(())
    }

    // ---- items ----

    pub fn item(&self, id: &str) -> Result<Option<StoredItem>> {
        Ok(self
            .conn()
            .query_row(
                &format!("SELECT {ITEM_COLUMNS} FROM items WHERE id = ?1"),
                [id],
                StoredItem::from_row,
            )
            .optional()?)
    }

    pub fn item_count(&self) -> Result<u64> {
        Ok(self
            .conn()
            .query_row("SELECT COUNT(*) FROM items", [], |row| row.get::<_, i64>(0))?
            as u64)
    }

    /// Stores what the server says about these nodes. Returns the ids whose stored state
    /// changed.
    pub fn upsert(&self, nodes: &[Node]) -> Result<Vec<String>> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let changed = upsert_in(&tx, nodes)?;
        tx.commit()?;
        Ok(changed)
    }

    /// Stores a folder's listing: its children are exactly `nodes` (`None` for the team
    /// folders). Children no longer listed are removed with everything in them.
    pub fn replace_children(&self, parent_id: Option<&str>, nodes: &[Node]) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        upsert_in(&tx, nodes)?;
        let listed: HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
        let current: Vec<String> = {
            let mut stmt = tx.prepare("SELECT id FROM items WHERE parent_id IS ?1")?;
            stmt.query_map([parent_id], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        for id in current.iter().filter(|id| !listed.contains(id.as_str())) {
            remove_subtree_in(&tx, id)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Stores the whole tree: anything not in `nodes` is gone.
    pub fn replace_all(&self, nodes: &[Node]) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        upsert_in(&tx, nodes)?;
        let listed: HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
        let current: Vec<String> = {
            let mut stmt = tx.prepare("SELECT id FROM items")?;
            stmt.query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        for id in current.iter().filter(|id| !listed.contains(id.as_str())) {
            tx.execute("DELETE FROM items WHERE id = ?1", [id])?;
            forget_fetched_in(&tx, id)?;
            drop_conflicts_in(&tx, id)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Removes an item and everything in it.
    pub fn remove_subtree(&self, id: &str) -> Result<()> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        remove_subtree_in(&tx, id)?;
        tx.commit()?;
        Ok(())
    }

    /// Children of a folder (`None`: the team folders), by name, `limit` from `offset`.
    pub fn children(
        &self,
        parent_id: Option<&str>,
        offset: usize,
        limit: usize,
    ) -> Result<Vec<StoredItem>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {ITEM_COLUMNS} FROM items WHERE parent_id IS ?1 \
             ORDER BY name COLLATE NOCASE, id LIMIT ?2 OFFSET ?3"
        ))?;
        let rows = stmt
            .query_map(
                params![parent_id, limit as i64, offset as i64],
                StoredItem::from_row,
            )?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    /// What directly in a folder marks it (`design.json`, `project.md`, files in any case):
    /// [`crate::marks`].
    pub fn holds(&self, parent_id: &str) -> Result<Holds> {
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(
            "SELECT lower(name) FROM items WHERE parent_id = ?1 AND kind = 'file' \
             AND lower(name) IN (?2, ?3)",
        )?;
        let names = stmt
            .query_map(params![parent_id, DESIGN_FILE, PROJECT_FILE], |row| {
                row.get::<_, String>(0)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Holds {
            design: names.iter().any(|name| name == DESIGN_FILE),
            project: names.iter().any(|name| name == PROJECT_FILE),
        })
    }

    /// The files directly in a folder with one of `names` (lower case), in any case.
    pub fn children_named(&self, parent_id: &str, names: &[&str]) -> Result<Vec<StoredItem>> {
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {ITEM_COLUMNS} FROM items WHERE parent_id = ?1"
        ))?;
        let rows = stmt
            .query_map([parent_id], StoredItem::from_row)?
            .filter_map(|row| row.ok())
            .filter(|row| names.iter().any(|name| row.name.eq_ignore_ascii_case(name)))
            .collect();
        Ok(rows)
    }

    /// Every item, `limit` from `offset`, by id.
    pub fn items_page(&self, offset: usize, limit: usize) -> Result<Vec<StoredItem>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {ITEM_COLUMNS} FROM items ORDER BY id LIMIT ?1 OFFSET ?2"
        ))?;
        let rows = stmt
            .query_map(params![limit as i64, offset as i64], StoredItem::from_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    pub fn all_items(&self) -> Result<Vec<StoredItem>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!("SELECT {ITEM_COLUMNS} FROM items"))?;
        let rows = stmt
            .query_map([], StoredItem::from_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    /// The storage path of an item, from the names of its folders as stored.
    pub fn path_of(&self, id: &str) -> Result<Option<String>> {
        let conn = self.conn();
        let mut parts = Vec::new();
        let mut current = Some(id.to_string());
        while let Some(id) = current.take() {
            let row: Option<(Option<String>, String)> = conn
                .query_row(
                    "SELECT parent_id, name FROM items WHERE id = ?1",
                    [&id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            let Some((parent, name)) = row else {
                return Ok(None);
            };
            parts.push(name);
            if parts.len() > 200 {
                return Ok(None);
            }
            current = parent;
        }
        parts.reverse();
        Ok(Some(format!("/{}", parts.join("/"))))
    }

    /// Every item's path, for whole-tree work.
    pub fn all_paths(&self) -> Result<HashMap<String, String>> {
        let items = self.all_items()?;
        Ok(paths_of(&items))
    }

    // ---- versions held ----

    pub fn held(&self, item_id: &str) -> Result<Option<Held>> {
        Ok(self
            .conn()
            .query_row(
                "SELECT item_id, kind, version, content_hash, size, local_path, local_mtime_ns \
                 FROM versions WHERE item_id = ?1",
                [item_id],
                held_from_row,
            )
            .optional()?)
    }

    pub fn set_held(&self, held: &Held) -> Result<()> {
        self.conn().execute(
            "INSERT INTO versions (item_id, kind, version, content_hash, size, local_path, \
                 local_mtime_ns, recorded_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
             ON CONFLICT (item_id) DO UPDATE SET kind = excluded.kind, \
                 version = excluded.version, content_hash = excluded.content_hash, \
                 size = excluded.size, local_path = excluded.local_path, \
                 local_mtime_ns = excluded.local_mtime_ns, recorded_ms = excluded.recorded_ms",
            params![
                held.item_id,
                kind_text(held.kind),
                held.version.map(|v| v as i64),
                held.content_hash,
                held.size.map(|v| v as i64),
                held.local_path,
                held.local_mtime_ns,
                now_ms(),
            ],
        )?;
        Ok(())
    }

    pub fn forget_held(&self, item_id: &str) -> Result<()> {
        self.conn()
            .execute("DELETE FROM versions WHERE item_id = ?1", [item_id])?;
        Ok(())
    }

    /// The mirror's records: versions with a local copy.
    pub fn mirrored(&self) -> Result<Vec<Held>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT item_id, kind, version, content_hash, size, local_path, local_mtime_ns \
             FROM versions WHERE local_path IS NOT NULL",
        )?;
        let rows = stmt
            .query_map([], held_from_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    // ---- chunk cache index ----

    /// Marks a cached chunk used now. False when it isn't cached.
    pub fn chunk_touch(&self, hash: &str) -> Result<bool> {
        let conn = self.conn();
        let next = next_use(&conn)?;
        let n = conn.execute(
            "UPDATE chunks SET last_used = ?2 WHERE hash = ?1",
            params![hash, next],
        )?;
        Ok(n > 0)
    }

    pub fn chunk_add(&self, hash: &str, size: u64) -> Result<()> {
        let conn = self.conn();
        let next = next_use(&conn)?;
        conn.execute(
            "INSERT INTO chunks (hash, size, last_used) VALUES (?1, ?2, ?3) \
             ON CONFLICT (hash) DO UPDATE SET size = excluded.size, last_used = excluded.last_used",
            params![hash, size as i64, next],
        )?;
        Ok(())
    }

    pub fn chunk_remove(&self, hash: &str) -> Result<()> {
        self.conn()
            .execute("DELETE FROM chunks WHERE hash = ?1", [hash])?;
        Ok(())
    }

    pub fn chunk_bytes(&self) -> Result<u64> {
        Ok(self
            .conn()
            .query_row("SELECT COALESCE(SUM(size), 0) FROM chunks", [], |row| {
                row.get::<_, i64>(0)
            })? as u64)
    }

    /// The least recently used chunks first.
    pub fn chunks_oldest(&self, limit: usize) -> Result<Vec<(String, u64)>> {
        let conn = self.conn();
        let mut stmt =
            conn.prepare("SELECT hash, size FROM chunks ORDER BY last_used, hash LIMIT ?1")?;
        let rows = stmt
            .query_map([limit as i64], |row| {
                Ok((row.get(0)?, row.get::<_, i64>(1)? as u64))
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    // ---- conflicts ----

    pub fn add_conflict(&self, conflict: &SyncConflict) -> Result<SyncConflict> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO conflicts (item_id, item_path, copy_id, copy_path, server_version, at_ms) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                conflict.item_id,
                conflict.item_path,
                conflict.copy_id,
                conflict.copy_path,
                conflict.server_version as i64,
                conflict.at_ms,
            ],
        )?;
        Ok(SyncConflict {
            id: conn.last_insert_rowid(),
            ..conflict.clone()
        })
    }

    /// Conflicts not dismissed, newest first.
    pub fn conflicts(&self) -> Result<Vec<SyncConflict>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, item_id, item_path, copy_id, copy_path, server_version, at_ms \
             FROM conflicts WHERE dismissed = 0 ORDER BY id DESC",
        )?;
        let rows = stmt
            .query_map([], conflict_from_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    /// One conflict not dismissed.
    pub fn conflict(&self, id: i64) -> Result<Option<SyncConflict>> {
        Ok(self
            .conn()
            .query_row(
                "SELECT id, item_id, item_path, copy_id, copy_path, server_version, at_ms \
                 FROM conflicts WHERE dismissed = 0 AND id = ?1",
                [id],
                conflict_from_row,
            )
            .optional()?)
    }

    pub fn dismiss_conflict(&self, id: i64) -> Result<()> {
        self.conn()
            .execute("UPDATE conflicts SET dismissed = 1 WHERE id = ?1", [id])?;
        Ok(())
    }

    // ---- Claude Code's labels used ----

    /// Whether the label for an edit at `at` (Unix seconds) of the file `path_key` was used.
    pub fn label_used(&self, path_key: &str, at: i64) -> Result<bool> {
        Ok(self
            .conn()
            .query_row(
                "SELECT 1 FROM used_labels WHERE path_key = ?1 AND at = ?2",
                params![path_key, at],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    pub fn use_label(&self, path_key: &str, at: i64) -> Result<()> {
        let conn = self.conn();
        conn.execute(
            "DELETE FROM used_labels WHERE at < ?1",
            [now_ms() / 1000 - 600],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO used_labels (path_key, at) VALUES (?1, ?2)",
            params![path_key, at],
        )?;
        Ok(())
    }
}

fn open_connection(dir: &Path) -> Result<Connection> {
    let conn = Connection::open(dir.join("state.sqlite3"))?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version > SCHEMA_VERSION {
        return Err(SyncError::local(format!(
            "the sync state was written by a newer engine (schema {version})"
        )));
    }
    if version < SCHEMA_VERSION {
        conn.execute_batch(SCHEMA)?;
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    Ok(conn)
}

fn conflict_from_row(row: &Row<'_>) -> rusqlite::Result<SyncConflict> {
    Ok(SyncConflict {
        id: row.get(0)?,
        item_id: row.get(1)?,
        item_path: row.get(2)?,
        copy_id: row.get(3)?,
        copy_path: row.get(4)?,
        server_version: row.get::<_, i64>(5)? as u64,
        at_ms: row.get(6)?,
    })
}

fn held_from_row(row: &Row<'_>) -> rusqlite::Result<Held> {
    let kind: String = row.get(1)?;
    Ok(Held {
        item_id: row.get(0)?,
        kind: if kind == "folder" {
            ItemKind::Folder
        } else {
            ItemKind::File
        },
        version: row.get::<_, Option<i64>>(2)?.map(|v| v as u64),
        content_hash: row.get(3)?,
        size: row.get::<_, Option<i64>>(4)?.map(|v| v as u64),
        local_path: row.get(5)?,
        local_mtime_ns: row.get(6)?,
    })
}

fn next_use(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row(
        "SELECT COALESCE(MAX(last_used), 0) + 1 FROM chunks",
        [],
        |row| row.get(0),
    )?)
}

/// Upserts nodes, bumping revisions: an item's metadata revision when its name, folder or media
/// type changes, and a folder's child revision when something directly in it comes, goes or is
/// renamed.
fn upsert_in(tx: &rusqlite::Transaction<'_>, nodes: &[Node]) -> Result<Vec<String>> {
    let mut changed = Vec::new();
    for node in nodes {
        let existing = tx
            .query_row(
                &format!("SELECT {ITEM_COLUMNS} FROM items WHERE id = ?1"),
                [&node.id],
                StoredItem::from_row,
            )
            .optional()?;
        let updated_by = node
            .updated_by
            .as_ref()
            .and_then(|author| serde_json::to_string(author).ok());
        let kind = kind_text(node_kind(node.kind));
        match existing {
            None => {
                tx.execute(
                    &format!(
                        "INSERT INTO items ({ITEM_COLUMNS}) \
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, 1)"
                    ),
                    params![
                        node.id,
                        node.parent_id,
                        node.root_id,
                        kind,
                        node.name,
                        node.size.map(|v| v as i64),
                        node.version.map(|v| v as i64),
                        node.media_type,
                        node.content_hash,
                        node.created_at,
                        node.updated_at,
                        updated_by,
                    ],
                )?;
                bump_children(tx, node.parent_id.as_deref())?;
                changed.push(node.id.clone());
            }
            Some(old) => {
                let moved = old.parent_id != node.parent_id || old.name != node.name;
                let meta_changed = moved || old.media_type != node.media_type;
                let content_changed = old.version != node.version
                    || old.size != node.size
                    || old.content_hash != node.content_hash
                    || old.root_id != node.root_id
                    || old.updated_at != node.updated_at;
                if !meta_changed && !content_changed {
                    continue;
                }
                tx.execute(
                    "UPDATE items SET parent_id = ?2, root_id = ?3, kind = ?4, name = ?5, \
                         size = ?6, version = ?7, media_type = ?8, content_hash = ?9, \
                         created_at = COALESCE(?10, created_at), updated_at = ?11, \
                         updated_by = ?12, meta_rev = meta_rev + ?13 WHERE id = ?1",
                    params![
                        node.id,
                        node.parent_id,
                        node.root_id,
                        kind,
                        node.name,
                        node.size.map(|v| v as i64),
                        node.version.map(|v| v as i64),
                        node.media_type,
                        node.content_hash,
                        node.created_at,
                        node.updated_at,
                        updated_by,
                        i64::from(meta_changed),
                    ],
                )?;
                if moved {
                    bump_children(tx, old.parent_id.as_deref())?;
                    if old.parent_id != node.parent_id {
                        bump_children(tx, node.parent_id.as_deref())?;
                    }
                }
                changed.push(node.id.clone());
            }
        }
    }
    Ok(changed)
}

fn bump_children(tx: &rusqlite::Transaction<'_>, parent_id: Option<&str>) -> Result<()> {
    if let Some(parent_id) = parent_id {
        tx.execute(
            "UPDATE items SET child_rev = child_rev + 1 WHERE id = ?1",
            [parent_id],
        )?;
    }
    Ok(())
}

fn remove_subtree_in(tx: &rusqlite::Transaction<'_>, id: &str) -> Result<()> {
    let parent: Option<Option<String>> = tx
        .query_row("SELECT parent_id FROM items WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()?;
    let ids: Vec<String> = {
        let mut stmt = tx.prepare(
            "WITH RECURSIVE sub(id) AS ( \
                 SELECT ?1 UNION SELECT items.id FROM items JOIN sub ON items.parent_id = sub.id \
             ) SELECT id FROM sub",
        )?;
        stmt.query_map([id], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?
    };
    for id in &ids {
        tx.execute("DELETE FROM items WHERE id = ?1", [id])?;
        forget_fetched_in(tx, id)?;
        drop_conflicts_in(tx, id)?;
    }
    if let Some(parent) = parent {
        bump_children(tx, parent.as_deref())?;
    }
    Ok(())
}

/// A conflict ends when its copy is gone (D15: "Use Otterflo's" deletes it, "Use this Mac's"
/// saves it as the file's next version and deletes it, or the person deletes it), or when the
/// file itself is.
fn drop_conflicts_in(tx: &rusqlite::Transaction<'_>, id: &str) -> Result<()> {
    tx.execute(
        "UPDATE conflicts SET dismissed = 1 WHERE dismissed = 0 AND (copy_id = ?1 OR item_id = ?1)",
        [id],
    )?;
    Ok(())
}

/// Drops what File Provider fetched of an item that is gone. The mirror's records (with a local
/// path) stay: the mirror decides what to do with the local copy.
fn forget_fetched_in(tx: &rusqlite::Transaction<'_>, id: &str) -> Result<()> {
    tx.execute(
        "DELETE FROM versions WHERE item_id = ?1 AND local_path IS NULL",
        [id],
    )?;
    Ok(())
}

/// Paths of every item in `items` whose folders are all there.
pub(crate) fn paths_of(items: &[StoredItem]) -> HashMap<String, String> {
    let by_id: HashMap<&str, &StoredItem> = items.iter().map(|i| (i.id.as_str(), i)).collect();
    let mut paths: HashMap<String, String> = HashMap::with_capacity(items.len());
    for item in items {
        let mut chain = Vec::new();
        let mut current = Some(item);
        let mut complete = true;
        while let Some(node) = current {
            if let Some(known) = paths.get(&node.id) {
                chain.push(known.clone());
                break;
            }
            chain.push(node.name.clone());
            if chain.len() > 200 {
                complete = false;
                break;
            }
            current = match node.parent_id.as_deref() {
                None => None,
                Some(parent) => match by_id.get(parent) {
                    Some(parent) => Some(*parent),
                    None => {
                        complete = false;
                        None
                    }
                },
            };
        }
        if !complete {
            continue;
        }
        chain.reverse();
        let joined = chain.join("/");
        let path = if joined.starts_with('/') {
            joined
        } else {
            format!("/{joined}")
        };
        paths.insert(item.id.clone(), path);
    }
    paths
}

/// Records that `agent` (`"claude-code"`) changed the file at `path` (inside the drive,
/// `/Marketing/plan.md`), so the engine of the drive whose state is in `state_dir` commits that
/// file's next change within 2 minutes with a token labeled for the agent. It goes in
/// `<state_dir>/agent-edits.json` (`labels.rs`). For the app, which gets Claude Code's hook while
/// the File Provider extension runs the engine; `state_dir` is the drive's `engine` folder.
pub fn record_agent_edit(state_dir: &Path, path: &str, agent: &str) -> Result<()> {
    crate::labels::record(state_dir, path, agent)
}

/// The conflicts not dismissed in the drive whose state is in `state_dir`, for the app.
pub fn read_conflicts(state_dir: &Path) -> Result<Vec<SyncConflict>> {
    State::open(state_dir)?.conflicts()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = crate::test_dir().join(format!(
            "otterflo-sync-state-{name}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn node(id: &str, parent: Option<&str>, name: &str, kind: NodeKind) -> Node {
        Node {
            id: id.into(),
            parent_id: parent.map(str::to_string),
            root_id: "r".into(),
            kind,
            name: name.into(),
            path: String::new(),
            size: None,
            version: (kind == NodeKind::File).then_some(1),
            media_type: None,
            content_hash: None,
            created_at: None,
            updated_at: Some("2026-11-21T12:00:00Z".into()),
            updated_by: None,
        }
    }

    #[test]
    fn items_revisions_and_paths() {
        let dir = temp_dir("items");
        let state = State::open(&dir).unwrap();
        state
            .upsert(&[
                node("r", None, "Marketing", NodeKind::Folder),
                node("f", Some("r"), "Plans", NodeKind::Folder),
                node("a", Some("f"), "a.md", NodeKind::File),
            ])
            .unwrap();
        assert_eq!(
            state.path_of("a").unwrap().as_deref(),
            Some("/Marketing/Plans/a.md")
        );
        let folder_rev = state.item("f").unwrap().unwrap().child_rev;

        // The same again changes nothing.
        assert!(
            state
                .upsert(&[node("a", Some("f"), "a.md", NodeKind::File)])
                .unwrap()
                .is_empty()
        );

        // A rename bumps the item's metadata revision and its folder's child revision.
        let changed = state
            .upsert(&[node("a", Some("f"), "b.md", NodeKind::File)])
            .unwrap();
        assert_eq!(changed, vec!["a".to_string()]);
        let a = state.item("a").unwrap().unwrap();
        assert_eq!(a.meta_rev, 2);
        assert_eq!(state.item("f").unwrap().unwrap().child_rev, folder_rev + 1);

        // A new version doesn't touch the metadata revision.
        let mut v2 = node("a", Some("f"), "b.md", NodeKind::File);
        v2.version = Some(2);
        state.upsert(&[v2]).unwrap();
        assert_eq!(state.item("a").unwrap().unwrap().meta_rev, 2);
        assert_eq!(state.item("a").unwrap().unwrap().version, Some(2));

        let paths = state.all_paths().unwrap();
        assert_eq!(paths["a"], "/Marketing/Plans/b.md");
        assert_eq!(paths["r"], "/Marketing");

        // Children by name, case-insensitively.
        state
            .upsert(&[node("c", Some("f"), "A.md", NodeKind::File)])
            .unwrap();
        let names: Vec<String> = state
            .children(Some("f"), 0, 10)
            .unwrap()
            .into_iter()
            .map(|i| i.name)
            .collect();
        assert_eq!(names, ["A.md", "b.md"]);
        assert_eq!(state.children(None, 0, 10).unwrap().len(), 1);

        // A listing replaces a folder's children; a removed folder takes its children along.
        state.replace_children(Some("r"), &[]).unwrap();
        assert!(state.item("f").unwrap().is_none());
        assert!(state.item("a").unwrap().is_none());
        assert!(state.item("r").unwrap().is_some());

        state.replace_all(&[]).unwrap();
        assert_eq!(state.item_count().unwrap(), 0);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cursor_moves_forward_and_survives_reopening() {
        let dir = temp_dir("cursor");
        {
            let state = State::open(&dir).unwrap();
            assert_eq!(state.cursor().unwrap(), None);
            state.advance_cursor("10").unwrap();
            state.advance_cursor("7").unwrap();
            assert_eq!(state.cursor().unwrap().as_deref(), Some("10"));
        }
        let state = State::open(&dir).unwrap();
        assert_eq!(state.cursor().unwrap().as_deref(), Some("10"));
        state.set_cursor("3").unwrap();
        assert_eq!(state.cursor().unwrap().as_deref(), Some("3"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn chunks_are_ordered_by_use() {
        let dir = temp_dir("chunks");
        let state = State::open(&dir).unwrap();
        state.chunk_add("a", 10).unwrap();
        state.chunk_add("b", 20).unwrap();
        state.chunk_add("c", 30).unwrap();
        assert!(state.chunk_touch("a").unwrap());
        assert!(!state.chunk_touch("zz").unwrap());
        let order: Vec<String> = state
            .chunks_oldest(10)
            .unwrap()
            .into_iter()
            .map(|(h, _)| h)
            .collect();
        assert_eq!(order, ["b", "c", "a"]);
        assert_eq!(state.chunk_bytes().unwrap(), 60);
        state.chunk_remove("b").unwrap();
        assert_eq!(state.chunk_bytes().unwrap(), 40);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn used_labels_and_the_move_from_schema_1() {
        let dir = temp_dir("labels");
        {
            // A state from schema 1, with its table of marks.
            let conn = Connection::open(dir.join("state.sqlite3")).unwrap();
            conn.execute_batch(
                "CREATE TABLE agent_edits (path_key TEXT PRIMARY KEY, agent TEXT NOT NULL, \
                 expires_ms INTEGER NOT NULL); PRAGMA user_version = 1;",
            )
            .unwrap();
        }
        let state = State::open(&dir).unwrap();
        let old_table: i64 = state
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name = 'agent_edits'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(old_table, 0);
        let now = now_ms() / 1000;
        assert!(!state.label_used("/m/a.md", now).unwrap());
        state.use_label("/m/a.md", now).unwrap();
        state.use_label("/m/a.md", now).unwrap();
        assert!(state.label_used("/m/a.md", now).unwrap());
        assert!(!state.label_used("/m/a.md", now - 1).unwrap());
        // Ten minutes on, a used label is forgotten.
        state.use_label("/m/old.md", now - 700).unwrap();
        state.use_label("/m/b.md", now).unwrap();
        assert!(!state.label_used("/m/old.md", now - 700).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn conflicts_and_held_versions() {
        let dir = temp_dir("conflicts");
        let state = State::open(&dir).unwrap();
        let saved = state
            .add_conflict(&SyncConflict {
                id: 0,
                item_id: "a".into(),
                item_path: "/M/a.md".into(),
                copy_id: "b".into(),
                copy_path: "/M/a (Mac).md".into(),
                server_version: 2,
                at_ms: 1,
            })
            .unwrap();
        assert!(saved.id > 0);
        assert_eq!(read_conflicts(&dir).unwrap(), vec![saved.clone()]);
        assert_eq!(state.conflict(saved.id).unwrap(), Some(saved.clone()));
        state.dismiss_conflict(saved.id).unwrap();
        assert!(state.conflicts().unwrap().is_empty());
        assert_eq!(state.conflict(saved.id).unwrap(), None);

        // A conflict ends when its copy is gone, or the file is.
        let conflict = |item: &str, copy: &str| SyncConflict {
            id: 0,
            item_id: item.into(),
            item_path: format!("/M/{item}"),
            copy_id: copy.into(),
            copy_path: format!("/M/{copy}"),
            server_version: 2,
            at_ms: 1,
        };
        state
            .upsert(&[
                node("m", None, "M", NodeKind::Folder),
                node("f1", Some("m"), "f1", NodeKind::File),
                node("c1", Some("m"), "c1", NodeKind::File),
                node("f2", Some("m"), "f2", NodeKind::File),
                node("c2", Some("m"), "c2", NodeKind::File),
                node("f3", Some("m"), "f3", NodeKind::File),
                node("c3", Some("m"), "c3", NodeKind::File),
            ])
            .unwrap();
        for (item, copy) in [("f1", "c1"), ("f2", "c2"), ("f3", "c3")] {
            state.add_conflict(&conflict(item, copy)).unwrap();
        }
        state.remove_subtree("c1").unwrap();
        state.remove_subtree("f2").unwrap();
        let left: Vec<String> = state
            .conflicts()
            .unwrap()
            .into_iter()
            .map(|c| c.copy_id)
            .collect();
        assert_eq!(left, ["c3"]);
        state
            .replace_all(&[
                node("m", None, "M", NodeKind::Folder),
                node("f3", Some("m"), "f3", NodeKind::File),
            ])
            .unwrap();
        assert!(state.conflicts().unwrap().is_empty());

        let held = Held {
            item_id: "a".into(),
            kind: ItemKind::File,
            version: Some(2),
            content_hash: Some("h".into()),
            size: Some(3),
            local_path: Some("/M/a.md".into()),
            local_mtime_ns: Some(5),
        };
        state.set_held(&held).unwrap();
        assert_eq!(state.held("a").unwrap(), Some(held.clone()));
        assert_eq!(state.mirrored().unwrap(), vec![held]);
        state.forget_held("a").unwrap();
        assert!(state.held("a").unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
