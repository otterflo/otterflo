-- Private roots (contracts/access-token.md, "Private roots"): a share root a token reaches only by
-- naming it; `"*"` never does. A chat's own files live in one (contracts/product-api.md, "Pasting
-- and dropping files into a message"), and a person's My files will. A private root is known by its
-- id: a version-8 UUID, which the product API makes only for private roots and never for a team
-- folder, so every instance of the service tells them apart with no lookup and no cache.
-- Additive only: a binary older than this still runs against it (and treats them as any root).
CREATE FUNCTION storage.is_private_root(root uuid) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    RETURN substr(root::text, 15, 1) = '8';
