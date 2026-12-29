import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { HUBSPOT_PAGE, PEOPLE } from "../fixtures";
import type { AppPage as AppPageData } from "../../types";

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
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role: "admin", logo: null, color: null },
    me: { user: { id: PEOPLE.alex.userId, name: PEOPLE.alex.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { WorkspacePolicyPanel } = await import("../policy-panel");

const FOUR = ["allowed", "needs_approval", "ask", "off"] as const;
const LOCK = { kind: "lock" as const, rule: "off" as const };
const FLOOR = { kind: "floor" as const, rule: "ask" as const };

/** HubSpot's page in approved mode: one tool locked, one held at least at Ask first. */
const PAGE: AppPageData = {
  ...HUBSPOT_PAGE,
  requests: [],
  apis: {
    reads: { ...HUBSPOT_PAGE.apis.reads, items: HUBSPOT_PAGE.apis.reads.items.map((item) => ({ ...item, takes: [...FOUR] })) },
    changes: { ...HUBSPOT_PAGE.apis.changes, items: HUBSPOT_PAGE.apis.changes.items.map((item) => ({ ...item, takes: [...FOUR] })) },
  },
  policy: { mode: "approved", allowed: true, tools: { "hubspot.emails.send": LOCK, "hubspot.contacts.update": FLOOR }, accounts: 2, locked: 1, floors: 1 },
};

function render(page: AppPageData): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(WorkspacePolicyPanel, { workspaceId: "ws-1", workspaceName: "Acme Studio", appKey: page.entry.provider, appName: page.entry.name, policy: page.policy!, apis: page.apis })),
  );
}

describe("the workspace's rules for an app", () => {
  it("say whether it is allowed, and which of its tools the workspace decides", () => {
    const html = render(PAGE);
    expect(html).toContain("Teams can use HubSpot");
    expect(html).toContain("Acme Studio allows only approved plugins. Turned off, its 2 accounts pause and nobody can connect it.");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"|aria-checked="true"[^>]*role="switch"/);
    // Two of its changes are set, differently: each tool shows its own choice.
    expect(html).toContain("4 tools · 2 set by the workspace");
    expect(html).toContain("4 tools · each account decides");
    expect(html).toContain('aria-label="Reads: who decides: Teams decide"');
    expect(html).toContain('aria-label="Changes: who decides: Per tool"');
    expect(html).toContain('aria-label="Send a marketing email: who decides: Locked"');
    expect(html).toContain('aria-label="Send a marketing email: Blocked"');
    expect(html).toContain('aria-label="Create and update contacts: who decides: At least"');
    expect(html).toContain('aria-label="Create and update contacts: Ask first"');
  });

  it("say that a tool that spends money asks first, also where something looser was locked", () => {
    const [read, ...reads] = PAGE.apis.reads.items;
    const html = render({
      ...PAGE,
      apis: { ...PAGE.apis, reads: { ...PAGE.apis.reads, items: [{ ...read!, title: "Buy a list", takes: ["ask", "off"] }, ...reads] } },
      policy: { ...PAGE.policy!, tools: { [read!.api]: { kind: "lock", rule: "allowed" } } },
    });
    expect(html).toContain('aria-label="Buy a list: Ask first"');
    expect(html).not.toContain('aria-label="Buy a list: Always allow"');
  });
});
