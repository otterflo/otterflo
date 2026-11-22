-- Moves into another share root, with a move ticket (contracts/access-token.md). Additive only.

-- On a `move` into another share root, the root the node left (`root_id` is the one it joined).
-- Null on every other change, moves within one root included.
ALTER TABLE storage.changes
    ADD COLUMN from_root_id uuid,
    ADD CONSTRAINT changes_from_root_id CHECK (from_root_id IS NULL OR (kind = 'move' AND from_root_id <> root_id));

-- `GET /v1/tree?since=` looks up the nodes that moved out of the roots a token can see.
CREATE INDEX changes_moved_out ON storage.changes (workspace_id, seq) WHERE from_root_id IS NOT NULL;
