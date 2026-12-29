//! Changes to the tree, shared by the public and internal routes.
//!
//! Each change is one transaction: take the workspace's next `seq` (which serializes writers in
//! the workspace), check and apply the change, record its event, commit. A change that fails or
//! turns out to be a no-op rolls back, `seq` included, so the sequence never has gaps.

use std::time::Duration;

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use otterflo_chunk::{Content, Layout};
use sqlx::{PgConnection, Postgres, Transaction};
use tokio::sync::OwnedSemaphorePermit;
use uuid::Uuid;

use crate::AppState;
use crate::auth::{Access, Action, Grants, MoveTicket, TokenError};
use crate::db::{self, FileState, NewNode, NewVersion, NodeRow, Stamp, VersionRow};
use crate::error::{ApiError, ApiResult};
use crate::items;
use crate::model::{self, Author, ChangeKind, CommitResult, Editor, Event, Node, NodeKind};
use crate::names::{self, MAX_DEPTH};
use crate::repo_folders;

/// Changes to one workspace that may hold a database connection at once, on this instance. A
/// workspace's changes run one at a time anyway (the `seq` row lock), so the others wait at
/// this gate, without a connection: a busy workspace can't take the connections every
/// workspace needs.
pub const WRITERS_PER_WORKSPACE: usize = 2;

/// Who is making a change, and what they may touch.
#[derive(Debug, Clone, Copy)]
pub struct Caller<'a> {
    pub workspace_id: Uuid,
    pub author: &'a Author,
    /// `None` for the product API (service token): every root, every action.
    pub grants: Option<&'a Grants>,
}

impl<'a> Caller<'a> {
    pub fn token(access: &'a Access) -> Self {
        Self {
            workspace_id: access.workspace_id,
            author: &access.author,
            grants: Some(&access.grants),
        }
    }

    pub fn service(workspace_id: Uuid, author: &'a Author) -> Self {
        Self {
            workspace_id,
            author,
            grants: None,
        }
    }

    /// Nodes in roots the caller can't `list` don't exist for them (404); lacking the action
    /// itself is a 403. Roots only: a node reached through an item (`items.rs`) needs
    /// [`Caller::reach`].
    pub fn authorize(&self, node: &NodeRow, action: Action) -> ApiResult<()> {
        if node.workspace_id != self.workspace_id {
            return Err(ApiError::node_not_found());
        }
        let Some(grants) = self.grants else {
            return Ok(());
        };
        if !grants.can(node.root_id, Action::List) {
            return Err(ApiError::node_not_found());
        }
        if !grants.can(node.root_id, action) {
            return Err(cant(action));
        }
        Ok(())
    }

    /// How the caller may do `action` with `node`: through its root, or through an item shared
    /// with them (`contracts/person-shares.md`). A node they reach neither way doesn't exist for
    /// them (404); one they can list but not do `action` with is a 403.
    pub async fn reach(
        &self,
        conn: &mut PgConnection,
        node: &NodeRow,
        action: Action,
    ) -> ApiResult<Reached> {
        if node.workspace_id != self.workspace_id {
            return Err(ApiError::node_not_found());
        }
        let Some(grants) = self.grants else {
            return Ok(Reached::Root);
        };
        if grants.can(node.root_id, action) && grants.can(node.root_id, Action::List) {
            return Ok(Reached::Root);
        }
        let item = if grants.items_in(node.root_id).next().is_some() {
            items::reach(conn, grants, node).await?
        } else {
            None
        };
        match item {
            Some(item) if item.allows(action) => Ok(Reached::Item(item)),
            Some(item) => Err(if action == Action::Write {
                ApiError::forbidden("You can view this shared item, not change it")
            } else {
                let _ = item;
                cant(action)
            }),
            None if grants.can(node.root_id, Action::List) => Err(cant(action)),
            None => Err(ApiError::node_not_found()),
        }
    }

