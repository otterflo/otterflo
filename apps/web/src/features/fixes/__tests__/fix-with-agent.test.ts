import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { ToolRules } from "@/features/settings/api";

vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ workspace: { id: "ws_1", name: "Acme", role: "member" }, me: { user: { id: "u1", name: "Alex Morgan" } } }),
}));

const { FixWithAgent, FixWithAgentView, openFixRun } = await import("../fix-with-agent");
const { closeRunSheet, runSheetTarget } = await import("@/features/runs/run-sheet-store");
const { fixKey, rememberFix } = await import("../fix-state");
const { settingsKeys } = await import("@/features/settings/api");

const PATH = "/Marketing/tasks/MKT-1 Draft launch emails.md";
const PROBLEM = 'The status "doing!" isn\'t one Otterflo knows.';

/** Renders with the tool rules already loaded (or not, with `rules` undefined). */
function html(element: ReactElement, rules?: Pick<ToolRules, "workspace" | "personal">): string {
  const client = new QueryClient();
  if (rules) client.setQueryData(settingsKeys.toolRules("ws_1"), { ...rules, defaults: "", tools: [] });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}
const view = (state: Parameters<typeof FixWithAgentView>[0]["state"]) => renderToStaticMarkup(createElement(FixWithAgentView, { state, onFix: () => undefined }));
const off = { tool: "fix_file", rule: "off" as const, personal: false, updatedAt: "2026-12-03T10:00:00Z" };

describe("the Fix with agent button", () => {
  it("is a button with Otterflo's face while idle", () => {
    const markup = view({ phase: "idle" });
    expect(markup).toContain("<button");
    expect(markup).toContain('data-slot="otter-face"');
    expect(markup).toContain("Fix with agent");
    expect(markup).not.toMatch(/ data-loading=""| data-disabled=""/);
    expect(markup).not.toContain("aria-busy");
  });

  it("says Otterflo is fixing it, with the halftone sea, while the run goes", () => {
    for (const runId of [null, "run-1"]) {
      const markup = view({ phase: "fixing", runId });
      expect(markup).toContain("Otterflo is fixing it…");
      expect(markup).toContain('aria-busy="true"');
      expect(markup).toContain('data-slot="halftone-sea"');
      expect(markup).toContain('data-state="working"');
      // With nothing to open, it can't be pressed.
      expect(markup).toMatch(/ data-disabled=""/);
      expect(markup).not.toContain("Fix with agent");
    }
  });

  it("is a button that opens the run once the run has an id, still saying Otterflo is fixing it", () => {
    const onOpenRun = vi.fn();
    const markup = renderToStaticMarkup(createElement(FixWithAgentView, { state: { phase: "fixing", runId: "run-1" }, onFix: () => undefined, onOpenRun }));
    expect(markup).toContain("Otterflo is fixing it…");
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).not.toMatch(/ data-disabled=""/);
    // Pressing it opens the run.
    const button = FixWithAgentView({ state: { phase: "fixing", runId: "run-1" }, onFix: () => undefined, onOpenRun }) as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(onOpenRun).toHaveBeenCalledWith("run-1");
    // Before the run has an id there is nothing to open: it stays busy.
    const starting = renderToStaticMarkup(createElement(FixWithAgentView, { state: { phase: "fixing", runId: null }, onFix: () => undefined, onOpenRun }));
    expect(starting).toMatch(/ data-disabled=""/);
  });

  it("opens the fix's run in the run sheet, named by its file", () => {
    closeRunSheet();
    openFixRun("run-7", "/Marketing/Spring launch/Designs/Instagram feed ad 4:5.html");
    expect(runSheetTarget()).toEqual({ runId: "run-7", path: "/Marketing/Spring launch/Designs/Instagram feed ad 4:5.html", title: "Fixing Instagram feed ad 4:5" });
    closeRunSheet();
    expect(runSheetTarget()).toBeNull();
  });

  it("goes once the run changed the file: a bar shows what changed", () => {
    expect(view({ phase: "fixed", runId: "run-1" })).toBe("");
  });

  it("shows the run's one sentence where the button was when it couldn't fix the file", () => {
    const markup = view({ phase: "unfixed", runId: "run-1", sentence: "I can't tell which status you meant, so I left the file as it is." });
    expect(markup).toContain('role="status"');
    expect(markup).toContain("I can&#x27;t tell which status you meant, so I left the file as it is.");
    expect(markup).not.toContain("<button");
  });
});

describe("FixWithAgent", () => {
  it("shows the button when the rules allow it and the person can change the file", () => {
    expect(html(createElement(FixWithAgent, { path: PATH, problem: PROBLEM }), { workspace: [], personal: [] })).toContain("Fix with agent");
  });

  it("is hidden when fix_file is Off, when the person can't change the file, and while the rules load", () => {
    expect(html(createElement(FixWithAgent, { path: PATH, problem: PROBLEM }), { workspace: [off], personal: [] })).toBe("");
    expect(html(createElement(FixWithAgent, { path: PATH, problem: PROBLEM, canWrite: false }), { workspace: [], personal: [] })).toBe("");
    expect(html(createElement(FixWithAgent, { path: PATH, problem: PROBLEM }))).toBe("");
  });

  it("follows a fix this page started when it is shown again", () => {
    const path = "/Marketing/Spring launch/project.md";
    rememberFix(fixKey("ws_1", path), "The status isn't known.", { phase: "fixing", runId: "run-1" });
    expect(html(createElement(FixWithAgent, { path, problem: "The status isn't known." }), { workspace: [], personal: [] })).toContain("Otterflo is fixing it…");
  });
});
