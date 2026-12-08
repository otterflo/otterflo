import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentSettings, ModelProvider } from "../api";
import { CLOUD_ROW } from "./cloud-fixtures";

let role: "owner" | "admin" | "member" = "owner";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useNavigate: () => () => undefined,
  useRouterState: () => ({}),
}));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ workspace: { id: "ws_1", name: "Acme", slug: "acme", role, logo: null, color: null }, me: { user: { id: "u1", name: "Alex Morgan" } } }),
}));
// The banners are the Otterflo Cloud page's; here only where they go matters.
vi.mock("@/features/cloud/banners", () => ({ CloudBanners: ({ place }: { place: string }) => createElement("div", { "data-banners": place }) }));

const { ModelsPage } = await import("../models-page");
const { settingsKeys } = await import("../api");

const SETTINGS: AgentSettings = {
  defaultAgent: null,
  defaultModel: { provider: "anthropic", id: "claude-opus-5-5" },
  fastModel: { provider: "anthropic", id: "claude-haiku-5-5" },
  defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
  maxRunMode: "ask_before_changes",
};

function render(providers: ModelProvider[]): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(settingsKeys.modelProviders("ws_1"), providers);
  client.setQueryData(settingsKeys.agentSettings("ws_1"), SETTINGS);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ModelsPage)));
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-20T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

describe("Settings › Models on Otterflo Cloud's models (W133)", () => {
  it("shows the read-only row, Default, the allowance, its models and where the list comes from", () => {
    role = "owner";
    const html = render([CLOUD_ROW]);
    expect(html).toContain("The models Acme’s agents run on.");
    expect(html).toContain('data-banners="models"');
    expect(html).toContain("None of Acme’s own yet");
    expect(html).toContain(">Otterflo Cloud<");
    expect(html).toContain(">Default<");
    expect(html).toContain("Included in this server’s plan · used until Acme adds a provider of its own");
    expect(html).toContain(">62%<");
    expect(html).toContain("of November’s allowance");
    expect(html).toContain('aria-valuenow="62"');
    expect(html).toContain("Set by the server");
    for (const name of ["Claude Opus 5.5", "Claude Haiku 5.5", "GPT-5.2"]) expect(html).toContain(name);
    expect(html).toContain(">fast<");
    expect(html).toContain("The list comes from Otterflo Cloud");
    // Read only: no ⋯ menu on the row.
    expect(html).not.toContain("More for Otterflo Cloud");
  });

  it("shows what changes once Acme adds a provider of its own, and the two notes", () => {
    const html = render([CLOUD_ROW]);
    expect(html).toContain("When Acme adds a provider of its own");
    expect(html).toContain("Anthropic key");
    expect(html).toContain("Anthropic · Acme’s key");
    expect(html).toContain("Not used here");
    expect(html).toContain("Cloud model runs count in Acme’s budgets at Otterflo Cloud’s prices. Only people with a verified email can start them.");
    expect(html).toContain("Runs on a person’s own computer or a remote runner need a provider of Acme’s own.");
    expect(html).not.toContain("Keys are encrypted, and no one can see them again after saving.");
  });

  it("names the cloud as the source of the default and fast models", () => {
    const html = render([CLOUD_ROW]);
    expect(html.match(/>Otterflo Cloud<\/span>/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("says the allowance is used up until the month turns, at 100%", () => {
    const html = render([{ ...CLOUD_ROW, cloud: { ...CLOUD_ROW.cloud!, state: "plan_limit", allowance: { used: 50_000_000, limit: 50_000_000 } } }]);
    expect(html).toContain("Allowance used up until Dec 1");
    expect(html).toContain(">100%<");
    expect(html).toContain("of the allowance");
    expect(html).not.toContain("Included in this server’s plan");
  });

  it("leaves the percent out when the allowance can't be read", () => {
    const html = render([{ ...CLOUD_ROW, cloud: { ...CLOUD_ROW.cloud!, allowance: null } }]);
    expect(html).not.toContain("allowance");
    expect(html).toContain("Set by the server");
  });

  it("keeps a workspace's own providers as they were, with no cloud row or explainer", () => {
    const own: ModelProvider = { id: "p1", provider: "anthropic", label: "Anthropic", baseUrl: null, models: ["claude-opus-5-5"], isDefault: true, hasKey: true, createdAt: "2026-11-01T00:00:00Z" };
    const html = render([own]);
    expect(html).not.toContain("When Acme adds a provider of its own");
    expect(html).not.toContain("Set by the server");
    expect(html).toContain("Keys are encrypted, and no one can see them again after saving.");
  });
});