    /// Whether the caller may know that a deleted node was there, and read it again: they can read
    /// the share root it was deleted in, or deleted it themselves. Being able to write where it was
    /// says less: a folder takes what was deleted in it along into another root, and it can be
    /// shared as an item after something in it was deleted (the service doesn't know since when it
    /// is).
    async fn may_know_of(&self, conn: &mut PgConnection, node: &NodeRow) -> ApiResult<bool> {
        let Some(grants) = self.grants else {
            return Ok(true);
        };
        // A deleted node's last author is whoever deleted it. For an agent, what its person deleted
        // doesn't count, nor what the agent did in another run: it may not be let in there now.
        // Every API key has one agent id, so the name counts too.
        let (by, me) = (&node.updated_by, self.author);
        let itself = me.agent.is_none() || (me.agent == by.agent && me.run_id == by.run_id);
        if by.user_id == me.user_id && itself {
            return Ok(true);
        }
        let root = db::deleted_in(conn, node).await?;
        Ok(root.is_some_and(|root| grants.can(root, Action::Read)))
    }

    /// The path the caller sees `node` at when it isn't `path` (a node they reach only through
    /// an item), for [`Written::shown`].
    pub async fn shown_for(
        &self,
        conn: &mut PgConnection,
        node: &NodeRow,
        path: &str,
    ) -> ApiResult<Option<String>> {
        let shown = self.shown_path(conn, node, path.to_string()).await?;
        Ok((shown != path).then_some(shown))
    }

    /// The path the caller sees `node` at: its own path, or `/Shared with you/<as>/…` for a
    /// node they reach only through an item.
    pub async fn shown_path(
        &self,
        conn: &mut PgConnection,
        node: &NodeRow,
        path: String,
    ) -> ApiResult<String> {
        match self.grants {
            Some(grants) if !grants.can(node.root_id, Action::List) => {
                Ok(match items::reach(conn, grants, node).await? {
                    Some(item) => item.path,
                    None => path,
                })
            }
            _ => Ok(path),
        }
    }
}

/// How a caller reaches a node.
#[derive(Debug, Clone)]
pub enum Reached {
    /// Through its share root (or the service token).
    Root,
    /// Only through items shared with the caller.
    Item(items::ItemReach),
}

impl Reached {
    pub fn item(&self) -> Option<&items::ItemReach> {
        match self {
            Reached::Root => None,
            Reached::Item(item) => Some(item),
        }
    }
}

fn cant(action: Action) -> ApiError {
    ApiError::forbidden(match action {
        Action::Read => "You can't read files in this team folder",
        Action::Write | Action::List => "You can't change this team folder",
    })
}

/// Refused for a node reached through an item that is that item itself.
fn not_the_item(reached: &Reached) -> ApiResult<()> {
    if reached.item().is_some_and(|item| item.is_item) {
        return Err(ApiError::forbidden(
            "Only its owner can rename, move or delete a shared item.",
        ));
    }
    Ok(())
}

/// A live node the caller may do `action` with.
pub async fn node_for(
    conn: &mut sqlx::PgConnection,
    caller: &Caller<'_>,
    id: Uuid,
    action: Action,
) -> ApiResult<NodeRow> {
    Ok(node_reached(conn, caller, id, action).await?.0)
}

/// A live node the caller may do `action` with, and how they reach it.
pub async fn node_reached(
    conn: &mut sqlx::PgConnection,
    caller: &Caller<'_>,
    id: Uuid,
    action: Action,
) -> ApiResult<(NodeRow, Reached)> {
    let node = db::live_node(conn, caller.workspace_id, id)
        .await?
        .ok_or_else(ApiError::node_not_found)?;
    let reached = caller.reach(conn, &node, action).await?;
    Ok((node, reached))
}

/// A live file the caller may do `action` with. Writing one inside a repo folder is refused
/// (`repo_folders.rs`).
pub async fn file_for(
    conn: &mut sqlx::PgConnection,
    caller: &Caller<'_>,
    id: Uuid,
    action: Action,
) -> ApiResult<NodeRow> {
    let node = node_for(conn, caller, id, action).await?;
    if !node.is_file() {
        return Err(ApiError::invalid("That is a folder, not a file"));
    }
    if action == Action::Write {
        repo_folders::refuse_inside(conn, caller.workspace_id, node.id).await?;
    }
    Ok(node)
}

