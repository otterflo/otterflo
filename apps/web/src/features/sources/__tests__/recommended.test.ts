import { describe, expect, it } from "vitest";
import type { RecommendedColumn } from "../api";
import {
  bulkInput,
  bulkText,
  countedLevel,
  countsText,
  groupByTable,
  listedColumns,
  overrideLevel,
  overrideMask,
  overridesInput,
  resetOverride,
  tableLabel,
  withOverride,
  type BulkForm,
} from "../recommended";
import { columnKey } from "../rules";
import { validateSourceSearch } from "../search";

// Acme's CRM: Support and Finance, then Everyone else.
const SUPPORT = "a-support";
const FINANCE = "a-finance";

const recommended = (table: string, column: string, overrides: Partial<RecommendedColumn> = {}): RecommendedColumn => ({
  schema: "public",
  table,
  column,
  type: "text",
  level: "masked",
  kind: "personal",
  reason: "Looks like an email address",
  default: "hidden",
  audiences: { [SUPPORT]: "masked", [FINANCE]: "masked" },
  mask: "email",
  overridden: false,
  ...overrides,
});

const email = recommended("contacts", "email");
const token = recommended("sessions", "session_token", {
  level: "hidden",
  kind: "secret",
  reason: "Looks like a secret",
  audiences: { [SUPPORT]: "hidden", [FINANCE]: "hidden" },
  mask: "full",
});
const phone = recommended("contacts", "phone", { reason: "Looks like a phone number", mask: "phone" });

describe("the dry run's summary", () => {
  it("reads as the screen shows it", () => {
    expect(countsText({ visible: 412, masked: 38, hidden: 9 })).toBe("412 visible · 38 masked · 9 hidden");
    expect(countsText({ visible: 12_400, masked: 0, hidden: 1 })).toBe("12,400 visible · 0 masked · 1 hidden");
  });

  it("groups columns by table, in the order they came", () => {
    const groups = groupByTable([email, token, phone]);
    expect(groups.map((group) => [group.table, group.columns.map((column) => column.column)])).toEqual([
      ["contacts", ["email", "phone"]],
      ["sessions", ["session_token"]],
    ]);
  });

  it("uses exact schema and table names for icons, independent of a column's sensitivity", () => {
    const groups = groupByTable(
      [
        recommended("contacts", "email", { schema: "sales.us" }),
        recommended("us.contacts", "email", { schema: "sales" }),
        email,
      ],
      [
        { schema: "sales", name: "us.contacts", kind: "foreign_table" },
        { schema: "sales.us", name: "contacts", kind: "view" },
      ],
    );
    expect(groups.map((group) => group.kind)).toEqual(["view", "foreign_table", undefined]);
  });

  it("names a table without its schema when it is public", () => {
    expect(tableLabel("public", "contacts")).toBe("contacts");
    expect(tableLabel("billing", "invoices")).toBe("billing.invoices");
  });

  it("counts a column once: visible to all, hidden from all, or masked in between", () => {
    const ids = [SUPPORT, FINANCE];
    expect(countedLevel({ default: "visible", audiences: { [SUPPORT]: "visible", [FINANCE]: "visible" } }, ids)).toBe("visible");
    expect(countedLevel({ default: "hidden", audiences: { [SUPPORT]: "hidden", [FINANCE]: "hidden" } }, ids)).toBe("hidden");
    expect(countedLevel({ default: "hidden", audiences: { [SUPPORT]: "visible", [FINANCE]: "masked" } }, ids)).toBe("masked");
    // An audience with no level is hidden; with no audiences, the default audience decides.
    expect(countedLevel({ default: "visible", audiences: { [SUPPORT]: "visible" } }, ids)).toBe("masked");
    expect(countedLevel({ default: "hidden", audiences: {} }, [])).toBe("hidden");
  });
});

describe("changing the recommendation before Apply", () => {
  it("records levels and masks per column, and sends them as overrides", () => {
    let overrides = overrideLevel({}, email, SUPPORT, "visible");
    overrides = overrideLevel(overrides, email, null, "masked");
    overrides = overrideMask(overrides, phone, "full");
    expect(overridesInput(overrides)).toEqual([
      { schema: "public", table: "contacts", column: "email", audiences: { [SUPPORT]: "visible" }, default: "hidden" },
      { schema: "public", table: "contacts", column: "phone", mask: "full" },
    ]);
    expect(withOverride(email, overrides[columnKey(email)])).toMatchObject({ audiences: { [SUPPORT]: "visible", [FINANCE]: "masked" }, overridden: true });
    expect(overridesInput(resetOverride(overrides, email))).toEqual([{ schema: "public", table: "contacts", column: "phone", mask: "full" }]);
  });

  it("keeps a changed column listed when the dry run no longer lists it, in its first place", () => {
    const seen = new Map([email, token, phone].map((column) => [columnKey(column), column]));
    let overrides = overrideLevel({}, email, SUPPORT, "visible");
    overrides = overrideLevel(overrides, email, FINANCE, "visible");
    overrides = overrideLevel(overrides, email, null, "visible");
    // Visible to everyone now: the next dry run leaves email out.
    const rows = listedColumns([token, phone], seen, overrides);
    expect(rows.map((row) => row.column)).toEqual(["email", "session_token", "phone"]);
    expect(rows[0]).toMatchObject({ default: "visible", audiences: { [SUPPORT]: "visible", [FINANCE]: "visible" }, overridden: true });
    expect(listedColumns([token, phone], seen, {}).map((row) => row.column)).toEqual(["session_token", "phone"]);
  });
});

describe("bulk rules", () => {
  const form = (overrides: Partial<BulkForm> = {}): BulkForm => ({
    schema: "public",
    table: "contacts",
    levels: {},
    mask: "keep",
    includeSecrets: false,
    ...overrides,
  });

  it("sends only what changes, and nothing while nothing does", () => {
    expect(bulkInput(form())).toBeNull();
    expect(bulkInput(form({ levels: { [SUPPORT]: "keep", default: "keep" } }))).toBeNull();
    expect(bulkInput(form({ levels: { [SUPPORT]: "visible", [FINANCE]: "keep", default: "hidden" } }))).toEqual({
      schema: "public",
      table: "contacts",
      default: "hidden",
      audiences: { [SUPPORT]: "visible" },
    });
    expect(bulkInput(form({ table: null, mask: "full", includeSecrets: true }))).toEqual({ schema: "public", mask: "full", includeSecrets: true });
  });

  it("never sends masked for the default audience", () => {
    expect(bulkInput(form({ levels: { default: "masked" } }))).toMatchObject({ default: "hidden" });
  });

  it("says how many columns it sets and how many secrets it leaves out", () => {
    expect(bulkText({ columns: 24, skipped: [] })).toBe("Sets 24 columns");
    expect(bulkText({ columns: 1, skipped: [{ schema: "public", table: "users", column: "password_hash", type: "text", reason: "Looks like a secret" }] })).toBe(
      "Sets 1 column · 1 secret-looking column left out",
    );
  });
});

describe("Masking's address", () => {
  it("reads an Inbox item and the recommended rules from it, and drops what isn't one", () => {
    expect(validateSourceSearch({ tab: "masking", notice: "4f0e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b", recommend: true })).toEqual({
      tab: "masking",
      table: undefined,
      notice: "4f0e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
      recommend: true,
    });
    expect(validateSourceSearch({ notice: "<script>", recommend: "yes" })).toMatchObject({ notice: undefined, recommend: undefined });
  });
});
