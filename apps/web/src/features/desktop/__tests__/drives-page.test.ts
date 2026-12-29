import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DesktopDrive, DesktopWorkspace, DriveSyncStatus, FolderRow } from "../bridge";
import { AccountCard, ReposNotHere } from "../drives-page";

const NOW = Date.UTC(2026, 11, 18, 15, 0);

const repo = (overrides: Partial<FolderRow>): FolderRow => ({
  name: "web",
  path: "/Development/web",
  depth: 0,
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

const render = (rows: FolderRow[], working: string | null = null) =>
  renderToStaticMarkup(createElement(ReposNotHere, { rows, now: NOW, working, onRetry: vi.fn(), onReveal: vi.fn() }));

describe("a drive's repos not on this computer, on the Drives page", () => {
  it("shows a failed repo with git's line, its next try on its own, and Try again", () => {
    const message = "Your git can’t reach acme/web on GitHub. Check that you can clone it in Terminal.";
    const html = render([repo({ state: "failed", message, retryAt: NOW + 5 * 60_000 })]);
    expect(html).toContain('aria-label="web, not on this computer yet"');
    expect(html).toContain("/Development/web");
    expect(html).toContain(`${message} · Tries again in 5 min`);
    expect(html).toContain("Git couldn’t clone it");
    expect(html).toContain(">Try again<");
    // The sentence shows once, under the name, not again beside Try again.
    expect(html.split(message).length - 1).toBe(1);
  });

  it("shows a blocked repo with what's in the way, Show in Finder and Try again", () => {
    const message = "~/Otterflo/Acme Software/Development/web isn’t empty. Move what’s there, and the repo appears there on its own.";
    const html = render([repo({ state: "blocked", message, linked: false, localPath: "/Users/alex/Otterflo/Acme Software/Development/web" })]);
    expect(html).toContain("Folder isn’t empty");
    expect(html).toContain(message);
    expect(html).toContain('aria-label="Show in Finder"');
    expect(html).toContain(">Try again<");
    // A fixed lane: the state's words shrink rather than push the buttons out; Show in Finder, then Try again, last.
    expect(html).toMatch(/class="[^"]*\bw-\[252px\][^"]*"/);
    expect(html).toMatch(/<span class="text-xs min-w-0 grow truncate"[^>]*>Folder isn’t empty<\/span>/);
    expect(html.indexOf('aria-label="Show in Finder"')).toBeLessThan(html.indexOf(">Try again<"));
  });

  it("shows cloning with its bar, waiting, and a clone not in the drive yet, without Try again", () => {
    const html = render([
      repo({ name: "api", path: "/Development/api", state: "cloning", progress: 0.42 }),
      repo({ name: "app", path: "/Development/app", state: "waiting" }),
      repo({ name: "ops", path: "/Product/ops", linked: false, localPath: "/Users/alex/Otterflo/.repos/Acme/Product/ops" }),
    ]);
    expect(html).toContain('aria-valuenow="42"');
    expect(html).toContain("Waiting to clone");
    expect(html).toContain("Not in the drive yet");
    expect(html).toContain("Cloned. It appears in the drive once its folder there is free.");
    expect(html).not.toContain("Try again");
    expect(html).not.toContain("Up to date");
  });

  it("keeps Try again from a second click while it goes", () => {
    const html = render([repo({ state: "failed", message: "fatal: early EOF" })], "/Development/web");
    // It keeps the cursor meanwhile, so it says so without the `disabled` attribute.
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*aria-busy="true"[^>]*>.*Try again<\/button>/);
  });

  it("shows nothing when every repo is here", () => {
    expect(render([])).toBe("");
  });
});

describe("the Drives page's account card", () => {
  const workspace = (id: string, name: string): DesktopWorkspace => ({ id, name, slug: id, role: "owner", logo: null, color: null });
  const drive = (id: string, name: string, overrides: Partial<DesktopDrive> = {}): DesktopDrive => ({
    id: `u1.${id}`,
    userId: "u1",
    email: "alex@acme.example",
    workspace: workspace(id, name),
    name,
    on: true,
    mode: "drive",
    path: `/Users/alex/Otterflo/${name}`,
    displayPath: `~/Otterflo/${name}`,
    keepOnThisMac: false,
    kept: [],
    onThisMac: 1_200_000,
    total: 9_000_000,
    claudeCode: null,
    ...overrides,
  });
  const status = (driveId: string, repos: FolderRow[]): DriveSyncStatus => ({ driveId, state: "synced", pending: 0, conflicts: [], spaceUsed: null, claudeCodeEdits: [], repos });
  const failed = repo({ name: "website", path: "/Product/website", state: "failed", message: "Your git can’t reach acme/website on GitHub.", retryAt: Date.now() + 15 * 60_000 });
  const here = repo({ name: "api", path: "/Product/api", localPath: "/Users/alex/Otterflo/.repos/Acme/Product/api", linked: true });
  const card = (drives: DesktopDrive[], sync: DriveSyncStatus[]) =>
    renderToStaticMarkup(
      createElement(AccountCard, {
        account: undefined,
        email: "alex@acme.example",
        current: true,
        drives,
        sync,
        working: null,
        connectDisabled: false,
        onSignOut: vi.fn(),
        onSetDrive: vi.fn(),
        onKeep: vi.fn(),
        onReveal: vi.fn(),
        revealLabel: "Show in Finder",
        canDrive: true,
        onConnect: vi.fn(),
        onDisconnect: vi.fn(),
        onFolder: null,
        onRetryRepo: vi.fn(),
        onRevealRepo: vi.fn(),
      }),
    );

  it("shows a drive's failed repo under it, with its message, and not the repos already here", () => {
    const html = card([drive("w1", "Acme"), drive("w2", "Acme Labs")], [status("u1.w1", [here, failed]), status("u1.w2", [])]);
    expect(html).toContain('aria-label="website, not on this computer yet"');
    expect(html).toContain("Your git can’t reach acme/website on GitHub. · Tries again in 15 min");
    expect(html).toContain(">Try again<");
    expect(html).not.toContain("api, not on this computer yet");
    // Right under its drive: after Acme's row, before Acme Labs'.
    expect(html.indexOf("website, not on this computer yet")).toBeGreaterThan(html.indexOf("Acme as a drive in Finder"));
    expect(html.indexOf("website, not on this computer yet")).toBeLessThan(html.indexOf("Acme Labs as a drive in Finder"));
  });

  it("shows no repo rows for a drive that is off or a workspace folder", () => {
    expect(card([drive("w1", "Acme", { on: false })], [status("u1.w1", [failed])])).not.toContain("not on this computer yet");
    expect(card([drive("w1", "Acme", { mode: "folder" })], [status("u1.w1", [failed])])).not.toContain("not on this computer yet");
  });
});
