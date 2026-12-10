import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { AgentSettings, ModelProvider } from "../api";
import type { DictationEngines } from "../dictation-engines";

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
vi.mock("@/features/cloud/banners", () => ({ CloudBanners: () => null }));

const { ModelsPage } = await import("../models-page");
const { settingsKeys } = await import("../api");

const SETTINGS: AgentSettings = {
  defaultAgent: null,
  defaultModel: { provider: "openai", id: "gpt-6.2-sol" },
  fastModel: null,
  defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
  maxRunMode: "ask_before_changes",
};

const OPENAI_PROVIDER: ModelProvider = { id: "p-openai", provider: "openai", label: "OpenAI", baseUrl: null, models: ["gpt-6.2-sol"], isDefault: true, hasKey: true, createdAt: "2026-12-01T00:00:00Z" };

const ENGINES: DictationEngines = {
  engines: [
    { id: "p-el", provider: "elevenlabs", label: "ElevenLabs", model: { provider: "elevenlabs", id: "scribe_v3" }, dollarsPerMinute: 0.2 / 60 },
    { id: "p-openai", provider: "openai", label: "OpenAI", model: { provider: "openai", id: "gpt-transcribe" }, dollarsPerMinute: 0.0045 },
  ],
  pick: null,
  active: { id: "p-el", label: "ElevenLabs", cloud: false },
  canPick: true,
};

function render(engines: DictationEngines): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(settingsKeys.modelProviders("ws_1"), [OPENAI_PROVIDER]);
  client.setQueryData(settingsKeys.agentSettings("ws_1"), SETTINGS);
  client.setQueryData(settingsKeys.dictationEngines("ws_1"), engines);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ModelsPage)));
}

describe("Settings › Models' Dictation section", () => {
  it("lists the engines in order with their prices, which one is in use, the picker and the add button", () => {
    role = "owner";
    const html = render(ENGINES);
    expect(html).toContain('aria-label="Dictation"');
    expect(html.indexOf(">ElevenLabs<")).toBeLessThan(html.indexOf("GPT Transcribe · The OpenAI key in Providers"));
    expect(html).toContain("$0.0033/min");
    expect(html).toContain("$0.0045/min");
    expect(html).toContain(">In use<");
    expect(html).toContain('id="dictation-engine-label"');
    expect(html).toContain("Automatic (best quality per dollar)");
    expect(html).toContain("Dictation uses ElevenLabs.");
    expect(html).toContain("Otterflo never stores them.");
    expect(html).toContain("Add speech provider");
    // A speech provider has its own menu; the OpenAI key is removed in Providers.
    expect(html).toContain('aria-label="More for ElevenLabs"');
  });

  it("offers no picker with one engine, and says when nothing on the server transcribes", () => {
    role = "owner";
    const html = render({ engines: [], pick: null, active: null, canPick: true });
    expect(html).not.toContain('id="dictation-engine-label"');
    expect(html).toContain("No engine of its own yet.");
    expect(html).toContain("No engine here: dictation uses the browser&#x27;s own speech recognition where it has one.");
    expect(render({ ...ENGINES, active: { id: "cloud", label: "Otterflo Cloud", cloud: true }, engines: [] })).toContain("Dictation uses Otterflo Cloud&#x27;s dictation.");
  });

  it("lets members see the engines but not add, remove or pick", () => {
    role = "member";
    const html = render({ ...ENGINES, canPick: false });
    expect(html).not.toContain("Add speech provider");
    expect(html).not.toContain('aria-label="More for ElevenLabs"');
    expect(html).toMatch(/aria-labelledby="dictation-engine-label"[^>]*disabled|disabled[^>]*aria-labelledby="dictation-engine-label"/);
  });
});
