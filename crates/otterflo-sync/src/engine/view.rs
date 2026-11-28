//! What a lazy view of the workspace needs from the engine (`crates/otterflo-fuse`,
//! `contracts/workspace-view.md`), on the engine's own client, tokens and chunk cache:
//!
//! - folder listings straight from the server, stored nowhere (the view keeps its own tree);
//! - manifests, and chunks through the chunk cache, each checked against its hash;
//! - the person's roots from a token minted now, for revocation;
//! - commits that report a conflict instead of keeping both, which is the runs' rule
//!   (`contracts/agent-runs.md`), not the drive's.

use std::path::Path;

use bytes::Bytes;
use otterflo_chunk::{Hash, Layout, Manifest};

use super::{Engine, Prepared};
use crate::client::{CommitTarget, Failure};
use crate::error::{Result, SyncError};
use crate::model::{Node, NodeKind};
use crate::token::Roots;

/// What a token allows per share root, read from a token minted for the check.
#[derive(Debug, Clone)]
pub struct Access {
    roots: Roots,
}

impl Access {
    /// Whether `action` (`list`, `read` or `write`) is allowed on the share root `root_id`. A
    /// token that names no roots allows nothing.
    pub fn allows(&self, root_id: &str, action: &str) -> bool {
        !self.roots.is_empty() && self.roots.allows(root_id, action)
    }
}

/// A chunk, and whether it came from the cache.
#[derive(Debug, Clone)]
pub struct ChunkRead {
    pub bytes: Bytes,
    pub cached: bool,
}

/// Where a saved file goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveTarget {
    /// The next version of a file, based on `base_version`. Nothing is committed when the
    /// content's hash is `base_hash`.
    Existing {
        node_id: String,
        base_version: u64,
        base_hash: Option<String>,
    },
    /// A new file named `name` in the folder `parent_id`.
    New { parent_id: String, name: String },
}

/// What a saved file holds.
#[derive(Debug, Clone, Copy)]
pub enum SaveContent<'a> {
    /// A local file, chunked and uploaded as needed.
    File(&'a Path),
    /// A version already in storage (a file renamed without changes): its chunks are named,
    /// nothing is downloaded or uploaded.
    Node { id: &'a str, version: Option<u64> },
}

/// How a save went. Conflicts are answers, not errors: the caller reports them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveOutcome {
    Saved(Box<Node>),
    /// The content is the base version's: nothing was committed.
    Unchanged,
    /// Someone saved another version first (`409 conflict`): `current` is theirs.
    Conflict {
        current: Option<u64>,
    },
    /// The name is taken in the folder (`409 name_taken`).
    NameTaken,
    /// The file, or the folder for a new one, is gone (`404`).
    Gone,
}

impl Engine {
    /// What is directly in a folder, or the share roots with `None`, from the server. Nothing
    /// is stored in the engine's state.
    pub async fn list_folder(&self, folder: Option<&str>) -> Result<Vec<Node>> {
        Ok(self.client.listing(folder).await?.nodes)
    }

    /// A node, from the server.
    pub async fn node(&self, id: &str) -> Result<Node> {
        Ok(self.client.node(id).await?)
    }

    /// The node at a storage path, if there is one.
    pub async fn node_at(&self, path: &str) -> Result<Option<Node>> {
        Ok(self.client.resolve(path).await?)
    }

    /// A version's manifest, checked for consistency.
    pub async fn manifest(&self, id: &str, version: Option<u64>) -> Result<Manifest> {
        let manifest = self.client.manifest(id, version).await?;
        manifest
            .validate()
            .map_err(|err| SyncError::local(format!("the manifest is malformed: {err}")))?;
        Ok(manifest)
    }

    /// A chunk from the cache, if it is there and matches its hash. A damaged one is dropped.
    pub async fn cached_chunk(&self, hash: &Hash) -> Result<Option<Bytes>> {
        let hex = hash.to_hex();
        let Some(bytes) = self.cache.get(&self.state, &hex).await? else {
            return Ok(None);
        };
        if Hash::of(&bytes) != *hash {
            tracing::warn!(%hex, "a cached chunk was damaged; dropping it");
            self.cache.remove(&self.state, &hex).await?;
            return Ok(None);
        }
        Ok(Some(bytes))
    }

    /// A chunk from the cache, or downloaded (checked, then cached).
    pub async fn chunk(&self, hash: &Hash) -> Result<ChunkRead> {
        if let Some(bytes) = self.cached_chunk(hash).await? {
            return Ok(ChunkRead {
                bytes,
                cached: true,
            });
        }
        let hex = hash.to_hex();
        let bytes = self.client.chunk(&hex).await?;
        if Hash::of(&bytes) != *hash {
            return Err(SyncError::local(format!("chunk {hex} changed in transit")));
        }
        self.cache.put(&self.state, &hex, &bytes).await?;
        Ok(ChunkRead {
            bytes,
            cached: false,
        })
    }

