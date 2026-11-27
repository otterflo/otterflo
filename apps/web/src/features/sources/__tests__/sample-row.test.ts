import { describe, expect, it } from "vitest";
import type { Audience, RulesColumn, RulesTable } from "../api";
import { columnKey, emptyDraft, sampleRows, sampleValue } from "../rules";

// Acme Software (W38): Customer data sees everything, Go-to-market gets emails masked and no
// phones, Engineering gets names and emails masked and no phones.
const owners: Audience = { id: "a-owners", name: "Customer data", teamIds: ["t-data"], dbRole: null };
const gtm: Audience = { id: "a-gtm", name: "Go-to-market", teamIds: ["t-sales"], dbRole: null };
const eng: Audience = { id: "a-eng", name: "Engineering", teamIds: ["t-eng"], dbRole: null };

const column = (name: string, levels: [string, string, string], mask: RulesColumn["mask"] = "full", type = "text"): RulesColumn => ({
  name,
  type,
  default: "hidden",
  audiences: { [owners.id]: levels[0], [gtm.id]: levels[1], [eng.id]: levels[2] } as RulesColumn["audiences"],
  mask,
  suggestion: null,
});

const contacts: RulesTable = {
  schema: "public",
  name: "contacts",
  kind: "table",
  rows: 3912,
  columns: [
    column("id", ["visible", "visible", "visible"], "full", "int8"),
    column("full_name", ["visible", "visible", "masked"], "name"),
    column("email", ["visible", "masked", "masked"], "email"),
    column("phone", ["visible", "hidden", "hidden"], "phone"),
    column("job_title", ["visible", "visible", "visible"]),
  ],
};

const texts = (rows: ReturnType<typeof sampleRows>) => rows.map((row) => row.parts.map((part) => part.text).join(" · "));

describe("the sample row, as each team gets it", () => {
  it("shows the columns the teams see differently, masked as each one's rules say", () => {
    const rows = sampleRows(contacts, emptyDraft, [owners, gtm, eng]);
    expect(rows.map((row) => row.audienceId)).toEqual(["a-owners", "a-gtm", "a-eng", null]);
    expect(texts(rows)).toEqual([
      "Reese Morrow · reese@morrowco.example · +1 415 555 0142",
      "Reese Morrow · r•••@morrowco.example",
      "R••• · r•••@morrowco.example",
      // Everyone else: the default audience sees none of them.
      "",
    ]);
    expect(rows[1]!.parts).toEqual([
      { column: "full_name", text: "Reese Morrow", masked: false },
      { column: "email", text: "r•••@morrowco.example", masked: true },
    ]);
  });

  it("follows unsaved changes", () => {
    const draft = { [columnKey({ schema: "public", table: "contacts", column: "phone" })]: { audiences: { [gtm.id]: "masked" as const } } };
    expect(texts(sampleRows(contacts, draft, [owners, gtm, eng]))[1]).toBe("Reese Morrow · r•••@morrowco.example · •••42");
  });

  it("shows the first columns anyone sees when every team sees them alike", () => {
    const plain: RulesTable = { ...contacts, columns: [column("id", ["visible", "visible", "visible"], "full", "int8"), column("company", ["visible", "visible", "visible"])] };
    expect(texts(sampleRows(plain, emptyDraft, [owners, gtm, eng])).slice(0, 3)).toEqual(["3104 · Morrow & Co", "3104 · Morrow & Co", "3104 · Morrow & Co"]);
  });

  it("makes up a value by the mask, then the name and the type", () => {
    expect(sampleValue({ name: "contact", type: "text", mask: "email" })).toBe("reese@morrowco.example");
    expect(sampleValue({ name: "company_name", type: "text", mask: "full" })).toBe("Morrow & Co");
    expect(sampleValue({ name: "first_name", type: "text", mask: "name" })).toBe("Reese");
    expect(sampleValue({ name: "last_seen_at", type: "timestamptz", mask: "full" })).toBe("2026-11-20 17:56");
    expect(sampleValue({ name: "notes", type: "text", mask: "full" })).toBe("Sample");
  });
});