/// A live folder the caller may add to.
pub async fn folder_for(
    conn: &mut sqlx::PgConnection,
    caller: &Caller<'_>,
    id: Uuid,
) -> ApiResult<NodeRow> {
    let node = db::live_node(conn, caller.workspace_id, id)
        .await?
        .ok_or_else(|| ApiError::not_found("Parent folder not found"))?;
    caller.reach(conn, &node, Action::Write).await?;
    if !node.is_folder() {
        return Err(ApiError::invalid("The parent is a file, not a folder"));
    }
    // Nothing is made inside a repo folder: git owns what is there (`repo_folders.rs`).
    repo_folders::refuse_inside(conn, caller.workspace_id, node.id).await?;
    Ok(node)
}

fn too_deep() -> ApiError {
    ApiError::invalid(format!(
        "Files and folders nest at most {MAX_DEPTH} levels deep in a team folder"
    ))
}

/// The ids from `folder` up to its share root (`folder` first), when something may go inside
/// it: refuses a folder already at the deepest level, or in a damaged tree.
async fn room_inside(conn: &mut PgConnection, folder: Uuid) -> ApiResult<Vec<Uuid>> {
    // What goes inside is one level below `folder`, so the chain from `folder` to its share root
    // may hold at most MAX_DEPTH nodes.
    let chain = db::ancestry(conn, folder, MAX_DEPTH).await?;
    match chain.last() {
        Some((_, None)) => Ok(chain.into_iter().map(|(id, _)| id).collect()),
        _ => Err(too_deep()),
    }
}

/// A node after a change, with its path (and new version, for content changes).
#[derive(Debug)]
pub struct Written {
    pub node: NodeRow,
    /// Its path in the workspace, as change events carry it.
    pub path: String,
    pub version: Option<VersionRow>,
    /// The path the caller sees it at, when that isn't `path`: a node they reach only through an
    /// item shared with them (`/Shared with you/<as>/…`).
    pub shown: Option<String>,
}

impl Written {
    pub fn node_json(&self) -> Node {
        self.node
            .to_node(self.shown.clone().unwrap_or_else(|| self.path.clone()))
    }

    pub fn commit_result(&self) -> ApiResult<CommitResult> {
        let version = self.version.as_ref().ok_or_else(ApiError::internal)?;
        Ok(CommitResult {
            node: self.node_json(),
            version: version.to_version(),
        })
    }
}

/// A write transaction holding the workspace's next `seq`.
struct Change {
    tx: Transaction<'static, Postgres>,
    seq: i64,
    at: DateTime<Utc>,
    /// The workspace's write gate, held until the change ends.
    _turn: OwnedSemaphorePermit,
}

impl Change {
    async fn begin(state: &AppState, workspace_id: Uuid) -> ApiResult<Self> {
        let turn = state
            .writers
            .enter(workspace_id, state.timeouts.lock)
            .await
            .ok_or_else(ApiError::busy)?;
        let mut tx = state.db.begin().await?;
        // The wait for the workspace's lock and every statement are bounded, so one slow
        // workspace can't hold connections for long.
        sqlx::query(
            "SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
        )
        .bind(format!("{}ms", state.timeouts.lock.as_millis()))
        .bind(format!("{}ms", state.timeouts.write.as_millis()))
        .execute(&mut *tx)
        .await?;
        let seq = db::next_seq(&mut tx, workspace_id).await?;
        Ok(Self {
            tx,
            seq,
            at: model::now(),
            _turn: turn,
        })
    }

    fn stamp<'a>(&self, by: &'a Author) -> Stamp<'a> {
        Stamp {
            seq: self.seq,
            at: self.at,
            by,
        }
    }

    fn event(&self, node: &NodeRow, kind: ChangeKind, path: &str, by: &Author) -> Event {
        node.event(self.seq, kind, path.to_string(), by, self.at)
    }

    async fn commit(mut self, state: &AppState, event: &Event) -> ApiResult<()> {
        db::record_change(&mut self.tx, event, state.relay).await?;
        self.tx.commit().await?;
        announce(state.db.clone(), db::notify_payload(event));
        Ok(())
    }
}

