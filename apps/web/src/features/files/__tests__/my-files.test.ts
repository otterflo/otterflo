import { describe, expect, it } from "vitest";
import type { FromChatsChat } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node, sampleNodes } from "@/test/fixtures";
import { saveTargets } from "@/features/chats/chat-files";
import { decodeDraggedChatFile, encodeDraggedChatFile, fromChatsFolders, isMyFilesRoot, isPrivateRootId } from "../my-files";

/*
 * My files and From chats on the web (contracts/product-api.md, "My files and From chats"): the
 * person's own root in the tree, From chats' folders from the API's list and the token's tree, and
 * a From chats file dragged out, which is copied, never moved.
 */

const MINE = "6d1b8f2c-3e4a-8b5c-9d6e-7f8091a2b3c4";
const CHAT_ROOT = "7e2c9a3d-4f5b-8c6d-ae7f-8091a2b3c4d5";

describe("My files", () => {
  it("is the private root at the top of the tree; team folders aren't", () => {
    expect(isPrivateRootId(MINE)).toBe(true);
    expect(isPrivateRootId("0190a1b2-c3d4-4e5f-a617-28394a5b6c7d")).toBe(false);
    expect(isMyFilesRoot({ id: MINE, parentId: null })).toBe(true);
    expect(isMyFilesRoot({ id: MINE, parentId: "m" })).toBe(false);
    expect(isMyFilesRoot({ id: "m", parentId: null })).toBe(false);
  });

  it("is a place to save a chat file to", () => {
    const tree = loadTree(emptyTree, fullTree([...sampleNodes(), node({ id: MINE, name: "My files", kind: "folder" })]));
    expect(saveTargets(tree, (rootId) => rootId === MINE).map((target) => target.path)).toEqual(["/My files"]);
  });
});

describe("From chats", () => {
  const chat = (chatId: string, rootId: string, folderName: string): FromChatsChat => ({
    chatId,
    title: folderName,
    folderName,
    rootId,
    updatedAt: "2026-11-30T12:00:00Z",
    inToken: true,
  });

  it("is one folder per chat, newest first, with its files, folders first", () => {
    const folders = fromChatsFolders(
      [chat("c2", CHAT_ROOT, "Launch plan (2)"), chat("c1", "r-1", "Launch plan")],
      [
        node({ id: CHAT_ROOT, name: "Chat files c2", kind: "folder" }),
        node({ id: "f-b", name: "b.png", parentId: CHAT_ROOT, rootId: CHAT_ROOT }),
        node({ id: "f-a", name: "A.png", parentId: CHAT_ROOT, rootId: CHAT_ROOT }),
        node({ id: "d", name: "drafts", kind: "folder", parentId: CHAT_ROOT, rootId: CHAT_ROOT }),
        node({ id: "f-c", name: "c.md", parentId: "d", rootId: CHAT_ROOT }),
      ],
    );
    expect(folders.map((folder) => [folder.chat.folderName, folder.top.map((item) => item.name)])).toEqual([
      ["Launch plan (2)", ["drafts", "A.png", "b.png"]],
      ["Launch plan", []],
    ]);
    expect(folders[0]!.children.get("d")!.map((item) => item.name)).toEqual(["c.md"]);
  });

  it("carries a dragged file's place, and refuses anything else", () => {
    const dragged = { nodeId: "f-a", name: "A.png", chatId: "c2", mediaType: "image/png" };
    expect(decodeDraggedChatFile(encodeDraggedChatFile(dragged))).toEqual(dragged);
    expect(decodeDraggedChatFile("")).toBeNull();
    expect(decodeDraggedChatFile('{"nodeId":1}')).toBeNull();
  });
});
