import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { appAt, chatId, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { CurrentActivityContext, type ActivityId } from "../open-item";
import { useOpenItem, type ItemOpener } from "../use-open-item";

/*
 * Opening something, through the app's own router: the address it goes to, and what stays of the one
 * the person was at.
 */

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
});

const ROADMAP = { kind: "node", node: { id: "0a1b2c3d-0000-4000-8000-000000000001", name: "roadmap.md", kind: "file" } } as const;

/** What a row, a chip or a link in a section opens things with. */
function openerIn(app: Awaited<ReturnType<typeof appAt>>, section: ActivityId): ItemOpener {
  let opener: ItemOpener | undefined;
  const Row = () => {
    opener = useOpenItem();
    return null;
  };
  app.drawn(createElement(CurrentActivityContext, { value: section }, createElement(Row)));
  return opener!;
}

describe("opening a file on Home", () => {
  it("leaves the cursor's `?ask=1` behind, and keeps the chat beside it", async () => {
    const app = await appAt("/w/acme?ask=1");
    expect(await app.does(() => openerIn(app, "files").open(ROADMAP))).toBe("/files/roadmap-0a1b2c3d000040008000000000000001");
    const beside = await appAt(`/w/acme/files/plan-0a1b2c3d000040008000000000000002?chat=${chatId(1)}`);
    expect(await beside.does(() => openerIn(beside, "files").open(ROADMAP))).toBe(`/files/roadmap-0a1b2c3d000040008000000000000001?chat=${chatId(1)}`);
  });
});
