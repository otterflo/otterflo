-- Private roots' names (contracts/access-token.md, "Private roots"): every person's own root is
-- named "My files", so root names are unique only among the roots that aren't private. No token
-- names two private roots of the same name, so a path stays unambiguous for every token.
DROP INDEX storage.nodes_root_name;
CREATE UNIQUE INDEX nodes_root_name ON storage.nodes (workspace_id, name_key)
    WHERE deleted_at IS NULL AND parent_id IS NULL AND NOT storage.is_private_root(id);
