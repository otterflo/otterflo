-- Repo folders (contracts/github.md, "Repo mounts"): folders where a GitHub repo is mounted. Git
-- owns what is inside them, so the service refuses every write there, from every client: files and
-- folders made, saved, restored, renamed, moved or deleted inside one, and the folder itself (or a
-- folder holding one) renamed, moved or deleted. The product API marks and unmarks them.
-- Additive only: a binary older than this still runs against it.
CREATE TABLE storage.repo_folders (
    node_id      uuid PRIMARY KEY REFERENCES storage.nodes (id),
    workspace_id uuid NOT NULL REFERENCES storage.workspaces (id),
    -- `owner/name`, for the refusal's message.
    repo         text NOT NULL CHECK (octet_length(repo) BETWEEN 3 AND 140),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX repo_folders_by_workspace ON storage.repo_folders (workspace_id);
