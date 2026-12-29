import { describe, expect, it } from "vitest";
import type { CatalogEntry, PluginCatalog } from "@/features/plugins/types";
import type { Member } from "@/lib/api/types";
import { fixtureState } from "../fixtures";
import { setupItems, type SetupFacts, type SetupItem } from "../setup-rows";

const entry = (provider: string, more: Partial<CatalogEntry> = {}): CatalogEntry => ({
  kind: "account",
  provider,
  name: provider,
  group: "more",
  via: "cloud",
  available: true,
  reason: null,
  authMethods: ["oauth"],
  connected: 0,
  ...more,
});
const GITHUB = entry("github", { kind: "github", authMethods: ["install"], via: "direct" });
const ENTRIES = [entry("gmail"), entry("slack"), entry("linear"), GITHUB, entry("notion"), entry("hubspot"), entry("intercom"), entry("stripe")];
const catalogOf = (entries: CatalogEntry[]): PluginCatalog => ({ cloud: { mode: "hosted", ready: true, canLink: false }, entries });

const member = (name: string, more: Partial<Member> = {}): Member => ({ userId: `u-${name}`, name, email: `${name.toLowerCase()}@acme.example`, image: null, role: "member", ...more });
const BLAKE = member("Blake", { role: "owner" });
const FINISHED = fixtureState({ step: "finished", finishedAt: "2026-12-28T09:10:00.000Z" });

const facts = (more: Partial<SetupFacts> = {}): SetupFacts => ({
  role: "owner",
  me: BLAKE.userId,
  setup: FINISHED,
  resumes: false,
  catalog: catalogOf(ENTRIES),
  members: [BLAKE],
  invitations: [],
  brought: false,
  ...more,
});
const keys = (items: readonly SetupItem[]) => items.map(({ key }) => key);
const the = <K extends SetupItem["key"]>(items: readonly SetupItem[], key: K) => items.find((item): item is Extract<SetupItem, { key: K }> => item.key === key);
const apps = (more: Partial<SetupFacts>) => the(setupItems(facts(more)), "tools")?.apps.map(({ provider }) => provider);

describe("what is left to set up", () => {
  it("is three things, none of them done, on the first morning", () => {
    expect(setupItems(facts()).map(({ title, done }) => [title, done])).toEqual([
      ["Connect the tools you use", false],
      ["Invite your team", false],
      ["Bring in your files", false],
    ]);
  });

  it("offers the tools seen on the website first, then what most companies use", () => {
    expect(apps({})).toEqual(["intercom", "hubspot", "stripe", "github"]);
    expect(apps({ setup: null })).toEqual(["github", "slack", "gmail", "hubspot"]);
    expect(apps({ setup: null, catalog: catalogOf([entry("notion"), entry("slack")]) })).toEqual(["slack", "notion"]);
  });

  it("offers nothing that is connected, or that this person can't connect", () => {
    const some = (more: Partial<CatalogEntry>) => catalogOf([entry("slack", more), entry("gmail")]);
    expect(apps({ setup: null, catalog: some({ available: false, reason: "in_review" }) })).toEqual(["gmail"]);
    expect(apps({ setup: null, catalog: some({ allowed: false }) })).toEqual(["gmail"]);
    expect(apps({ setup: null, catalog: catalogOf([GITHUB, entry("slack")]), role: "member" })).toEqual(["slack"]);
    const connected = setupItems(facts({ setup: null, catalog: some({ connected: 1 }) }));
    expect(the(connected, "tools")).toMatchObject({ done: true, apps: [{ provider: "gmail" }] });
  });

  it("leaves tools out where none can be connected, or nobody can say", () => {
    expect(keys(setupItems(facts({ catalog: catalogOf([entry("slack", { available: false, reason: "not_linked" })]) })))).toEqual(["people", "files"]);
    expect(keys(setupItems(facts({ catalog: null })))).toEqual(["people", "files"]);
  });

  it("counts the team as invited with a second member or an open invitation, and shows who", () => {
    const joined = the(setupItems(facts({ members: [BLAKE, member("Casey", { image: "https://acme.example/casey.png" })] })), "people");
    expect(joined).toMatchObject({ done: true, people: [{ name: "Casey", image: "https://acme.example/casey.png" }] });
    const invited = the(setupItems(facts({ invitations: [{ email: "riley@acme.example" }] })), "people");
    expect(invited).toMatchObject({ done: true, people: [{ name: "riley@acme.example", image: null }] });
    const many = the(setupItems(facts({ members: [BLAKE, ...["Alex", "Casey", "Dana", "Quinn", "Riley", "Sam"].map((name) => member(name))] })), "people");
    expect(many?.people).toHaveLength(5);
  });

  it("says nothing about the team where nobody can say who is in it", () => {
    expect(keys(setupItems(facts({ members: null })))).toEqual(["tools", "files"]);
    expect(keys(setupItems(facts({ invitations: null })))).toEqual(["tools", "files"]);
    // One of them is enough to know that it is done.
    expect(the(setupItems(facts({ members: [BLAKE, member("Casey")], invitations: null })), "people")?.done).toBe(true);
  });

  it("knows that somebody brought in files", () => {
    expect(the(setupItems(facts({ brought: true })), "files")?.done).toBe(true);
  });

  it("offers to write the company's page once a model works, until somebody asked", () => {
    const written = (more: Partial<typeof FINISHED>) => the(setupItems(facts({ setup: { ...FINISHED, knowledge: { status: "not_started", runId: null, chatId: null }, ...more } })), "company");
    expect(written({})).toEqual({ key: "company", title: "Write our company page from acme.example", done: false });
    expect(written({ model: { usable: false } })).toBeUndefined();
    expect(written({ company: { ...FINISHED.company, website: null } })).toBeUndefined();
    for (const status of ["needs_model", "queued", "running", "finished", "failed", "stopped", "skipped"] as const)
      expect(written({ knowledge: { status, runId: null, chatId: null } })).toBeUndefined();
  });

  it("begins with a setup that was left in the middle, for the person who can go on with it", () => {
    const left = (step: typeof FINISHED.step) => fixtureState({ step, finishedAt: null });
    for (const step of ["company", "teams", "people"] as const) expect(setupItems(facts({ setup: left(step), resumes: true }))[0]).toMatchObject({ key: "folders", title: "Choose your team folders and people", done: false });
    // Nothing is left to choose there.
    expect(keys(setupItems(facts({ setup: left("tools"), resumes: true })))).not.toContain("folders");
    expect(keys(setupItems(facts({ setup: left("teams"), resumes: false })))).not.toContain("folders");
    expect(keys(setupItems(facts({ resumes: true })))).not.toContain("folders");
  });
});
