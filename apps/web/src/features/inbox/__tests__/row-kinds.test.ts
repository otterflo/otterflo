import { describe, expect, it, vi } from "vitest";
import { memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { INBOX_ROW_KINDS } from "../row-registry";

vi.stubGlobal("localStorage", memoryStorage());

describe("the Inbox's kinds", () => {
  it("each have an id of their own", () => {
    expect(new Set(INBOX_ROW_KINDS.map((kind) => kind.id)).size).toBe(INBOX_ROW_KINDS.length);
  });

  it.each(INBOX_ROW_KINDS.map((kind) => [kind.id, kind] as const))("the page of %s comes only once somebody is about to open one", async (_, { View }) => {
    expect(typeof View.preload).toBe("function");
    await expect(View.preload!()).resolves.toBeUndefined();
  });
});