/// Announces a committed change to every instance, in the background, so the request doesn't
/// wait on Postgres's notify lock either. A notice that never arrives only costs time: the event
/// is in the journal, feeds read it there at the workspace's next notice, and the Redis relay
/// polls its outbox every few seconds.
fn announce(pool: sqlx::PgPool, payload: String) {
    tokio::spawn(async move {
        for attempt in 0..3u32 {
            let sent = match pool.acquire().await {
                Ok(mut conn) => db::notify(&mut conn, &payload).await,
                Err(err) => Err(err),
            };
            match sent {
                Ok(()) => return,
                Err(err) if attempt == 2 => {
                    tracing::warn!(error = %err, "could not announce a change; it is in the journal")
                }
                Err(_) => tokio::time::sleep(Duration::from_millis(200 << attempt)).await,
            }
        }
    });
}

/// A folder or file to create inside a folder.
pub struct NewChild<'a> {
    pub parent_id: Uuid,
    pub name: &'a str,
    pub kind: NodeKind,
    /// The first version of a file; `None` for an empty file (or a folder).
    pub content: Option<&'a Content>,
    pub media_type: Option<&'a str>,
}

/// A version's inline content is stored with it, so it needs room in the workspace (`quota.rs`).
/// Chunked content had its room taken as its chunks were stored.
async fn take_inline(state: &AppState, workspace_id: Uuid, content: &Content) -> ApiResult<()> {
    match &content.layout {
        Layout::Inline(data) if !data.is_empty() => {
            state
                .quotas
                .take(&state.db, workspace_id, data.len() as u64)
                .await
        }
        _ => Ok(()),
    }
}

pub async fn create_child(
    state: &AppState,
    caller: &Caller<'_>,
    new: NewChild<'_>,
) -> ApiResult<Written> {
    names::validate(new.name)?;
    let key = names::name_key(new.name);
    if let Some(content) = new.content {
        take_inline(state, caller.workspace_id, content).await?;
    }
    let mut change = Change::begin(state, caller.workspace_id).await?;
    let parent = folder_for(&mut change.tx, caller, new.parent_id).await?;
    room_inside(&mut change.tx, parent.id).await?;
    if db::child_by_key(&mut change.tx, parent.id, &key)
        .await?
        .is_some()
    {
        return Err(ApiError::name_taken(new.name));
    }
    let stamp = change.stamp(caller.author);
    let empty = Content::empty();
    let content = match new.kind {
        NodeKind::File => Some(new.content.unwrap_or(&empty)),
        NodeKind::Folder => None,
    };
    let media_type = content.and(new.media_type);
    let node = db::insert_node(
        &mut change.tx,
        NewNode {
            id: Uuid::new_v4(),
            workspace_id: caller.workspace_id,
            parent: Some(&parent),
            kind: new.kind,
            name: new.name,
            name_key: &key,
            file: content.map(|c| FileState {
                version: 1,
                size: c.size as i64,
                content_hash: &c.hash,
                media_type,
            }),
        },
        stamp,
    )
    .await?;
    let version = match content {
        Some(content) => Some(
            db::insert_version(
                &mut change.tx,
                NewVersion {
                    workspace_id: caller.workspace_id,
                    node_id: node.id,
                    version: 1,
                    content,
                    media_type,
                    restored_from: None,
                    editors: &[],
                },
                stamp,
            )
            .await?,
        ),
        None => None,
    };
    let path = names::join(&db::path_of(&mut change.tx, parent.id).await?, &node.name);
    let shown = caller.shown_for(&mut change.tx, &node, &path).await?;
    let event = change.event(&node, ChangeKind::Create, &path, caller.author);
    change.commit(state, &event).await?;
    Ok(Written {
        node,
        path,
        version,
        shown,
    })
}

