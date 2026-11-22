-- The storage service's tables. Everything lives in the `storage` schema; the product API owns
-- `public` and never reads these tables (docs/development.md).

CREATE SCHEMA IF NOT EXISTS storage;

-- One row per workspace. `last_seq` is the last change-event number handed out; bumping it is
-- the first statement of every write transaction, so writes in one workspace are serialised
-- and the sequence has no gaps (a rolled-back write rolls the bump back too).
CREATE TABLE storage.workspaces (
    id          uuid PRIMARY KEY,
    name        text NOT NULL,
    last_seq    bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- The file tree. Share roots have no parent and are their own root.
-- Files carry their latest version, so a node is one row to read.
CREATE TABLE storage.nodes (
    id            uuid PRIMARY KEY,
    workspace_id  uuid NOT NULL REFERENCES storage.workspaces (id),
    root_id       uuid NOT NULL REFERENCES storage.nodes (id),
    parent_id     uuid REFERENCES storage.nodes (id),
    kind          text NOT NULL CHECK (kind IN ('folder', 'file')),
    name          text NOT NULL CHECK (octet_length(name) BETWEEN 1 AND 255),
    -- Case-folded, NFC-normalised name: what "the same name" means within a folder.
    name_key      text NOT NULL,
    version       integer,
    size          bigint,
    media_type    text,
    content_hash  bytea,
    created_at    timestamptz NOT NULL,
    updated_at    timestamptz NOT NULL,
    updated_by    jsonb NOT NULL,
    -- `seq` of the last change that touched this node; `GET /v1/tree?since=` reads it.
    change_seq    bigint NOT NULL,
    deleted_at    timestamptz,
    CHECK ((parent_id IS NULL) = (root_id = id)),
    CHECK ((parent_id IS NOT NULL) OR kind = 'folder'),
    CHECK ((kind = 'file') = (version IS NOT NULL)),
    CHECK ((kind = 'file') = (size IS NOT NULL)),
    CHECK ((kind = 'file') = (content_hash IS NOT NULL))
);

-- Names are unique among the live children of a folder, and among live share roots.
CREATE UNIQUE INDEX nodes_name_in_folder ON storage.nodes (parent_id, name_key)
    WHERE deleted_at IS NULL AND parent_id IS NOT NULL;
CREATE UNIQUE INDEX nodes_root_name ON storage.nodes (workspace_id, name_key)
    WHERE deleted_at IS NULL AND parent_id IS NULL;
CREATE INDEX nodes_live ON storage.nodes (workspace_id, root_id) WHERE deleted_at IS NULL;
CREATE INDEX nodes_changed ON storage.nodes (workspace_id, change_seq);
CREATE INDEX nodes_children ON storage.nodes (parent_id) WHERE deleted_at IS NULL;

-- Chunks stored in the bucket at ws/<workspace>/chunks/<hash[0..2]>/<hash>. A row is written
-- only after the object is stored. No deduplication across workspaces.
CREATE TABLE storage.chunks (
    workspace_id  uuid NOT NULL REFERENCES storage.workspaces (id),
    hash          bytea NOT NULL CHECK (length(hash) = 32),
    size          integer NOT NULL CHECK (size BETWEEN 1 AND 4194304),
    created_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, hash)
);

-- File history. Content of 64 KiB or less is inline; larger content is a list of chunks.
CREATE TABLE storage.versions (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    node_id        uuid NOT NULL REFERENCES storage.nodes (id),
    workspace_id   uuid NOT NULL REFERENCES storage.workspaces (id),
    version        integer NOT NULL CHECK (version >= 1),
    size           bigint NOT NULL CHECK (size >= 0),
    content_hash   bytea NOT NULL CHECK (length(content_hash) = 32),
    media_type     text,
    inline_data    bytea CHECK (length(inline_data) <= 65536),
    -- Chunker that produced the chunks ('v1'); null for inline content.
    chunker        text,
    restored_from  integer,
    created_at     timestamptz NOT NULL,
    created_by     jsonb NOT NULL,
    UNIQUE (node_id, version),
    CHECK ((inline_data IS NULL) <> (chunker IS NULL)),
    CHECK (inline_data IS NULL OR length(inline_data) = size)
);

CREATE TABLE storage.version_chunks (
    version_id    bigint NOT NULL REFERENCES storage.versions (id),
    ordinal       integer NOT NULL CHECK (ordinal >= 0),
    workspace_id  uuid NOT NULL,
    hash          bytea NOT NULL,
    size          integer NOT NULL,
    byte_offset   bigint NOT NULL,
    PRIMARY KEY (version_id, ordinal),
    FOREIGN KEY (workspace_id, hash) REFERENCES storage.chunks (workspace_id, hash)
);
CREATE INDEX version_chunks_by_hash ON storage.version_chunks (workspace_id, hash);

-- The change journal: one row per committed change, numbered per workspace without gaps.
-- The source of truth for the live feed (contracts/change-events.md).
CREATE TABLE storage.changes (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id  uuid NOT NULL REFERENCES storage.workspaces (id),
    seq           bigint NOT NULL CHECK (seq >= 1),
    node_id       uuid NOT NULL REFERENCES storage.nodes (id),
    root_id       uuid NOT NULL,
    parent_id     uuid,
    kind          text NOT NULL CHECK (kind IN ('create', 'update', 'rename', 'move', 'delete', 'restore')),
    node_kind     text NOT NULL CHECK (node_kind IN ('folder', 'file')),
    name          text NOT NULL,
    path          text NOT NULL,
    -- The file after the change (null for folders).
    version       integer,
    size          bigint,
    media_type    text,
    author        jsonb NOT NULL,
    at            timestamptz NOT NULL,
    UNIQUE (workspace_id, seq)
);

-- Changes not yet added to the Redis Stream `otterflo:changes`. Written in the same
-- transaction as the change and deleted once XADD succeeds, so delivery survives Redis outages
-- and restarts (at least once; consumers dedupe on workspaceId + seq).
CREATE TABLE storage.redis_outbox (
    change_id  bigint PRIMARY KEY REFERENCES storage.changes (id)
);
