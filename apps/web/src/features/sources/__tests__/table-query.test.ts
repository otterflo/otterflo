import { describe, expect, it } from "vitest";
import type { QueryColumn, SchemaTable } from "../api";
import { answerLabel, browseSql, cellText, findTable, isNumeric, maskedSummary, pageLabel, rowsLabel, tableId } from "../table-query";

const contacts: SchemaTable = {
  schema: "public",
  name: "contacts",
  kind: "table",
  rows: 3912,
  columns: [
    { name: "id", type: "bigint", nullable: false, primaryKey: true, access: "visible" },
    { name: "company", type: "text", nullable: true, primaryKey: false, access: "visible" },
    { name: "email", type: "text", nullable: true, primaryKey: false, access: "masked", mask: "email" },
    { name: "Job Title", type: "text", nullable: true, primaryKey: false, access: "visible" },
  ],
};

describe("browsing a table", () => {
  it("names every column it can see, sorts on the visible key and pages with LIMIT and OFFSET", () => {
    expect(browseSql(contacts, { page: 0, schemas: ["public"], enforcement: "checker" })).toBe(
      'SELECT id, company, email, "Job Title"\nFROM contacts\nORDER BY id\nLIMIT 50',
    );
    expect(browseSql(contacts, { page: 2, pageSize: 20, schemas: ["public"], enforcement: "checker" })).toBe(
      'SELECT id, company, email, "Job Title"\nFROM contacts\nORDER BY id\nLIMIT 20 OFFSET 40',
    );
  });

  it("never sorts on a masked key", () => {
    const masked: SchemaTable = { ...contacts, columns: [{ ...contacts.columns[2]!, primaryKey: true }, contacts.columns[1]!] };
    expect(browseSql(masked, { page: 0, schemas: ["public"], enforcement: "checker" })).toBe("SELECT email, company\nFROM contacts\nLIMIT 50");
  });

  it("names a later schema under the column check only: under database roles the audience's views are on the search path", () => {
    const billing = { ...contacts, schema: "billing" };
    expect(browseSql(billing, { page: 0, schemas: ["public", "billing"], enforcement: "checker" })).toContain("FROM billing.contacts");
    expect(browseSql(billing, { page: 0, schemas: ["billing"], enforcement: "database" })).toContain("FROM contacts\n");
  });

  it("labels the rows on screen against the estimate", () => {
    expect(pageLabel(0, 50, 50, 3912)).toBe("Rows 1–50 of about 3,912");
    expect(pageLabel(1, 50, 20, 70)).toBe("Rows 51–70 of 70");
    expect(pageLabel(3, 50, 50, 120)).toBe("Rows 151–200");
    expect(pageLabel(0, 50, 0, 0)).toBe("No rows");
    expect(pageLabel(2, 50, 0, 100)).toBe("No more rows");
    expect(rowsLabel(3912)).toBe("3,912 rows");
    expect(rowsLabel(1)).toBe("1 row");
    expect(rowsLabel(undefined)).toBeNull();
  });

  it("finds a table by schema and name, or by name", () => {
    expect(tableId(contacts)).toBe("public.contacts");
    expect(findTable([contacts], "public.contacts")).toBe(contacts);
    expect(findTable([contacts], "contacts")).toBe(contacts);
    expect(findTable([contacts], "public.accounts")).toBeUndefined();
    expect(findTable([contacts], undefined)).toBeUndefined();
  });
});

describe("an answer", () => {
  const column = (name: string, masked: boolean): QueryColumn => ({ name, type: "text", masked });

  it("says what came back masked for the person", () => {
    expect(maskedSummary([column("id", false)])).toEqual({ masked: false, label: "Nothing masked for you" });
    expect(maskedSummary([column("id", false), column("email", true)])).toEqual({ masked: true, label: "email masked for you" });
    expect(maskedSummary([column("email", true), column("phone", true)]).label).toBe("email, phone masked for you");
    expect(maskedSummary(["a", "b", "c", "d"].map((name) => column(name, true))).label).toBe("4 columns masked for you");
  });

  it("shows values as text, numbers at the right", () => {
    expect(cellText(null)).toBeNull();
    expect(cellText(42)).toBe("42");
    expect(cellText(true)).toBe("true");
    expect(cellText({ plan: "growth" })).toBe('{"plan":"growth"}');
    expect(cellText("r•••@morrowco.example")).toBe("r•••@morrowco.example");
    expect(isNumeric("int4")).toBe(true);
    expect(isNumeric("numeric(12,2)")).toBe(true);
    expect(isNumeric("text")).toBe(false);
    expect(answerLabel(4, false, 38.2)).toBe("4 rows · 38 ms");
    expect(answerLabel(100, true, 1200)).toBe("100 rows, more not shown · 1,200 ms");
  });
});
