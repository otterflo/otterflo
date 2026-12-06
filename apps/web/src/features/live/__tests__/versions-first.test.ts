import { afterEach, describe, expect, it } from "vitest";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { FakeFiles, FakeLiveServer } from "@/lib/live/fake-server";
import { LiveClient, type LiveStatus } from "@/lib/live/live-client";
import { PageRoom, type PageRoomSnapshot } from "../page-room";
import { PageText } from "../page-text";
import { pageMode } from "../use-live-page";

const NODE = "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f";
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const each of cleanup.splice(0)) each();
});

const snapshot = (patch: Partial<PageRoomSnapshot>): PageRoomSnapshot => ({
  phase: "ready",
  closedBy: null,
  readOnly: false,
  writer: false,
  generation: "g-1",
  version: 1,
  unsaved: false,
  outside: null,
  saved: null,
  draft: null,
  docKey: 0,
  ...patch,
});

describe("versions first", () => {
  it("stays on versions with no room, a closed room, or a room still joining", () => {
    expect(pageMode({ wasLive: false, snapshot: null, versionsBusy: false })).toBe("versions");
    expect(pageMode({ wasLive: false, snapshot: snapshot({ phase: "closed", closedBy: "room_full" }), versionsBusy: false })).toBe("versions");
    expect(pageMode({ wasLive: true, snapshot: snapshot({ phase: "closed", closedBy: "too_large" }), versionsBusy: false })).toBe("versions");
    for (const phase of ["joining", "seeding", "waiting", "syncing"] as const) {
      expect(pageMode({ wasLive: false, snapshot: snapshot({ phase }), versionsBusy: false })).toBe("versions");
    }
  });

  it("goes live once the room is ready and nothing waits to be saved as a version", () => {
    expect(pageMode({ wasLive: false, snapshot: snapshot({}), versionsBusy: true })).toBe("versions");
    expect(pageMode({ wasLive: false, snapshot: snapshot({}), versionsBusy: false })).toBe("live");
  });

  it("stays live while offline or with a raw-text draft, and shows a skeleton while a fresh document syncs", () => {
    expect(pageMode({ wasLive: true, snapshot: snapshot({ phase: "offline" }), versionsBusy: false })).toBe("live");
    expect(pageMode({ wasLive: true, snapshot: snapshot({}), versionsBusy: true })).toBe("live");
    expect(pageMode({ wasLive: true, snapshot: snapshot({ phase: "joining", docKey: 1 }), versionsBusy: false })).toBe("resync");
  });

  it("never gets a room going when the server runs with live off", async () => {
    const files = new FakeFiles();
    files.create(NODE, "Brief.md", "Hello.\n", { userId: "u_alex", name: "Alex Morgan" });
    const server = new FakeLiveServer({
      authenticate: () => ({ userId: "u_alex", name: "Alex Morgan", workspaceId: "w_acme", canRead: () => true, canWrite: () => true }),
      files,
    });
    server.setLive(false);
    cleanup.push(() => server.dispose());
    const statuses: LiveStatus[] = [];
    const client = new LiveClient({
      tokens: { getToken: async () => ({ token: "t", storageUrl: "http://storage.test", expiresAt: Infinity, refreshAt: Infinity }), invalidate: () => {} },
      tab: "tab-versions-first",
      createSocket: server.createSocket,
      probe: async () => "off",
      backoff: { initialMs: 2, maxMs: 4 },
      onStatusChange: (status) => statuses.push(status),
    });
    client.start();
    cleanup.push(() => client.stop());
    const room = new PageRoom({ client, node: NODE, body: "whole", text: new PageText(createPageKit()), loadText: async () => "Hello.\n" });
    cleanup.push(() => room.dispose());
    const start = Date.now();
    while (client.status !== "off" && Date.now() - start < 2_000) await new Promise((resolve) => setTimeout(resolve, 3));
    expect(client.status).toBe("off");
    expect(statuses).toContain("off");
    expect(room.getSnapshot().phase).toBe("joining");
    expect(pageMode({ wasLive: false, snapshot: room.getSnapshot(), versionsBusy: false })).toBe("versions");
  });
});
