import { describe, expect, it, vi } from "vitest";
import { isApiError } from "@/lib/http/errors";
import { jsonResponse, node } from "@/test/fixtures";
import { ConflictError, createStorageClient } from "../client";
import type { StorageCredentials } from "../token-manager";
import type { CommitResult, Version } from "../types";

function fakeTokens() {
  let issued = 0;
  let current: string | null = null;
  return {
    getToken: vi.fn(async (): Promise<StorageCredentials> => {
      current ??= `token-${++issued}`;
      return { token: current, storageUrl: "http://localhost:4303", expiresAt: Infinity, refreshAt: Infinity };
    }),
    invalidate: vi.fn((token?: string) => {
      if (token === undefined || token === current) current = null;
    }),
  };
}

function setup(...responses: Response[]) {
  const tokens = fakeTokens();
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  const storage = createStorageClient({ tokens, fetch });
  const call = (i = 0) => {
    const [url, init] = fetch.mock.calls[i]!;
    return { url: String(url), init: init!, headers: new Headers(init!.headers) };
  };
  return { storage, tokens, fetch, call };
}

const version = (n: number, extra: Partial<Version> = {}): Version => ({
  nodeId: "plan",
  version: n,
  size: 12,
  contentHash: "b".repeat(64),
  mediaType: "text/markdown",
  createdAt: "2026-11-21T12:00:00.000Z",
  createdBy: { userId: "u_sam", name: "Sam Taylor", agent: null },
  restoredFrom: null,
  ...extra,
});

const commit = (n: number): CommitResult => ({
  node: node({ id: "plan", name: "plan.md", version: n }),
  version: version(n),
});

