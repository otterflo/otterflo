import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { CATALOG, TEAMS } from "@/features/plugins/discover/fixtures";
import type { CatalogSkill, Skill } from "../types";

let search: Record<string, unknown> = {};

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children, ...rest }: { className?: string; children: ReactNode; "data-kind"?: string }) => createElement("a", { href: "#", className, "data-kind": rest["data-kind"] }, children),
  useNavigate: () => () => undefined,
  useSearch: () => search,
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role: "owner", logo: null, color: null },
    me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { SkillsPage } = await import("../skills-page");
const { skillKeys } = await import("../api");
const { pluginKeys } = await import("@/features/plugins/api");
const { queryKeys } = await import("@/lib/api/queries");

const sam = { userId: "u-sam", name: "Sam Taylor", agent: null };
const skill = (id: string, title: string, extra: Partial<Skill> = {}): Skill =>
  ({
    id,
    title,
    name: id,
    description: `${title}.`,
    scope: "team",
    team: { id: "t-fernway", name: "Fernway" },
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
    source: { kind: "import", by: { userId: "u-alex", name: "Alex Morgan", agent: null }, importedFrom: { kind: "catalog" } },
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
  entry("plan-a-social-week", "Plan a social week", "marketing", ["hootsuite"]),
  entry("answer-a-support-ticket", "Answer a support ticket", "support", [], "s-support"),
  entry("close-the-month", "Close the month", "finance", ["quickbooks"], "s-close"),
];

function render(): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(skillKeys.parts("ws-1", {}), { parts: [{ scope: "workspace", team: null, project: null, skills: SKILLS }] });
  client.setQueryData(skillKeys.catalog("ws-1"), { version: "2026-12-19", source: "bundled", skills: VERIFIED });
  client.setQueryData(pluginKeys.catalog("ws-1"), CATALOG);
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(SkillsPage)));
}

const card = (html: string, title: string) => {
  const at = html.indexOf(`>${title}<`);
  return html.slice(html.lastIndexOf("<a ", at), html.indexOf("</a>", at));
};

describe("the Skills page (P17)", () => {
  it("has its breadcrumb, title, line, Import a skill, the All and Added tabs and the search", () => {
    search = {};
    const html = render();
    expect(html).toMatch(/>Plugins<\/a>.*aria-current="page">Skills<\/span>/);
    expect(html).toContain(">Skills</h1>");
    expect(html).toContain("How your team does its work, written down for agents. See the skills you have and add new ones.");
    expect(html).toContain("Import a skill");
    expect(html).toMatch(/>All<\/span><span[^>]*>5</);
    expect(html).toMatch(/>Added<\/span><span[^>]*>3</);
    expect(html).toContain('placeholder="Search 5 skills"');
  });

  it("lists categories with their counts, and Import from GitHub under them", () => {
    search = {};
    const html = render();
    for (const row of ["All skills", "Marketing", "Research", "Customer support", "Finance/Accounting", "Other"]) expect(html).toContain(`>${row}<`);
    expect(html).not.toContain(">Engineering<");
    expect(html).toContain("Import from GitHub");
  });

  it("shows the added skills with Verified or Custom, where they live and their uses this week", () => {
    search = {};
    const html = render();
    expect(html).toContain("Added in Acme Studio");
    const follow = card(html, "Follow up after a demo");
    expect(follow).toContain('data-kind="custom"');
    expect(follow).toContain(">Custom<");
    expect(follow).toContain("by Sam Taylor");
    expect(follow).toContain(">Fernway<");
    expect(follow).toContain("14 uses this week");
    const support = card(html, "Answer a support ticket");
    expect(support).toContain(">Verified<");
    expect(support).toContain("Support · from Otterflo");
    expect(support).toContain(">Everyone<");
    expect(support).toContain("not used yet");
    const close = card(html, "Close the month");
    expect(close).toContain(">Custom<");
    expect(close).toContain("based on Close the month (Otterflo)");
  });

  it("offers the verified skills not added yet, each with what it works with and Add", () => {
    search = {};
    const html = render();
    expect(html).toContain(">Verified skills<");
    expect(html).toContain("Written and checked by Otterflo · add one and make it yours");
    expect(html).not.toContain("Ready-made");
    expect(html).toContain('data-catalog-skill="research-a-company"');
    expect(html).toContain("Research · Built-in Lookups");
    expect(html).toContain("Marketing · Hootsuite");
    expect(html).toContain("Research a company: what it does.");
    expect(html).not.toContain('data-catalog-skill="close-the-month"');
    expect(html.match(/aria-label="Add [^"]+"/g)).toEqual(['aria-label="Add Research a company"', 'aria-label="Add Plan a social week"']);
  });

  it("shows only the added skills on the Added tab, and one category's when picked", () => {
    search = { tab: "added" };
    const added = render();
    expect(added).not.toContain(">Verified skills<");
    expect(added).toContain("Follow up after a demo");
    search = { category: "research" };
    const research = render();
    expect(research).toContain("Research a company");
    expect(research).not.toContain("Plan a social week");
    expect(research).not.toContain("Follow up after a demo");
    expect(research).toContain("No added skills in this category.");
    search = {};
  });
});
