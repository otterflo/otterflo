-- Moving a folder into another share root moves the deleted nodes in it too, so walking a
-- folder's children, deleted or not, uses this index (`nodes_children` holds live ones only).
-- Additive only.
CREATE INDEX nodes_by_parent ON storage.nodes (parent_id);
