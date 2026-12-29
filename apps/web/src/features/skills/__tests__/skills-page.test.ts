import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { pluginKeys } from "@/features/plugins/api";
import { CATALOG } from "@/features/plugins/discover/fixtures";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { skillKeys } from "../api";
import { SkillsPage } from "../skills-page";
import type { CatalogSkill, Skill } from "../types";

/*
 * The list of skills, as an owner of the workspace gets it (Acme) and as a member does (Blue Fern).
 */

let search: Record<string, unknown> = {};
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => search,
  Link: ({ className, children, to, params, ...rest }: { className?: string; children?: ReactNode; to?: string; params?: Record<string, string> }) =>
    createElement("a", { href: Object.entries(params ?? {}).reduce((path, [key, value]) => path.replace(`$${key}`, value), to ?? "#"), className, "aria-describedby": (rest as Record<string, string>)["aria-describedby"] }, children),
}));
vi.mock("@/lib/theme/view", async (original) => ({ ...(await original<typeof import("@/lib/theme/view")>()), useView: () => view }));
let view: "simple" | "detailed" = "simple";
// The line to ask in needs the files' tree, which no test of a list has.
vi.mock("@/features/empty/ask-first", () => ({ AskFirst: ({ words }: { words: string }) => createElement("p", null, words) }));

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  vi.unstubAllGlobals();
  search = {};
  view = "simple";
});

const TEAM = "aaaaaaaa-0000-4000-8000-000000000001";
const sam = { userId: "u-sam", name: "Sam Taylor", agent: null };
const skill = (id: string, title: string, extra: Partial<Skill> = {}): Skill =>
  ({
    id,
    title,
    name: id,
    description: `Use this when it is time to ${title.toLowerCase()}.`,
    scope: "team",
    team: { id: TEAM, name: "Fernway" },
    project: null,
    path: `/Fernway/Skills/${title}`,
    state: "on",
    listed: true,
    files: [],
    droppedKeys: [],
    source: { kind: "person", by: sam, importedFrom: null },
    scan: { status: "passed", findings: [], at: "2026-12-19T00:00:00.000Z" },
    usedTimes: 30,
    weekUses: 14,
    lastUsedAt: null,
    catalog: null,
    version: 1,
    updatedAt: "2026-12-19T00:00:00.000Z",
    updatedBy: null,
    url: "#",
    canEdit: true,
    problem: null,
    ...extra,
  }) as Skill;
const fromCatalog = (id: string, title: string, of: string, category: string, verified: boolean): Skill =>
  skill(id, title, {
    scope: "workspace",
    team: null,
    catalog: { id: of, title: `${title} (Otterflo)`, category, version: "2026-12-19", verified },
    source: { kind: "import", by: { userId: ALEX, name: "Alex Morgan", agent: null }, importedFrom: { kind: "catalog" } },
    weekUses: 0,
    usedTimes: 0,
  });

const SKILLS = [
  skill("s-follow", "Follow up after a demo"),
  fromCatalog("s-support", "Answer a support ticket", "answer-a-support-ticket", "support", true),
  fromCatalog("s-close", "Close the month", "close-the-month", "finance", false),
];
const entry = (id: string, title: string, category: string, worksWith: string[], added: string | null = null): CatalogSkill => ({ id, title, category, summary: `${title}: what it does.`, worksWith, updatedAt: "2026-12-19T00:00:00.000Z", added });
const VERIFIED = [
  entry("research-a-company", "Research a company", "research", ["lookups"]),
  entry("plan-a-social-week", "Plan a social week", "marketing", ["hootsuite", "slack", "gmail", "lookups"]),
  entry("answer-a-support-ticket", "Answer a support ticket", "support", [], "s-support"),
  entry("close-the-month", "Close the month", "finance", ["quickbooks"], "s-close"),
];

async function page(from: Record<string, unknown> = {}, { who = "owner", skills = SKILLS, verified = VERIFIED }: { who?: "owner" | "member"; skills?: Skill[] | null; verified?: CatalogSkill[] } = {}) {
  search = from;
  const workspace = who === "owner" ? ACME : GLOBEX;
  const app = await appAt(`/w/${who === "owner" ? "acme" : "blue-fern"}/plugins/skills`);
  if (skills) app.queryClient.setQueryData(skillKeys.parts(workspace, {}), { parts: [{ scope: "workspace", team: null, project: null, skills }] });
  app.queryClient.setQueryData(skillKeys.catalog(workspace), { version: "2026-12-19", source: "bundled", skills: verified });
  app.queryClient.setQueryData(pluginKeys.catalog(workspace), CATALOG);
  app.queryClient.setQueryData(queryKeys.teams(workspace), [{ id: TEAM, name: "Fernway", key: "FER", color: "indigo", icon: "lighthouse", rootId: "root", isGeneral: false, memberCount: 3, isMember: true } as Team]);
  return app.drawn(createElement(SkillsPage));
}
const words = (html: string) => html.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").split(/\n+/).filter(Boolean);
/** What a row or a card says, up to the next one. */
const item = (html: string, attribute: string) => words(html.slice(html.indexOf(attribute)).split("</li>")[0]!.replace(/^[^>]*>/, ""));