/// Creates a share root. Returns the existing root (and `false`) when `root_id` exists.
pub async fn create_root(
    state: &AppState,
    workspace_id: Uuid,
    root_id: Option<Uuid>,
    name: &str,
    by: &Author,
) -> ApiResult<(Written, bool)> {
    names::validate(name)?;
    let private = root_id.is_some_and(|id| crate::auth::is_private_root(&id));
    names::check_root_name(name, private)?;
    let key = names::name_key(name);
    let mut change = Change::begin(state, workspace_id).await?;
    if let Some(id) = root_id
        && let Some(existing) = db::any_node(&mut change.tx, id).await?
    {
        if existing.workspace_id != workspace_id || !existing.is_root() {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "conflict",
                "That id is already in use",
            ));
        }
        if existing.deleted_at.is_some() {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "conflict",
                "That team folder was archived",
            ));
        }
        let path = format!("/{}", existing.name);
        return Ok((
            Written {
                node: existing,
                path,
                version: None,
                shown: None,
            },
            false,
        ));
    }
    // Private roots' names needn't be unique ("My files" is everyone's).
    if !private
        && db::root_by_key(&mut change.tx, workspace_id, &key)
            .await?
            .is_some()
    {
        return Err(ApiError::name_taken(name));
    }
    let stamp = change.stamp(by);
    let node = db::insert_node(
        &mut change.tx,
        NewNode {
            id: root_id.unwrap_or_else(Uuid::new_v4),
            workspace_id,
            parent: None,
            kind: NodeKind::Folder,
            name,
            name_key: &key,
            file: None,
        },
        stamp,
    )
    .await?;
    let path = format!("/{}", node.name);
    let event = change.event(&node, ChangeKind::Create, &path, by);
    change.commit(state, &event).await?;
    Ok((
        Written {
            node,
            path,
            version: None,
            shown: None,
        },
        true,
    ))
}

/// New content for an existing file.
pub struct SaveVersion<'a> {
    pub node_id: Uuid,
    /// The version the client last saw; `None` skips the check (a rewind that names none).
    pub base_version: Option<i32>,
    pub content: &'a Content,
    pub media_type: Option<&'a str>,
    /// Set for Rewind: the version whose content this is.
    pub restored_from: Option<i32>,
    /// People who edited it together in a live page, most recent first (`contracts/live.md`,
    /// "Flush"); empty for every other save.
    pub editors: &'a [Editor],
}

pub async fn save_version(
    state: &AppState,
    caller: &Caller<'_>,
    save: SaveVersion<'_>,
) -> ApiResult<Written> {
    take_inline(state, caller.workspace_id, save.content).await?;
    let mut change = Change::begin(state, caller.workspace_id).await?;
    let node = file_for(&mut change.tx, caller, save.node_id, Action::Write).await?;
    let current = node.version.unwrap_or(0);
    if let Some(base) = save.base_version
        && base != current
    {
        let latest = db::version(&mut change.tx, node.id, current)
            .await?
            .ok_or_else(ApiError::internal)?;
        return Err(ApiError::conflict(latest.to_version()));
    }
    let unchanged = node.content_hash.as_deref() == Some(save.content.hash.as_bytes().as_slice())
        && node.media_type.as_deref() == save.media_type;
    if unchanged && save.restored_from.is_none() {
        // Same bytes and media type as the latest version: nothing to save.
        let latest = db::version(&mut change.tx, node.id, current)
            .await?
            .ok_or_else(ApiError::internal)?;
        let path = db::path_of(&mut change.tx, node.id).await?;
        let shown = caller.shown_for(&mut change.tx, &node, &path).await?;
        return Ok(Written {
            node,
            path,
            version: Some(latest),
            shown,
        });
    }
    let stamp = change.stamp(caller.author);
    let number = current + 1;
    let version = db::insert_version(
        &mut change.tx,
        NewVersion {
            workspace_id: caller.workspace_id,
            node_id: node.id,
            version: number,
            content: save.content,
            media_type: save.media_type,
            restored_from: save.restored_from,
            editors: save.editors,
        },
        stamp,
    )
    .await?;
    let node = db::set_latest_version(
        &mut change.tx,
        node.id,
        FileState {
            version: number,
            size: save.content.size as i64,
            content_hash: &save.content.hash,
            media_type: save.media_type,
        },
        stamp,
    )
    .await?;
    let path = db::path_of(&mut change.tx, node.id).await?;
    let kind = if save.restored_from.is_some() {
        ChangeKind::Restore
    } else {
        ChangeKind::Update
    };
    let shown = caller.shown_for(&mut change.tx, &node, &path).await?;
    let event = change.event(&node, kind, &path, caller.author);
    change.commit(state, &event).await?;
    Ok(Written {
        node,
        path,
        version: Some(version),
        shown,
    })
}

