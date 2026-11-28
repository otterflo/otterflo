import { describe, expect, it, vi } from "vitest";
import { desktopFolders, type FolderPlanRow, type FolderRow, type OtterfloDesktop } from "../bridge";
import { folderName, folderSummary, folderTarget, keptBy, rowState, treeLines } from "../folder";
import { staleKeys } from "../queries";

const BASE = ["accounts", "activeAccount", "switchAccount", "addAccount", "signOut", "authHeader", "drives", "setDrive", "keepOnThisMac", "revealInFinder", "claudeCode", "connect", "disconnect", "openIn", "syncStatus", "pauseSync"];

function fakeBridge(extra: string[] = []): OtterfloDesktop {
  return Object.fromEntries([...BASE, ...extra].map((name) => [name, vi.fn(async () => undefined)])) as unknown as OtterfloDesktop;
}

const plan = (depth: number, name: string, repo = false): FolderPlanRow => ({
  name,
  path: `/${name}`,
  depth,
  kind: repo ? "repo" : "folder",
  repo: repo ? { repo: `acme/${name}`, defaultBranch: "main" } : null,
});

const row = (overrides: Partial<FolderRow>): FolderRow => ({
  name: "web",
  path: "/Development/web",
  depth: 1,
  kind: "repo",
  keptBy: "git",
  state: "upToDate",
  pending: 0,
  branch: "main",
  changed: 0,
  ahead: 0,
  behind: 0,
  progress: null,
  message: null,
  ...overrides,
});

describe("D18a's preview tree", () => {
  it("draws team folders and the way to each repo, repo notes in one column", () => {
    const lines = treeLines([
      plan(0, "General"),
      plan(0, "Marketing"),
      plan(0, "Sales"),
      plan(0, "Development"),
      plan(1, "web", true),
      plan(1, "api", true),
      plan(1, "mobile", true),
      plan(1, "Tasks"),
      plan(0, "Support"),
    ]);
    const text = lines.map((line) => `${line.prefix}${line.name}${line.note ?? ""}`.trimEnd());
    expect(text).toEqual([
      "├─ General/",
      "├─ Marketing/",
      "├─ Sales/",
      "├─ Development/",
      "│  ├─ web/        git clone · main",
      "│  ├─ api/        git clone · main",
      "│  ├─ mobile/     git clone · main",
      "│  └─ Tasks/",
      "└─ Support/",
    ]);
    expect(lines[4]!.repo).toBe(true);
    expect(lines[7]!.repo).toBe(false);
  });

  it("keeps the line going past a deeper folder's last child", () => {
    const text = treeLines([plan(0, "Engineering"), plan(1, "projects"), plan(2, "app", true), plan(1, "notes"), plan(0, "General")]).map(
      (line) => `${line.prefix}${line.name}`.trimEnd(),
    );
    expect(text).toEqual(["├─ Engineering/", "│  ├─ projects/", "│  │  └─ app/", "│  └─ notes/", "└─ General/"]);
  });

  it("names the folder", () => {
    expect(folderName("/Users/alex/Code/acme")).toBe("acme");
    expect(folderName("/Users/alex/Code/acme/")).toBe("acme");
  });
});

describe("D18b's words", () => {
  it("sums the folder up in one line", () => {
    expect(folderSummary({ state: "synced", pending: 0, spaceUsed: 2_400_000_000, repos: { total: 3, copying: 1 } })).toEqual({
      text: "Documents up to date · 2.4 GB · 1 repo still copying",
      tone: "ok",
    });
    expect(folderSummary({ state: "syncing", pending: 3, spaceUsed: null, repos: { total: 0, copying: 0 } })).toEqual({ text: "Syncing 3 files", tone: "busy" });
    expect(folderSummary({ state: "offline", pending: 0, spaceUsed: null, repos: { total: 2, copying: 2 } }).text).toBe(
      "Offline, waiting to sync · 2 repos still copying",
    );
  });

  it("says who keeps each row", () => {
    expect(keptBy(row({ keptBy: "git", branch: "alex/rate-limits" }))).toBe("git · alex/rate-limits");
    expect(keptBy(row({ keptBy: "otterflo" }))).toBe("Otterflo sync");
    expect(keptBy(row({ keptBy: null }))).toBeNull();
  });

  it("says what each repo is doing, with the one action it offers", () => {
    expect(rowState(row({ state: "behind", behind: 2 }))).toEqual({ kind: "pull", text: "2 new commits on GitHub", action: "pull" });
    expect(rowState(row({ state: "changes", changed: 4 }))).toEqual({ kind: "changes", text: "4 changed files, yours", action: null });
    expect(rowState(row({ state: "ahead", ahead: 1 })).text).toBe("1 commit not on GitHub");
    expect(rowState(row({ state: "cloning", progress: 0.64 })).kind).toBe("cloning");
    expect(rowState(row({ state: "waiting" })).text).toBe("Waiting to clone");
    expect(rowState(row({ state: "blocked", message: "~/Code/acme/Development/web isn’t empty." }))).toEqual({
      kind: "problem",
      text: "~/Code/acme/Development/web isn’t empty.",
      action: "retry",
    });
    expect(rowState(row({ state: "upToDate" })).text).toBe("Up to date");
  });

  it("says what each folder is doing", () => {
    const team = (overrides: Partial<FolderRow>) => row({ kind: "team", keptBy: "otterflo", ...overrides });
    expect(rowState(team({ state: "syncing", pending: 3 }))).toEqual({ kind: "syncing", text: "Syncing 3 files", action: null });
    expect(rowState(team({ state: "leftOut", keptBy: null }))).toEqual({ kind: "leftOut", text: "Left out on this Mac", action: "add" });
    expect(rowState(team({ state: "leftOut", message: "A git repo here: git keeps it" })).action).toBeNull();
    expect(rowState(team({ state: "upToDate" })).kind).toBe("ok");
  });

  it("links to the workspace's page on this Mac", () => {
    expect(folderTarget("u1.w1")).toEqual({ to: "/w/$workspace/settings/this-mac/drives/$drive", params: { drive: "u1.w1" } });
  });
});

describe("the bridge's workspace folders", () => {
  it("are there only when the app has every method", () => {
    const methods = ["folderPlan", "chooseFolder", "setFolder", "folderStatus", "pullRepo", "cloneRepo", "setLeftOut", "openTerminal"];
    const full = fakeBridge(methods);
    expect(desktopFolders(full)).toBe(full);
    expect(desktopFolders(fakeBridge())).toBeNull();
    expect(desktopFolders(null)).toBeNull();
  });

  it("read again when sync or drives change", () => {
    expect(staleKeys({ what: "sync" })).toContainEqual(["desktop", "folder"]);
    expect(staleKeys({ what: "drives" })).toContainEqual(["desktop", "folder-plan"]);
  });
});
