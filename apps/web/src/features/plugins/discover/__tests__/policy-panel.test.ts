import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { OVERVIEW } from "@/features/lookups/__tests__/fixtures";
import { CATALOG, CONNECTED, HUBSPOT_PAGE, PEOPLE, TEAMS } from "../fixtures";
import { HELLO_ACCOUNT } from "../../__tests__/fixtures";
import type { Account, AppPage as AppPageData } from "../../types";

let role: "owner" | "admin" | "member" = "owner";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
  useParams: () => ({ provider: "hubspot" }),
  useSearch: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: PEOPLE.alex.userId, name: PEOPLE.alex.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { AppPage } = await import("../app-page");
const { pluginKeys } = await import("../../api");
const { lookupKeys } = await import("@/features/lookups/api");
const { queryKeys } = await import("@/lib/api/queries");

const FOUR = ["allowed", "needs_approval", "ask", "off"] as const;
const LOCK = { kind: "lock" as const, rule: "off" as const };
const FLOOR = { kind: "floor" as const, rule: "ask" as const };

/** HubSpot's page in approved mode: one tool locked Off, one held at least at Asks first (P18). */
const PAGE: AppPageData = {
  ...HUBSPOT_PAGE,
  requests: [],
  apis: {
    reads: { ...HUBSPOT_PAGE.apis.reads, items: HUBSPOT_PAGE.apis.reads.items.map((item) => ({ ...item, takes: [...FOUR] })) },
    changes: { ...HUBSPOT_PAGE.apis.changes, items: HUBSPOT_PAGE.apis.changes.items.map((item) => ({ ...item, takes: [...FOUR] })) },
  },
  policy: { mode: "approved", allowed: true, tools: { "hubspot.emails.send": LOCK, "hubspot.contacts.update": FLOOR }, accounts: 2, locked: 1, floors: 1 },
};

const ACME: Account = {
  ...HELLO_ACCOUNT,
  id: "0d5c1c1e-1111-4222-8333-944455556666",
  provider: "hubspot",
  providerName: "HubSpot",
  via: "cloud",
  name: "Acme HubSpot",
  handle: "acme.example",
  accountKind: null,
  mail: null,
  triggers: [],
  abilities: [
    { id: "read", label: "Read", effect: "read", rule: "allowed", default: "allowed", takes: [...FOUR], apis: 4, policy: null },
    { id: "change", label: "Make changes", effect: "write", rule: "allowed", default: "ask", takes: [...FOUR], apis: 4, policy: null },
  ],
  apis: [
    ...HUBSPOT_PAGE.apis.reads.items.map((item) => ({ api: item.api, title: item.title, ability: "read", writes: "never" as const, rule: "allowed" as const, own: false, policy: null })),
    ...HUBSPOT_PAGE.apis.changes.items.map((item) => ({
      api: item.api,
      title: item.title,
      ability: "change",
      writes: "always" as const,
      rule: "allowed" as const,
      own: false,
      policy: item.api === "hubspot.emails.send" ? LOCK : item.api === "hubspot.contacts.update" ? FLOOR : null,
    })),
  ],
};

function render(page: AppPageData): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(pluginKeys.catalog("ws-1"), CATALOG);
  client.setQueryData(pluginKeys.connected("ws-1"), CONNECTED);
  client.setQueryData(lookupKeys.overview("ws-1"), OVERVIEW);
  client.setQueryData(queryKeys.teams("ws-1"), TEAMS);
  client.setQueryData(pluginKeys.app("ws-1", "hubspot", true), page);
  client.setQueryData(pluginKeys.list("ws-1"), [ACME]);
  client.setQueryData(pluginKeys.account(ACME.id), ACME);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AppPage)));
}

/** A RuleToggle's segments: which is chosen, and which the workspace holds (dimmed, not pickable). */
function toggle(html: string, label: string): { chosen: string | null; held: string[] } {
  const at = html.indexOf(`role="radiogroup" aria-label="${label}"`);
  if (at < 0) throw new Error(`No toggle ${label}`);
  const group = html.slice(at, html.indexOf("</div>", at));
  const labels = [...group.matchAll(/<label[^>]*>.*?<\/label>/g)].map((match) => match[0]);
  const value = (tag: string) => /value="([a-z_]+)"/.exec(tag)?.[1] ?? null;
  return {
    chosen: value(labels.find((tag) => /<input[^>]*checked=""/.test(tag)) ?? ""),
    held: labels.filter((tag) => tag.includes("data-held")).map((tag) => value(tag)!),
  };
}

describe("the workspace policy on an app's page (P18)", () => {
  it("shows owners and admins the panel: allowed, and the tool rules set per tool", () => {
    role = "admin";
    const html = render(PAGE);
    expect(html).toContain('aria-label="Workspace policy"');
    expect(html).toContain("Only owners and admins see this");
    expect(html).toContain("All plugin policies");
    expect(html).toContain("Teams can use HubSpot");
    expect(html).toContain("Acme Studio allows only approved plugins. Turned off, its 2 accounts pause and nobody can connect it.");
    expect(toggle(html, "Teams can use HubSpot").chosen).toBe("allowed");
    expect(toggle(html, "Tool rules").chosen).toBe("some");
    // Changes has two tools set, differently: each tool shows its own choice.
    expect(html).toContain("4 tools · 2 set by the workspace");
    expect(html).toContain("4 tools · each account decides");
    expect(html).toContain("the same for every account");
    expect(html).toContain("looser rules can’t be picked");
    expect(toggle(html, "Send a marketing email").chosen).toBe("off");
    expect(toggle(html, "Create and update contacts").chosen).toBe("ask");
  });

  it("shows held rules in the account's rows: locked and at least, the looser segments dimmed", () => {
    role = "owner";
    const html = render(PAGE);
    expect(html).toContain("Locked · your workspace");
    expect(html).toContain("At least Asks first · your workspace");
    expect(html).toContain("Acme HubSpot’s rules · 2 set by your workspace");
    // The account's rows come after the panel's: the last toggle of each name is the account's.
    const last = (label: string) => toggle(html.slice(html.lastIndexOf(`aria-label="${label}"`) - 40), label);
    expect(last("Send a marketing email")).toEqual({ chosen: "off", held: ["allowed", "needs_approval", "ask", "off"] });
    // The account says Runs, the floor makes it Asks first.
    expect(last("Create and update contacts")).toEqual({ chosen: "ask", held: ["allowed", "needs_approval"] });
    expect(last("Move a deal to another stage")).toEqual({ chosen: "allowed", held: [] });
  });

  it("never shows members the panel, and shows them only Ask for it on an app the workspace doesn't allow", () => {
    role = "member";
    const html = render({ ...PAGE, policy: null, entry: { ...PAGE.entry, allowed: false, requested: { open: 0, teams: [], mine: false, by: [] } } });
    expect(html).not.toContain("Workspace policy");
    expect(html).not.toContain("All plugin policies");
    expect(html).toContain("Ask for it");
    expect(html).not.toContain("Connect yours");
  });
});