/// Which nodes a route may rename, move or delete.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Roots {
    /// The public API: share roots are managed through the product API.
    Excluded,
    /// The internal API: share roots only.
    Only,
}

fn check_roots(node: &NodeRow, roots: Roots, what: &str) -> ApiResult<()> {
    match roots {
        Roots::Excluded if node.is_root() => Err(ApiError::forbidden(format!(
            "Team folders are {what} through the product API"
        ))),
        Roots::Only if !node.is_root() => Err(ApiError::not_found("Team folder not found")),
        _ => Ok(()),
    }
}

/// Why a move ticket doesn't allow moving `node` into `parent`, if it doesn't: it must name
/// both, and both their roots as they are now, for this caller.
fn ticket_mismatch(
    ticket: &MoveTicket,
    caller: &Caller<'_>,
    node: &NodeRow,
    parent: &NodeRow,
) -> Option<&'static str> {
    [
        (
            ticket.workspace_id == caller.workspace_id,
            "The move ticket is for another workspace",
        ),
        (
            ticket.user_id == caller.author.user_id,
            "The move ticket is for another person",
        ),
        (
            ticket.node_id == node.id,
            "The move ticket is for another node",
        ),
        (
            ticket.to == parent.id,
            "The move ticket is for another folder",
        ),
        (
            ticket.from_root == node.root_id,
            "The node is no longer in the team folder the move ticket names",
        ),
        (
            ticket.to_root == parent.root_id,
            "The folder is no longer in the team folder the move ticket names",
        ),
    ]
    .into_iter()
    .find_map(|(matches, why)| (!matches).then_some(why))
}

