import { describe, expect, it } from "vitest";
import { goBackTo, type GoBack } from "../go-back";
import type { UndoDeps, UndoMessage } from "../undo-run";
import { fileStorage } from "../undo-storage";
import { agent, alex, FakeFiles, riley } from "./fake-files";

const now = new Date("2026-12-28T12:00:00");
const friday = new Date("2026-12-25T18:35:00").toISOString();
const PAGE = "# Pricing\n\nOne plan.\n";

/** Pricing as Alex wrote it, then as the agent and Riley left it. */
const pricing = (newer = true) => {
  const files = new FakeFiles(newer).folder("Marketing").file("pricing", PAGE);
  files.save("pricing", `${PAGE}\nFrom the agent.\n`, agent);
  files.save("pricing", `${PAGE}\nFrom the agent.\n\nFrom Riley.\n`, riley);
  return files;
};

function desk(files: FakeFiles, own: Partial<UndoDeps> = {}) {
  const told: UndoMessage[] = [];
  const storage = fileStorage(files.client, files.moveTicket);
  const deps: UndoDeps = {
    storageOf: () => storage,
    me: alex.userId,
    canWrite: (node) => !files.readOnly.has(node.rootId),
    agentAt: () => null,
    isUnsaved: () => false,
    isDeleted: () => false,
    inside: () => [],
    show: () => {},
    during: (_kind, _node, write) => write(),
    ask: async () => true,
    tell: (message) => void told.push(message),
    seeBoth: () => {},
    wait: async () => {},
    ...own,
  };
  const back = (to: Partial<GoBack> = {}) => goBackTo({ nodeId: "pricing", path: "/Marketing/pricing.md", version: 1, at: friday, seen: 3, ...to }, deps, now);
  return { told, back, last: () => told[told.length - 1]! };
}

describe("going back to a version", () => {
  it("takes the whole file back, whoever wrote in it since, and offers to put that back", async () => {
    const files = pricing();
    const { back, told, last } = desk(files);
    expect(await back()).toBe(true);
    expect(files.text("pricing")).toBe(PAGE);
    expect(files.newest("pricing")).toMatchObject({ version: 4, restoredFrom: 1, createdBy: alex });
    expect(told).toEqual([{ title: "pricing.md is back to how it was on Friday at 6:35 PM", action: { label: "Put it back", run: expect.any(Function) } }]);
    await last().action!.run();
    expect(files.text("pricing")).toContain("From Riley.");
    expect(files.newest("pricing").version).toBe(5);
    expect(last()).toMatchObject({ title: "Put it back in pricing.md", action: { label: "Undo it again" } });
    await last().action!.run();
    expect(files.text("pricing")).toBe(PAGE);
  });

  it("does nothing to a file someone wrote in after the person looked", async () => {
    const files = pricing();
    files.save("pricing", `${PAGE}\nNews.\n`, riley);
    const { back, last } = desk(files);
    expect(await back()).toBe(false);
    expect(files.text("pricing")).toContain("News.");
    expect(last()).toMatchObject({ title: "Can't take pricing.md back", text: "Riley Moore changed it just now, so it stays.", tone: "failed" });
  });

  it("finds out about them also when they save in the same moment", async () => {
    const files = pricing();
    files.before = (call) => {
      if (call !== "restore") return;
      files.before = null;
      files.save("pricing", `${PAGE}\nNews.\n`, riley);
    };
    const { back, last } = desk(files);
    expect(await back()).toBe(false);
    expect(files.text("pricing")).toContain("News.");
    expect(last().text).toBe("Riley Moore changed it just now, so it stays.");
  });

  it("goes over what the person typed themselves until just now", async () => {
    const files = pricing();
    let isUnsaved = true;
    const { back } = desk(files, {
      isUnsaved: () => isUnsaved,
      wait: async () => {
        isUnsaved = false;
        files.save("pricing", `${PAGE}\nMine.\n`, alex);
      },
    });
    expect(await back()).toBe(true);
    expect(files.text("pricing")).toBe(PAGE);
    expect(files.textAt("pricing", 4)).toContain("Mine.");
  });

  it("waits for words that aren't saved, and leaves everything when they stay so", async () => {
    const files = pricing();
    const { back, last } = desk(files, { isUnsaved: () => true });
    expect(await back()).toBe(false);
    expect(last().text).toBe("What you typed in it isn't saved yet. Try again in a moment.");
    expect(files.newest("pricing").version).toBe(3);
  });

  it("does nothing while an agent writes in it, or where the person can only read", async () => {
    const files = pricing();
    const { back, last } = desk(files, { agentAt: () => "Otterflo" });
    expect(await back()).toBe(false);
    expect(last().text).toBe("Otterflo is still working on it. Try again when it's done.");

    files.readOnly.add("Marketing");
    const reader = desk(files);
    expect(await reader.back()).toBe(false);
    expect(reader.last().text).toBe("You can read it, not change it.");
    expect(files.newest("pricing").version).toBe(3);
  });

  it("says so when the file is like that already, or isn't there", async () => {
    const files = pricing();
    const { back, last } = desk(files);
    await back();
    expect(await back({ seen: 4 })).toBe(true);
    expect(last()).toEqual({ title: "pricing.md is like that already", tone: "nothing" });
    expect(files.newest("pricing").version).toBe(4);
    files.remove("pricing");
    expect(await back({ seen: 4 })).toBe(false);
    expect(last()).toMatchObject({ title: "Can't take pricing.md back", text: "It isn't there anymore. It was deleted, or moved where you can't open it." });
  });

  it("writes it once when the answer gets lost, and says how it ended", async () => {
    const files = pricing();
    files.network = (call) => {
      if (call !== "restore") return undefined;
      files.network = null;
      return "unanswered";
    };
    const { back, last } = desk(files);
    expect(await back()).toBe(true);
    expect(files.versions("pricing").map(({ version }) => version)).toEqual([1, 2, 3, 4]);
    expect(last().title).toBe("pricing.md is back to how it was on Friday at 6:35 PM");
  });

  it("changes nothing without a connection", async () => {
    const files = pricing();
    files.network = () => "lost";
    const { back, last } = desk(files);
    expect(await back()).toBe(false);
    expect(last()).toMatchObject({ title: "Can't take pricing.md back", text: "Can't reach Otterflo right now. Nothing was changed." });
    expect(files.newest("pricing").version).toBe(3);
  });

  it("works with an older service, which knows no base for a restore", async () => {
    const files = pricing(false);
    const { back } = desk(files);
    expect(await back()).toBe(true);
    expect(files.text("pricing")).toBe(PAGE);
    expect(files.newest("pricing").version).toBe(4);
  });
});
