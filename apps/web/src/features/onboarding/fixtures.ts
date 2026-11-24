/**
 * FIXTURES, for tests only: the boards' invented company (Fernway Software) in the contract's shapes
 * (contracts/onboarding.md), on fernway.example. The screens never read these.
 */
import type { CheckId, Lookup, LookupFindings, OnboardingState } from "./types";

const page = (path = "/") => ({ kind: "page" as const, url: `https://fernway.example${path}`, signal: "meta description" });

export const fixtureFindings: LookupFindings = {
  name: { value: "Fernway Software", short: "Fernway", source: { kind: "page", url: "https://fernway.example/", signal: "og:site_name" } },
  logo: {
    url: "https://fernway.example/apple-touch-icon.png",
    kind: "apple-touch-icon",
    mediaType: "image/png",
    width: 180,
    height: 180,
    preview: "/v1/onboarding/lookups/lookup-1/logo",
    source: { kind: "page", url: "https://fernway.example/", signal: "link rel=apple-touch-icon" },
  },
  logoCandidates: [],
  colors: [
    { hex: "#1f7a4d", role: "accent", source: page() },
    { hex: "#A7D7B8", role: "other", source: { kind: "logo", url: "https://fernway.example/apple-touch-icon.png", signal: "logo pixels" } },
    { hex: "#0F2E22", role: "other", source: page() },
  ],
  description: { value: "Online booking and reminders for outpatient clinics.", source: page("/about") },
  businessType: { value: "software", label: "Software", signals: ["schema.org SoftwareApplication"], source: page() },
  tools: [
    { id: "intercom", name: "Intercom", category: "support", source: page() },
    { id: "hubspot", name: "HubSpot", category: "crm", source: page() },
    { id: "stripe", name: "Stripe", category: "payments", source: page("/pricing") },
  ],
  enrichment: { size: "51–200", location: "Portland, OR", industry: null, source: { kind: "enrichment", provider: "fake" } },
  pages: [
    { url: "https://fernway.example/", title: "Fernway Software" },
    { url: "https://fernway.example/about", title: "About Fernway" },
  ],
};

const IDS: CheckId[] = ["homepage", "name", "logo", "colors", "businessType", "description", "tools", "enrichment"];

/** A lookup after `found` checks; `held` until the email is verified. */
export function fixtureLookup(found: number, options: { held?: boolean; enrichment?: boolean } = {}): Lookup {
  const done = found >= IDS.length;
  const enrichment = options.enrichment ?? true;
  const held = options.held ?? false;
  return {
    id: "lookup-1",
    status: done ? "done" : "running",
    domain: "fernway.example",
    website: "https://fernway.example/",
    personal: false,
    cached: false,
    pagesRead: 2,
    checks: IDS.map((id, index) => ({ id, status: id === "enrichment" && !enrichment ? "skipped" : index < found ? "found" : "pending" })),
    held,
    findings: held || !done ? null : { ...fixtureFindings, enrichment: enrichment ? fixtureFindings.enrichment : null },
    error: null,
    createdAt: "2026-11-24T09:00:00.000Z",
    finishedAt: done ? "2026-11-24T09:00:03.100Z" : null,
  };
}

export function fixtureState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    workspaceId: "workspace-1",
    step: "company",
    steps: { company: "confirmed", teams: "pending", people: "pending", tools: "pending" },
    company: {
      name: "Fernway Software",
      shortName: "Fernway",
      domain: "fernway.example",
      website: "https://fernway.example/",
      description: "Online booking and reminders for outpatient clinics.",
      businessType: "software",
      colors: ["#1F7A4D", "#A7D7B8", "#0F2E22"],
      logo: { url: "/v1/workspaces/workspace-1/avatar", path: "/General/Company/brand/logo.png" },
      tools: fixtureFindings.tools,
      enrichment: null,
      blank: false,
      lookupId: "lookup-1",
      folder: "/General/Company",
      files: ["/General/Company/company.md", "/General/Company/brand/logo.png", "/General/Company/brand/colours.md"],
    },
    knowledge: { status: "running", runId: "run-1", chatId: "chat-knowledge" },
    teams: { created: [] },
    people: { domain: "fernway.example", domainJoin: false },
    tools: { detected: ["intercom", "hubspot", "stripe"], sourceId: null, uploads: null },
    firstResult: { status: "not_started", runId: null, chatId: null, reason: null },
    model: { usable: true },
    timer: { signedUpAt: "2026-11-24T09:00:00.000Z", firstAnswerAt: null, seconds: null },
    createdAt: "2026-11-24T09:00:20.000Z",
    finishedAt: null,
    ...overrides,
  };
}
