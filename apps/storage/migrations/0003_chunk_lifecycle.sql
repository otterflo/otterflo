-- Uploaded chunks that no version uses: counted toward usage, deleted after a grace period, and
-- confirmed only to the people who uploaded them. Additive only, like every storage migration: a
-- binary older than this still runs against it.

-- Whether a version uses the chunk. Set when the version is saved and never cleared (versions are
-- kept). Chunks still unused a day after upload are deleted.
ALTER TABLE storage.chunks ADD COLUMN committed boolean NOT NULL DEFAULT false;
UPDATE storage.chunks c SET committed = true
WHERE EXISTS (
    SELECT 1 FROM storage.version_chunks vc WHERE vc.workspace_id = c.workspace_id AND vc.hash = c.hash
);
CREATE INDEX chunks_uncommitted ON storage.chunks (workspace_id, created_at) WHERE NOT committed;

-- Chunks being deleted: their rows are gone and their objects are being removed from the bucket.
-- Uploading the same chunk again waits until the row here is gone.
CREATE TABLE storage.chunk_tombstones (
    workspace_id  uuid NOT NULL,
    hash          bytea NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, hash)
);

-- Who uploaded a chunk lately. A chunk counts as present for a token only if the token can read a
-- file that uses it, or its person uploaded it themselves (contracts/storage-api.yaml).
CREATE TABLE storage.chunk_claims (
    workspace_id  uuid NOT NULL,
    hash          bytea NOT NULL,
    user_id       text NOT NULL,
    claimed_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, hash, user_id)
);
CREATE INDEX chunk_claims_claimed_at ON storage.chunk_claims (claimed_at);
