import { describe, expect, it, vi } from "vitest";
import { desktopFolders, type DriveSyncStatus, type FolderPlanRow, type FolderRow, type OtterfloDesktop } from "../bridge";
import {
  canTrash,
  driveRepos,
  folderName,
  folderStrip,
  folderSummary,
  folderTarget,
  keptBy,
  leaveOutNeighbors,
  notHereLine,
  reposNotHere,
  reposStay,
  retryText,
  rowState,
  treeLines,
  uploadFirst,
} from "../folder";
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
  it("sums the folder up in a tag and a line", () => {
    expect(folderSummary({ state: "synced", pending: 0, spaceUsed: 2_400_000_000, repos: { total: 3, copying: 1 } })).toEqual({
      text: "Documents up to date",
      tone: "green",
      line: "2.4 GB · 1 repo still copying",
    });
    expect(folderSummary({ state: "syncing", pending: 3, spaceUsed: null, repos: { total: 0, copying: 0 } })).toEqual({ text: "Syncing 3 files", tone: "blue", line: null });
    expect(folderSummary({ state: "offline", pending: 0, spaceUsed: null, repos: { total: 2, copying: 2 } })).toEqual({
      text: "Offline, waiting to sync",
      tone: "gray",
      line: "2 repos still copying",
    });
  });

  it("says who keeps each row", () => {
    expect(keptBy(row({ keptBy: "git", branch: "alex/rate-limits" }))).toBe("git · alex/rate-limits");
    expect(keptBy(row({ keptBy: "otterflo" }))).toBe("Otterflo sync");
    expect(keptBy(row({ keptBy: null }))).toBeNull();
    // D24b: a team folder that is the person's own checkout.
    expect(keptBy(row({ kind: "team", keptBy: "git", state: "checkout", branch: null }))).toBe("git · your own clone");
  });

  it("says what each repo is doing, with the one action it offers", () => {
    expect(rowState(row({ state: "behind", behind: 2 }))).toEqual({ kind: "pull", text: "2 new commits on GitHub", action: "pull" });
    expect(rowState(row({ state: "changes", changed: 4 }))).toEqual({ kind: "changes", text: "4 changed files, yours", action: null });
    // D24b: commits to push, with an up arrow.
    expect(rowState(row({ state: "ahead", ahead: 3 }))).toEqual({ kind: "push", text: "3 commits to push", action: null });
    expect(rowState(row({ state: "ahead", ahead: 1 })).text).toBe("1 commit to push");
    expect(rowState(row({ state: "cloning", progress: 0.64 })).kind).toBe("cloning");
    expect(rowState(row({ state: "waiting" })).text).toBe("Waiting to clone");
    // D24b: a blocked clone says so in short, with Show in Finder and Try again; the sentence is its tooltip.
    expect(rowState(row({ state: "blocked", message: "~/Code/acme/Development/web isn’t empty. Move what’s there, then try again." }))).toEqual({
      kind: "problem",
      text: "Folder isn’t empty",
      action: "retry",
      reveal: true,
      detail: "~/Code/acme/Development/web isn’t empty. Move what’s there, then try again.",
    });
    expect(rowState(row({ state: "failed", message: "fatal: repository not found" }))).toMatchObject({ text: "fatal: repository not found", action: "retry" });
    expect(rowState(row({ state: "failed", message: "x" })).reveal).toBeUndefined();
    expect(rowState(row({ state: "upToDate" })).text).toBe("Up to date");
  });

  it("says what each folder is doing", () => {
    const team = (overrides: Partial<FolderRow>) => row({ kind: "team", keptBy: "otterflo", ...overrides });
    expect(rowState(team({ state: "syncing", pending: 3 }))).toEqual({ kind: "syncing", text: "Syncing 3 files", action: null });
    expect(rowState(team({ state: "leftOut", keptBy: null }))).toEqual({ kind: "leftOut", text: "Left out on this computer", action: "add" });
    // D24b: the person's own checkout is git's, not faded and not left out.
    expect(rowState(team({ state: "checkout", keptBy: "git" }))).toEqual({ kind: "checkout", text: "Not synced: git keeps it", action: null });
    // An older app said so in a left-out row's message.
    expect(rowState(team({ state: "leftOut", message: "A git repo here: git keeps it" })).kind).toBe("checkout");
    // D27: leaving it out, its changes upload first.
    expect(rowState(team({ state: "leaving", pending: 3 }))).toEqual({ kind: "leaving", text: "3 changes upload first", action: null });
    expect(rowState(team({ state: "leaving", pending: 0 })).text).toBe("Syncing");
    expect(rowState(team({ state: "upToDate" })).kind).toBe("ok");
  });

  it("sums up the team folders and repos for This Mac (D22b)", () => {
    const team = (name: string, state = "upToDate") => row({ name, path: `/${name}`, depth: 0, kind: "team", keptBy: "otterflo", state });
    const repo = (name: string, state: string) => row({ name, path: `/Development/${name}`, state });
    const rows = [team("General"), team("Marketing"), team("Development"), repo("web", "behind"), repo("api", "upToDate"), repo("mobile", "upToDate"), team("Support", "leftOut")];
    const strip = folderStrip(rows);
    expect(strip.teams.map((item) => item.name)).toEqual(["General", "Marketing", "Development", "Support"]);
    expect(strip.teamsText).toBe("3 team folders · 1 left out");
    expect(strip.reposText).toBe("3 repos · 1 to pull");
    expect(folderStrip([team("General")])).toMatchObject({ teamsText: "1 team folder", reposText: null });
    expect(folderStrip([team("Development"), repo("web", "cloning")]).reposText).toBe("1 repo · 1 still copying");
    expect(folderStrip([team("Development"), repo("web", "ahead"), repo("api", "ahead")]).reposText).toBe("2 repos · 2 to push");
  });

  it("draws the team folder being left out between its neighbors (D27)", () => {
    const team = (name: string) => row({ name, path: `/${name}`, depth: 0, kind: "team", keptBy: "otterflo" });
    const rows = [team("General"), team("Marketing"), team("Development"), row({ path: "/Development/web" }), team("Support")];
    const names = (path: string) => leaveOutNeighbors(rows, path).map(({ row: item, leaving }) => (leaving ? `[${item.name}]` : item.name));
    expect(names("/Marketing")).toEqual(["General", "[Marketing]", "Development"]);
    expect(names("/general")).toEqual(["[General]", "Marketing", "Development"]);
    expect(names("/Support")).toEqual(["Marketing", "Development", "[Support]"]);
    expect(names("/Sales")).toEqual([]);
  });

  it("never offers the Trash with a repo inside (D27)", () => {
    const rows = [row({ kind: "team", path: "/Development" }), row({ path: "/Development/web" }), row({ kind: "team", path: "/Marketing" })];
    expect(canTrash({ path: "/Development", repoInside: false }, rows)).toBe(false);
    expect(canTrash({ path: "/Marketing", repoInside: false }, rows)).toBe(true);
    expect(canTrash({ path: "/Marketing", repoInside: true }, rows)).toBe(false);
    expect(uploadFirst(1)).toBe("1 change upload first");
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

describe("a drive's repos (Repo folders on a drive)", () => {
  const status = (repos?: FolderRow[]): DriveSyncStatus => ({
    driveId: "u1.w1",
    state: "synced",
    pending: 0,
    conflicts: [],
    spaceUsed: null,
    claudeCodeEdits: [],
    ...(repos ? { repos } : {}),
  });

  it("are the drive's repo rows, or null from an app before drives had repos", () => {
    const web = row({ depth: 0, localPath: "/Users/alex/Otterflo/.repos/Acme Software/Development/web", linked: true });
    expect(driveRepos([status([web])], "u1.w1")).toEqual([web]);
    expect(driveRepos([status([])], "u1.w1")).toEqual([]);
    expect(driveRepos([status()], "u1.w1")).toBeNull();
    expect(driveRepos(undefined, "u1.w1")).toBeNull();
    expect(driveRepos([status([web])], "u1.w2")).toBeNull();
  });

  it("show as D18b's repo rows: git and the branch, Pull, and Try again", () => {
    expect(keptBy(row({ branch: "alex/rate-limits" }))).toBe("git · alex/rate-limits");
    expect(rowState(row({ state: "behind", behind: 2 }))).toMatchObject({ kind: "pull", action: "pull" });
    expect(rowState(row({ state: "blocked", message: "~/Otterflo/Acme Software/Development/web isn’t empty." }))).toMatchObject({
      kind: "problem",
      action: "retry",
      reveal: true,
    });
  });

  it("not on this computer are the ones not cloned or not in the drive yet", () => {
    const here = row({ localPath: "/Users/alex/Otterflo/.repos/Acme Software/Development/web", linked: true });
    const checking = row({ state: "waiting", localPath: here.localPath! });
    const toClone = row({ name: "api", path: "/Development/api", state: "waiting" });
    const cloning = row({ name: "app", path: "/Development/app", state: "cloning", progress: 0.4 });
    const failed = row({ name: "site", path: "/Product/site", state: "failed", message: "fatal: early EOF" });
    const blocked = row({ name: "docs", path: "/Product/docs", state: "blocked", linked: false, message: "~/Otterflo/Acme/Product/docs isn’t empty." });
    const unlinked = row({ name: "ops", path: "/Product/ops", localPath: "/Users/alex/Otterflo/.repos/Acme/Product/ops", linked: false });
    // Before the app looked at its link, a clone counts as here.
    const unknown = row({ name: "cli", path: "/Product/cli", localPath: "/Users/alex/Otterflo/.repos/Acme/Product/cli" });
    expect(reposNotHere([here, checking, toClone, cloning, failed, blocked, unlinked, unknown])).toEqual([toClone, cloning, failed, blocked, unlinked]);
    expect(reposNotHere(null)).toEqual([]);
  });

  it("say why under the name, with a failed repo's next try on its own", () => {
    const now = Date.UTC(2026, 11, 18, 15, 0);
    expect(retryText(null, now)).toBeNull();
    expect(retryText(now + 4 * 60_000 + 10_000, now)).toBe("Tries again in 5 min");
    expect(retryText(now + 60 * 60_000, now)).toBe("Tries again in an hour");
    expect(retryText(now - 1_000, now)).toBe("Tries again in a moment");
    const reach = "Your git can’t reach acme/site on GitHub. Check that you can clone it in Terminal.";
    expect(notHereLine(row({ state: "failed", message: reach, retryAt: now + 60_000 }), now)).toBe(`${reach} · Tries again in 1 min`);
    // An app from before retries on its own: just git's line.
    expect(notHereLine(row({ state: "failed", message: "fatal: early EOF" }), now)).toBe("fatal: early EOF");
    expect(notHereLine(row({ state: "blocked", message: "~/Otterflo/Acme/Product/docs isn’t empty." }), now)).toBe("~/Otterflo/Acme/Product/docs isn’t empty.");
    expect(notHereLine(row({ linked: false }), now)).toBe("Cloned. It appears in the drive once its folder there is free.");
    expect(notHereLine(row({ state: "cloning", progress: 0.4 }), now)).toBeNull();
    expect(notHereLine(row({ state: "waiting" }), now)).toBeNull();
  });

  it("are named in the remove warning, since their clones stay", () => {
    expect(reposStay(0)).toBeNull();
    expect(reposStay(1)).toBe("1 repo stays in ~/Otterflo/.repos: it may hold work that isn’t pushed.");
    expect(reposStay(2)).toBe("2 repos stay in ~/Otterflo/.repos: they may hold work that isn’t pushed.");
  });
});
