import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { UploadChip } from "../composer";
import {
  admit,
  carriesFiles,
  type ChatUpload,
  filesFromDrop,
  imagesFromPaste,
  MAX_ATTACHMENTS,
  pastedImageName,
  refusalNote,
  type TransferItemLike,
  uploadedIds,
  uploadErrorText,
  uploadsPending,
  uploadsReducer,
} from "../uploads";

/*
 * Pasting and dropping files into the composer (contracts/product-api.md, "Pasting and dropping
 * files into a message"): what a paste and a drop carry in, how many fit, what the chips say.
 */

const at = new Date(2026, 10, 30, 18, 42, 7);
const file = (name: string, type: string, bytes = 3) => new File([new Uint8Array(bytes)], name, { type });
const item = (f: File | null, kind = "file", directory = false): TransferItemLike => ({
  kind,
  type: f?.type ?? "text/plain",
  getAsFile: () => f,
  webkitGetAsEntry: () => ({ isDirectory: directory }),
});

describe("paste", () => {
  it("names a screenshot for when it was pasted, in local time, with its type's extension", () => {
    expect(pastedImageName(at, "image/png")).toBe("Pasted image 2026-11-30 at 18.42.07.png");
    expect(pastedImageName(at, "image/jpeg")).toBe("Pasted image 2026-11-30 at 18.42.07.jpg");
  });

  it("takes the clipboard's images (PNG, JPEG, GIF, WebP) and leaves text and other files to the field", () => {
    const images = imagesFromPaste(
      {
        items: [
          item(file("image.png", "image/png")),
          item(null, "string"),
          item(file("notes.pdf", "application/pdf")),
          item(file("", "image/webp")),
          item(file("photo.svg", "image/svg+xml")),
        ],
      },
      at,
    );
    expect(images.map((image) => [image.name, image.type])).toEqual([
      ["Pasted image 2026-11-30 at 18.42.07.png", "image/png"],
      ["Pasted image 2026-11-30 at 18.42.07.webp", "image/webp"],
    ]);
  });

  it("keeps the name of a copied image file", () => {
    expect(imagesFromPaste({ items: [item(file("Launch banner.jpg", "image/jpeg"))] }, at)[0]?.name).toBe("Launch banner.jpg");
  });

  it("finds nothing on a clipboard of text", () => {
    expect(imagesFromPaste({ items: [item(null, "string")] }, at)).toEqual([]);
    expect(imagesFromPaste(null, at)).toEqual([]);
  });
});

describe("drop", () => {
  it("is for drags that carry files", () => {
    expect(carriesFiles(["Files"])).toBe(true);
    expect(carriesFiles(["text/plain", "text/uri-list"])).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });

  it("takes any files, and skips folders, counting them", () => {
    const { files, folders } = filesFromDrop({
      items: [item(file("report.pdf", "application/pdf")), item(file("Designs", ""), "file", true), item(file("data.csv", "text/csv"))],
    });
    expect(files.map((f) => f.name)).toEqual(["report.pdf", "data.csv"]);
    expect(folders).toBe(1);
  });

  it("reads the file list when the drop has no items", () => {
    expect(filesFromDrop({ files: [file("a.txt", "text/plain")] }).files.map((f) => f.name)).toEqual(["a.txt"]);
  });
});

describe("the attachment limit", () => {
  it("takes as many as the message has room for and refuses the rest, saying so", () => {
    expect(MAX_ATTACHMENTS).toBe(20);
    expect(admit(2, ["a", "b", "c"])).toEqual({ taken: ["a", "b"], refused: 1 });
    expect(admit(-1, ["a"])).toEqual({ taken: [], refused: 1 });
    expect(refusalNote(1, 0)).toBe("At most 20 files a message: 1 file wasn't added.");
    expect(refusalNote(3, 2)).toBe("At most 20 files a message: 3 files weren't added. 2 folders can't be added this way: drop the files in them.");
    expect(refusalNote(0, 0)).toBeNull();
  });
});

describe("what a failed upload says", () => {
  it("says the storage service's refusals plainly", () => {
    expect(uploadErrorText(new ApiError("storage", 403, "plan_limit", "This plan's Otterflo Cloud storage is full"))).toBe(
      "Your workspace's storage is full, so this file wasn't uploaded. Delete files or change the plan.",
    );
    expect(uploadErrorText(new ApiError("storage", 413, "too_large", "x"))).toBe("This file is too large to upload.");
    expect(uploadErrorText(new ApiError("storage", 0, "network_error", "x"))).toMatch(/connection/);
  });
});

describe("the chips", () => {
  const base: ChatUpload = {
    key: "k1",
    name: "Pasted image.png",
    size: 2048,
    type: "image/png",
    preview: "blob:https://app.otterflo.test/1",
    status: "uploading",
    progress: 0,
    nodeId: null,
    error: null,
  };

  it("moves from uploading to done or failed, and only an uploading one changes", () => {
    let state = uploadsReducer([], { type: "add", uploads: [base, { ...base, key: "k2", name: "b.pdf", preview: null }] });
    state = uploadsReducer(state, { type: "progress", key: "k1", progress: 0.5 });
    expect(state[0]?.progress).toBe(0.5);
    expect(uploadsPending(state)).toBe(true);
    state = uploadsReducer(state, { type: "done", key: "k1", nodeId: "n1", name: "Pasted image 2.png" });
    state = uploadsReducer(state, { type: "failed", key: "k2", error: "Too large" });
    state = uploadsReducer(state, { type: "failed", key: "k1", error: "late" });
    expect(state.map((u) => [u.status, u.name])).toEqual([
      ["done", "Pasted image 2.png"],
      ["failed", "b.pdf"],
    ]);
    expect(uploadsPending(state)).toBe(false);
    expect(uploadedIds(state)).toEqual(["n1"]);
    expect(uploadsReducer(state, { type: "remove", key: "k1" }).map((u) => u.key)).toEqual(["k2"]);
    expect(uploadsReducer(state, { type: "clear" })).toEqual([]);
  });

  it("shows a thumbnail and the progress, and a failed one says why", () => {
    const uploading = renderToStaticMarkup(createElement(UploadChip, { upload: { ...base, progress: 0.42 }, onRemove: () => {} }));
    expect(uploading).toContain('src="blob:https://app.otterflo.test/1"');
    expect(uploading).toContain("42%");
    expect(uploading).toContain('aria-label="Remove Pasted image.png"');
    const failed = renderToStaticMarkup(
      createElement(UploadChip, {
        upload: { ...base, preview: null, status: "failed", error: "This file is too large to upload." },
        onRemove: () => {},
      }),
    );
    expect(failed).toContain("Failed");
    expect(failed).toContain("This file is too large to upload.");
    expect(failed).not.toContain("<img");
  });
});
