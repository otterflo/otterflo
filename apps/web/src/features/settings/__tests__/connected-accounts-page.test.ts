import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { GithubAccount } from "@/features/github/accounts";

let preview = true;
vi.mock("@/features/github/git-preview", () => ({ gitPreview: () => preview }));
vi.mock("@/lib/api", () => ({ api: { request: vi.fn(() => new Promise(() => undefined)) } }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({
    workspace: { id: "ws_1", name: "Acme", slug: "acme", role: "member", logo: null, color: null },
    me: { user: { id: "u1", name: "Alex Morgan" } },
  }),
}));

const { ConnectedAccountsPage } = await import("../connected-accounts-page");
const { githubAccountKeys } = await import("@/features/github/accounts");

function render(seed?: GithubAccount): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (seed) client.setQueryData(githubAccountKeys.account(), seed);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ConnectedAccountsPage)));
}

describe("Settings › Connected accounts", () => {
  it("is the person's own sign-ins, in the 896 column, with the GitHub card", () => {
    const html = render({ available: true, reason: null, provider: "cloud", connection: null });
    expect(html).toContain(">Connected accounts</h1>");
    expect(html).toContain("Your own sign-ins. Only you can use them.");
    expect(html).toContain("max-w-[896px]");
    expect(html).toContain('aria-label="GitHub"');
    expect(html).toMatch(/<button[^>]*>Connect GitHub<\/button>/);
  });

  it("shows the card's shape while the account loads", () => {
    const html = render();
    expect(html).toContain(">Connected accounts</h1>");
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('aria-label="GitHub"');
  });
});

describe("Settings' navigation", () => {
  it("lists Connected accounts right after Account, while git parity is in development", async () => {
    vi.resetModules();
    preview = true;
    const { SETTINGS_NAV } = await import("../settings-layout");
    const pages = SETTINGS_NAV[0]!.items.map((item) => item.page);
    expect(pages.slice(0, 2)).toEqual(["account", "connected-accounts"]);
    expect(SETTINGS_NAV[0]!.items[1]!.label).toBe("Connected accounts");
  });

  it("leaves it out until then", async () => {
    vi.resetModules();
    preview = false;
    const { SETTINGS_NAV } = await import("../settings-layout");
    expect(SETTINGS_NAV.flatMap((group) => group.items.map((item) => item.page))).not.toContain("connected-accounts");
  });
});
