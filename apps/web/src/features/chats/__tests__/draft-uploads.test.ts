import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import type { ChatFilesTarget } from "../chat-uploader";
import { DraftUploads } from "../draft-uploads";
import { DraftStore } from "../drafts";

/*
 * Files from outside, uploading for a draft (../draft-uploads.ts): on their own, wherever the person
 * has gone meanwhile.
 */

interface Going {
  name: string;
  chatId: string;
  progress: (value: number) => void;
  done: () => void;
  fail: (error: unknown) => void;
  signal: AbortSignal;
}

/** Storage whose uploads end when the test says so. */
function storage() {
  const going: Going[] = [];
  const deleted: string[] = [];
  const filesOf = (chatId: string): ChatFilesTarget => ({
    rootId: async () => `root-${chatId}`,
    storage: {
      uploadFile: ({ name, onProgress, signal }: { name: string; onProgress?: (value: number) => void; signal?: AbortSignal }) =>
        new Promise((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          going.push({
            name,
            chatId,
            progress: (value) => onProgress?.(value),
            done: () => resolve({ node: { id: `node-${name}`, name } }),
            fail: reject,
            signal: signal!,
          });
        }),
      deleteNode: async (id: string) => void deleted.push(id),
    } as unknown as ChatFilesTarget["storage"],
  });
  return { going, deleted, filesOf };
}

const file = (name: string) => new File(["x"], name, { type: "text/plain" });
const chips = (drafts: DraftStore, key: string) => drafts.get(key).uploads.map(({ name, status, progress }) => `${name} ${status} ${progress}`);

describe("uploads of a draft", () => {
  it("start at once, three at a time, and go on when the person is in another chat", async () => {
    const drafts = new DraftStore();
    const { going, filesOf } = storage();
    const uploads = new DraftUploads(drafts, filesOf);
    uploads.add("chat-1", ["a.txt", "b.txt", "c.txt", "d.txt"].map(file), async () => "chat-1");
    expect(chips(drafts, "chat-1")).toEqual(["a.txt uploading 0", "b.txt uploading 0", "c.txt uploading 0", "d.txt uploading 0"]);
    await vi.waitFor(() => expect(going.map(({ name }) => name)).toEqual(["a.txt", "b.txt", "c.txt"]));
    // Another chat's files don't wait for this one's.
    uploads.add("chat-2", [file("z.txt")], async () => "chat-2");
    await vi.waitFor(() => expect(going.at(-1)).toMatchObject({ name: "z.txt", chatId: "chat-2" }));
    going[0]!.progress(0.5);
    going[1]!.done();
    await vi.waitFor(() => expect(going.at(-1)!.name).toBe("d.txt"));
    expect(chips(drafts, "chat-1")).toEqual(["a.txt uploading 0.5", "b.txt done 1", "c.txt uploading 0", "d.txt uploading 0"]);
    expect(chips(drafts, "chat-2")).toEqual(["z.txt uploading 0"]);
  });

  it("make the chat first where there is none, once", async () => {
    const drafts = new DraftStore();
    const { going, filesOf } = storage();
    const make = vi.fn(async () => ({ id: "chat-early", folderId: null }));
    const chatFor = async () => (await drafts.chatFor("home", make)).id;
    new DraftUploads(drafts, filesOf).add("home", [file("a.txt"), file("b.txt")], chatFor);
    await vi.waitFor(() => expect(going.map(({ chatId }) => chatId)).toEqual(["chat-early", "chat-early"]));
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("say why on the chip when they fail", async () => {
    const drafts = new DraftStore();
    const { going, filesOf } = storage();
    new DraftUploads(drafts, filesOf).add("chat-1", [file("film.mov")], async () => "chat-1");
    await vi.waitFor(() => expect(going).toHaveLength(1));
    going[0]!.fail(new ApiError("storage", 413, "too_large", "Too large"));
    await vi.waitFor(() => expect(drafts.get("chat-1").uploads[0]).toMatchObject({ status: "failed", error: "This file is too large to upload." }));
  });

  it("stop when their chip goes, or leave the chat's files when they were in already", async () => {
    const drafts = new DraftStore();
    const { going, deleted, filesOf } = storage();
    const uploads = new DraftUploads(drafts, filesOf);
    const chatFor = async () => "chat-1";
    uploads.add("chat-1", [file("a.txt"), file("b.txt")], chatFor);
    await vi.waitFor(() => expect(going).toHaveLength(2));
    going[1]!.done();
    await vi.waitFor(() => expect(drafts.get("chat-1").uploads[1]?.status).toBe("done"));
    const [first, second] = drafts.get("chat-1").uploads;
    uploads.remove(first!, chatFor);
    uploads.remove(second!, chatFor);
    expect(going[0]!.signal.aborted).toBe(true);
    await vi.waitFor(() => expect(deleted).toEqual(["node-b.txt"]));
    expect(drafts.get("chat-1").uploads).toEqual([]);
  });

  it("don't start for a chip taken away while it waited", async () => {
    const drafts = new DraftStore();
    const { going, filesOf } = storage();
    const uploads = new DraftUploads(drafts, filesOf);
    const chatFor = async () => "chat-1";
    uploads.add("chat-1", ["a.txt", "b.txt", "c.txt", "d.txt"].map(file), chatFor);
    await vi.waitFor(() => expect(going).toHaveLength(3));
    uploads.remove(drafts.get("chat-1").uploads[3]!, chatFor);
    for (const each of going) each.done();
    await vi.waitFor(() => expect(chips(drafts, "chat-1")).toEqual(["a.txt done 1", "b.txt done 1", "c.txt done 1"]));
    expect(going).toHaveLength(3);
  });
});
