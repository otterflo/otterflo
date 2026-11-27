import { describe, expect, it } from "vitest";
import type { Audience, RulesColumn, RulesTable, SourceRules } from "../api";
import {
  applyMask,
  applySuggestions,
  audienceForPerson,
  audienceProblem,
  audiencesInput,
  changeCount,
  columnKey,
  emptyDraft,
  followsSuggestions,
  isPayment,
  maskedCount,
  moveAudience,
  rebase,
  seenByAudience,
  setLevel,
  setMask,
  setTableLevel,
  suggestedColumn,
  toPatch,
  whoGetsWhich,
  withDraft,
} from "../rules";

// Acme Software: Customer data owns the source; Go-to-market is Sales and Marketing.
const TEAMS = { general: "t-general", data: "t-data", sales: "t-sales", marketing: "t-marketing", dev: "t-dev" };
const owners: Audience = { id: "a-owners", name: "Customer data", teamIds: [TEAMS.data], dbRole: "otterflo_customer_data" };
const gtm: Audience = { id: "a-gtm", name: "Go-to-market", teamIds: [TEAMS.sales, TEAMS.marketing], dbRole: "otterflo_go_to_market" };
const dev: Audience = { id: "a-dev", name: "Development", teamIds: [TEAMS.dev], dbRole: "otterflo_development" };

const column = (name: string, overrides: Partial<RulesColumn> = {}): RulesColumn => ({
  name,
  type: "text",
  default: "hidden",
  audiences: { [owners.id]: "hidden", [gtm.id]: "hidden", [dev.id]: "hidden" },
  mask: "full",
  suggestion: null,
  ...overrides,
});

const contacts: RulesTable = {
  schema: "public",
  name: "contacts",
  kind: "table",
  rows: 3912,
  columns: [
    column("id", { type: "int8", default: "visible", audiences: { [owners.id]: "visible", [gtm.id]: "visible", [dev.id]: "visible" } }),
    column("full_name", { suggestion: { access: "masked", mask: "name", defaultAccess: "hidden", reason: "Looks like a person’s name" } }),
    column("email", { suggestion: { access: "masked", mask: "email", defaultAccess: "hidden", reason: "Looks like an email address" } }),
    column("card_number", { suggestion: { access: "masked", mask: "card", defaultAccess: "hidden", reason: "Looks like a card number" } }),
    column("job_title"),
  ],
};

const rules: SourceRules = { audiences: [owners, gtm, dev], defaultAudience: { dbRole: "otterflo_default" }, tables: [contacts] };
const ref = (name: string) => ({ schema: "public", table: "contacts", column: name });

describe("masks, as the runner applies them", () => {
  it("keeps the first letter and the domain of an email, the last digits of phones and cards", () => {
    expect(applyMask("email", "reese@morrowco.example")).toBe("r•••@morrowco.example");
    expect(applyMask("email", "not-an-email")).toBe("•••");
    expect(applyMask("email", "@nobody.example")).toBe("•••");
    expect(applyMask("phone", "+1 415 555 0142")).toBe("•••42");
    expect(applyMask("phone", "7")).toBe("•••");
    expect(applyMask("card", "4242 4242 4242 4242")).toBe("•••• 4242");
    expect(applyMask("name", "Reese Morrow")).toBe("R•••");
    expect(applyMask("name", "")).toBe("•••");
    expect(applyMask("full", "anything")).toBe("•••");
  });

  it("changes nothing when a value is masked already", () => {
    for (const mask of ["email", "phone", "card", "name", "full"] as const) {
      const once = applyMask(mask, "reese@morrowco.example +1 415 555 0142");
      expect(applyMask(mask, once), mask).toBe(once);
    }
  });
});

