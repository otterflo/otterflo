import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import { ApiError } from "@/lib/http/errors";
import type { StorageClient } from "@/lib/storage/client";
import type { Version } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { changesKeys } from "@/features/github/changes/api";
import { settingsKeys } from "@/features/settings/api";
import { changeReader } from "../change-reader";

/** A design and a page in Marketing, and the company's brand kit, as the tree has them. */
function app({ manifest = "{}", assets = {} }: { manifest?: string; assets?: Record<string, Partial<TreeNode>> } = {}) {
  const node = (id: string, parentId: string | null, name: string, more: Partial<TreeNode> = {}): TreeNode => ({
    id,
    parentId,
    rootId: "marketing",
    kind: "folder",
    name,
    path: name,
    updatedAt: "2026-12-26T09:00:00.000Z",
    updatedBy: { userId: "u_alex", name: "Alex Morgan", agent: null },
    ...more,
  });
  const file = { kind: "file", version: 3, size: 30 } as const;
  const state = loadTree(emptyTree, {
    full: true,
    cursor: "1",
    removed: [],
    nodes: [
      node("marketing", null, "Marketing"),
      node("page", "marketing", "launch.md", file),
      node("design", "marketing", "Bracket"),
      node("manifest", "design", "design.json", file),
      node("shot", "design", "preview.png", file),
      node("artboards", "design", "artboards"),
      node("home", "artboards", "home.html", file),
      node("assets", "design", "assets"),
      ...Object.entries(assets).map(([name, more]) => node(name, "assets", name, { ...file, ...more })),
      node("general", null, "General"),
      node("company", "general", "Company"),
      node("brand", "company", "brand"),
      node("tokens", "brand", "tokens.json", file),
      node("own", "marketing", "own kit"),
      node("own-tokens", "own", "tokens.json", file),
    ],
  });
  const asked: string[] = [];
  const versionsOf = (nodeId: string): Version[] => [3, 2, 1].map((version) => ({ nodeId, version, size: version * 10, contentHash: "", mediaType: null, createdAt: `2026-12-26T0${version}:00:00.000Z`, createdBy: { userId: "u_alex", name: "Alex Morgan" }, restoredFrom: null }));
  const answer = <T,>(call: string, value: () => T): Promise<T> => {
    asked.push(call);
    return Promise.resolve().then(value);
  };
  const storage = {
    listVersions: (nodeId: string) => answer(`versions ${nodeId}`, () => versionsOf(nodeId)),
    getText: (nodeId: string, { version }: { version: number }) =>
      answer(`text ${nodeId} ${version}`, () => {
        if (nodeId === "gone") throw new ApiError("storage", 404, "not_found", "Node not found");
        if (nodeId === "closed") throw new ApiError("storage", 403, "forbidden", "No access");
        if (nodeId === "away") throw new ApiError("storage", 503, "unavailable", "Try again");
        const kit = (value: string) => JSON.stringify({ colors: [{ id: "main", name: "Main", value }] });
        const texts: Record<string, string> = { manifest, tokens: kit("#1f6f5c"), "own-tokens": kit("#aa3300") };
        return { text: texts[nodeId] ?? `${nodeId} ${version}`, version, mediaType: null, contentHash: null };
      }),
    getContent: (nodeId: string, { version }: { version: number }) => {
      const mediaType = nodeId === "deck" ? "application/pdf" : nodeId.endsWith(".txt") ? "text/plain" : "image/png";
      return answer(`content ${nodeId} ${version}`, () => ({ blob: new Blob(["x"], { type: mediaType }), version, mediaType, contentHash: null }));
    },
  } as unknown as StorageClient;
  const queryClient = new QueryClient();
  queryClient.setQueryData(queryKeys.members("w1"), [{ userId: "u_riley", name: "Riley Moore" }]);
  queryClient.setQueryData(settingsKeys.agents("w1"), [{ id: "otterflo", name: "otterflo", displayName: "Otterflo" }]);
  return { asked, queryClient, reader: changeReader({ storage, tree: { getState: () => state }, workspaceId: "w1", queryClient }) };
}

