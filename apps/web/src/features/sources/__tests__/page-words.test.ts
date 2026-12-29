import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import type { FoundColumn, QueryColumn, SchemaTable } from "../api";
import { foundWords } from "../column-search";
import { enforcementState } from "../enforce-section";
import { foldersInOrder, usedBy } from "../folder-choice";
import { rulesWidth } from "../rules-table";
import { rowName, rowText } from "../table-query";

const team = (name: string, isGeneral = false) => ({ id: name, name, isGeneral }) as Team;

describe("whose database it is", () => {
  it("is who can open its team folder", () => {
    expect(usedBy({ name: "Customer data" }, team("Customer data"))).toBe("Used by Customer data");
    expect(usedBy({ name: "General" }, team("General", true))).toBe("Used by everyone");
    // Before the team folders are known, the name it came with.
    expect(usedBy({ name: "Sales" }, undefined)).toBe("Used by Sales");
  });

  it("lists General first and the others by name", () => {
    expect(foldersInOrder([team("Sales"), team("General", true), team("Finance")]).map(({ name }) => name)).toEqual(["General", "Finance", "Sales"]);
    expect(foldersInOrder(undefined)).toEqual([]);
  });
});

describe("what a row is called", () => {
  const table = (access: "visible" | "masked", keys = 1): Pick<SchemaTable, "name" | "columns"> => ({
    name: "contacts",
    columns: [
      { name: "id", type: "int8", nullable: false, primaryKey: true, access },
      { name: "email", type: "text", nullable: true, primaryKey: keys > 1, access: "masked" },
    ] as SchemaTable["columns"],
  });
  const columns = (masked = false): QueryColumn[] => [
    { name: "id", type: "int8", masked },
    { name: "email", type: "text", masked: true },
  ];

  it("goes by its key", () => {
    expect(rowName(table("visible"), columns(), [4821, "r•••@morrowco.example"], 14)).toEqual({ name: "contacts 4821", key: "4821" });
  });

  it("goes by its place where the key is masked, missing or made of two columns", () => {
    const place = { name: "Row 1,014 of contacts", key: null };
    expect(rowName(table("masked"), columns(true), ["•••", "r•••@morrowco.example"], 1014)).toEqual(place);
    expect(rowName(table("visible", 2), columns(), [4821, "x"], 1014)).toEqual(place);
    expect(rowName(table("visible"), [columns()[1]!], ["x"], 1014)).toEqual(place);
    expect(rowName(table("visible"), columns(), [null, "x"], 1014)).toEqual(place);
  });

  it("is told to an agent as this person sees it", () => {
    expect(rowText(columns(), [4821, "r•••@morrowco.example"])).toBe("id: 4821\nemail: r•••@morrowco.example");
    expect(rowText([{ name: null, type: null, masked: false }], [null])).toBe("?column?: null");
  });
});

describe("columns that were found", () => {
  const found = (table: string, column: string) => ({ schema: "public", table, column }) as FoundColumn;
  it("counts them and their tables, and says when there are more", () => {
    expect(foundWords([], 0, false)).toBe("No columns");
    expect(foundWords([found("contacts", "email")], 1, false)).toBe("1 column in 1 table");
    expect(foundWords([found("contacts", "email"), found("accounts", "email")], 2, false)).toBe("2 columns in 2 tables");
    expect(foundWords([found("contacts", "email"), found("accounts", "email")], 1240, true)).toBe("1,240 columns in 2 tables, the first 2 here");
  });
});

describe("the database's own roles", () => {
  const state = (status: "ready" | "warning" | "refused" | "unreachable" | "untested", statusMessage: string | null = null, enforcement: "database" | "checker" = "database") => enforcementState({ enforcement, status, statusMessage }).label;
  it("says how they stand", () => {
    expect(state("ready", null, "checker")).toBe("Optional");
    expect(state("untested")).toBe("Not checked");
    expect(state("ready")).toBe("In place");
    expect(state("warning")).toBe("In place");
    expect(state("refused")).toBe("Not run");
    expect(state("refused", "The setup script is out of date. Run it again.")).toBe("Out of date");
  });
});

describe("how wide the table of rules is", () => {
  it("fits a narrow page with two audiences, and grows with more", () => {
    expect(rulesWidth(0)).toBeLessThan(300);
    expect(rulesWidth(2)).toBeLessThanOrEqual(442);
    expect(rulesWidth(5)).toBeGreaterThan(rulesWidth(4));
  });
});