describe("unsaved changes to the rules", () => {
  it("records a level change, and forgets it when it is set back", () => {
    let draft = setLevel(emptyDraft, rules, ref("email"), gtm.id, "masked");
    expect(draft[columnKey(ref("email"))]).toEqual({ audiences: { [gtm.id]: "masked" } });
    expect(changeCount(draft)).toBe(1);
    draft = setLevel(draft, rules, ref("email"), gtm.id, "hidden");
    expect(draft).toEqual({});
    expect(changeCount(draft)).toBe(0);
  });

  it("gives Everyone else visible or hidden only", () => {
    const draft = setLevel(emptyDraft, rules, ref("job_title"), null, "masked");
    // Masked becomes hidden, which is what it is already: nothing to save.
    expect(draft).toEqual({});
    const visible = setLevel(emptyDraft, rules, ref("job_title"), null, "visible");
    expect(toPatch(visible)).toEqual([{ schema: "public", table: "contacts", column: "job_title", default: "visible" }]);
  });

  it("counts each audience, the default and the mask as one change each, and sends them as PATCH /rules takes them", () => {
    let draft = setLevel(emptyDraft, rules, ref("email"), owners.id, "visible");
    draft = setLevel(draft, rules, ref("email"), gtm.id, "masked");
    draft = setMask(draft, rules, ref("email"), "email");
    draft = setLevel(draft, rules, ref("job_title"), null, "visible");
    expect(changeCount(draft)).toBe(4);
    expect(toPatch(draft)).toEqual([
      { schema: "public", table: "contacts", column: "email", audiences: { [owners.id]: "visible", [gtm.id]: "masked" }, mask: "email" },
      { schema: "public", table: "contacts", column: "job_title", default: "visible" },
    ]);
    expect(withDraft(contacts.columns[2]!, draft[columnKey(ref("email"))])).toMatchObject({
      audiences: { [owners.id]: "visible", [gtm.id]: "masked", [dev.id]: "hidden" },
      mask: "email",
    });
  });

  it("ignores columns and audiences the rules don't have", () => {
    expect(setLevel(emptyDraft, rules, ref("nope"), gtm.id, "visible")).toBe(emptyDraft);
    expect(setLevel(emptyDraft, rules, ref("email"), "a-gone", "visible")).toBe(emptyDraft);
  });

  it("sets a whole table for one audience", () => {
    const draft = setTableLevel(emptyDraft, rules, contacts, dev.id, "visible");
    // id is visible for Development already.
    expect(changeCount(draft)).toBe(4);
  });

  it("keeps only what still applies after a save or a removed audience", () => {
    let draft = setLevel(emptyDraft, rules, ref("email"), gtm.id, "masked");
    draft = setLevel(draft, rules, ref("email"), dev.id, "masked");
    const saved: SourceRules = {
      ...rules,
      audiences: [owners, gtm],
      tables: [
        {
          ...contacts,
          columns: contacts.columns.map((c) => (c.name === "email" ? { ...c, audiences: { [owners.id]: "hidden", [gtm.id]: "masked" } } : c)),
        },
      ],
    };
    expect(rebase(draft, saved)).toEqual({});
  });
});

describe("suggestions", () => {
  it("keeps personal columns visible for the source's own team, masks them elsewhere, and hides payment columns", () => {
    expect(suggestedColumn(contacts.columns[2]!, rules.audiences, TEAMS.data)).toEqual({
      audiences: { [owners.id]: "visible", [gtm.id]: "masked", [dev.id]: "masked" },
      default: "hidden",
      mask: "email",
    });
    expect(isPayment(contacts.columns[3]!)).toBe(true);
    expect(isPayment(column("iban"))).toBe(true);
    expect(suggestedColumn(contacts.columns[3]!, rules.audiences, TEAMS.data)?.audiences).toEqual({
      [owners.id]: "visible",
      [gtm.id]: "hidden",
      [dev.id]: "hidden",
    });
    expect(suggestedColumn(contacts.columns[4]!, rules.audiences, TEAMS.data)).toBeNull();
  });

  it("applies only as unsaved changes, and says when a table follows them", () => {
    expect(followsSuggestions(contacts, emptyDraft, rules.audiences, TEAMS.data)).toBe(false);
    const draft = applySuggestions(emptyDraft, rules, [contacts], TEAMS.data);
    expect(Object.keys(draft)).toHaveLength(3);
    expect(toPatch(draft).find((entry) => entry.column === "full_name")).toEqual({
      schema: "public",
      table: "contacts",
      column: "full_name",
      audiences: { [owners.id]: "visible", [gtm.id]: "masked", [dev.id]: "masked" },
      mask: "name",
    });
    expect(followsSuggestions(contacts, draft, rules.audiences, TEAMS.data)).toBe(true);
  });
});

