import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FolderRow } from "../bridge";
import { DriveRepoRows, RowStatus } from "../folder-page";

const team = (overrides: Partial<FolderRow>): FolderRow => ({
  name: "Marketing",
  path: "/Marketing",
  depth: 0,
  kind: "team",
  keptBy: "otterflo",
  state: "upToDate",
  pending: 0,
  branch: null,
  changed: 0,
  ahead: 0,
  behind: 0,
  progress: null,
  message: null,
  bytes: null,
  repoInside: false,
  ...overrides,
});

const render = (row: FolderRow) =>
  renderToStaticMarkup(createElement(RowStatus, { row, busy: false, onPull: vi.fn(), onRetry: vi.fn(), onReveal: null, onAdd: vi.fn(), onCancelLeaving: vi.fn() }));

describe("a team folder being left out (D27, D28)", () => {
  it("offers Cancel while its changes upload first, so a folder stuck uploading can stay", () => {
    const html = render(team({ state: "leaving", pending: 3 }));
    expect(html).toContain("3 changes upload first");
    expect(html).toContain('aria-label="Keep Marketing on this computer"');
    expect(html).toContain(">Cancel<");
  });

  it("has no Cancel once it syncs or is left out", () => {
    expect(render(team({ state: "syncing", pending: 2 }))).not.toContain(">Cancel<");
    expect(render(team({ state: "leftOut" }))).not.toContain(">Cancel<");
  });
});

describe("a drive's repos (Repo folders on a drive)", () => {
  const repo = (overrides: Partial<FolderRow>): FolderRow =>
    team({
      name: "web",
      path: "/Development/web",
      kind: "repo",
      keptBy: "git",
      branch: "main",
      localPath: "/Users/alex/Otterflo/.repos/Acme Software/Development/web",
      linked: true,
      ...overrides,
    });
  const rows = (list: FolderRow[]) =>
    renderToStaticMarkup(
      createElement(DriveRepoRows, { rows: list, displayPath: "~/Otterflo/Acme Software", working: null, onPull: vi.fn(), onRetry: vi.fn(), onReveal: vi.fn() }),
    );

  it("shows D18b's repo rows: git and the branch, the state, and Show in Finder for the clone", () => {
    const html = rows([repo({ branch: "alex/rate-limits" }), repo({ name: "api", path: "/Development/api", state: "behind", behind: 2 })]);
    expect(html).toContain("Repos in ~/Otterflo/Acme Software");
    expect(html).toContain("git · alex/rate-limits");
    expect(html).toContain("Up to date");
    expect(html).toContain("2 new commits on GitHub");
    expect(html).toContain(">Pull<");
    expect(html).toContain('aria-label="Show web in Finder"');
    expect(html).toContain("~/Otterflo/.repos");
  });

  it("offers Try again for a blocked repo, and one Show in Finder", () => {
    const html = rows([repo({ state: "blocked", message: "~/Otterflo/Acme Software/Development/web isn’t empty. Move what’s there, then try again." })]);
    expect(html).toContain("Folder isn’t empty");
    expect(html).toContain(">Try again<");
    expect(html).toContain('aria-label="Show in Finder"');
    expect(html).not.toContain('aria-label="Show web in Finder"');
  });

  it("names the computer's file manager where it isn't Finder", () => {
    const html = renderToStaticMarkup(
      createElement(RowStatus, {
        row: repo({ state: "blocked" }),
        busy: false,
        onPull: vi.fn(),
        onRetry: vi.fn(),
        onReveal: vi.fn(),
        revealLabel: "Show in File Explorer",
        onAdd: vi.fn(),
        onCancelLeaving: vi.fn(),
      }),
    );
    expect(html).toContain('aria-label="Show in File Explorer"');
    expect(html).not.toContain("Finder");
  });

  it("says so while the clone isn't in the drive yet", () => {
    expect(rows([repo({ linked: false })])).toContain("Not in the drive yet");
    expect(rows([repo({ linked: false, state: "cloning", progress: 0.4 })])).not.toContain("Not in the drive yet");
  });
});
