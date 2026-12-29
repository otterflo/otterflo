import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStoragePerson } from "@/lib/person-storage";
import type { Level, SourceRules } from "../api";
import { maskingDraft, resetMaskingDrafts } from "../masking-draft";
import { clashes, columnKey, emptyDraft, lineOf, rebase, setLevel, setMask, startedFrom, withoutCells } from "../rules";

const EMAIL = { schema: "public", table: "contacts", column: "email" };
const PHONE = { ...EMAIL, column: "phone" };

const rules = (levels: { email?: Level; phone?: Level; everyone?: "visible" | "hidden"; mask?: "email" | "full" } = {}): SourceRules => ({
  audiences: [{ id: "support", name: "Support", teamIds: ["t-1"], dbRole: null }],
  defaultAudience: { dbRole: "otterflo_default" },
  unset: 0,
  tables: [
    {
      schema: "public",
      name: "contacts",
      kind: "table",
      rows: 12,
      columns: [
        { name: "email", type: "text", default: levels.everyone ?? "hidden", audiences: { support: levels.email ?? "hidden" }, mask: levels.mask ?? "full", suggestion: null },
        { name: "phone", type: "text", default: "hidden", audiences: { support: levels.phone ?? "hidden" }, mask: "phone", suggestion: null },
      ],
    },
  ],
});

beforeEach(() => setStoragePerson("alex"));
afterEach(() => {
  resetMaskingDrafts();
  setStoragePerson(null);
  vi.unstubAllGlobals();
});

describe("masking that isn't saved yet", () => {
  it("stays while the person is on another page, and only for them", () => {
    const changes = setLevel(emptyDraft, rules(), EMAIL, "support", "masked");
    maskingDraft.set("db", changes, rules());
    expect(maskingDraft.get("db").changes).toEqual(changes);
    expect(maskingDraft.get("another").changes).toEqual({});
    setStoragePerson("dana");
    expect(maskingDraft.get("db").changes).toEqual({});
    setStoragePerson("alex");
    expect(maskingDraft.get("db").changes).toEqual(changes);
  });

  it("is gone once it is thrown away, and back with Undo", () => {
    const changes = setLevel(emptyDraft, rules(), EMAIL, "support", "masked");
    maskingDraft.set("db", changes, rules());
    const unsaved = maskingDraft.get("db");
    maskingDraft.discard("db");
    expect(maskingDraft.get("db").changes).toEqual({});
    maskingDraft.putBack("db", unsaved);
    expect(maskingDraft.get("db")).toEqual(unsaved);
  });

  it("asks before the tab closes, and no longer once nothing is unsaved", () => {
    const listening = new Set<string>();
    vi.stubGlobal("window", {
      addEventListener: (kind: string) => listening.add(kind),
      removeEventListener: (kind: string) => listening.delete(kind),
    });
    maskingDraft.set("db", setLevel(emptyDraft, rules(), EMAIL, "support", "masked"), rules());
    expect([...listening]).toEqual(["beforeunload"]);
    maskingDraft.discard("db");
    expect([...listening]).toEqual([]);
  });
});

describe("two people who change one database's masking", () => {
  const mine = setLevel(setMask(setLevel(emptyDraft, rules(), EMAIL, "support", "masked"), rules(), EMAIL, "email"), rules(), EMAIL, null, "visible");
  const from = startedFrom(mine, emptyDraft, rules());

  it("knows what each cell said when it was changed here, also after the rules moved on", () => {
    expect(from[columnKey(EMAIL)]).toEqual({ audiences: { support: "hidden" }, default: "hidden", mask: "full" });
    const later = setLevel(mine, rules({ phone: "visible" }), PHONE, "support", "masked");
    expect(startedFrom(later, from, rules({ email: "visible", phone: "visible" }))).toEqual({
      ...from,
      [columnKey(PHONE)]: { audiences: { support: "visible" } },
    });
  });

  it("asks only about cells that now say something neither of them had", () => {
    expect(clashes(mine, from, rules())).toEqual([]);
    // Dana saved the same as I have here.
    expect(clashes(mine, from, rules({ email: "masked" }))).toEqual([]);
    expect(clashes(mine, from, rules({ email: "visible" }))).toEqual([{ ...EMAIL, part: { audienceId: "support" }, yours: "masked", theirs: "visible" }]);
    // Something else in the same table is nobody's business here.
    expect(clashes(mine, from, rules({ phone: "visible" }))).toEqual([]);
  });

  it("leaves theirs in place cell by cell, and saves the rest", () => {
    const twice = clashes(mine, from, rules({ email: "visible" }));
    expect(withoutCells(mine, twice)).toEqual({ [columnKey(EMAIL)]: { audiences: {}, default: "visible", mask: "email" } });
    const only = setLevel(emptyDraft, rules(), EMAIL, "support", "masked");
    expect(withoutCells(only, twice)).toEqual({});
    expect(withoutCells({ [columnKey(EMAIL)]: { mask: "email" } }, [{ ...EMAIL, part: "mask", yours: "email", theirs: "name" }])).toEqual({});
    expect(withoutCells({ [columnKey(EMAIL)]: { default: "visible" } }, [{ ...EMAIL, part: { audienceId: null }, yours: "visible", theirs: "hidden" }])).toEqual({});
  });

  it("drops a change to a column or an audience that is gone", () => {
    const without: SourceRules = { ...rules(), tables: [{ ...rules().tables[0]!, columns: [rules().tables[0]!.columns[1]!] }] };
    expect(rebase(mine, without)).toEqual({});
    expect(clashes(mine, from, without)).toEqual([]);
  });
});

describe("a column's line", () => {
  const saved = rules().tables[0]!.columns[0]!;
  it("shows the changes over what is saved", () => {
    const line = lineOf(EMAIL, saved, { audiences: { support: "masked" }, mask: "email" });
    expect(line).toMatchObject({ audiences: { support: "masked" }, mask: "email", masks: true, unset: false });
    expect(lineOf(EMAIL, saved, undefined)).toMatchObject({ audiences: { support: "hidden" }, mask: "full", masks: false });
  });

  it("offers the mask its name suggests before anyone sees it masked, and says when nobody has decided", () => {
    const suggested = { ...saved, set: false, suggestion: { access: "masked" as const, defaultAccess: "hidden" as const, mask: "email" as const, reason: "Looks like an email" } };
    expect(lineOf(EMAIL, suggested, undefined)).toMatchObject({ mask: "email", masks: true, unset: true });
    expect(lineOf(EMAIL, suggested, { default: "visible" })).toMatchObject({ unset: false });
  });
});
