import { describe, expect, it } from "vitest";
import type { DesktopDrive, DriveSyncStatus } from "../bridge";
import { changesLabel, claudeCommand, drivesByAccount, formatBytes, keptAfter, openApps, serverName, spaceShares, syncLine, syncTag } from "../format";
import { staleKeys } from "../queries";

const drive = (id: string, userId: string, on: boolean, onThisMac: number | null, total: number | null = onThisMac): DesktopDrive => ({
  id: `${userId}.${id}`,
  userId,
  email: `${userId}@acme.example`,
  workspace: { id, name: id, slug: id, role: "owner" },
  name: id,
  on,
  path: on ? `/Users/alex/Otterflo/${id}` : null,
  displayPath: on ? `~/Otterflo/${id}` : null,
  keepOnThisMac: false,
  kept: [],
  onThisMac,
  total,
  claudeCode: null,
});

const status = (over: Partial<DriveSyncStatus> = {}): DriveSyncStatus => ({
  driveId: "u1.a",
  state: "synced",
  pending: 0,
  conflicts: [],
  spaceUsed: 0,
  claudeCodeEdits: [],
  ...over,
});

describe("desktop formatting", () => {
  it("counts sizes as Finder does", () => {
    expect(formatBytes(1_400_000_000)).toBe("1.4 GB");
    expect(formatBytes(640_000_000)).toBe("640 MB");
    expect(formatBytes(12_000_000)).toBe("12 MB");
    expect(formatBytes(4_000)).toBe("4 KB");
    expect(formatBytes(2_000_000_000)).toBe("2 GB");
    expect(formatBytes(null)).toBe("—");
  });

  it("writes the command Terminal runs in the drive", () => {
    expect(claudeCommand("~/Otterflo/Acme")).toBe("cd ~/Otterflo/Acme && claude");
    expect(claudeCommand("~/Otterflo/Alex's sandbox")).toBe("cd ~/'Otterflo/Alex'\\''s sandbox' && claude");
    expect(claudeCommand("/Volumes/Work/Acme Software")).toBe("cd '/Volumes/Work/Acme Software' && claude");
  });

  it("writes PowerShell's command for a Windows folder", () => {
    expect(claudeCommand("C:\\Users\\alex\\Otterflo\\acme")).toBe('cd "C:\\Users\\alex\\Otterflo\\acme"; claude');
  });

  it("offers iTerm on the Mac only", () => {
    expect(openApps("macos").map((app) => app.id)).toEqual(["terminal", "iterm", "vscode", "cursor"]);
    expect(openApps("windows").map((app) => app.id)).toEqual(["terminal", "vscode", "cursor"]);
    expect(openApps("linux").map((app) => app.id)).toEqual(["terminal", "vscode", "cursor"]);
  });

  it("names MCP servers as the app does", () => {
    expect(serverName("acme")).toBe("otterflo-acme");
    expect(serverName("Alex's sandbox")).toBe("otterflo-alex-s-sandbox");
    expect(serverName("")).toBe("otterflo");
  });

  it("says what sync is doing, conflicts first", () => {
    expect(syncLine(status())).toEqual({ text: "all files synced", tone: "ok" });
    expect(syncLine(status({ state: "syncing", pending: 3 })).text).toBe("syncing 3 files");
    expect(syncLine(status({ state: "paused" })).text).toBe("paused");
    expect(syncLine(status({ conflicts: [{ path: "/a.md", copy: "/a (Mac).md", at: null }] }))).toEqual({ text: "1 conflict", tone: "warn" });
    expect(syncLine(undefined).tone).toBe("muted");
    expect(changesLabel(3, false)).toBe("3 changes");
    expect(changesLabel(1, false)).toBe("1 change");
    expect(changesLabel(1, true)).toBe("new file");
  });

  it("says the same as a tag: a conflict waits for the person, and only what went wrong is red", () => {
    const conflicts = [{ path: "/a.md", copy: "/a (Mac).md", at: null }];
    expect(syncTag(status())).toEqual({ text: "All files synced", tone: "green" });
    expect(syncTag(status({ state: "syncing", pending: 3 }))).toEqual({ text: "Syncing 3 files", tone: "blue" });
    expect(syncTag(status({ state: "paused" }))).toEqual({ text: "Paused", tone: "gray" });
    expect(syncTag(status({ state: "error" }))).toEqual({ text: "Can't sync", tone: "red" });
    expect(syncTag(status({ state: "error", conflicts }))).toEqual({ text: "1 conflict", tone: "amber" });
    expect(syncTag(undefined)).toEqual({ text: "Not synced yet", tone: "gray" });
  });

  it("groups drives by account and adds up what is on this Mac", () => {
    const drives = [drive("a", "u1", true, 1_000), drive("b", "u1", false, null), drive("c", "u2", true, 500, 2_000)];
    expect(drivesByAccount(drives).map((group) => [group.userId, group.drives.length])).toEqual([
      ["u1", 2],
      ["u2", 1],
    ]);
    const shares = spaceShares(drives);
    expect(shares.onThisMac).toBe(1_500);
    expect(shares.total).toBe(3_000);
    expect(shares.parts.map((part) => part.drive.id)).toEqual(["u1.a", "u2.c"]);
  });

  it("knows what is kept once a drive or one of its folders is, and once it no longer is", () => {
    const one = { ...drive("Acme", "u1", true, 1_000), kept: ["/Users/alex/Otterflo/Acme/Sales"] };
    expect(keptAfter(one, one.path!, true)).toMatchObject({ keepOnThisMac: true, kept: one.kept });
    expect(keptAfter({ ...one, keepOnThisMac: true }, one.path!, false).keepOnThisMac).toBe(false);
    const marketing = "/Users/alex/Otterflo/Acme/Marketing";
    expect(keptAfter(one, marketing, true).kept).toEqual([...one.kept, marketing]);
    expect(keptAfter(one, one.kept[0]!, true).kept).toEqual(one.kept);
    expect(keptAfter(one, one.kept[0]!, false)).toMatchObject({ keepOnThisMac: false, kept: [] });
  });

  it("reads the right queries again for each change", () => {
    expect(staleKeys({ what: "accounts", active: null })).toContainEqual(["desktop", "accounts"]);
    expect(staleKeys({ what: "claude-code" })).toContainEqual(["desktop", "claude-code"]);
    expect(staleKeys({ what: "navigate", page: "drives" })).toEqual([]);
  });
});
