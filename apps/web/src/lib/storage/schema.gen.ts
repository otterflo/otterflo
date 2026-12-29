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
                     *     (case-insensitive, Unicode-normalized).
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
         *     tickets"). Everything in the node moves with it, deleted files and folders included, in
         *     one `move` event. Otherwise the reply is `403`, checked in this order: `forbidden` when
         *     the token can't write one of the roots, `cross_root_move` without a ticket, and
         *     `invalid_move_ticket` for a ticket that is malformed, expired, badly signed or for
         *     another move. Moves within one share root ignore `moveTicket`.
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
    "/v1/nodes/{nodeId}/download-link": {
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
         * A short-lived link that downloads one file without a token
         * @description For handing a file to something that can't send the access token. The web app puts the
         *     link in a drag (`DownloadURL`), so a file dragged out of the browser lands on the
         *     computer as a copy and stays where it is. See `contracts/access-token.md`, "Download
         *     links".
         *
         *     Needs `read` on the file's share root (`403 forbidden` otherwise). A folder, a deleted
         *     file, a file the token can't see or a `version` it doesn't have is `404 not_found`. The
         *     link is for the file at `version`, or at its latest version now. It works for 2 minutes,
         *     as often as asked. No body.
         */
        post: {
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
                /** @description The link */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["DownloadLink"];
                    };
                };
                403: components["responses"]["Error"];
                404: components["responses"]["Error"];
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/downloads/{ticket}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ticket: string;
            };
            cookie?: never;
        };
        /**
         * Download a file through a download link
         * @description Takes no access token: the ticket is the proof (`contracts/access-token.md`, "Download
         *     links"). An `Authorization` header is ignored.
         *
         *     Streams the version the ticket names, as `GET /v1/nodes/{nodeId}/content` does (one
         *     `Range: bytes=…` request is supported, `206`), with these headers:
         *     - `Content-Type`: the version's media type
         *     - `Content-Disposition: attachment; filename="<ASCII fallback>"; filename*=UTF-8''<the name, percent-encoded>`
         *     - `Cache-Control: private, no-store`
         *     - `X-Content-Type-Options: nosniff`
         *     - `Content-Security-Policy: sandbox; default-src 'none'`
         *     - `Referrer-Policy: no-referrer`
         *     - `ETag: "<contentHash>"`, `X-Otterflo-Version`
         *
         *     The name is the file's name now.
         *     `403 invalid_download_link` for a ticket that is malformed, badly signed or expired.
         *     `404 not_found` when the file was deleted since the link was made.
         *
         *     Front ends serve this route on their own origin at `/_downloads/{ticket}` (nginx in
         *     development; the host's rewrites in production), because Chromium may refuse a dragged
         *     download from another origin. The storage service logs this path without the ticket.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    ticket: string;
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
                403: components["responses"]["Error"];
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
         * @description Adds a new version with the old content and `restoredFrom` set. With `baseVersion`, only
         *     while that is still the file's newest version: if someone saved after it, the reply is
         *     `409` with the current version, as for a save, and nothing changed. Without it, the old
         *     content goes on top of whatever is there.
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
                        /** @description The version the client last saw (added 2026-12-26) */
                        baseVersion?: number;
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
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{nodeId}/undelete": {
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
         * Bring back a deleted file or folder
         * @description Added 2026-12-26. Puts a deleted node back into the folder it was in, wherever that folder
         *     is now, with everything that was deleted in the same change and nothing that had been
         *     deleted before. Ids, versions and their numbers are what they were. No body.
         *
         *     The name may be taken by now: then it gets a number before its ending, for files and
         *     folders alike (`plan.md` comes back as `plan 2.md`, or `plan 3.md`). A file's `updatedAt`
         *     and `updatedBy` are those of its last version: bringing it back isn't writing it. A
         *     folder's say when and by whom it was brought back; for a file only the event does.
         *
         *     Who may: anyone who may make a file in that folder now, and can `read` the share root the
         *     node was deleted in or deleted it themselves. What its person deleted doesn't count for an
         *     agent, only what it deleted itself, in the same run or with the same API key. A folder takes
         *     what was deleted in it along into another root, and can be shared after something in it was
         *     deleted, so being in the folder now isn't enough. Everyone else gets the `404 not_found` an
         *     unknown id gets, as for a node that isn't deleted and for a share root. So when two calls
         *     come at the same moment, one brings the node back and the other gets `404`; a client whose
         *     answer got lost asks `GET /v1/nodes/{nodeId}`.
         *
         *     `409`, with nothing changed:
         *     - `parent_gone`: the folder it was in is deleted, or a folder above that. Bring that one
         *       back first. A thing that went with its folder comes back with it, never on its own.
         *     - `too_large`: more than 2,000 files went with it.
         *     - `repo_folder`: the folder it was in is a GitHub repo now, or inside one (above).
         *
         *     `400 invalid` when something in it would end up more than 100 levels below its share root.
         *
         *     It is one change: one `restore` event, for the node itself, also for a folder
         *     (`contracts/change-events.md`, "Restores"). Everything that came back carries its `seq`,
         *     so `GET /v1/tree?since=` lists it all.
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
            requestBody?: never;
            responses: {
                /** @description The node, where it is now */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Node"];
                    };
                };
                400: components["responses"]["Error"];
                404: components["responses"]["Error"];
                409: components["responses"]["Error"];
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
         *     whether it was stored before or not, and the server does the same work either way, so
         *     neither the answer nor its timing tells anything about other team folders. Either way
         *     the chunk then counts as present for the token's person for 24 hours, and an unused
         *     chunk's 24 hours start again. While the same chunk is being deleted (an unused upload
         *     past 24 hours), the upload waits for that, up to 5 seconds, then answers `503`.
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
         *     minutes is `503`, and nothing is saved. Only so many commits read chunks back at once,
         *     per workspace and in all (by default 2 and 8 on each instance of the service): past
         *     that the reply is `503` with `Retry-After`.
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
         * @description See `contracts/change-events.md`. The token never goes in the URL: the client offers it
         *     as a second WebSocket subprotocol, `bearer.<token>`, next to `otterflo.feed`, and the
         *     server answers with `otterflo.feed` only.
         */
        get: {
            parameters: {
                query?: {
                    since?: string;
                    /**
                     * @deprecated
                     * @description The token in the URL, which proxies log. Still accepted for one more release, with a
                     *     warning in the server's log.
                     */
                    access_token?: string;
                };
                header: {
                    /** @description `otterflo.feed, bearer.<token>` */
                    "Sec-WebSocket-Protocol": string;
                };
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Switching protocols, with `Sec-WebSocket-Protocol: otterflo.feed` */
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
    "/v1/grep": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Search the text of files with a regular expression
         * @description Searches the latest version of each live text file under `under` (a folder, a share root
         *     or one file), or under every share root the token can `read` when `under` is absent, one
         *     line at a time. The product API's MCP tool `grep_files` calls it with the person's (or a
         *     run's) token (`contracts/search.md`).
         *
         *     - `under` must be a node the token can `read`: `404` when the token can't `list` its share
         *       root, `403` when it can list but not read it. Files in other roots are never looked at.
         *     - `pattern` is a regular expression in the Rust `regex` crate's syntax, which runs in time
         *       linear in the text (no look-around, no backreferences). A pattern that doesn't compile,
         *       or whose compiled form is over 1 MiB, is `400 invalid`. `ignoreCase` (default false).
         *       `^` and `$` match at the ends of each line.
         *     - Text files: at most 1 MiB, no NUL in the first 8 KiB, and not an image (SVG is text),
         *       audio, video, font, PDF or archive by media type. Invalid UTF-8 is read as U+FFFD. Other files count in
         *       `filesSkipped`.
         *     - Files are searched in tree order (shallowest first, then by name). At most one match
         *       per line: the first. `line` counts from 1, `column` is the character (code point) the
         *       match starts at, from 1. `text` is the line without its line ending, cut to 400
         *       characters around the match (`…` marks a cut).
         *     - Limits: `maxMatches` (1 to 1,000, default 100); 5,000 files looked at; 64 MiB read; 10
         *       seconds. Past one, the search stops and says which in `stoppedBy`, with `truncated: true`.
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
                        /** Format: uuid */
                        under?: string;
                        pattern: string;
                        /** @default false */
                        ignoreCase?: boolean;
                        /** @default 100 */
                        maxMatches?: number;
                    };
                };
            };
            responses: {
                /** @description The matches */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["GrepResult"];
                    };
                };
                400: components["responses"]["Error"];
                403: components["responses"]["Error"];
                404: components["responses"]["Error"];
            };
        };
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
            /**
             * Format: uuid
             * @description The agent run whose storage token made the change (the token's `run` claim, contracts/access-token.md); null otherwise, and on records from before runs were recorded. Taken from the token only: a `runId` in a request (the internal routes' `by` included) is ignored.
             */
            runId?: string | null;
            /** @description The device the change was made on, such as "Alex's Mac": the token's `dev` claim (contracts/access-token.md), which the product API sets only for the desktop app. Null otherwise, and on records from before devices were recorded. Taken from the token only: a `device` in a request (the internal routes' `by` included) is ignored. The web app shows "Claude Code on <device>" for a change with an agent and a device, and "<person> on <device>" for one with only a device. */
            device?: string | null;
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
        DownloadLink: {
            /** @description Goes in the path of `GET /v1/downloads/{ticket}` */
            ticket: string;
            /** @description `/v1/downloads/<ticket>`, on the storage service */
            path: string;
            /** @description The file's name */
            name: string;
            /** @description The version's media type, `application/octet-stream` when it has none */
            mediaType: string;
            size: number;
            /** @description The version the link downloads */
            version: number;
            /** Format: date-time */
            expiresAt: string;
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
        GrepResult: {
            matches: {
                /** Format: uuid */
                nodeId: string;
                /** @example /Marketing/plan.md */
                path: string;
                line: number;
                column: number;
                text: string;
            }[];
            /** @description Text files read and searched */
            filesSearched: number;
            /** @description Files left out as binary, larger than 1 MiB, or of a media type that isn't text */
            filesSkipped: number;
            bytesSearched: number;
            /** @description The search stopped before the end */
            truncated: boolean;
            /**
             * @description The limit that stopped it; null when every file was searched
             * @enum {string|null}
             */
            stoppedBy: "matches" | "files" | "bytes" | "time" | null;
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
