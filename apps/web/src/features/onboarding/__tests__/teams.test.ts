import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import {
  addTeam,
  companyKindLabel,
  dropEmptyAdded,
  iconForName,
  plannedFolders,
  renameTeam,
  rowsFromSuggestions,
  rowToFix,
  startersLabel,
  teamsOn,
  teamsProblems,
  toggleTeam,
  withMade,
  withPeople,
  withSuggestions,
} from "../teams";
import type { SuggestedTeam } from "../types";

const suggested: SuggestedTeam[] = [
  { key: "development", name: "Development", color: "indigo", icon: "code", starters: ["incidents/", "architecture.md"], on: true, note: null },
  { key: "sales", name: "Sales", color: "violet", icon: "chart", starters: [], on: true, note: null },
  { key: "customer-success", name: "Customer success", color: "magenta", icon: "support", starters: [], on: false, note: "Common at software companies over 50 people" },
];
const made = (id: string, name: string, rest: Partial<Team> = {}) => ({ id, name, color: "red", icon: "people", isGeneral: false, ...rest }) as Team;

describe("the team folders of a new company", () => {
  it("toggles and renames, and plans only the ones that are on", () => {
    let rows = rowsFromSuggestions(suggested);
    expect(teamsOn(rows)).toHaveLength(2);
    rows = toggleTeam(rows, "customer-success", true);
    rows = renameTeam(rows, "sales", " Clinic sales ");
    expect(plannedFolders(rows)).toEqual([
      { key: "development", name: "Development", color: "indigo", icon: "code", starters: ["incidents/", "architecture.md"] },
      { key: "sales", name: "Clinic sales", color: "violet", icon: "chart", starters: [], own: true },
      { key: "customer-success", name: "Customer success", color: "magenta", icon: "support", starters: [], own: true },
    ]);
  });

  it("adds a folder with a color none uses yet, and drops it when it is left without a name", () => {
    const rows = rowsFromSuggestions(suggested);
    const added = addTeam(rows);
    const team = added.rows.find((row) => row.key === added.key)!;
    expect(team).toMatchObject({ on: true, added: true, color: "magenta" });
    expect(dropEmptyAdded(added.rows)).toHaveLength(3);
    expect(dropEmptyAdded(renameTeam(added.rows, added.key, "Finance"))).toHaveLength(4);
    expect(addTeam(added.rows).key).not.toBe(added.key);
  });

  it("finds names that can't be created", () => {
    const rows = renameTeam(renameTeam(rowsFromSuggestions(suggested), "sales", "development"), "development", "Development");
    expect(Object.keys(teamsProblems(rows))).toEqual(["development", "sales"]);
    expect(teamsProblems(renameTeam(rowsFromSuggestions(suggested), "sales", "General")).sales).toMatch(/General/);
    expect(teamsProblems(renameTeam(rowsFromSuggestions(suggested), "sales", "a/b")).sales).toMatch(/\//);
    // What is switched off isn't in anyone's way.
    expect(teamsProblems(toggleTeam(rows, "sales", false))).toEqual({});
  });

  it("says which name to change first: of two with one name the later", () => {
    expect(rowToFix(rowsFromSuggestions(suggested))).toBeUndefined();
    const twins = addTeam(rowsFromSuggestions(suggested), "sales");
    expect(rowToFix(twins.rows)?.key).toBe(twins.key);
    expect(rowToFix(toggleTeam(twins.rows, "sales", false))).toBeUndefined();
    // A suggested one whose name was cleared has nothing to show but its open field.
    expect(rowToFix(renameTeam(rowsFromSuggestions(suggested), "development", " "))?.key).toBe("development");
  });

  it("draws a folder the person adds by its name, as the API will, and a suggested one as it was", () => {
    expect(iconForName("Customer Success")).toBe("support");
    expect(iconForName("Product design")).toBe("code");
    expect(iconForName("Finance")).toBe("money");
    expect(iconForName("Night shift")).toBe("people");
    const added = addTeam(rowsFromSuggestions(suggested));
    expect(renameTeam(added.rows, added.key, "Legal").at(-1)).toMatchObject({ icon: "legal" });
    expect(renameTeam(added.rows, "sales", "Legal")[1]).toMatchObject({ icon: "chart" });
  });

  it("starts with nothing on when the folders were chosen before", () => {
    expect(teamsOn(rowsFromSuggestions(suggested, { off: true }))).toEqual([]);
  });

  it("says what kind of company they are for, and what is in one", () => {
    expect(companyKindLabel("software")).toBe("For a software company");
    expect(companyKindLabel("ecommerce")).toBe("For an online store");
    expect(companyKindLabel("other")).toBe("What kind of company?");
    expect(startersLabel(["incidents/", "architecture.md"])).toBe("Starts with incidents and architecture.md");
    expect(startersLabel(["a/", "b.md", "c.md"])).toBe("Starts with a, b.md and c.md");
    expect(startersLabel([])).toBeNull();
  });
});

describe("folders that are made already", () => {
  it("are on for good, as they are there: by their name at first, by their team after", () => {
    const rows = withMade(toggleTeam(rowsFromSuggestions(suggested), "sales", false), [made("t0", "General", { isGeneral: true }), made("t1", "SALES", { color: "orange", icon: "chart" })]);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ key: "sales", name: "SALES", color: "orange", on: true, teamId: "t1" });
    // Renamed where folders are, meanwhile: still the same row.
    expect(withMade(rows, [made("t1", "Revenue")])[1]).toMatchObject({ key: "sales", name: "Revenue", teamId: "t1" });
    expect(teamsProblems(rows)).toEqual({});
  });

  it("get a row when another tab made them, and lose their mark when they are gone", () => {
    const rows = withMade(rowsFromSuggestions(suggested), [made("t7", "Night shift")]);
    expect(rows.at(-1)).toMatchObject({ name: "Night shift", on: true, teamId: "t7" });
    const gone = withMade(withMade(rowsFromSuggestions(suggested), [made("t1", "Sales")]), []);
    expect(gone[1]).toMatchObject({ key: "sales", on: true });
    expect(gone[1]).not.toHaveProperty("teamId");
  });

  it("never stand in for two rows", () => {
    const twice = addTeam(rowsFromSuggestions(suggested), "Sales").rows;
    expect(withMade(twice, [made("t1", "Sales")]).filter((row) => row.teamId)).toHaveLength(1);
  });
});

