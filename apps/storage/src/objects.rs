//! Chunk objects in object storage: a local folder, AWS S3, Cloudflare R2, Backblaze B2, Otterflo
//! Cloud or another S3-compatible service (`backend.rs`; versitygw in development), with the
//! encryption layer in front when it is on (`encryption/`).

use std::ops::Range;
use std::sync::Arc;

use bytes::Bytes;
use object_store::path::Path;
use object_store::{ObjectStore, ObjectStoreExt, PutPayload};
use otterflo_chunk::Hash;
use uuid::Uuid;

pub type Objects = Arc<dyn ObjectStore>;

/// `ws/<workspaceId>/chunks/<hash[0..2]>/<hash>` (contracts/storage-api.yaml).
pub fn chunk_path(workspace_id: Uuid, hash: &Hash) -> Path {
    let hex = hash.to_hex();
    Path::from(format!("ws/{workspace_id}/chunks/{}/{hex}", &hex[..2]))
}

/// The workspace and hash in a chunk's path (`ws/<workspaceId>/chunks/<hash[0..2]>/<hash>`), or
/// `None` for any other path.
pub fn parse_chunk_path(path: &Path) -> Option<(Uuid, Hash)> {
    let parts: Vec<_> = path.parts().collect();
    let [ws, workspace, chunks, shard, hex] = parts.as_slice() else {
        return None;
    };
    if ws.as_ref() != "ws" || chunks.as_ref() != "chunks" {
        return None;
    }
    let workspace = workspace.as_ref().parse::<Uuid>().ok()?;
    let hash = Hash::from_hex(hex.as_ref()).ok()?;
    let canonical = hash.to_hex();
    (canonical == hex.as_ref() && shard.as_ref() == &canonical[..2]).then_some((workspace, hash))
}

pub async fn put_chunk(
    objects: &Objects,
    workspace_id: Uuid,
    hash: &Hash,
    data: Bytes,
) -> object_store::Result<()> {
    objects
        .put(&chunk_path(workspace_id, hash), PutPayload::from(data))
        .await?;
    Ok(())
}

/// A whole chunk, or `range` of it.
pub async fn get_chunk(
    objects: &Objects,
    workspace_id: Uuid,
    hash: &Hash,
    range: Option<Range<u64>>,
) -> object_store::Result<Bytes> {
    let path = chunk_path(workspace_id, hash);
    match range {
        Some(range) => objects.get_range(&path, range).await,
        None => objects.get(&path).await?.bytes().await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_layout() {
        let ws: Uuid = "0b9c6c1e-0000-4000-8000-000000000000".parse().unwrap();
        let hash = Hash::of(b"chunk");
        let hex = hash.to_hex();
        assert_eq!(
            chunk_path(ws, &hash).as_ref(),
            format!(
                "ws/0b9c6c1e-0000-4000-8000-000000000000/chunks/{}/{hex}",
                &hex[..2]
            )
        );
    }
}
