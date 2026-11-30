import { describe, expect, it, vi } from "vitest";
import type { ChatFilesToken } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import type { CommitResult } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node, sampleNodes, storageToken } from "@/test/fixtures";
import { copyToFiles, createChatFiles, saveTargets } from "../chat-files";

/*
 * A chat's own files on the web (contracts/product-api.md, "Pasting and dropping files into a
 * message"): the token that names only the chat's root, and "Save to Files", which copies one into
 * a folder of the workspace's Files the person can change.
 */

const ROOT = "0190a1b2-c3d4-8e5f-a617-28394a5b6c7d";

describe("createChatFiles", () => {
  it("asks for the chat's token once, and knows its root from it", async () => {
    const fetchToken = vi.fn(async (chatId: string): Promise<ChatFilesToken> => ({ ...storageToken(Date.now()), rootId: ROOT, write: chatId === "c1" }));
    const files = createChatFiles("c1", fetchToken);
    expect(await files.rootId()).toBe(ROOT);
    expect(await files.rootId()).toBe(ROOT);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(fetchToken).toHaveBeenCalledWith("c1");
    files.dispose();
  });
});

describe("saveTargets", () => {
  const tree = loadTree(emptyTree, fullTree(sampleNodes()));

  it("lists the folders of team folders the person can change, team folders first", () => {
    const targets = saveTargets(tree, (rootId) => rootId === "m");
    expect(targets.map((target) => target.path)).toEqual(["/Marketing", "/Marketing/Launch"]);
  });

  it("narrows by the folder's path, and stops at the limit", () => {
    expect(saveTargets(tree, () => true, "launch").map((target) => target.id)).toEqual(["m-launch"]);
    expect(saveTargets(tree, () => true, "", 1)).toHaveLength(1);
    expect(saveTargets(tree, () => false)).toEqual([]);
  });
});

describe("copyToFiles", () => {
  const read = { getContent: async () => ({ blob: new Blob(["png"], { type: "image/png" }), mediaType: "image/png", version: 1, contentHash: null }) };

  function writer(takenOnce: string[] = []) {
    const made: Array<{ parentId: string; name: string; mediaType?: string }> = [];
    const taken = new Set(takenOnce);
    return {
      made,
      createFile: async (input: { parentId: string; name: string; mediaType?: string }): Promise<CommitResult> => {
        made.push({ parentId: input.parentId, name: input.name, mediaType: input.mediaType });
        if (taken.delete(input.name)) throw new ApiError("storage", 409, "name_taken", "taken");
        return { node: node({ id: "copy", name: input.name, parentId: input.parentId }), version: { version: 1 } } as unknown as CommitResult;
      },
    };
  }

  it("reads with the chat's client and writes with the person's, into the folder picked", async () => {
    const to = writer();
    const saved = await copyToFiles({ from: read, to, nodeId: "n1", name: "Pasted image.png", folderId: "m-launch", taken: () => false });
    expect(saved).toEqual({ id: "copy", name: "Pasted image.png" });
    expect(to.made).toEqual([{ parentId: "m-launch", name: "Pasted image.png", mediaType: "image/png" }]);
  });

  it("gives a name the folder has the next free one, from the tree and from the service", async () => {
    const to = writer(["Pasted image 2.png"]);
    const saved = await copyToFiles({
      from: read,
      to,
      nodeId: "n1",
      name: "Pasted image.png",
      folderId: "m",
      taken: (name) => name === "Pasted image.png",
    });
    expect(to.made.map((made) => made.name)).toEqual(["Pasted image 2.png", "Pasted image 3.png"]);
    expect(saved.name).toBe("Pasted image 3.png");
  });

  it("passes on a folder the person can't change", async () => {
    const to = {
      createFile: async (): Promise<CommitResult> => {
        throw new ApiError("storage", 403, "forbidden", "No");
      },
    };
    await expect(copyToFiles({ from: read, to, nodeId: "n1", name: "a.png", folderId: "s", taken: () => false })).rejects.toMatchObject({ code: "forbidden" });
  });
});