/// Renames a node and/or moves it to another folder. A move into another share root needs
/// `write` on both roots and a move ticket for it (`contracts/access-token.md`); everything in
/// the node moves with it.
pub async fn rename(
    state: &AppState,
    caller: &Caller<'_>,
    node_id: Uuid,
    name: Option<&str>,
    parent_id: Option<Uuid>,
    move_ticket: Option<&str>,
    roots: Roots,
) -> ApiResult<Written> {
    if let Some(name) = name {
        names::validate(name)?;
    }
    // Checked before the transaction, so fetching unknown keys doesn't hold up the workspace's
    // writes. Only a move into another root looks at the result.
    let ticket = match move_ticket {
        Some(ticket) => Some(state.tokens.verify_ticket(ticket).await),
        None => None,
    };
    let mut change = Change::begin(state, caller.workspace_id).await?;
    let (node, reached) = node_reached(&mut change.tx, caller, node_id, Action::Write).await?;
    check_roots(&node, roots, "renamed")?;
    not_the_item(&reached)?;
    // Not inside a repo folder, the repo folder itself, or a folder holding one.
    repo_folders::refuse_around(&mut change.tx, &node).await?;
    let new_name = name.unwrap_or(&node.name).to_string();

    let moved_to = match parent_id {
        Some(target) if Some(target) != node.parent_id => {
            if node.is_root() {
                return Err(ApiError::invalid("A team folder can't move into a folder"));
            }
            let parent = db::live_node(&mut change.tx, caller.workspace_id, target)
                .await?
                .ok_or_else(|| ApiError::not_found("Parent folder not found"))?;
            let into = caller.reach(&mut change.tx, &parent, Action::List).await?;
            if reached.item().is_some() || into.item().is_some() {
                // Through an item, things move only inside that item: never out of it, never into
                // another root (`contracts/person-shares.md`).
                let stays = parent.root_id == node.root_id
                    && match (
                        reached.item(),
                        caller
                            .reach(&mut change.tx, &parent, Action::Write)
                            .await?
                            .item(),
                    ) {
                        (Some(from), Some(to)) => from.shares_item_with(to),
                        _ => false,
                    };
                if !stays {
                    return Err(ApiError::forbidden(
                        "Files in a shared item stay in it: move them inside it only.",
                    ));
                }
            }
            if parent.root_id != node.root_id {
                caller.authorize(&parent, Action::Write)?;
                let ticket = ticket
                    .ok_or_else(ApiError::cross_root_move)?
                    .map_err(TokenError::into_ticket_error)?;
                if let Some(why) = ticket_mismatch(&ticket, caller, &node, &parent) {
                    return Err(ApiError::invalid_move_ticket(why));
                }
            }
            if !parent.is_folder() {
                return Err(ApiError::invalid("You can only move into a folder"));
            }
            repo_folders::refuse_inside(&mut change.tx, caller.workspace_id, parent.id).await?;
            // Every ancestor of the new parent, up to its share root: the check is exact.
            let above = room_inside(&mut change.tx, parent.id).await?;
            if above.contains(&node.id) {
                return Err(ApiError::invalid("A folder can't move into itself"));
            }
            if node.is_folder() {
                // The node lands `above.len()` levels down. Only a move deeper can push what is
                // inside it past the limit.
                let level = above.len() as i32;
                let now = db::ancestry(&mut change.tx, node.id, MAX_DEPTH + 1).await?;
                let deeper = match now.last() {
                    Some((_, None)) => level > now.len() as i32 - 1,
                    // Not a known depth (a tree from before the limit, or damaged): check.
                    _ => true,
                };
                if deeper
                    && db::subtree_deeper_than(&mut change.tx, node.id, MAX_DEPTH - level).await?
                {
                    return Err(too_deep());
                }
            }
            Some(parent)
        }
        _ => None,
    };

    if moved_to.is_none() && new_name == node.name {
        // Nothing changes.
        let path = db::path_of(&mut change.tx, node.id).await?;
        let shown = caller.shown_for(&mut change.tx, &node, &path).await?;
        return Ok(Written {
            node,
            path,
            version: None,
            shown,
        });
    }

    let key = names::name_key(&new_name);
    let new_parent = moved_to.as_ref().map(|p| p.id).or(node.parent_id);
    let clash = match new_parent {
        Some(parent) => db::child_by_key(&mut change.tx, parent, &key).await?,
        None => {
            let private = crate::auth::is_private_root(&node.id);
            names::check_root_name(&new_name, private)?;
            if private {
                None
            } else {
                db::root_by_key(&mut change.tx, caller.workspace_id, &key).await?
            }
        }
    };
    if clash.is_some_and(|other| other.id != node.id) {
        return Err(ApiError::name_taken(&new_name));
    }
    let left_root = match &moved_to {
        Some(parent) if parent.root_id != node.root_id => {
            db::set_subtree_root(&mut change.tx, node.id, parent.root_id, change.seq).await?;
            Some(node.root_id)
        }
        _ => None,
    };
    let stamp = change.stamp(caller.author);
    let node = db::rename_node(&mut change.tx, node.id, new_parent, &new_name, &key, stamp).await?;
    let path = db::path_of(&mut change.tx, node.id).await?;
    let kind = if moved_to.is_some() {
        ChangeKind::Move
    } else {
        ChangeKind::Rename
    };
    let shown = caller.shown_for(&mut change.tx, &node, &path).await?;
    let mut event = change.event(&node, kind, &path, caller.author);
    event.from_root_id = left_root;
    change.commit(state, &event).await?;
    Ok(Written {
        node,
        path,
        version: None,
        shown,
    })
}

/// Soft-deletes a node and everything in it.
pub async fn delete(
    state: &AppState,
    caller: &Caller<'_>,
    node_id: Uuid,
    roots: Roots,
) -> ApiResult<()> {
    let mut change = Change::begin(state, caller.workspace_id).await?;
    let (node, reached) = node_reached(&mut change.tx, caller, node_id, Action::Write).await?;
    check_roots(&node, roots, "archived")?;
    not_the_item(&reached)?;
    repo_folders::refuse_around(&mut change.tx, &node).await?;
    let path = db::path_of(&mut change.tx, node.id).await?;
    let stamp = change.stamp(caller.author);
    db::delete_subtree(&mut change.tx, node.id, stamp).await?;
    let event = change.event(&node, ChangeKind::Delete, &path, caller.author);
    change.commit(state, &event).await?;
    Ok(())
}

/// Most files one call brings back. The workspace's other changes wait meanwhile.
pub const MAX_UNDELETED_FILES: i64 = 2_000;

