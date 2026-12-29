import { describe, expect, it } from "vitest";
import { at, pathIn } from "@/lib/links";
import { parseRoutinesPath, validateNewRoutineSearch, validateRoutineSearch } from "../paths";
import { signingSnippet } from "../webhook";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

describe("routines' addresses", () => {
  it("are built by lib/links with readable slugs", () => {
    expect(pathIn("acme", at.routines())).toBe("/w/acme/routines");
    expect(pathIn("acme", at.pausedRoutines())).toBe("/w/acme/routines/paused");
    expect(pathIn("acme", at.teamRoutines({ id: ID, name: "Development" }))).toBe(`/w/acme/routines/teams/development-${HEX}`);
    expect(pathIn("acme", at.newRoutine())).toBe("/w/acme/routines/new");
    expect(pathIn("acme", at.routine({ id: ID, name: "Morning brief" }))).toBe(`/w/acme/routines/morning-brief-${HEX}`);
    expect(pathIn("acme", at.editRoutine({ id: ID, name: "Morning brief" }))).toBe(`/w/acme/routines/morning-brief-${HEX}/edit`);
    expect(pathIn("acme", at.routine({ id: ID, name: "東京" }))).toBe(`/w/acme/routines/${HEX}`);
  });

  it("are read back by id, never by name", () => {
    expect(parseRoutinesPath("/w/acme/routines")).toEqual({ view: "yours" });
    expect(parseRoutinesPath("/w/acme/routines/paused")).toEqual({ view: "paused" });
    expect(parseRoutinesPath("/w/acme/routines/new")).toEqual({ view: "new" });
    expect(parseRoutinesPath(`/w/acme/routines/teams/sales-${HEX}`)).toEqual({ view: "team", teamId: ID });
    expect(parseRoutinesPath(`/w/acme/routines/renamed-${HEX}`)).toEqual({ view: "routine", routineId: ID });
    expect(parseRoutinesPath(`/w/acme/routines/${HEX}/edit`)).toEqual({ view: "edit", routineId: ID });
    // A routine named "New" or "Paused" still has its id.
    expect(parseRoutinesPath(`/w/acme/routines/new-${HEX}`)).toEqual({ view: "routine", routineId: ID });
    expect(parseRoutinesPath("/w/acme/routines/nope")).toEqual({ view: "elsewhere" });
    expect(parseRoutinesPath("/w/acme/tasks")).toEqual({ view: "elsewhere" });
  });

  it("take only what they know in their query", () => {
    expect(validateNewRoutineSearch({ team: HEX, project: "nope", template: "morning-brief", proposal: "approval-1" })).toEqual({
      team: ID,
      template: "morning-brief",
      proposal: "approval-1",
    });
    expect(validateNewRoutineSearch({ template: "blank" })).toEqual({ template: "blank" });
    expect(validateNewRoutineSearch({ template: "other" })).toEqual({});
    expect(validateRoutineSearch({ tab: "skipped" })).toEqual({ tab: "skipped" });
    expect(validateRoutineSearch({ tab: "x" })).toEqual({});
    expect(validateRoutineSearch({ tab: "all", team: HEX, run: HEX, chat: "c-1" })).toEqual({ tab: "all", team: ID, run: ID });
    expect(validateRoutineSearch({ team: "nope", run: 3 })).toEqual({});
  });
});

describe("webhook snippets", () => {
  const url = "http://api.otterflo.localhost:4300/v1/hooks/ofh_abc";

  it("sign as the contract says, and never hold the secret", () => {
    for (const language of ["curl", "node", "python"] as const) {
      const snippet = signingSnippet(language, url);
      expect(snippet).toContain(url);
      expect(snippet).toContain("Otterflo-Signature");
      expect(snippet).toContain("OTTERFLO_WEBHOOK_SECRET");
      expect(snippet).not.toContain("ofwh_");
    }
    expect(signingSnippet("curl", url)).toContain(`-H "Otterflo-Signature: t=$TS,v1=$SIG"`);
    expect(signingSnippet("curl", url)).toContain(`printf '%s.%s' "$TS" "$BODY"`);
  });
});
