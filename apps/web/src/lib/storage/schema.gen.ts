// Generated from contracts/storage-api.yaml by scripts/generate-storage-types.mjs. Do not edit.

export interface paths {
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Liveness check */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description OK */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @constant */
                            status?: "ok";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tree": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The whole tree, the nodes changed since a cursor, or a listing of part of it
         * @description Without `since`: every node the token can list, plus the current cursor (`full: true`).
         *     With `since`: nodes created or changed after the cursor, and the ids of nodes removed:
         *     deleted, or moved into a share root the token can't list (`full: false`). This is what
         *     makes files appear instantly on every device.
         *
         *     With `under`, `depth`, `match` or `limit` the reply is a listing (`TreeListing`) instead:
         *     live nodes with their full paths, shallowest first, then by name, then by id, so a folder
         *     comes before what is in it. `under` lists what is in a folder or share root, without the
         *     folder itself; without `under` the listing starts at the top of the workspace, where the
         *     share roots the token can list are level 1. A listing can't be combined with `since`
         *     (`400`). An `under` the token can't list is `404`; a file is `400`.
         */
        get: {
            parameters: {
                query?: {
                    since?: string;
                    /** @description List what is in this folder (or share root). */
                    under?: string;
                    /**
                     * @description How many levels down: 1 is what is directly in `under` or, without `under`, the share
                     *     roots. Every level if absent.
                     */
                    depth?: number;
                    /**
                     * @description Only nodes whose name contains this text, compared the way names in a folder are
                     *     (case-insensitive, Unicode-normalised).
                     */
                    match?: string;
                    /** @description At most this many nodes; `truncated` says whether more matched. */
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The tree, or a listing when `under`, `depth`, `match` or `limit` is given */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TreeResponse"] | components["schemas"]["TreeListing"];
                    };
                };
                400: components["responses"]["Error"];
                404: components["responses"]["Error"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Find a node by path */
        get: {
            parameters: {
                query: {
                    path: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The node */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
                404: components["responses"]["Error"];
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a folder, or an empty file */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        parentId: string;
                        name: string;
                        /** @enum {string} */
                        kind: "folder" | "file";
                        mediaType?: string;
                    };
                };
            };
            responses: {
                /** @description Created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
                /** @description Invalid, or the parent is already 100 levels below its share root */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Error"];
                    };
                };
                409: components["responses"]["Error"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{nodeId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                nodeId: components["parameters"]["NodeId"];
            };
            cookie?: never;
        };
        /** One node */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The node */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
                404: components["responses"]["Error"];
            };
        };
        put?: never;
        post?: never;
        /** Delete (soft) a file or a folder and everything in it */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /**
         * Rename and/or move
         * @description Moving into a folder in another share root needs `write` on both roots and a move
         *     ticket from the product API in `moveTicket` (`contracts/access-token.md`, "Move
         *     tickets"). Everything in the node moves with it, in one `move` event. Otherwise the
         *     reply is `403`, checked in this order: `forbidden` when the token can't write one of
         *     the roots, `cross_root_move` without a ticket, and `invalid_move_ticket` for a ticket
         *     that is malformed, expired, badly signed or for another move. Moves within one share
         *     root ignore `moveTicket`.
         *     A move that puts a folder into itself or into a folder inside it, or that puts the node
         *     or anything in it more than 100 levels below its share root, is `400 invalid`.
         *     Share roots themselves are renamed through the internal API.
         */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        /** Format: uuid */
                        parentId?: string;
                        /** @description A move ticket for this move, needed only into another share root */
                        moveTicket?: string;
                    };
                };
            };
            responses: {
                /** @description The updated node */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
                400: components["responses"]["Error"];
                403: components["responses"]["Error"];
                409: components["responses"]["Error"];
            };
        };
        trace?: never;
    };
    "/v1/nodes/{nodeId}/content": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                nodeId: components["parameters"]["NodeId"];
            };
            cookie?: never;
        };
        /**
         * Read a file's content
         * @description Streams the content of the latest version, or of `version`. Supports a single
         *     `Range: bytes=…` request (206). Headers: `Content-Type` (the version's media type),
         *     `ETag: "<contentHash>"`, `X-Otterflo-Version`.
         */
        get: {
            parameters: {
                query?: {
                    version?: number;
                };
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The content */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": unknown;
                    };
                };
                /** @description Part of the content */
                206: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": unknown;
                    };
                };
            };
        };
        /**
         * Save new content for an existing file
         * @description The server chunks the body itself. Use this from the web app and the MCP server;
         *     sync clients use uploads + commit instead. `baseVersion` is the version the client
         *     last saw. If someone saved after it, the reply is `409` with the current version.
         *     The request's `Content-Type` becomes the version's media type. A body over 16 GiB is
         *     `413 too_large`.
         */
        put: {
            parameters: {
                query: {
                    baseVersion: number;
                };
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": unknown;
                };
            };
            responses: {
                /** @description Saved */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommitResult"];
                    };
                };
                /** @description Someone else saved first */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Conflict"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/files": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create a file with content
         * @description The server chunks the body. `Content-Type` becomes the media type. A body over 16 GiB
         *     is `413 too_large`; a parent already 100 levels below its share root is `400 invalid`.
         */
        post: {
            parameters: {
                query: {
                    parentId: string;
                    name: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": unknown;
                };
            };
            responses: {
                /** @description Created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommitResult"];
                    };
                };
                409: components["responses"]["Error"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{nodeId}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                nodeId: components["parameters"]["NodeId"];
            };
            cookie?: never;
        };
        /** A file's version history, newest first */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Versions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            versions?: components["schemas"]["Version"][];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{nodeId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                nodeId: components["parameters"]["NodeId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Rewind a file to an earlier version
         * @description Adds a new version with the old content and `restoredFrom` set.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description Restored */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommitResult"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{nodeId}/manifest": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                nodeId: components["parameters"]["NodeId"];
            };
            cookie?: never;
        };
        /** How a version is stored (for sync clients) */
        get: {
            parameters: {
                query?: {
                    version?: number;
                };
                header?: never;
                path: {
                    nodeId: components["parameters"]["NodeId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Manifest */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Manifest"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/uploads": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Ask which chunks the server is missing
         * @description Sync clients chunk files locally with `crates/otterflo-chunk`, then upload only what is
         *     missing. `missing` lists, once each, the chunks the workspace doesn't have and the ones
         *     the token may not know about (see "A chunk counts as present" above). At most 65,537
         *     chunks per request (`413 too_large`).
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        chunks: components["schemas"]["ChunkRef"][];
                    };
                };
            };
            responses: {
                /** @description The hashes to upload */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            missing?: string[];
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/chunks/{hash}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                hash: string;
            };
            cookie?: never;
        };
        /**
         * Download one chunk
         * @description Chunks never change, so responses carry `Cache-Control: private, max-age=31536000, immutable`.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    hash: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The chunk */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": unknown;
                    };
                };
            };
        };
        /**
         * Upload one chunk
         * @description The server checks that the body hashes to `hash` (`422 hash_mismatch` if not). `204`
         *     when the chunk was already stored and the token may know about it. Otherwise `201`,
         *     whether it was stored before or not, so the answer tells nothing about other team
         *     folders. Either way the chunk then counts as present for the token's person for 24
         *     hours. While the same chunk is being deleted (an unused upload past 24 hours), the
         *     upload waits for that, up to 5 seconds, then answers `503`.
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    hash: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/octet-stream": unknown;
                };
            };
            responses: {
                /** @description Stored */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Already stored */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                413: components["responses"]["Error"];
                422: components["responses"]["Error"];
                503: components["responses"]["Error"];
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/commit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Commit a new version from uploaded chunks or inline content
         * @description Either `nodeId` (an existing file) or `parentId` + `name` (a new file).
         *     Either `inline` (base64, at most 64 KiB) or `chunks` (all already uploaded).
         *     For a new file, `baseVersion` is null.
         *     `chunks` lists at most 65,537 chunks (a 16 GiB file cut at the chunker's 256 KiB
         *     minimum), each 1 byte to 4 MiB, and `size` is at most 16 GiB: `413 too_large`
         *     otherwise. A chunk may come up more than once, always with the same size. Chunks the
         *     token may not know about are `422 missing_chunks`, like ones not uploaded. The server
         *     reads each chunk back once to check `contentHash`; a commit that takes more than 10
         *     minutes is `503`, and nothing is saved.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["Commit"];
                };
            };
            responses: {
                /** @description New version of an existing file */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommitResult"];
                    };
                };
                /** @description New file */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CommitResult"];
                    };
                };
                /** @description Someone else saved first */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Conflict"];
                    };
                };
                413: components["responses"]["Error"];
                422: components["responses"]["Error"];
                503: components["responses"]["Error"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/feed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Live change feed (WebSocket)
         * @description See `contracts/change-events.md`. The token goes in `access_token`.
         */
        get: {
            parameters: {
                query: {
                    since?: string;
                    access_token: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Switching protocols */
                101: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/v1/workspaces": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create the storage side of a workspace */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        workspaceId: string;
                        name: string;
                    };
                };
            };
            responses: {
                /** @description Already existed (idempotent) */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/v1/workspaces/{workspaceId}/roots": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workspaceId: components["parameters"]["WorkspaceId"];
            };
            cookie?: never;
        };
        /** List the share roots */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: components["parameters"]["WorkspaceId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Roots */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            roots?: components["schemas"]["Node"][];
                        };
                    };
                };
            };
        };
        put?: never;
        /**
         * Create a share root (a team folder)
         * @description Idempotent when `rootId` is given and already exists.
         */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: components["parameters"]["WorkspaceId"];
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        rootId?: string;
                        name: string;
                        by?: components["schemas"]["Author"];
                    };
                };
            };
            responses: {
                /** @description Created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/internal/v1/workspaces/{workspaceId}/roots/{rootId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workspaceId: components["parameters"]["WorkspaceId"];
                rootId: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Archive a share root (soft delete) */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: components["parameters"]["WorkspaceId"];
                    rootId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Archived */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        options?: never;
        head?: never;
        /** Rename a share root */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: components["parameters"]["WorkspaceId"];
                    rootId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name: string;
                    };
                };
            };
            responses: {
                /** @description Renamed */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/internal/v1/workspaces/{workspaceId}/usage": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workspaceId: components["parameters"]["WorkspaceId"];
            };
            cookie?: never;
        };
        /** Bytes and files stored */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    workspaceId: components["parameters"]["WorkspaceId"];
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Usage */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description The latest versions of live files, plus `uploadingBytes` */
                            bytes: number;
                            /** @description Live files */
                            files: number;
                            /** @description Uploaded chunks no version uses yet. They are deleted 24 hours after upload. */
                            uploadingBytes: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Error: {
            error: {
                code: string;
                message: string;
            };
        };
        Author: {
            userId: string;
            name: string;
            agent?: null | {
                id: string;
                name: string;
            };
        };
        Node: {
            /** Format: uuid */
            id: string;
            /**
             * Format: uuid
             * @description null for share roots
             */
            parentId: string | null;
            /**
             * Format: uuid
             * @description The share root; equals id for a root
             */
            rootId: string;
            /** @enum {string} */
            kind: "folder" | "file";
            name: string;
            /** @example /Marketing/plan.md */
            path: string;
            /** @description Bytes; null for folders */
            size?: number | null;
            /** @description Latest version; null for folders */
            version?: number | null;
            mediaType?: string | null;
            contentHash?: string | null;
            /** Format: date-time */
            createdAt?: string;
            /** Format: date-time */
            updatedAt: string;
            updatedBy: components["schemas"]["Author"];
        };
        TreeResponse: {
            cursor: string;
            full: boolean;
            nodes: components["schemas"]["Node"][];
            /**
             * @description Ids of nodes deleted, or moved into a share root the token can't list, since the
             *     cursor (always empty when `full`)
             */
            removed: string[];
        };
        /** @description `GET /v1/tree` with `under`, `depth`, `match` or `limit` */
        TreeListing: {
            /** @description The journal position the listing was read at */
            cursor: string;
            /** @description Live nodes with their full paths, shallowest first, then by name, then by id */
            nodes: components["schemas"]["Node"][];
            /** @description More nodes matched than `limit` */
            truncated: boolean;
        };
        Version: {
            /** Format: uuid */
            nodeId: string;
            version: number;
            size: number;
            contentHash: string;
            mediaType?: string | null;
            /** Format: date-time */
            createdAt: string;
            createdBy: components["schemas"]["Author"];
            restoredFrom?: number | null;
        };
        CommitResult: {
            node: components["schemas"]["Node"];
            version: components["schemas"]["Version"];
        };
        Conflict: {
            error: {
                /** @constant */
                code?: "conflict";
                message?: string;
            };
            current: components["schemas"]["Version"];
        };
        ChunkRef: {
            hash: string;
            size: number;
        };
        Manifest: {
            /** Format: uuid */
            nodeId: string;
            version: number;
            size: number;
            contentHash: string;
            inline?: string | null;
            chunks?: {
                hash: string;
                size: number;
                offset: number;
            }[];
        };
        Commit: {
            /** Format: uuid */
            nodeId?: string;
            /** Format: uuid */
            parentId?: string;
            name?: string;
            baseVersion?: number | null;
            size: number;
            mediaType?: string;
            /** @description Optional; the server verifies it when given */
            contentHash?: string;
            inline?: string;
            chunks?: components["schemas"]["ChunkRef"][];
        };
    };
    responses: {
        /** @description Error */
        Error: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
    };
    parameters: {
        NodeId: string;
        WorkspaceId: string;
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