/// Brings back a deleted node, in the folder it was in, with everything that was deleted with it
/// and nothing that had been deleted before. Versions are never removed, so theirs are all there.
///
/// It is one change, so one event, whatever it brings back: a `restore` of the node. The rows
/// all carry its `seq`, for clients that read the tree since a cursor.
pub async fn undelete(state: &AppState, caller: &Caller<'_>, node_id: Uuid) -> ApiResult<Written> {
    let mut change = Change::begin(state, caller.workspace_id).await?;
    let (node, parent) = deleted_for(&mut change.tx, caller, node_id).await?;
    let level = room_inside(&mut change.tx, parent.id).await?.len() as i32;
    let files = db::files_deleted_with(&mut change.tx, &node, MAX_UNDELETED_FILES + 1).await?;
    if files > MAX_UNDELETED_FILES {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "too_large",
            "That folder held more than 2,000 files, too many to bring back at once.",
        ));
    }
    let (name, key) = free_name(&mut change.tx, parent.id, &node.name).await?;
    let stamp = change.stamp(caller.author);
    let node = db::undelete_subtree(&mut change.tx, &node, &name, &key, stamp).await?;
    // The folder it was in may sit deeper than it did.
    if node.is_folder()
        && db::subtree_deeper_than(&mut change.tx, node.id, MAX_DEPTH - level).await?
    {
        return Err(too_deep());
    }
    let path = db::path_of(&mut change.tx, node.id).await?;
    let shown = caller.shown_for(&mut change.tx, &node, &path).await?;
    let event = change.event(&node, ChangeKind::Restore, &path, caller.author);
    change.commit(state, &event).await?;
    Ok(Written {
        node,
        path,
        version: None,
        shown,
    })
}

/// A deleted node the caller may bring back, and the folder it goes back into: the one it was
/// in, where they may make a file now ([`folder_for`]). Anyone else, and whoever may not know that
/// it was there ([`Caller::may_know_of`]), gets what an unknown id gets.
async fn deleted_for(
    conn: &mut PgConnection,
    caller: &Caller<'_>,
    id: Uuid,
) -> ApiResult<(NodeRow, NodeRow)> {
    let node = db::any_node(conn, id)
        .await?
        .filter(|node| node.workspace_id == caller.workspace_id && node.deleted_at.is_some())
        .ok_or_else(ApiError::node_not_found)?;
    // Team folders are archived through the product API, and never come back this way.
    let folder = node.parent_id.ok_or_else(ApiError::node_not_found)?;
    // With its folder deleted too, the nearest one above that is still there says who may write.
    let place = match db::live_above(conn, folder).await? {
        Some(place) => place,
        None => db::any_node(conn, folder)
            .await?
            .ok_or_else(ApiError::node_not_found)?,
    };
    caller
        .reach(conn, &place, Action::Write)
        .await
        .map_err(|err| match err.status {
            StatusCode::FORBIDDEN => ApiError::node_not_found(),
            _ => err,
        })?;
    if !caller.may_know_of(conn, &node).await? {
        return Err(ApiError::node_not_found());
    }
    if place.id != folder || place.deleted_at.is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "parent_gone",
            "The folder it was in is deleted too. Bring that folder back first.",
        ));
    }
    let parent = folder_for(conn, caller, folder).await?;
    Ok((node, parent))
}

/// `name`, or the first numbered one that is free in `folder` ([`names::numbered`]), and its key.
async fn free_name(
    conn: &mut PgConnection,
    folder: Uuid,
    name: &str,
) -> ApiResult<(String, String)> {
    let mut named: Vec<String> = vec![name.to_string()];
    let mut next = 2;
    loop {
        let keys: Vec<String> = named.iter().map(|name| names::name_key(name)).collect();
        let taken = db::taken_keys(conn, folder, &keys).await?;
        let free = named
            .into_iter()
            .zip(keys)
            .find(|(_, key)| !taken.contains(key));
        if let Some(free) = free {
            return Ok(free);
        }
        // Many at a time, so a name with a long row of numbers takes few queries.
        named = (next..next + 50)
            .map(|n| names::numbered(name, n))
            .collect();
        next += 50;
    }
}
