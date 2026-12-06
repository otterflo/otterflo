-- The live view (contracts/live.md): people editing a page together in a room on this service.
-- Additive only: a binary older than this still runs against it.

-- Who edited a version together in a live page, most recent first: `[{ "userId", "name" }]`. Empty
-- for every save that didn't come from a room, and for versions from before this column.
ALTER TABLE storage.versions ADD COLUMN editors jsonb NOT NULL DEFAULT '[]'::jsonb;

-- One row per page room: its lease, and its Yjs document while in use and for a while after
-- ("Snapshots"), so a restart or a tab that slept neither loses nor duplicates anything. A row
-- whose `state` is null holds only the lease: the room is still waiting for its first seed.
CREATE TABLE storage.live_rooms (
    node_id       uuid PRIMARY KEY REFERENCES storage.nodes (id),
    workspace_id  uuid NOT NULL REFERENCES storage.workspaces (id),
    -- Made when the room's document is first built; tabs keep it with their copy.
    generation    uuid,
    -- The room's version: the file version its document stands on.
    version       bigint NOT NULL,
    body          text NOT NULL CHECK (body IN ('whole', 'description')),
    -- The document as one Yjs update.
    state         bytea,
    -- Edits not saved as a version yet.
    dirty         boolean NOT NULL DEFAULT false,
    -- Authors who edited since the last save, most recent first.
    editors       jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- The storage instance holding the room, until `lease_until` (renewed every 10 seconds).
    host          text,
    lease_until   timestamptz,
    updated_at    timestamptz NOT NULL DEFAULT now(),
    closed_at     timestamptz,
    CHECK ((state IS NULL) = (generation IS NULL))
);

-- The sweep (every 10 minutes) looks for rooms that closed long enough ago.
CREATE INDEX live_rooms_sweep ON storage.live_rooms (COALESCE(closed_at, updated_at));