describe("storage client", () => {
  it("sends the access token to the storage URL from the token", async () => {
    const { storage, call } = setup(jsonResponse({ cursor: "5", full: true, nodes: [], removed: [] }));
    const tree = await storage.getTree();
    expect(tree.cursor).toBe("5");
    expect(call().url).toBe("http://localhost:4303/v1/tree");
    expect(call().headers.get("Authorization")).toBe("Bearer token-1");
  });

  it("asks for the changes since a cursor", async () => {
    const { storage, call } = setup(jsonResponse({ cursor: "9", full: false, nodes: [], removed: ["x"] }));
    expect((await storage.getTree("5")).removed).toEqual(["x"]);
    expect(call().url).toBe("http://localhost:4303/v1/tree?since=5");
  });

  it("drops a rejected token and retries once with a fresh one", async () => {
    const { storage, tokens, fetch, call } = setup(
      new Response(JSON.stringify({ error: { code: "unauthorized", message: "Token expired" } }), { status: 401 }),
      jsonResponse(node({ id: "plan", name: "plan.md" })),
    );
    await storage.getNode("plan");
    expect(tokens.invalidate).toHaveBeenCalledWith("token-1");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(call(1).headers.get("Authorization")).toBe("Bearer token-2");
  });

  it("gives up after the second 401", async () => {
    const unauthorized = () => new Response(JSON.stringify({ error: { code: "unauthorized", message: "No" } }), { status: 401 });
    const { storage, fetch } = setup(unauthorized(), unauthorized());
    await expect(storage.getNode("plan")).rejects.toMatchObject({ status: 401, code: "unauthorized", service: "storage" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("encodes paths and names", async () => {
    const { storage, call } = setup(
      jsonResponse(node({ id: "q", name: "Q4 pipeline.csv" })),
      jsonResponse(commit(1), { status: 201 }),
    );
    await storage.resolve("/Sales/Q4 pipeline & notes.csv");
    expect(call(0).url).toBe("http://localhost:4303/v1/resolve?path=%2FSales%2FQ4%20pipeline%20%26%20notes.csv");

    await storage.createFile({ parentId: "s", name: "a&b.md", body: "# Hi", mediaType: "text/markdown" });
    expect(call(1).url).toBe("http://localhost:4303/v1/files?parentId=s&name=a%26b.md");
    expect(call(1).init.method).toBe("POST");
    expect(call(1).headers.get("Content-Type")).toBe("text/markdown");
    expect(call(1).init.body).toBe("# Hi");
  });

  it("creates, renames, moves and deletes nodes", async () => {
    const { storage, call } = setup(
      jsonResponse(node({ id: "f", name: "Drafts" }), { status: 201 }),
      jsonResponse(node({ id: "f", name: "Old drafts" })),
      new Response(null, { status: 204 }),
    );
    await storage.createNode({ parentId: "m", name: "Drafts", kind: "folder" });
    expect(call(0).url).toBe("http://localhost:4303/v1/nodes");
    expect(JSON.parse(call(0).init.body as string)).toEqual({ parentId: "m", name: "Drafts", kind: "folder" });
    expect(call(0).headers.get("Content-Type")).toBe("application/json");

    await storage.updateNode("f", { name: "Old drafts", parentId: "m-launch" });
    expect(call(1).init.method).toBe("PATCH");
    expect(JSON.parse(call(1).init.body as string)).toEqual({ name: "Old drafts", parentId: "m-launch" });

    await expect(storage.deleteNode("f")).resolves.toBeUndefined();
    expect(call(2).init.method).toBe("DELETE");
    expect(call(2).url).toBe("http://localhost:4303/v1/nodes/f");
  });

  it("reads content with its version, media type and hash", async () => {
    const { storage, call } = setup(
      new Response("# Launch plan", {
        headers: { "Content-Type": "text/markdown", "X-Otterflo-Version": "3", ETag: `"${"c".repeat(64)}"` },
      }),
      new Response("old", { headers: { "Content-Type": "text/markdown", "X-Otterflo-Version": "1" } }),
    );
    const latest = await storage.getText("plan");
    expect(latest).toEqual({ text: "# Launch plan", version: 3, mediaType: "text/markdown", contentHash: "c".repeat(64) });
    expect(call(0).url).toBe("http://localhost:4303/v1/nodes/plan/content");

    const old = await storage.getContent("plan", { version: 1 });
    expect(call(1).url).toBe("http://localhost:4303/v1/nodes/plan/content?version=1");
    expect(old.version).toBe(1);
    expect(old.contentHash).toBeNull();
    expect(await old.blob.text()).toBe("old");
  });

  it("saves with the base version and the media type", async () => {
    const { storage, call } = setup(jsonResponse(commit(4)));
    const result = await storage.saveContent("plan", "# New plan", { baseVersion: 3, mediaType: "text/markdown" });
    expect(result.version.version).toBe(4);
    expect(call().url).toBe("http://localhost:4303/v1/nodes/plan/content?baseVersion=3");
    expect(call().init.method).toBe("PUT");
    expect(call().headers.get("Content-Type")).toBe("text/markdown");
  });

  it("turns a stale save into a ConflictError with the current version", async () => {
    const current = version(5, { createdBy: { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } } });
    const { storage } = setup(
      jsonResponse({ error: { code: "conflict", message: "Someone saved first" }, current }, { status: 409 }),
    );
    const error = await storage.saveContent("plan", "mine", { baseVersion: 3 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ status: 409, code: "conflict", message: "Someone saved first", current });
  });

  it("reports a taken name as an error with its code", async () => {
    const { storage } = setup(
      jsonResponse({ error: { code: "name_taken", message: "A file with this name exists" } }, { status: 409 }),
    );
    const error = await storage.createFile({ parentId: "m", name: "brief.md", body: "" }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ConflictError);
    expect(isApiError(error, "name_taken")).toBe(true);
  });

  it("lists versions and rewinds", async () => {
    const { storage, call } = setup(jsonResponse({ versions: [version(2), version(1)] }), jsonResponse(commit(3)));
    expect((await storage.listVersions("plan")).map((v) => v.version)).toEqual([2, 1]);
    expect(call(0).url).toBe("http://localhost:4303/v1/nodes/plan/versions");

    const result = await storage.restore("plan", 1);
    expect(result.version.version).toBe(3);
    expect(call(1).url).toBe("http://localhost:4303/v1/nodes/plan/restore");
    expect(JSON.parse(call(1).init.body as string)).toEqual({ version: 1 });
  });

  it("rewinds only the version it was told about, and says which one is there otherwise", async () => {
    const { storage, call } = setup(
      jsonResponse(commit(4)),
      jsonResponse({ error: { code: "conflict", message: "The file changed: the current version is 5" }, current: version(5) }, { status: 409 }),
    );
    expect((await storage.restore("plan", 1, { baseVersion: 3 })).version.version).toBe(4);
    expect(JSON.parse(call(0).init.body as string)).toEqual({ version: 1, baseVersion: 3 });

    const error = await storage.restore("plan", 1, { baseVersion: 4 }).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).current.version).toBe(5);
  });

  it("brings back a deleted node, under the name it has now", async () => {
    const { storage, call } = setup(jsonResponse(node({ id: "plan", name: "plan 2.md", version: 3 }), { status: 201 }));
    const back = await storage.undelete("plan");
    expect(back).toMatchObject({ id: "plan", name: "plan 2.md", version: 3 });
    expect(call().url).toBe("http://localhost:4303/v1/nodes/plan/undelete");
    expect(call().init.method).toBe("POST");
    expect(call().init.body).toBeUndefined();
  });

  it("says why something can't come back", async () => {
    const refusal = (status: number, code: string) => jsonResponse({ error: { code, message: code } }, { status });
    const { storage } = setup(refusal(409, "parent_gone"), refusal(404, "not_found"));
    const gone = await storage.undelete("plan").catch((thrown: unknown) => thrown);
    expect(gone).not.toBeInstanceOf(ConflictError);
    expect(isApiError(gone, "parent_gone")).toBe(true);
    await expect(storage.undelete("plan")).rejects.toMatchObject({ status: 404, code: "not_found", service: "storage" });
  });

  it("explains errors without a JSON body, and unreachable services", async () => {
    const { storage, fetch } = setup(new Response("Bad gateway", { status: 502, statusText: "Bad Gateway" }));
    await expect(storage.getNode("x")).rejects.toMatchObject({ status: 502, code: "server_error" });

    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(storage.getNode("x")).rejects.toMatchObject({ status: 0, code: "network_error", service: "storage" });
  });
});

describe("uploadFile (with progress)", () => {
  /** A fake XMLHttpRequest that answers each request with the next status and body. */
  function fakeXhr(answers: Array<{ status: number; body: unknown; progress?: number[] }>) {
    const sent: Array<{ url: string; headers: Record<string, string>; body: Blob }> = [];
    const make = () => {
      const request = {
        url: "",
        headers: {} as Record<string, string>,
        status: 0,
        responseText: "",
        upload: { onprogress: null as ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null },
        onload: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        open(_method: string, url: string) {
          request.url = url;
        },
        setRequestHeader(name: string, value: string) {
          request.headers[name] = value;
        },
        getResponseHeader: (name: string) => (name === "Content-Type" ? "application/json" : null),
        abort() {
          request.onabort?.();
        },
        send(body: Blob) {
          sent.push({ url: request.url, headers: request.headers, body });
          const answer = answers.shift()!;
          queueMicrotask(() => {
            for (const loaded of answer.progress ?? []) request.upload.onprogress?.({ loaded, total: 100, lengthComputable: true });
            request.status = answer.status;
            request.responseText = JSON.stringify(answer.body);
            request.onload?.();
          });
        },
      };
      return request;
    };
    return { make, sent };
  }

  const committed = { node: node({ id: "n1", name: "shot.png" }), version: { version: 1 } };

  it("posts the file with the token, reports progress, and answers the commit", async () => {
    const tokens = fakeTokens();
    const xhr = fakeXhr([{ status: 201, body: committed, progress: [30, 100] }]);
    const storage = createStorageClient({ tokens, fetch: vi.fn(), xhr: xhr.make });
    const progress: number[] = [];
    const result = await storage.uploadFile({
      parentId: "p1",
      name: "shot.png",
      body: new Blob(["x"]),
      mediaType: "image/png",
      onProgress: (share) => progress.push(share),
    });
    expect(result.node.id).toBe("n1");
    expect(progress).toEqual([0.3, 1, 1]);
    expect(xhr.sent[0]).toMatchObject({
      url: "http://localhost:4303/v1/files?parentId=p1&name=shot.png",
      headers: { Authorization: "Bearer token-1", "Content-Type": "image/png" },
    });
  });

  it("tries once more with a new token after a 401, and turns a refusal into the storage service's error", async () => {
    const tokens = fakeTokens();
    const xhr = fakeXhr([
      { status: 401, body: { error: { code: "unauthorized", message: "expired" } } },
      { status: 403, body: { error: { code: "plan_limit", message: "This plan's Otterflo Cloud storage is full" } } },
    ]);
    const storage = createStorageClient({ tokens, fetch: vi.fn(), xhr: xhr.make });
    const error = await storage.uploadFile({ parentId: "p1", name: "a.png", body: new Blob(["x"]) }).catch((e: unknown) => e);
    expect(isApiError(error, "plan_limit")).toBe(true);
    expect(xhr.sent.map((s) => s.headers.Authorization)).toEqual(["Bearer token-1", "Bearer token-2"]);
  });

  it("stops when its signal is aborted", async () => {
    const tokens = fakeTokens();
    const controller = new AbortController();
    controller.abort();
    const storage = createStorageClient({ tokens, fetch: vi.fn(), xhr: fakeXhr([]).make });
    await expect(storage.uploadFile({ parentId: "p1", name: "a.png", body: new Blob(["x"]), signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