describe("the list of skills", () => {
  it("says what it is and how many there are, with one way to bring one in", async () => {
    const html = await page();
    const said = words(html);
    expect(said).toEqual(expect.arrayContaining(["Plugins", "Skills", "5 skills", "How your team does its work, written down for agents.", "All", "Added", "All categories", "Import a skill"]));
    expect(said.filter((each) => each === "Import a skill")).toHaveLength(1);
    expect(html).toContain('placeholder="Search skills"');
  });

  it("has a row for each one people have: what it is for, where it lives, and its week", async () => {
    const html = await page();
    expect(words(html)).toContain("Added in Acme");
    const follow = item(html, 'data-skill="s-follow"');
    expect(follow).toEqual(expect.arrayContaining(["Follow up after a demo", "When it is time to follow up after a demo.", "Fernway", "14 this week"]));
    expect(follow).not.toContain("Verified");
    expect(item(html, 'data-skill="s-support"')).toEqual(expect.arrayContaining(["Everyone", "Verified", "Not used yet"]));
    expect(item(html, 'data-skill="s-close"')).not.toContain("Verified");
  });

  it("leads to the skill where it is: its folder's tab, or its own page for the workspace's own", async () => {
    const html = await page();
    expect(/data-skill="s-follow".*?href="([^"]+)"/s.exec(html)![1]).toBe("/w/$workspace/files/follow-up-after-a-demo-s-follow");
    expect(/data-skill="s-support".*?href="([^"]+)"/s.exec(html)![1]).toContain("/skills/");
  });

  it("adds where each one comes from with More detail on", async () => {
    const simple = words(await page());
    view = "detailed";
    const html = await page();
    for (const more of ["Made by Sam Taylor", "Based on Close the month (Otterflo)"]) {
      expect(words(html)).toContain(more);
      expect(simple).not.toContain(more);
    }
    expect(item(html, 'data-skill="s-support"')).toContain("Support");
    expect(item(html, 'data-catalog-skill="research-a-company"')).toContain("Research");
  });

  it("offers the verified ones nobody added yet, each with all of its sentence, what it works with and Add", async () => {
    const html = await page();
    expect(words(html)).toEqual(expect.arrayContaining(["Verified skills", "Written and checked by Otterflo. Add one and make it yours.", "Research a company: what it does."]));
    expect([...html.matchAll(/data-catalog-skill="([^"]+)"/g)].map(([, id]) => id)).toEqual(["research-a-company", "plan-a-social-week"]);
    expect(html.match(/aria-label="Add [^"]+"/g)).toEqual(['aria-label="Add Research a company"', 'aria-label="Add Plan a social week"']);
    expect(html).toContain('aria-label="Works with Built-in Lookups"');
    // Three logos, and how many more there are.
    expect(item(html, 'data-catalog-skill="plan-a-social-week"')).toContain("+1");
    expect(html).toContain('aria-label="Works with Hootsuite, Slack, Gmail and Built-in Lookups"');
  });

  it("shows only what people have under Added, and one category when it is picked", async () => {
    const added = words(await page({ tab: "added" }));
    expect(added).toEqual(expect.arrayContaining(["3 skills", "Follow up after a demo"]));
    expect(added).not.toContain("Verified skills");
    const research = words(await page({ category: "research" }));
    expect(research).toEqual(expect.arrayContaining(["Research", "Research a company"]));
    for (const other of ["Plan a social week", "Follow up after a demo", "Added in Acme"]) expect(research).not.toContain(other);
  });

  it("shows six of many first, with what waits for this person before them, and all of them under Added", async () => {
    const many = [...Array.from({ length: 500 }, (_, index) => skill(`s-${index}`, `Skill ${index}`)), skill("s-held", "Held", { state: "held" })];
    const html = await page({}, { skills: many });
    expect([...html.matchAll(/data-skill="([^"]+)"/g)].map(([, id]) => id)).toEqual(["s-held", "s-0", "s-1", "s-2", "s-3", "s-4"]);
    expect(words(html)).toContain("See all 501");
    const all = await page({ tab: "added" }, { skills: many });
    expect(all.match(/data-skill="/g)).toHaveLength(501);
    expect(words(all)).not.toContain("See all 501");
  });

  it("is amber only for who can do something about it", async () => {
    const held = (canEdit: boolean) => page({}, { skills: [skill("s-held", "Held", { state: "held", canEdit })] });
    expect(await held(true)).toMatch(/data-tone="amber"[^>]*>(?:<[^>]*>)*Needs a look/);
    expect(await held(false)).toMatch(/data-tone="gray"[^>]*>(?:<[^>]*>)*Needs a look/);
  });

  it("says when nothing matches, and how to get back", async () => {
    expect(words(await page({ q: "zebra" }))).toEqual(expect.arrayContaining(["No skill by that name", "Clear search"]));
    expect(words(await page({ q: "zebra", category: "sales" }))).toEqual(expect.arrayContaining(["No skill by that name in Sales", "Search all categories"]));
    expect(words(await page({ category: "design" }))).toEqual(expect.arrayContaining(["No skills in Design", "Show all categories"]));
  });

  it("says what a skill is where there is none yet, and still offers the verified ones", async () => {
    const all = words(await page({}, { skills: [] }));
    expect(all).toEqual(expect.arrayContaining(["No skills yet. Add a verified one, or import your own from GitHub or a file.", "Verified skills"]));
    const added = words(await page({ tab: "added" }, { skills: [] }));
    expect(added).toEqual(expect.arrayContaining(["No skills yet", "A skill tells agents how to do one kind of job, step by step.", "Write a skill for how we follow up after a call", "See the verified ones"]));
    expect(words(await page({}, { verified: [] }))).toContain("Every verified skill is added already.");
  });

  it("counts nothing while it still reads", async () => {
    const html = await page({}, { skills: null });
    expect(html).toContain('aria-label="Loading the skills"');
    expect(words(html).join(" ")).not.toMatch(/\d+ skills?/);
  });

  it("is the same for a member", async () => {
    expect(words(await page({}, { who: "member" }))).toEqual(expect.arrayContaining(["Import a skill", "Added in Blue Fern", "Follow up after a demo"]));
  });
});
