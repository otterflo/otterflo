import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ALEX, SAM, TURN_INFO, TURN_SET, UNDO_CONFLICT, UNDO_DONE } from "@/features/github/changes/fixtures";
import type { ChangeSet, TurnInfo } from "@/features/github/changes/types";
import { onlyPersonCanUndo } from "@/features/github/changes/words";

vi.mock("@/lib/api", () => ({ api: {} }));
const { TurnBar } = await import("../review-page");

const bar = (info: Partial<TurnInfo> = {}, set: Partial<ChangeSet> = {}, viewerId = ALEX.userId) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(TurnBar, { info: { ...TURN_INFO, ...info }, set: { ...TURN_SET, ...set }, viewerId })))
    .replaceAll("<!-- -->", "")
    .replaceAll("&#x27;", "'");
const undo = (html: string) => /<button[^>]*>(?:(?!<\/button>)[^])*Undo this turn/.exec(html)?.[0] ?? null;

describe("the line above a turn's code", () => {
  it("says what was asked, and undoes it for its person", () => {
    const mine = bar();
    expect(mine).toContain(TURN_INFO.title);
    expect(undo(mine)).not.toContain('disabled=""');
    expect(bar({ title: "" })).toContain(">A turn<");
  });

  it("can't undo while the agent works, or somebody else's", () => {
    const reason = "Wait for the run to finish, or stop it, then undo.";
    expect(undo(bar({ canUndo: { allowed: false, mode: null, reason } }))).toContain('disabled=""');
    expect(undo(bar({ person: SAM, canUndo: { allowed: false, mode: null, reason: onlyPersonCanUndo(SAM.name) } }))).toContain('disabled=""');
  });

  it("says how an undo went in its place, its sign with its words and the way on after them", () => {
    const done = bar({ undo: UNDO_DONE });
    expect(undo(done)).toBeNull();
    expect(done).toContain("Undone · reverted in");
    const conflict = bar({ undo: UNDO_CONFLICT });
    const said = /<span data-slot="undo-state-text"[^>]*>((?:(?!data-slot=)[^])*?)<\/span><\/span>/.exec(conflict)?.[1] ?? "";
    expect(said).toContain("<svg");
    expect(said).toContain("Couldn't undo: later changes touched the same lines");
    expect(conflict.indexOf("Ask Otterflo to fix")).toBeGreaterThan(conflict.indexOf("Couldn't undo"));
    expect(bar({ undo: UNDO_CONFLICT }, {}, SAM.userId)).not.toContain("Ask Otterflo to fix");
  });

  it("says when GitHub doesn't have it yet", () => {
    expect(bar({}, { pushed: false })).toContain("Not on GitHub yet");
    expect(bar()).not.toContain("Not on GitHub yet");
  });
});
