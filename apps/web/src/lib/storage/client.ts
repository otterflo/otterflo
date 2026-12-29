import { ApiError, errorFromResponse, networkError } from "@/lib/http/errors";
import type { StorageCredentials } from "./token-manager";
import type {
  CommitResult,
  ConflictBody,
  CreateNodeInput,
  DownloadLink,
  StorageNode,
  TreeResponse,
  UpdateNodeInput,
  Version,
} from "./types";

/** Where the client gets tokens: a `StorageTokenManager`. */
export interface StorageTokenSource {
  getToken(): Promise<StorageCredentials>;
  invalidate(token?: string): void;
}

export interface StorageClientOptions {
  tokens: StorageTokenSource;
  fetch?: typeof fetch;
  /** Makes the request an upload with progress uses (the browser's XMLHttpRequest; tests pass a fake). */
  xhr?: () => UploadRequest;
}

/** The part of XMLHttpRequest an upload with progress uses. */
export interface UploadRequest {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: Blob): void;
  abort(): void;
  status: number;
  responseText: string;
  getResponseHeader(name: string): string | null;
  upload: { onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
}

/** An upload with progress: `onProgress` gets the share sent, 0 to 1. */
export interface UploadFileInput {
  parentId: string;
  name: string;
  body: Blob;
  mediaType?: string;
  onProgress?: (share: number) => void;
  signal?: AbortSignal;
}

/** Someone saved after `baseVersion`: `current` is the version now on the server. */
export class ConflictError extends ApiError {
  override name = "ConflictError";
  readonly current: Version;

  constructor(message: string, current: Version, body: unknown) {
    super("storage", 409, "conflict", message, body);
    this.current = current;
  }
}

export interface FileContent {
  blob: Blob;
  /** `X-Otterflo-Version`. */
  version: number | null;
  /** The version's media type (`Content-Type`). */
  mediaType: string | null;
  /** BLAKE3 of the whole file, from the `ETag`. */
  contentHash: string | null;
}

export interface TextContent extends Omit<FileContent, "blob"> {
  text: string;
}

export interface ReadOptions {
  /** A past version; the latest when omitted. */
  version?: number;
  signal?: AbortSignal;
}

export type FileBody = Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | string;

/**
 * Client for the storage service's public routes (contracts/storage-api.yaml). Every request
 * carries the workspace's access token; a `401` drops the token and retries once with a
 * fresh one. Failures throw `ApiError` (`ConflictError` for a stale save).
 */
