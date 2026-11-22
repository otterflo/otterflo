//! Chunk objects in S3-compatible storage (Cloudflare R2 in production, versitygw locally).

use std::ops::Range;
use std::sync::Arc;

use bytes::Bytes;
use object_store::aws::AmazonS3Builder;
use object_store::path::Path;
use object_store::{ObjectStore, ObjectStoreExt, PutPayload};
use otterflo_chunk::Hash;
use uuid::Uuid;

use crate::config::S3Config;

pub type Objects = Arc<dyn ObjectStore>;

pub fn from_config(config: &S3Config) -> anyhow::Result<Objects> {
    let mut builder = AmazonS3Builder::new()
        .with_bucket_name(&config.bucket)
        .with_region(&config.region)
        // Path-style URLs (endpoint/bucket/key): what versitygw and R2 expect.
        .with_virtual_hosted_style_request(false);
    if let Some(endpoint) = &config.endpoint {
        builder = builder
            .with_endpoint(endpoint)
            .with_allow_http(endpoint.starts_with("http://"));
    }
    if let Some(key) = &config.access_key_id {
        builder = builder.with_access_key_id(key);
    }
    if let Some(secret) = &config.secret_access_key {
        builder = builder.with_secret_access_key(secret);
    }
    Ok(Arc::new(builder.build()?))
}

/// `ws/<workspaceId>/chunks/<hash[0..2]>/<hash>` (contracts/storage-api.yaml).
pub fn chunk_path(workspace_id: Uuid, hash: &Hash) -> Path {
    let hex = hash.to_hex();
    Path::from(format!("ws/{workspace_id}/chunks/{}/{hex}", &hex[..2]))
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
