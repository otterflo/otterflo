import { describe, expect, it } from "vitest";
import { chooseLevel, levelOf, personalLabel, personalNote, rulesInput } from "../database";
import { fixtureLookup } from "../fixtures";
import { lookupCount, lookupSummary, pagePath, runningCheck, toolNames } from "../lookup";
import { initialPicks, invitations, inviteLabel, setPick } from "../people";
import { addTeam, createLabel, dropEmptyAdded, renameTeam, rowsFromSuggestions, starterKind, teamsHeading, teamsInput, teamsProblems, toggleTeam } from "../teams";
import type { PersonalColumn, SuggestedTeam } from "../types";

describe("the lookup's checklist (W54)", () => {
  it("counts checks looked at, leaving out those it won't look for", () => {
    expect(lookupCount(fixtureLookup(5))).toEqual({ done: 5, total: 8 });
    expect(lookupCount(fixtureLookup(5, { enrichment: false }))).toEqual({ done: 5, total: 7 });
    expect(lookupCount(null)).toEqual({ done: 0, total: 8 });
  });

  it("marks the first pending check as the one being read", () => {
    expect(runningCheck(fixtureLookup(5))).toBe("description");
    expect(runningCheck(fixtureLookup(8))).toBeNull();
  });

  it("says how long it took once done", () => {
    expect(lookupSummary(fixtureLookup(8))).toBe("8 of 8 read · 3 s");
    expect(lookupSummary(fixtureLookup(3))).toBe("3 of 8 read");
  });

  it("names tools and pages the way the screens do", () => {
    expect(toolNames([{ name: "Intercom" }, { name: "HubSpot" }, { name: "Stripe" }])).toBe("Intercom, HubSpot and Stripe");
    expect(toolNames([{ name: "Intercom" }])).toBe("Intercom");
    expect(pagePath("https://acme.example/about/")).toBe("/about");
    expect(pagePath("https://www.acme.example/")).toBe("acme.example");
  });
});

const suggested: SuggestedTeam[] = [
  { key: "development", name: "Development", color: "indigo", icon: "code", starters: ["incidents/", "architecture.md"], on: true, note: null },
  { key: "sales", name: "Sales", color: "violet", icon: "chart", starters: [], on: true, note: null },
  { key: "customer-success", name: "Customer success", color: "magenta", icon: "support", starters: [], on: false, note: "Common at software companies over 50 people" },
];