export function createStorageClient({ tokens, fetch: fetchImpl, xhr }: StorageClientOptions) {
  const doFetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const newRequest = xhr ?? (() => new XMLHttpRequest() as unknown as UploadRequest);

  /** POST /v1/files over XMLHttpRequest, for its upload progress (fetch has none); a 401 retries once. */
  async function uploadFile(input: UploadFileInput, retryOnUnauthorized = true): Promise<CommitResult> {
    const credentials = await tokens.getToken();
    const path = `/v1/files?parentId=${encodeURIComponent(input.parentId)}&name=${encodeURIComponent(input.name)}`;
    const response = await new Promise<Response>((resolve, reject) => {
      const request = newRequest();
      const onAbort = () => request.abort();
      if (input.signal?.aborted) return reject(new DOMException("The upload was stopped.", "AbortError"));
      input.signal?.addEventListener("abort", onAbort, { once: true });
      const done = () => input.signal?.removeEventListener("abort", onAbort);
      request.open("POST", credentials.storageUrl + path);
      request.setRequestHeader("Authorization", `Bearer ${credentials.token}`);
      request.setRequestHeader("Content-Type", input.mediaType || "application/octet-stream");
      request.setRequestHeader("Accept", "application/json");
      request.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) input.onProgress?.(Math.min(1, event.loaded / event.total));
      };
      request.onload = () => {
        done();
        const type = request.getResponseHeader("Content-Type");
        resolve(new Response(request.responseText, { status: request.status, headers: type ? { "Content-Type": type } : {} }));
      };
      request.onerror = () => {
        done();
        reject(networkError("storage", new Error("The upload didn't reach the storage service.")));
      };
      request.onabort = () => {
        done();
        reject(new DOMException("The upload was stopped.", "AbortError"));
      };
      request.send(input.body);
    });
    if (response.status === 401 && retryOnUnauthorized) {
      tokens.invalidate(credentials.token);
      return uploadFile(input, false);
    }
    if (!response.ok) throw await errorFromResponse("storage", response);
    input.onProgress?.(1);
    return (await response.json()) as CommitResult;
  }

  async function send(path: string, init: RequestInit = {}, retryOnUnauthorized = true): Promise<Response> {
    const credentials = await tokens.getToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${credentials.token}`);

    let response: Response;
    try {
      response = await doFetch(credentials.storageUrl + path, { ...init, headers });
    } catch (cause) {
      if (init.signal?.aborted) throw cause;
      throw networkError("storage", cause);
    }

    if (response.status === 401 && retryOnUnauthorized) {
      tokens.invalidate(credentials.token);
      return send(path, init, false);
    }
    return response;
  }

  async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await send(path, withAccept(init));
    if (!response.ok) throw await errorFromResponse("storage", response);
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async function commit(path: string, init: RequestInit): Promise<CommitResult> {
    const response = await send(path, withAccept(init));
    if (response.status === 409) {
      const error = await errorFromResponse("storage", response);
      const current = (error.body as Partial<ConflictBody> | undefined)?.current;
      if (current) throw new ConflictError(error.message, current, error.body);
      throw error;
    }
    if (!response.ok) throw await errorFromResponse("storage", response);
    return (await response.json()) as CommitResult;
  }

  async function read(nodeId: string, options: ReadOptions = {}): Promise<FileContent> {
    const query = options.version === undefined ? "" : `?version=${options.version}`;
    const response = await send(`${node(nodeId)}/content${query}`, { signal: options.signal });
    if (!response.ok) throw await errorFromResponse("storage", response);
    const blob = await response.blob();
    const version = Number(response.headers.get("X-Otterflo-Version"));
    return {
      blob,
      version: Number.isInteger(version) && version > 0 ? version : null,
      mediaType: response.headers.get("Content-Type") || blob.type || null,
      contentHash: etagHash(response.headers.get("ETag")),
    };
  }

  return {
    /** The whole tree (`full`), or what changed after `since`. */
    getTree: (since?: string | null) =>
      json<TreeResponse>(since ? `/v1/tree?since=${encodeURIComponent(since)}` : "/v1/tree"),

    /** Finds a node by path, such as `/Marketing/plan.md`. */
    resolve: (path: string) => json<StorageNode>(`/v1/resolve?path=${encodeURIComponent(path)}`),

    /** Creates a folder, or an empty file (version 1). */
    createNode: (input: CreateNodeInput) => json<StorageNode>("/v1/nodes", jsonBody("POST", input)),

    getNode: (nodeId: string) => json<StorageNode>(node(nodeId)),

    /** Renames, or moves within the same share root (`403 cross_root_move` otherwise). */
    updateNode: (nodeId: string, input: UpdateNodeInput) => json<StorageNode>(node(nodeId), jsonBody("PATCH", input)),

    /** Soft-deletes a file, or a folder and everything in it. */
    deleteNode: (nodeId: string) => json<void>(node(nodeId), { method: "DELETE" }),

    /** A file's content: the latest version, or `options.version`. */
    getContent: read,

    /** A file's content as UTF-8 text. */
    getText: async (nodeId: string, options?: ReadOptions): Promise<TextContent> => {
      const { blob, ...rest } = await read(nodeId, options);
      return { ...rest, text: await blob.text() };
    },

    /**
     * Saves new content. `baseVersion` is the version the client last saw; if someone saved
     * after it, this throws `ConflictError` with the current version.
     */
    saveContent: (nodeId: string, body: FileBody, options: { baseVersion: number; mediaType?: string }) =>
      commit(`${node(nodeId)}/content?baseVersion=${options.baseVersion}`, {
        method: "PUT",
        headers: { "Content-Type": options.mediaType || "application/octet-stream" },
        body: body as BodyInit,
      }),

    /** Creates a file with content. A taken name fails with `409 name_taken`. */
    createFile: (input: { parentId: string; name: string; body: FileBody; mediaType?: string }) =>
      commit(`/v1/files?parentId=${encodeURIComponent(input.parentId)}&name=${encodeURIComponent(input.name)}`, {
        method: "POST",
        headers: { "Content-Type": input.mediaType || "application/octet-stream" },
        body: input.body as BodyInit,
      }),

    /** Creates a file with content, saying how much is sent as it goes. A taken name fails with `409 name_taken`. */
    uploadFile: (input: UploadFileInput) => uploadFile(input),

    /** A file's versions, newest first. */
    listVersions: async (nodeId: string): Promise<Version[]> =>
      (await json<{ versions: Version[] }>(`${node(nodeId)}/versions`)).versions,

    /**
     * A 2-minute link that downloads the file without a token (`contracts/access-token.md`,
     * "Download links"): for a drag out of the browser. Pinned to `version`, else the latest.
     */
    createDownloadLink: (nodeId: string, options: { version?: number; signal?: AbortSignal } = {}) =>
      json<DownloadLink>(`${node(nodeId)}/download-link${options.version === undefined ? "" : `?version=${options.version}`}`, {
        method: "POST",
        signal: options.signal,
      }),

    /**
     * Rewinds a file to an earlier version. This adds a new version with the old content. With
     * `baseVersion` (the version the client last saw), a save in between throws `ConflictError`
     * with the current version, as for `saveContent`; without it, the old content covers that too.
     */
    restore: (nodeId: string, version: number, options: { baseVersion?: number } = {}) =>
      commit(`${node(nodeId)}/restore`, jsonBody("POST", { version, baseVersion: options.baseVersion })),

    /**
     * Brings back a deleted file or folder, with everything that went with it, and answers it as
     * it is now: in the folder it was in, under its name or, if that was taken, with a number.
     *
     * Fails with `409 parent_gone` when that folder is deleted too (bring it back first),
     * `409 too_large` for more than 2,000 files, `409 repo_folder` when it is a GitHub repo now,
     * and `404 not_found` when nothing is deleted under this id or the person may not bring it back.
     */
    undelete: (nodeId: string) => json<StorageNode>(`${node(nodeId)}/undelete`, { method: "POST" }),
  };
}

export type StorageClient = ReturnType<typeof createStorageClient>;

function node(nodeId: string): string {
  return `/v1/nodes/${encodeURIComponent(nodeId)}`;
}

function jsonBody(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function withAccept(init: RequestInit): RequestInit {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  return { ...init, headers };
}

/** `"<hash>"` or `W/"<hash>"` to `<hash>`. */
function etagHash(etag: string | null): string | null {
  if (!etag) return null;
  return etag.replace(/^W\//, "").replace(/^"|"$/g, "") || null;
}