describe("another kind of company", () => {
  const agency: SuggestedTeam[] = [
    { key: "delivery", name: "Delivery", color: "indigo", icon: "briefcase", starters: [], on: true, note: null },
    { key: "sales", name: "Sales", color: "violet", icon: "chart", starters: ["pipeline.md"], on: true, note: null },
  ];

  it("brings its own folders, and leaves alone what the person did and what is made", () => {
    let rows = rowsFromSuggestions(suggested);
    rows = renameTeam(rows, "development", "Platform");
    rows = addTeam(rows, "Night shift").rows;
    rows = withMade(rows, [made("t1", "Customer success", { icon: "support" })]);
    expect(withSuggestions(rows, agency).map((row) => row.name)).toEqual(["Platform", "Customer success", "Delivery", "Sales", "Night shift"]);
  });

  it("leaves a folder alone that somebody was put in", () => {
    const people = [{ folder: "development" }, { folder: "sales", checked: false }, { folder: null }];
    const rows = withPeople(rowsFromSuggestions(suggested), people);
    expect(withSuggestions(rows, agency).map((row) => row.name)).toEqual(["Development", "Delivery", "Sales"]);
    expect(withSuggestions(rowsFromSuggestions(suggested), agency).map((row) => row.name)).toEqual(["Delivery", "Sales"]);
  });

  it("doesn't bring a folder twice", () => {
    const rows = toggleTeam(rowsFromSuggestions(suggested), "sales", false);
    const next = withSuggestions(rows, agency);
    expect(next.map((row) => row.key)).toEqual(["sales", "delivery"]);
    expect(next[0]).toMatchObject({ on: false });
  });
});