describe("audiences", () => {
  it("moves an audience up or down, and stays put at the ends", () => {
    expect(moveAudience(rules.audiences, gtm.id, -1).map((a) => a.id)).toEqual([gtm.id, owners.id, dev.id]);
    expect(moveAudience(rules.audiences, dev.id, 1).map((a) => a.id)).toEqual([owners.id, gtm.id, dev.id]);
  });

  it("sends the list as PUT /audiences takes it, a new one without an id", () => {
    expect(audiencesInput([gtm, { name: "Finance", teamIds: ["t-fin"], dbRole: null }])).toEqual([
      { id: gtm.id, name: "Go-to-market", teamIds: [TEAMS.sales, TEAMS.marketing], dbRole: "otterflo_go_to_market" },
      { name: "Finance", teamIds: ["t-fin"] },
    ]);
  });

  it("checks a new audience's name and teams", () => {
    expect(audienceProblem(" ", ["t"], [])).toBe("Name the audience.");
    expect(audienceProblem("go-to-market", ["t"], rules.audiences)).toBe("An audience is named go-to-market already.");
    expect(audienceProblem("Finance", [], rules.audiences)).toBe("Pick at least one team.");
    expect(audienceProblem("Finance", ["t"], rules.audiences)).toBeNull();
  });

  it("gives a person the first audience in the list with one of their teams, General included", () => {
    expect(audienceForPerson(rules.audiences, [TEAMS.marketing, TEAMS.data], TEAMS.general)?.id).toBe(owners.id);
    expect(audienceForPerson(moveAudience(rules.audiences, gtm.id, -1), [TEAMS.marketing, TEAMS.data], TEAMS.general)?.id).toBe(gtm.id);
    expect(audienceForPerson(rules.audiences, ["t-other"], TEAMS.general)).toBeNull();
    const everyone: Audience = { id: "a-all", name: "Everyone", teamIds: [TEAMS.general], dbRole: null };
    expect(audienceForPerson([everyone], [], TEAMS.general)?.id).toBe("a-all");
  });

  it("lists who can query the folder with their audience, most open first", () => {
    const people = [
      { userId: "u1", name: "Dana Brooks", role: "owner" as const, teamIds: [] },
      { userId: "u4", name: "Blake Price", role: "admin" as const, teamIds: [TEAMS.data] },
      { userId: "u2", name: "Alex Morgan", role: "member" as const, teamIds: [TEAMS.data, TEAMS.sales] },
      { userId: "u3", name: "Casey Carter", role: "member" as const, teamIds: [TEAMS.dev] },
    ];
    const listed = whoGetsWhich(people, rules.audiences, TEAMS.data, TEAMS.general);
    // Casey can't open Customer data. Owners and admins can, with the audience of their teams.
    expect(listed.map(({ person, audience }) => `${person.name}: ${audience?.name ?? "Everyone else"}`)).toEqual([
      "Alex Morgan: Customer data",
      "Blake Price: Customer data",
      "Dana Brooks: Everyone else",
    ]);
    // A source in General: everyone can query it.
    expect(whoGetsWhich(people, rules.audiences, TEAMS.general, TEAMS.general)).toHaveLength(4);
  });

  it("maps what each audience sees of a table, with unsaved changes", () => {
    const draft = setLevel(emptyDraft, rules, ref("email"), gtm.id, "masked");
    const seen = seenByAudience(contacts, draft, rules.audiences);
    expect(seen.map((row) => row.audienceId)).toEqual([owners.id, gtm.id, dev.id, null]);
    expect(seen[1]!.levels).toEqual(["visible", "hidden", "masked", "hidden", "hidden"]);
    expect(seen[3]!.levels).toEqual(["visible", "hidden", "hidden", "hidden", "hidden"]);
  });

  it("counts the columns masked for at least one audience, for the tree", () => {
    const table: RulesTable = { ...contacts, columns: [column("a", { audiences: { [gtm.id]: "masked" } }), column("b")] };
    expect(maskedCount(table)).toBe(1);
  });
});
