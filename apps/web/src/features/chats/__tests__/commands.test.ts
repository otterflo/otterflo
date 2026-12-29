import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceAgentsQuery } from "@/features/settings/api";
import type { AgentEntry } from "@/lib/agents";
import { emptyTree } from "@/lib/tree/tree-state";
import { ACME, appAt, chatId, memoryStorage } from "../beside/__tests__/app-at";
import { resetColumn } from "../beside/column";
import { resetMoves } from "../beside/moves";
import { resetRemembered } from "../beside/remember";
import { chatCommands } from "../commands";
import { resetRecentChats } from "../recent-chats";

/*
 * "Ask an agent about …" in ⌘K: the message goes out, and the chat it made opens once the server has
 * it, which can be a while after the person picked the row.
 */

const CHAT = chatId(1);
const server = vi.hoisted(() => ({ answers: (_chatId: string): void => undefined }));
vi.mock("../send", async (load) => ({
  ...(await load<typeof import("../send")>()),
  postChatMessage: () => new Promise((resolve) => void (server.answers = (id) => resolve({ chatId: id }))),
}));

// What a row says of its folder comes from the tree, which has no copy on a server.
vi.mock("@/lib/storage/workspace-storage", async (load) => ({ ...(await load<object>()), useTreeState: () => emptyTree }));

const otterflo = { id: "otterflo", name: "Otterflo", kind: "builtin", logo: null, builtIn: true, available: true, unavailableReason: null, enabled: true, personalSignIn: false, models: [], modelProviders: [] } as unknown as AgentEntry;

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("innerWidth", 1440);
  resetRecentChats();
  resetMoves();
  resetRemembered();
  resetColumn();
  return () => vi.unstubAllGlobals();
});

describe("asking an agent from ⌘K", () => {
  /** The app at an address, once the row was picked there. */
  const askedAt = async (url: string) => {
    const app = await appAt(url);
    app.queryClient.setQueryData(workspaceAgentsQuery(ACME).queryKey, [otterflo]);
    const rows = app.says(() => chatCommands.useGroups("plan the launch")).flatMap((group) => group.entries);
    rows.find((row) => row.id === "ask-agent")!.run({ altKey: false, metaKey: false, ctrlKey: false, shiftKey: false });
    const answered = () =>
      app.does(async () => {
        server.answers(CHAT);
        await new Promise((resolve) => setTimeout(resolve));
      });
    return { app, answered };
  };

  it("opens the chat it made beside the page", async () => {
    const { app, answered } = await askedAt("/w/acme/history");
    await answered();
    expect(app.address()).toBe(`/history?chat=${CHAT}`);
  });

  it("opens nothing once the person is in another workspace", async () => {
    const { app, answered } = await askedAt("/w/acme/history");
    await app.go({ to: "/w/blue-fern/history" });
    await answered();
    expect(app.address()).toBe("/w/blue-fern/history");
  });
});
