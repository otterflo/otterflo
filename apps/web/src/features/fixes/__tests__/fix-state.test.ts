import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { busyRunOf, fixAllowed, fixKey, NO_SENTENCE, outcomeOf, rememberedFix, rememberFix } from "../fix-state";

const rule = (tool: string, value: "allowed" | "ask" | "off", personal = false) => ({ tool, rule: value, personal, updatedAt: "2026-12-03T10:00:00Z" });

describe("Fix with agent: who sees the button", () => {
  it("is Allowed with no rule, and Ask reads as Allowed", () => {
    expect(fixAllowed({ workspace: [], personal: [] })).toBe(true);
    expect(fixAllowed({ workspace: [rule("fix_file", "ask")], personal: [] })).toBe(true);
    expect(fixAllowed({ workspace: [rule("*", "ask")], personal: [] })).toBe(true);
  });

  it("is hidden when the workspace turns it Off, itself or with *, or the person does", () => {
    expect(fixAllowed({ workspace: [rule("fix_file", "off")], personal: [] })).toBe(false);
    expect(fixAllowed({ workspace: [rule("*", "off")], personal: [] })).toBe(false);
    expect(fixAllowed({ workspace: [], personal: [rule("fix_file", "off", true)] })).toBe(false);
    // The workspace's Off holds over a person's Allowed.
    expect(fixAllowed({ workspace: [rule("fix_file", "off")], personal: [rule("fix_file", "allowed", true)] })).toBe(false);
    // Its own rule wins over the workspace's *.
    expect(fixAllowed({ workspace: [rule("*", "off"), rule("fix_file", "allowed")], personal: [] })).toBe(true);
  });

  it("is unknown while the rules load", () => {
    expect(fixAllowed(undefined)).toBeUndefined();
  });
});

describe("Fix with agent: how the run ended", () => {
  const view = { ended: false, changedFiles: [] as string[], summary: null as string | null, error: null as string | null };

  it("is fixing while the run goes", () => {
    expect(outcomeOf("run-1", view)).toEqual({ phase: "fixing", runId: "run-1" });
  });

  it("is fixed once the run changed the file, so its agent edit shows for Keep or Rewind", () => {
    expect(outcomeOf("run-1", { ...view, ended: true, changedFiles: ["/Marketing/tasks/MKT-1.md"], summary: "Set the status back to In progress." })).toEqual({
      phase: "fixed",
      runId: "run-1",
    });
  });

  it("shows the run's one sentence when it changed nothing, else its error, else a plain one", () => {
    const sentence = "I can't tell which status you meant, so I left the file as it is.";
    expect(outcomeOf("run-1", { ...view, ended: true, summary: sentence })).toEqual({ phase: "unfixed", runId: "run-1", sentence });
    expect(outcomeOf("run-1", { ...view, ended: true, error: "The run could not be queued." })).toMatchObject({ sentence: "The run could not be queued." });
    expect(outcomeOf("run-1", { ...view, ended: true, summary: "  " })).toMatchObject({ sentence: NO_SENTENCE });
  });

  it("follows the run already going on a 409", () => {
    const busy = new ApiError("api", 409, "conflict", "Otterflo is already fixing it.", { error: { code: "conflict", message: "…", runId: "run-9" } });
    expect(busyRunOf(busy)).toBe("run-9");
    expect(busyRunOf(new ApiError("api", 403, "forbidden", "Fix with agent is turned off in this workspace."))).toBeNull();
    expect(busyRunOf(new Error("boom"))).toBeNull();
  });
});

describe("Fix with agent: what a view shown again remembers", () => {
  const key = fixKey("ws_1", "/Marketing/tasks/MKT-1.md");

  it("follows the same run, and keeps a run's sentence while the problem is the same", () => {
    expect(rememberedFix(key, "The status isn't known.")).toEqual({ phase: "idle" });
    rememberFix(key, "The status isn't known.", { phase: "fixing", runId: "run-1" });
    // A run still going is followed whatever the problem now says.
    expect(rememberedFix(key, "Another problem.")).toEqual({ phase: "fixing", runId: "run-1" });
    rememberFix(key, "The status isn't known.", { phase: "unfixed", runId: "run-1", sentence: "It can't be fixed." });
    expect(rememberedFix(key, "The status isn't known.")).toMatchObject({ phase: "unfixed" });
    // A new problem brings the button back.
    expect(rememberedFix(key, "Another problem.")).toEqual({ phase: "idle" });
    rememberFix(key, null, { phase: "fixed", runId: "run-2" });
    expect(rememberedFix(key, "The status isn't known.")).toEqual({ phase: "idle" });
  });
});
