import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FolderRow } from "../bridge";
import { RowStatus } from "../folder-page";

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
    expect(html).toContain('aria-label="Keep Marketing on this Mac"');
    expect(html).toContain(">Cancel<");
  });

  it("has no Cancel once it syncs or is left out", () => {
    expect(render(team({ state: "syncing", pending: 2 }))).not.toContain(">Cancel<");
    expect(render(team({ state: "leftOut" }))).not.toContain(">Cancel<");
  });
});
