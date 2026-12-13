import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { fileBlobQuery } from "@/features/files/content";
import { MAX_PREVIEW_BYTES } from "../preview-refresh";
import { coverOf, DesignPicture, PreviewPicture, previewSourceOf, type PictureSource } from "../preview-picture";
import { makePng } from "./png";

const by = { userId: "u-dana", name: "Dana Brooks", agent: null, runId: null };
const at = "2026-12-13T10:00:00.000Z";
const node = (id: string, name: string, parentId: string | null, extra: Partial<TreeNode> = {}): TreeNode => ({
  id,
  parentId,
  rootId: "r-hw",
  kind: "file",
  name,
  path: "",
  version: 1,
  size: 2_000,
  updatedAt: at,
  updatedBy: by,
  ...extra,
});
const folder = (id: string, name: string, parentId: string | null) => node(id, name, parentId, { kind: "folder", version: null, size: null });
const tree = (...nodes: TreeNode[]): TreeState =>
  loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [folder("r-hw", "Hardware", null), folder("d-case", "Enclosure", "r-hw"), ...nodes] });

describe("which preview.png a card reads", () => {
  it("is the file at the design's top, in any case, at the tree's version", () => {
    expect(previewSourceOf(tree(node("n-p", "preview.png", "d-case", { version: 4 })), "d-case")).toEqual({ key: "preview.png", nodeId: "n-p", version: 4 });
    expect(previewSourceOf(tree(node("n-p", "Preview.PNG", "d-case", { version: 2 })), "d-case")).toMatchObject({ nodeId: "n-p", version: 2 });
    // The tree may not know the size yet after a change: still read.
    expect(previewSourceOf(tree(node("n-p", "preview.png", "d-case", { size: null })), "d-case")).toMatchObject({ nodeId: "n-p" });
  });

  it("is none without one at the top, for a folder of that name, or for a file too big to be ours", () => {
    expect(previewSourceOf(tree(), "d-case")).toBeNull();
    expect(previewSourceOf(tree(folder("f-exports", "exports", "d-case"), node("n-p", "preview.png", "f-exports")), "d-case")).toBeNull();
    expect(previewSourceOf(tree(folder("n-p", "preview.png", "d-case")), "d-case")).toBeNull();
    expect(previewSourceOf(tree(node("n-p", "preview.png", "d-case", { size: MAX_PREVIEW_BYTES + 1 })), "d-case")).toBeNull();
  });
});

describe("the card's choice between picture and mark", () => {
  it("shows the picture once it has a URL that loads, else the mark", () => {
    expect(coverOf(null, null)).toBe("mark");
    expect(coverOf("blob:a", null)).toBe("picture");
    expect(coverOf("blob:a", "blob:a")).toBe("mark");
    // A newer version that loads after one that failed.
    expect(coverOf("blob:b", "blob:a")).toBe("picture");
  });

  const mark = createElement("span", { "data-mark": "" }, "cube");

  it("puts the picture on the plate, object-contain and decorative, or the mark", () => {
    // (React's server render adds a preload link for an image; the browser's render doesn't.)
    const picture = renderToStaticMarkup(createElement(PreviewPicture, { url: "blob:http://app/1", fallback: mark }));
    expect(picture).toMatch(/<img src="blob:http:\/\/app\/1" alt="" draggable="false" data-design-preview="" class="[^"]*object-contain[^"]*"\/>$/);
    expect(picture).not.toContain("data-mark");
    expect(renderToStaticMarkup(createElement(PreviewPicture, { url: null, fallback: mark }))).toBe('<span data-mark="">cube</span>');
  });

  function render(state: TreeState, options: { storage?: boolean; loaded?: boolean } = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const storage = (options.storage ?? true) ? ({ getContent: () => new Promise(() => undefined) } as unknown as StorageClient) : null;
    const preview = previewSourceOf(state, "d-case");
    if (storage && preview && options.loaded !== false) {
      const blob = new Blob([makePng() as BlobPart], { type: "image/png" });
      client.setQueryData(fileBlobQuery(storage, "ws-acme", preview.nodeId, preview.version).queryKey, { blob, version: preview.version, mediaType: "image/png", contentHash: null });
    }
    const source: PictureSource = { storage, workspaceId: "ws-acme", state };
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(DesignPicture, { source, designId: "d-case", fallback: mark })));
  }

  it("reads preview.png with the storage token and shows it by a blob: URL", () => {
    const html = render(tree(node("n-p", "preview.png", "d-case", { version: 3 })));
    expect(html).toMatch(/<img src="blob:[^"]+"/);
    expect(html).not.toContain("data-mark");
  });

  it("shows the mark while the picture loads, without one, and without storage", () => {
    expect(render(tree(node("n-p", "preview.png", "d-case")), { loaded: false })).toContain("data-mark");
    expect(render(tree())).toContain("data-mark");
    expect(render(tree(node("n-p", "preview.png", "d-case")), { storage: false })).toContain("data-mark");
  });
});
