-- A workspace's stored bytes, for WORKSPACE_STORAGE_LIMIT_BYTES (src/quota.rs): its chunks are
-- summed through their primary key, and its versions' inline content through this index alone.
-- Additive only: a binary older than this still runs against it.
CREATE INDEX versions_inline_by_workspace ON storage.versions (workspace_id) INCLUDE (size)
    WHERE inline_data IS NOT NULL;
