import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { makePng } from "@/features/design/kinds/__tests__/png";
import { fileBlobQuery, fileTextQuery } from "../../content";
import { DesignCover } from "../home-previews";

/*
 * A design's cover on Files Home, Designs and a task's Designs, by what its design.json says: a CAD
 * model, a circuit board or a kind this build doesn't know shows its preview.png, else the mark it
 * is given; a design of artboards never shows a preview.png.
 */

const by = { userId: "u-sam", name: "Sam Taylor", agent: null, runId: null };
const at = "2026-12-13T10:00:00.000Z";
const file = (id: string, name: string, parentId: string, version = 1): TreeNode => ({ id, parentId, rootId: "r-hw", kind: "file", name, path: "", version, size: 1_000, updatedAt: at, updatedBy: by });
const folder = (id: string, name: string, parentId: string | null): TreeNode => ({ id, parentId, rootId: "r-hw", kind: "folder", name, path: "", updatedAt: at, updatedBy: by });

const storage = { getContent: () => new Promise(() => undefined), getText: () => new Promise(() => undefined) } as unknown as StorageClient;

/** One design, `d`, with design.json saying `manifest` (unread when undefined) and maybe a preview.png. */
function render({ manifest, preview }: { manifest?: string; preview: boolean }): string {
  const nodes = [folder("r-hw", "Hardware", null), folder("d", "Field sensor", "r-hw"), file("n-manifest", "design.json", "d", 2)];
  if (preview) nodes.push(file("n-preview", "preview.png", "d", 5));
  const state = loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (manifest !== undefined) client.setQueryData(fileTextQuery(storage, "ws-acme", "n-manifest", 2).queryKey, { text: manifest, version: 2, mediaType: "application/json", contentHash: null });
  if (preview) client.setQueryData(fileBlobQuery(storage, "ws-acme", "n-preview", 5).queryKey, { blob: new Blob([makePng() as BlobPart], { type: "image/png" }), version: 5, mediaType: "image/png", contentHash: null });
  const mark = createElement("span", { "data-mark": "" });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(DesignCover, { storage, workspaceId: "ws-acme", state, folderId: "d", fallback: mark })));
}

const PICTURE = /<img src="blob:[^"]+"[^>]*data-design-preview=""/;

describe("a design's cover", () => {
  it("is a CAD model's or a circuit board's preview.png", () => {
    for (const kind of ["cad", "pcb"]) {
      const html = render({ manifest: `{ "kind": "${kind}", "units": "mm" }`, preview: true });
      expect(html).toMatch(PICTURE);
      expect(html).not.toContain("data-mark");
    }
  });

  it("is the mark for one without a picture yet", () => {
    const html = render({ manifest: '{ "kind": "pcb", "units": "mm" }', preview: false });
    expect(html).toContain("data-mark");
    expect(html).not.toMatch(PICTURE);
  });

  it("is the picture for a kind this build doesn't know, when it has one", () => {
    expect(render({ manifest: '{ "kind": "sheet-metal" }', preview: true })).toMatch(PICTURE);
  });

  it("is never a preview.png for a design of artboards", () => {
    const html = render({ manifest: '{ "format": 1, "order": [], "files": {} }', preview: true });
    expect(html).not.toMatch(PICTURE);
    // No artboard to draw: the mark.
    expect(html).toContain("data-mark");
  });

  it("is neither while design.json is read", () => {
    const html = render({ preview: true });
    expect(html).not.toMatch(PICTURE);
    expect(html).not.toContain("data-mark");
  });
});