describe("teams (W57)", () => {
  it("toggles, renames and creates only the teams that are on", () => {
    let rows = rowsFromSuggestions(suggested);
    expect(createLabel(rows)).toBe("Create 2 team folders");
    rows = toggleTeam(rows, "customer-success", true);
    rows = renameTeam(rows, "sales", "Clinic sales");
    expect(teamsInput(rows).teams).toEqual([
      { name: "Development", color: "indigo", icon: "code", starters: ["incidents/", "architecture.md"] },
      { name: "Clinic sales", color: "violet", icon: "chart", starters: [] },
      { name: "Customer success", color: "magenta", icon: "support", starters: [] },
    ]);
  });

  it("adds a team with a color no team uses yet, and drops it when left unnamed", () => {
    const rows = rowsFromSuggestions(suggested);
    const added = addTeam(rows);
    const team = added.rows.find((row) => row.key === added.key)!;
    expect(team).toMatchObject({ on: true, added: true, color: "magenta" });
    expect(dropEmptyAdded(added.rows)).toHaveLength(3);
    expect(dropEmptyAdded(renameTeam(added.rows, added.key, "Finance"))).toHaveLength(4);
  });

  it("finds names that can't be created", () => {
    const rows = renameTeam(renameTeam(rowsFromSuggestions(suggested), "sales", "development"), "development", "Development");
    expect(Object.keys(teamsProblems(rows))).toEqual(["development", "sales"]);
    expect(teamsProblems(renameTeam(rowsFromSuggestions(suggested), "sales", "General")).sales).toMatch(/General/);
    expect(teamsProblems(renameTeam(rowsFromSuggestions(suggested), "sales", "a/b")).sales).toMatch(/\//);
  });

  it("reads starters and titles the step by business type", () => {
    expect(starterKind("incidents/")).toBe("folder");
    expect(starterKind("roadmap.md")).toBe("file");
    expect(teamsHeading("software")).toBe("Team folders for a software company");
    expect(teamsHeading("other")).toBe("Team folders to start with");
  });
});

describe("people (W58)", () => {
  const colleagues = [
    { userId: "u1", name: "Robin Wells", email: "Robin@acme.example", image: null },
    { userId: "u2", name: "Dana Brooks", email: "dana@acme.example", image: null },
  ];

  it("invites ticked colleagues into their team, and typed addresses once", () => {
    let picks = initialPicks(colleagues);
    picks = setPick(picks, "u1", { teamId: "team-product" });
    picks = setPick(picks, "u2", { checked: false });
    expect(invitations(colleagues, picks, ["sam@clinicpartners.example", "robin@acme.example"], "admin")).toEqual([
      { email: "robin@acme.example", role: "member", teamIds: ["team-product"] },
      { email: "sam@clinicpartners.example", role: "admin" },
    ]);
  });

  it("labels the main button by how many go out", () => {
    expect(inviteLabel(0)).toBe("Continue");
    expect(inviteLabel(1)).toBe("Invite 1 person");
    expect(inviteLabel(5)).toBe("Invite 5 people");
  });
});

describe("the database's personal columns (W59)", () => {
  const personal: PersonalColumn[] = [
    { schema: "public", table: "patients", column: "email", type: "text", mask: "email", reason: "Looks like an email", kind: "personal", level: "masked" },
    { schema: "public", table: "patients", column: "phone", type: "text", mask: "phone", reason: "Looks like a phone", kind: "personal", level: "masked" },
  ];
  const secret: PersonalColumn = { schema: "public", table: "patients", column: "api_token", type: "text", mask: "full", reason: "Looks like a secret", kind: "secret", level: "hidden" };

  it("keeps every column at its recommended level until the person changes one", () => {
    expect(levelOf({}, personal[0]!)).toBe("masked");
    expect(levelOf({}, secret)).toBe("hidden");
    // Older answers had no level: personal, masked.
    expect(levelOf({}, { ...personal[0]!, kind: undefined, level: undefined })).toBe("masked");
    expect(rulesInput([...personal, secret], {})).toEqual({});
    expect(personalLabel(personal)).toBe("2 columns look personal");
    expect(personalLabel([secret])).toBe("1 column looks like a secret");
    expect(personalLabel([...personal, secret])).toBe("2 look personal, 1 like a secret");
    expect(personalNote(personal, {})).toBe("Masked for everyone until you change it");
    expect(personalNote([...personal, secret], {})).toBe("Personal ones masked, secrets hidden, until you change them");
  });

  it("sends only the columns the person changed", () => {
    let choices = chooseLevel({}, personal[1]!, "hidden");
    choices = chooseLevel(choices, personal[0]!, "visible");
    choices = chooseLevel(choices, personal[0]!, "masked");
    expect(rulesInput(personal, choices)).toEqual({ columns: [{ schema: "public", table: "patients", column: "phone", level: "hidden" }] });
    expect(personalNote(personal, choices)).toBe("1 masked, 1 changed");
    // A secret back at hidden is no change; shown, it is.
    expect(chooseLevel(choices, secret, "hidden")).toEqual(choices);
    const shown = chooseLevel({}, secret, "masked");
    expect(rulesInput([...personal, secret], shown)).toEqual({ columns: [{ schema: "public", table: "patients", column: "api_token", level: "masked" }] });
    expect(personalNote([...personal, secret], shown)).toBe("2 masked, 1 changed");
  });
});