    /// Keeps bytes in the chunk cache under their hash (a small file's content, under its
    /// content hash). Bytes that don't match `hash` are refused.
    pub async fn keep_chunk(&self, hash: &Hash, bytes: &Bytes) -> Result<()> {
        if Hash::of(bytes) != *hash {
            return Err(SyncError::local("the bytes don't match their hash"));
        }
        self.cache.put(&self.state, &hash.to_hex(), bytes).await
    }

    /// The roots of a token minted now, not the cached one: a revoked root is gone from it.
    /// [`SyncError::NotSignedIn`] when the credentials refuse.
    pub async fn fresh_access(&self) -> Result<Access> {
        let current = self.tokens.get(None).await?;
        self.tokens.invalidate(None, &current.token).await;
        self.tokens.get(None).await?;
        Ok(Access {
            roots: self.tokens.roots(),
        })
    }

    /// The roots of the token in use, as last minted.
    pub fn access(&self) -> Access {
        Access {
            roots: self.tokens.roots(),
        }
    }

    /// Saves a file the runs' way: against its base version, with a conflict when someone
    /// saved first, never "Keep both".
    pub async fn save_file(
        &self,
        target: SaveTarget,
        name: &str,
        content: SaveContent<'_>,
    ) -> Result<SaveOutcome> {
        let (prepared, contents) = match content {
            SaveContent::File(path) => (self.prepare(path, None, None).await?, Some(path)),
            SaveContent::Node { id, version } => {
                let manifest = self.manifest(id, version).await?;
                let stored = manifest.to_content();
                let prepared = Prepared {
                    size: stored.size,
                    hash: stored.hash,
                    inline: manifest.inline.clone(),
                    chunks: match stored.layout {
                        Layout::Inline(_) => Vec::new(),
                        Layout::Chunks(chunks) => chunks,
                    },
                };
                (prepared, None)
            }
        };
        let target = match target {
            SaveTarget::Existing {
                node_id,
                base_version,
                base_hash,
            } => {
                if base_hash.as_deref() == Some(prepared.hash.to_hex().as_str()) {
                    return Ok(SaveOutcome::Unchanged);
                }
                CommitTarget::Existing {
                    node_id,
                    base_version,
                }
            }
            SaveTarget::New { parent_id, name } => CommitTarget::New { parent_id, name },
        };
        match self.commit(target, name, &prepared, contents, None).await {
            Ok(result) => Ok(SaveOutcome::Saved(Box::new(result.node))),
            Err(failure) => outcome_of(failure),
        }
    }

    /// The folder `name` in `parent_id`: made, or the one already there.
    pub async fn ensure_folder(&self, parent_id: &str, name: &str) -> Result<Node> {
        match self.client.create_folder(parent_id, name, None).await {
            Ok(node) => Ok(node),
            Err(failure) if failure.is(409, "name_taken") => {
                let parent = self.client.node(parent_id).await?;
                let path = crate::never_synced::join(&parent.path, name);
                match self.client.resolve(&path).await? {
                    Some(node) if node.kind == NodeKind::Folder => Ok(node),
                    _ => Err(SyncError::NameTaken {
                        message: format!("{path} is a file, not a folder"),
                    }),
                }
            }
            Err(failure) => Err(failure.into()),
        }
    }

    /// Renames a node in its folder.
    pub async fn rename_node(&self, id: &str, name: &str) -> Result<Node> {
        Ok(self.client.patch(id, Some(name), None, None, None).await?)
    }
}

fn outcome_of(failure: Failure) -> Result<SaveOutcome> {
    if let Some(current) = failure.conflict_version() {
        return Ok(SaveOutcome::Conflict {
            current: (current > 0).then_some(current),
        });
    }
    if failure.is(409, "name_taken") {
        return Ok(SaveOutcome::NameTaken);
    }
    if failure.status() == Some(404) {
        return Ok(SaveOutcome::Gone);
    }
    Err(failure.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn a_token_without_roots_allows_nothing() {
        let none = Access {
            roots: Roots::default(),
        };
        assert!(!none.allows("r1", "list"));
        let some = Access {
            roots: Roots::from(HashMap::from([(
                "r1".to_string(),
                vec!["list".to_string(), "read".to_string()],
            )])),
        };
        assert!(some.allows("r1", "read"));
        assert!(!some.allows("r1", "write"));
        assert!(!some.allows("r2", "list"));
    }

    #[test]
    fn conflicts_are_outcomes() {
        let api = |status, code: &str, current| Failure::Api {
            status,
            code: code.into(),
            message: "m".into(),
            current,
        };
        assert_eq!(
            outcome_of(api(409, "conflict", Some(7))).unwrap(),
            SaveOutcome::Conflict { current: Some(7) }
        );
        assert_eq!(
            outcome_of(api(409, "name_taken", None)).unwrap(),
            SaveOutcome::NameTaken
        );
        assert_eq!(
            outcome_of(api(404, "not_found", None)).unwrap(),
            SaveOutcome::Gone
        );
        assert!(matches!(
            outcome_of(api(403, "forbidden", None)),
            Err(SyncError::NotPermitted { .. })
        ));
    }
}
