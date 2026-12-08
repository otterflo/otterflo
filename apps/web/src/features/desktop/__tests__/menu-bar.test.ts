import { describe, expect, it } from "vitest";
import type { DesktopDrive, DriveSyncStatus } from "../bridge";
import { menuBarSummary } from "../menu-bar";
import { staleKeys } from "../queries";

const drive = (id: string, on = true): DesktopDrive => ({
  id,
  userId: "u1",
  email: "alex@acme.example",
  workspace: { id, name: id, slug: id, role: "owner" },
  name: id === "d1" ? "Acme Software" : id,
  on,
  path: null,
  displayPath: null,
  keepOnThisMac: false,
  kept: [],
  onThisMac: null,
  total: null,
  claudeCode: null,
});
const status = (driveId: string, over: Partial<DriveSyncStatus> = {}): DriveSyncStatus => ({
  driveId,
  state: "synced",
  pending: 0,
  conflicts: [],
  spaceUsed: null,
  claudeCodeEdits: [],
  ...over,
});
const conflict = { path: "/Sales/pricing-faq.md", copy: "/Sales/pricing-faq (Alex's Mac).md", at: null };

describe("the menu bar extra's first line (D12)", () => {
  it("says all is synced on a quiet day", () => {
    expect(menuBarSummary([drive("d1")], [status("d1")])).toMatchObject({ title: "All files synced", detail: null, conflict: null, paused: false });
  });

  it("counts what is syncing and leads with a conflict", () => {
    const summary = menuBarSummary([drive("d1"), drive("d2")], [status("d1", { state: "syncing", pending: 1, conflicts: [conflict] }), status("d2")]);
    expect(summary.title).toBe("Syncing 1 file");
    expect(summary.detail).toBe("1 conflict in Acme Software");
    expect(summary.conflict).toEqual({ driveId: "d1", count: 1 });
  });

  it("knows when every drive is paused, and when there are none", () => {
    expect(menuBarSummary([drive("d1")], [status("d1", { state: "paused" })])).toMatchObject({ title: "Syncing paused", paused: true });
    expect(menuBarSummary([drive("d1", false)], [])).toMatchObject({ title: "No drives on this Mac" });
    expect(menuBarSummary([drive("d1"), drive("d2")], [status("d1", { conflicts: [conflict] }), status("d2", { conflicts: [conflict, conflict] })]).detail).toBe(
      "3 conflicts in 2 drives",
    );
  });
});

describe("the tray's first line on Windows and Linux, where workspaces are folders", () => {
  it("speaks of folders, never drives", () => {
    expect(menuBarSummary([drive("d1", false)], [], false)).toMatchObject({ title: "No folders on this computer" });
    expect(menuBarSummary([drive("d1"), drive("d2")], [status("d1", { conflicts: [conflict] }), status("d2", { conflicts: [conflict] })], false).detail).toBe(
      "2 conflicts in 2 folders",
    );
  });
});

describe("the panel's update row", () => {
  it("reads where updates are again when the app says they moved, and nothing else", () => {
    expect(staleKeys({ what: "updates" })).toEqual([["desktop", "updates"]]);
    expect(staleKeys({ what: "sync" })).not.toContainEqual(["desktop", "updates"]);
  });
});
