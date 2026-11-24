-- The agent run whose storage token made a change: the token's `run` claim, which only the product
-- API sets (contracts/access-token.md). Null for every other change, and for changes from before
-- this column. Additive only: a binary older than this still runs against it.
ALTER TABLE storage.changes ADD COLUMN run_id uuid;
