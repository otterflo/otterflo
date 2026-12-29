import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appAt, ACME, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { pluginActivityQuery } from "@/features/plugins/api";
import { settingsKeys } from "@/features/settings/api";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { sourceKeys, type Source } from "../api";
import { SourcePage } from "../source-page";

/*
 * A database's page, as an owner of the workspace gets it (Acme) and as a member does (Blue Fern).
 */

const ID = "d945f448-6f53-43f4-af5b-f8a05d0c4840";
const TEAM = "aaaaaaaa-0000-4000-8000-000000000001";
const PATH = `plugins/store-analytics-${ID.replaceAll("-", "")}`;

const params = { source: `store-analytics-${ID.replaceAll("-", "")}` };
let search: Record<string, unknown> = {};
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useParams: () => params,
  useSearch: () => search,
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  vi.unstubAllGlobals();
  search = {};
});

const source = (over: Partial<Source> = {}): Source => ({
  id: ID,
  name: "Store analytics",
  workspaceId: ACME,
  kind: "postgres",
  teamId: TEAM,
  folder: { teamId: TEAM, rootId: "root", name: "Customer data" },
  tables: 5,
  status: "ready",
  statusMessage: null,
  schemas: ["public"],
  enforcement: "checker",
  audience: { id: null, name: "Everyone else" },
  checkedAt: null,
  createdBy: null,
  createdAt: "2026-01-01T12:00:00Z",
  updatedAt: "2026-01-01T12:00:00Z",
  ...over,
});

const reading = (rule: "allowed" | "ask" | "off", other = rule) => ({
  workspace: [],
  personal: [],
  defaults: "",
  tools: [
    ["list_sources", "List databases", rule],
    ["describe_source", "Look at tables and columns", rule],
    ["query_source", "Query a database", other],
  ].map(([tool, title, value]) => ({ tool, title, source: "otterflo", readOnly: true, group: { id: "data", title: "Query data sources" }, default: value, takes: ["allowed", "ask", "off"] })),
});

async function page(who: "owner" | "member", database: Source, rules: unknown = reading("allowed")) {
  const workspace = who === "owner" ? ACME : GLOBEX;
  const app = await appAt(`/w/${who === "owner" ? "acme" : "blue-fern"}/${PATH}`);
  app.queryClient.setQueryData(sourceKeys.source(ID), database);
  app.queryClient.setQueryData(queryKeys.teams(workspace), [{ id: TEAM, name: "Customer data", key: "CUS", color: "indigo", icon: "lighthouse", rootId: "root", isGeneral: false, memberCount: 3, isMember: true } as Team]);
  app.queryClient.setQueryData(settingsKeys.toolRules(workspace), rules);
  app.queryClient.setQueryData(pluginActivityQuery(workspace, ID).queryKey, { pages: [{ plugins: [], items: [], next: null }], pageParams: [null] });
  return app.drawn(createElement(SourcePage));
}
const words = (html: string) => html.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").split(/\n+/).filter(Boolean);

describe("a database's page", () => {
  it("says what it is and whose, for an owner with all four tabs", async () => {
    const html = await page("owner", source());
    const said = words(html);
    expect(said).toEqual(expect.arrayContaining(["Store analytics", "Postgres", "Read-only", "Used by Customer data", "Overview", "Tables", "Masking", "Access"]));
    expect(html).toContain('data-name="database"');
    // All is well: nothing says so.
    expect(said).not.toContain("Ready");
  });

  it("has reading as one rule, in the words every rule has", async () => {
    const said = words(await page("owner", source()));
    expect(said).toContain("Reading data");
    expect(said).toContain("Always allow");
    expect(said.join(" ")).toContain("The rule is the same for every database.");
  });

  it("opens the three rules where they differ, because no one word says it", async () => {
    for (const who of ["owner", "member"] as const) {
      const said = words(await page(who, source(), reading("allowed", "ask")));
      expect(said).not.toContain("Reading data");
      expect(said).toEqual(expect.arrayContaining(["List databases", "Query a database", "Always allow", "Ask first", "Show less"]));
    }
  });

  it("shows a member its Overview and its tables, and the rule without a way to change it", async () => {
    const html = await page("member", source());
    const said = words(html);
    expect(said).toEqual(expect.arrayContaining(["Overview", "Tables", "Used by Customer data", "Reading data", "Always allow", "No agent has read it yet."]));
    for (const forManagers of ["Masking", "Access", "All rules"]) expect(said).not.toContain(forManagers);
    expect(html).not.toContain("Used by Customer data</button>");
  });

  it("counts for a member only the tables they can read", async () => {
    expect(words(await page("owner", source()))).toContain("5 tables");
    // Until those are known there is no number.
    expect(words(await page("member", source()))).not.toContain("5 tables");
  });

  it("doesn't trouble a member with a warning, and tells an owner what it is", async () => {
    const warned = source({ status: "warning", statusMessage: "The login can also write." });
    const owner = words(await page("owner", warned));
    expect(owner).toEqual(expect.arrayContaining(["The login can also write.", "See the checks", "Check again"]));
    const member = words(await page("member", warned));
    expect(member).not.toContain("The login can also write.");
    expect(member).not.toContain("Check again");
  });

  it("says why it can't be used, with a way to try for those who can", async () => {
    const refused = source({ status: "refused", statusMessage: "The password was refused." });
    const owner = words(await page("owner", refused));
    expect(owner).toEqual(expect.arrayContaining(["Refused", "The password was refused.", "Check again", "Masking", "Access"]));
    const member = words(await page("member", refused));
    expect(member).toEqual(expect.arrayContaining(["Refused", "The password was refused."]));
    expect(member).not.toContain("Check again");
  });

  it("opens the tab its address names, and Tables for a table alone", async () => {
    search = { tab: "access" };
    expect(words(await page("owner", source()))).toEqual(expect.arrayContaining(["Connection", "Checks", "New columns"]));
    // The checks are on it already, with one way to run them.
    const warned = words(await page("owner", source({ status: "warning", statusMessage: "The login can also write." })));
    expect(warned).not.toContain("See the checks");
    for (const once of ["Check again", "The login can also write."]) expect(warned.filter((each) => each === once)).toHaveLength(1);
    // Someone who may not see that tab gets the page itself.
    expect(words(await page("member", source()))).toContain("Reading data");
    search = { table: "public.contacts" };
    expect(words(await page("member", source({ status: "refused" })))).toContain("Its tables show here once its connection works.");
  });
});
