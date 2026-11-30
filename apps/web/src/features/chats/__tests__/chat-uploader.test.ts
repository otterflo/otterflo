import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { CommitResult } from "@/lib/storage/types";
import type { UploadFileInput } from "@/lib/storage/client";
import { node } from "@/test/fixtures";
import { createChatUploader } from "../chat-uploader";
import type { UploadAction } from "../uploads";

/*
 * Pasted and dropped files go into the chat's own files, its private root (contracts/
 * product-api.md, "Pasting and dropping files into a message"), never the Files tree; against a
 * fake storage service.
 */

const ROOT = "0190a1b2-c3d4-8e5f-a617-28394a5b6c7d";

function setup(options: { failUpload?: ApiError; takenOnce?: string[]; noChat?: boolean } = {}) {
  const actions: UploadAction[] = [];
  const uploads: UploadFileInput[] = [];
  const deleted: string[] = [];
  const taken = new Set(options.takenOnce ?? []);
  let chats = 0;
  let id = 0;
  const storage = {
    uploadFile: async (input: UploadFileInput): Promise<CommitResult> => {
      uploads.push(input);
      input.onProgress?.(0.5);
      if (options.failUpload) throw options.failUpload;
      if (taken.delete(input.name)) throw new ApiError("storage", 409, "name_taken", "taken");
      const made = node({ id: `n${++id}`, name: input.name, kind: "file", parentId: input.parentId, rootId: ROOT });
      return { node: made, version: { version: 1 } } as unknown as CommitResult;
    },
    deleteNode: async (nodeId: string) => {
      deleted.push(nodeId);
    },
  };
  const uploader = createChatUploader({
    files: async () => {
      if (options.noChat) throw new ApiError("api", 403, "forbidden", "No");
      chats += 1;
      return { storage, rootId: async () => ROOT };
    },
    dispatch: (action) => actions.push(action),
  });
  return { uploader, actions, uploads, deleted, chats: () => chats };
}

const png = (name = "Pasted image.png") => new File([new Uint8Array(4)], name, { type: "image/png" });
const signal = () => new AbortController().signal;

describe("chat uploads", () => {
  it("uploads into the chat's root, reporting progress then done", async () => {
    const { uploader, actions, uploads } = setup();
    await uploader.upload("k1", png(), signal());
    await uploader.upload("k2", new File(["%PDF"], "notes.pdf"), signal());
    expect(uploads.map((u) => [u.parentId, u.name, u.mediaType])).toEqual([
      [ROOT, "Pasted image.png", "image/png"],
      [ROOT, "notes.pdf", "application/pdf"],
    ]);
    expect(actions).toContainEqual({ type: "progress", key: "k1", progress: 0.5 });
    expect(actions.filter((a) => a.type === "done")).toEqual([
      { type: "done", key: "k1", nodeId: "n1", name: "Pasted image.png" },
      { type: "done", key: "k2", nodeId: "n2", name: "notes.pdf" },
    ]);
  });

  it("gives a name the chat already has the next free one", async () => {
    const { uploader, uploads, actions } = setup({ takenOnce: ["Pasted image.png", "Pasted image 2.png"] });
    await uploader.upload("k1", png(), signal());
    expect(uploads.map((u) => u.name)).toEqual(["Pasted image.png", "Pasted image 2.png", "Pasted image 3.png"]);
    expect(actions.at(-1)).toMatchObject({ type: "done", name: "Pasted image 3.png" });
  });

  it("says plainly when the workspace's storage is full", async () => {
    const { uploader, actions } = setup({ failUpload: new ApiError("storage", 403, "plan_limit", "This plan's storage is full") });
    await uploader.upload("k1", png(), signal());
    expect(actions.at(-1)).toEqual({
      type: "failed",
      key: "k1",
      error: "Your workspace's storage is full, so this file wasn't uploaded. Delete files or change the plan.",
    });
  });

  it("fails the chip when the chat can't take files", async () => {
    const { uploader, actions, uploads } = setup({ noChat: true });
    await uploader.upload("k1", png(), signal());
    expect(uploads).toEqual([]);
    expect(actions.at(-1)).toMatchObject({ type: "failed", key: "k1" });
  });

  it("says nothing for an upload whose chip was removed", async () => {
    const { uploader, actions } = setup({ failUpload: new ApiError("storage", 0, "network_error", "x") });
    const controller = new AbortController();
    controller.abort();
    await uploader.upload("k1", png(), controller.signal);
    expect(actions.some((a) => a.type === "failed")).toBe(false);
  });

  it("takes a removed chip's file out of the chat's files, quietly when that fails", async () => {
    const { uploader, deleted } = setup();
    await uploader.discard("n9");
    expect(deleted).toEqual(["n9"]);
    await expect(setup({ noChat: true }).uploader.discard("n9")).resolves.toBeUndefined();
  });
});
