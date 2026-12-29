import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { HUBSPOT_REQUEST } from "../discover/fixtures";
import type { PluginPolicy } from "../types";

let role: "owner" | "admin" | "member" = "owner";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws-1", name: "Acme Studio", slug: "acme", role, logo: null, color: null },
    me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-1" },
  }),
}));

const { PluginPolicyPage } = await import("../policy-page");
const { pluginKeys } = await import("../api");

/** Only approved plugins, LinkedIn asked for, five apps (Notion turned off). */
const POLICY: PluginPolicy = {
  mode: "approved",
  allowLocal: true,
  requests: [{ ...HUBSPOT_REQUEST, id: "r-linkedin", provider: "linkedin", providerName: "LinkedIn", key: "linkedin", reason: "So agents can draft and schedule our posts." }],
  apps: [
    { key: "hubspot", name: "HubSpot", kind: "app", allowed: true, accounts: 2, teams: ["General", "Coppervale"], tools: {}, locked: 1, floors: 1 },
    { key: "slack", name: "Slack", kind: "app", allowed: true, accounts: 1, teams: ["Studio"], tools: {}, locked: 0, floors: 0 },
    { key: "stripe", name: "Stripe", kind: "app", allowed: true, accounts: 0, teams: [], tools: {}, locked: 2, floors: 0 },
    { key: "mcp:0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41", name: "Acme tools", kind: "custom", allowed: true, accounts: 3, teams: [], tools: {}, locked: 0, floors: 0 },
    { key: "notion", name: "Notion", kind: "app", allowed: false, accounts: 1, teams: ["Studio"], tools: {}, locked: 0, floors: 0 },
  ],
};

function render(policy: PluginPolicy | null = POLICY): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  if (policy) client.setQueryData(pluginKeys.policy("ws-1"), policy);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(PluginPolicyPage)));
}

describe("the workspace policy page", () => {
  it("shows the mode, Asked for with Approve and Decline, and the approved apps with their tool rules", () => {
    role = "owner";
    const html = render();
    expect(html).toContain("Workspace policy");
    expect(html).toContain("Which plugins Acme Studio’s teams can use.");
    expect(html).toContain("Any plugin");
    expect(html).toContain("Only approved plugins");
    expect(html).toMatch(/value="approved"[^>]*data-checked|data-checked[^>]*value="approved"|aria-checked="true"[^>]*>(?:(?!<\/button>).)*Only approved plugins/);
    // Asked for.
    expect(html).toContain("LinkedIn");
    expect(html).toContain("Sam Taylor asked for Marketing: “So agents can draft and schedule our posts.”");
    expect(html).toContain(">Decline<");
    expect(html).toContain(">Approve<");
    // Approved plugins: four allowed, the one turned off listed after them.
    expect(html).toMatch(/Approved plugins<\/h2>(?:<[^>]+>)*4</);
    expect(html).toContain("Find an app");
    expect(html).toContain("2 accounts · General, Coppervale · 2 rules set");
    expect(html).toContain("No accounts yet · 2 rules set");
    expect(html).toContain("3 connections");
    expect(html).toContain("1 account paused · comes back if you allow it again");
    expect(html.match(/: Allowed"/g)).toHaveLength(4);
    expect(html.match(/: Not allowed"/g)).toHaveLength(1);
    expect(html).toContain("Plugins on someone’s own computer");
  });

  it("says Plugins in use in any mode, with no Asked for when nothing waits", () => {
    role = "admin";
    const html = render({ ...POLICY, mode: "any", requests: [] });
    expect(html).toMatch(/Plugins in use<\/h2>(?:<[^>]+>)*5</);
    expect(html).not.toContain("Asked for");
    expect(html).not.toContain(">Approve<");
  });

  it("shows members no policy controls", () => {
    role = "member";
    const html = render(null);
    expect(html).toContain("Only owners and admins see and change it.");
    expect(html).not.toContain("Only approved plugins");
    expect(html).not.toContain(">Allowed<");
    expect(html).not.toContain("Plugins on someone’s own computer");
  });
});