describe("reading for a picture", () => {
  it("knows how large the newest version is without asking, and asks once for the others", async () => {
    const { reader, asked } = app();
    expect(await reader.size("page", 3)).toBe(30);
    expect(asked).toEqual([]);
    expect(await Promise.all([reader.size("page", 1), reader.size("page", 2), reader.size("page", 9)])).toEqual([10, 20, null]);
    expect(asked).toEqual(["versions page"]);
  });

  it("reads each version once, however often it is asked for", async () => {
    const { reader, asked } = app();
    expect(await Promise.all([reader.text("page", 2), reader.text("page", 2)])).toEqual(["page 2", "page 2"]);
    expect(await reader.text("page", 2)).toBe("page 2");
    expect(asked).toEqual(["text page 2"]);
  });

  it("has nothing for what isn't there or isn't theirs, and passes on that the service is away", async () => {
    const { reader } = app();
    expect(await reader.text("gone", 1)).toBeNull();
    expect(await reader.text("closed", 1)).toBeNull();
    await expect(reader.text("away", 1)).rejects.toThrow("Try again");
  });

  it("gives an image only when it is one", async () => {
    const { reader } = app();
    expect(await reader.blob("hero", 1, "hero.png")).toBeInstanceOf(Blob);
    expect(await reader.blob("deck", 1, "deck.pdf")).toBeNull();
  });

  it("finds the picture of a model, and none for a design of artboards", async () => {
    const model = app({ manifest: '{"kind":"cad"}' });
    expect(await model.reader.drawnPicture("design")).toMatchObject({ nodeId: "shot", versions: [{ version: 3 }, { version: 2 }, { version: 1 }] });
    const boards = app();
    expect(await boards.reader.drawnPicture("design")).toBeNull();
    expect(boards.asked).toEqual(["text manifest 3"]);
    expect(await boards.reader.drawnPicture("nowhere")).toBeNull();
  });

  describe("what an artboard is drawn with", () => {
    const home = { nodeId: "home", path: "/Marketing/Bracket/artboards/home.html" };
    const html = '<img src="../assets/logo.png"><div style="background: url(../assets/our%20team.jpg)">../assets/notes.txt</div>';

    it("is its design's images, only those it uses, and the company's colors", async () => {
      const { reader, asked } = app({ assets: { "logo.png": {}, "our team.jpg": {}, "other.png": {} } });
      const { css, images } = await reader.dress(home, html);
      expect([...images.keys()].sort()).toEqual(["logo.png", "our team.jpg"]);
      expect(css).toContain("--brand-color-main: #1f6f5c;");
      expect(asked.filter((each) => each.startsWith("content")).sort()).toEqual(["content logo.png 3", "content our team.jpg 3"]);
    });

    it("is the design's own kit where it has one", async () => {
      const { reader } = app({ manifest: '{"brandKit":"/Marketing/own kit"}' });
      expect((await reader.dress(home, html)).css).toContain("--brand-color-main: #aa3300;");
    });

    it("leaves out what is too large for a glance, and what is no picture", async () => {
      const { reader, asked } = app({ assets: { "logo.png": { size: 3 * 1024 * 1024 + 1 }, "notes.txt": {} } });
      expect((await reader.dress(home, html)).images.size).toBe(0);
      expect(asked).not.toContain("content logo.png 3");
    });

    it("is found by the place of an artboard that is gone, and is empty when the design is gone too", async () => {
      const { reader, asked } = app({ assets: { "logo.png": {} } });
      expect((await reader.dress({ nodeId: "gone", path: "/Marketing/Bracket/artboards/old.html" }, html)).images.size).toBe(1);
      asked.length = 0;
      expect(await reader.dress({ nodeId: "gone", path: "/Marketing/Nowhere/artboards/old.html" }, html)).toEqual({ css: "", images: new Map() });
      expect(asked).toEqual([]);
    });
  });

  it("knows what a run changed in repos", async () => {
    const { reader, queryClient } = app();
    queryClient.setQueryData(changesKeys.run("r1"), { runId: "r1", workspaceId: "w1", chatId: null, taskId: null, turns: [] });
    expect(await reader.runChanges("r1")).toMatchObject({ runId: "r1", turns: [] });
  });

  it("knows people and agents by name", async () => {
    const names = await app().reader.names();
    expect([names.get("user:u_riley"), names.get("agent:otterflo"), names.get("user:u_else")]).toEqual(["Riley Moore", "Otterflo", undefined]);
  });
});
