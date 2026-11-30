/**
 * The onboarding's wire types, from contracts/onboarding.md. Times are ISO 8601 strings.
 */
import type { Team, TeamColor } from "@/lib/api/types";

// Capabilities ----------------------------------------------------------------------------

/** `GET /v1/onboarding/capabilities` (public). */
export interface OnboardingCapabilities {
  google: boolean;
  emailCodes: boolean;
  enrichment: boolean;
  /** The deployment includes models: a new workspace has one from the start. */
  includedModels: boolean;
  /** Who may sign up (contracts/product-api.md, "Sign-ups"). Older servers leave it out: anyone. */
  signup?: { mode: "open" | "invite"; waitlistUrl: string | null };
  /** Cloudflare Turnstile on sign-up (contracts/product-api.md, "Turnstile"): its site key, or null (older servers leave it out) when off. */
  turnstile?: { siteKey: string } | null;
}

// The lookup (W54, W55, W63) ---------------------------------------------------------------

/** The eight checks, always in this order (W54's rows). */
export type CheckId = "homepage" | "name" | "logo" | "colors" | "businessType" | "description" | "tools" | "enrichment";

/** `pending`, `found`, `none` (looked, found nothing) or `skipped` (not looked for). */
export type CheckStatus = "pending" | "found" | "none" | "skipped";

export interface LookupCheck {
  id: CheckId;
  status: CheckStatus;
}

export type FindingSource =
  | { kind: "page"; url: string; signal: string }
  | { kind: "logo"; url: string; signal: string }
  | { kind: "domain"; url?: string; signal?: string }
  | { kind: "enrichment"; provider: string };

export interface DetectedTool {
  id: string;
  name: string;
  category: string;
  source: FindingSource;
}

export interface LogoCandidate {
  url: string;
  kind: string;
  source: FindingSource;
}

export interface LookupFindings {
  name: { value: string; short: string; source: FindingSource } | null;
  logo: (LogoCandidate & { mediaType: string; width: number | null; height: number | null; preview: string }) | null;
  logoCandidates: LogoCandidate[];
  colors: Array<{ hex: string; role: "accent" | "other"; source: FindingSource }>;
  description: { value: string; source: FindingSource } | null;
  businessType: { value: BusinessType; label: string; signals: string[]; source: FindingSource } | null;
  tools: DetectedTool[];
  enrichment: { size: string | null; location: string | null; industry: string | null; source: FindingSource } | null;
  pages: Array<{ url: string; title: string | null }>;
}

export type LookupStatus = "needs_website" | "running" | "done" | "failed";

export interface Lookup {
  id: string;
  status: LookupStatus;
  domain: string | null;
  website: string | null;
  personal: boolean;
  cached: boolean;
  pagesRead: number;
  checks: LookupCheck[];
  /** True while the caller may not see the findings (signed out, or not verified yet). */
  held: boolean;
  findings: LookupFindings | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export type BusinessType = "software" | "agency" | "ecommerce" | "healthcare" | "services" | "nonprofit" | "education" | "other";

// The findings as W55's cards ---------------------------------------------------------------

/** W55's cards. Tools aren't a card: they show read only on the Tools step. */
export type FindingKind = "name" | "logo" | "colors" | "business_type" | "description" | "enrichment";

export type LogoChoice = { from: "lookup" } | { url: string } | { data: string; mediaType: string };

export type FindingValue =
  | { kind: "name"; name: string; shortName: string }
  /** `previewUrl` is what the card shows: the lookup's preview, or the dropped file. */
  | { kind: "logo"; choice: LogoChoice; previewUrl: string }
  | { kind: "colors"; colors: string[]; accent: string }
  | { kind: "business_type"; value: BusinessType; label: string }
  | { kind: "description"; value: string }
  | { kind: "enrichment"; text: string };

export interface Finding {
  kind: FindingKind;
  value: FindingValue;
  source: FindingSource;
}

// Onboarding state ----------------------------------------------------------------------------

export type StepName = "company" | "teams" | "people" | "tools";
export type StepStatus = "pending" | "done" | "skipped" | "confirmed";
export type StatePosition = StepName | "first_result" | "finished";
export type RunStatus = "not_started" | "needs_model" | "queued" | "running" | "waiting_approval" | "finished" | "failed" | "stopped" | "skipped";

export interface OnboardingState {
  workspaceId: string;
  step: StatePosition;
  steps: Record<StepName, StepStatus>;
  company: {
    name: string;
    shortName: string;
    domain: string | null;
    website: string | null;
    description: string | null;
    businessType: BusinessType;
    colors: string[];
    logo: { url: string; path: string | null } | null;
    tools: DetectedTool[];
    enrichment: LookupFindings["enrichment"];
    blank: boolean;
    lookupId: string | null;
    folder: string;
    files: string[];
  };
  knowledge: { status: RunStatus; runId: string | null; chatId: string | null };
  teams: { created: string[] };
  people: { domain: string | null; domainJoin: boolean };
  tools: { detected: string[]; sourceId: string | null; uploads: { id: string; path: string } | null };
  firstResult: { status: RunStatus; runId: string | null; chatId: string | null; reason: string | null };
  model: { usable: boolean };
  timer: { signedUpAt: string; firstAnswerAt: string | null; seconds: number | null };
  createdAt: string;
  finishedAt: string | null;
}

/** No logo: the avatar is for members (contracts/onboarding.md, "Domain join"). */
export interface JoinableWorkspace {
  id: string;
  name: string;
  slug: string;
  members: number;
}

/** `GET /v1/onboarding`: what to resume. */
export interface OnboardingResume {
  /** `needsName`: the account has no name yet (an email code without one). */
  person: { name: string; email: string; emailVerified: boolean; needsName: boolean };
  lookup: Lookup | null;
  onboarding: OnboardingState | null;
  joinable: { domain: string | null; workspaces: JoinableWorkspace[] };
}

// Requests ----------------------------------------------------------------------------------

/** `POST /v1/onboarding/company`. Without `lookupId`: Start blank and the plain form (W63). */
export interface CompanyInput {
  lookupId?: string;
  name: string;
  shortName?: string;
  description?: string | null;
  businessType?: BusinessType;
  colors?: string[];
  logo?: LogoChoice | null;
  tools?: string[];
  enrichment?: boolean;
  /** The workspace's address, `/w/{slug}` (W91c). Without it the API makes one from the name. */
  slug?: string;
}

export interface SuggestedTeam {
  key: string;
  name: string;
  color: TeamColor;
  icon: string;
  /** `incidents/` is a folder, `architecture.md` a file. */
  starters: string[];
  on: boolean;
  note: string | null;
}

export interface TeamsInput {
  teams: Array<{ name: string; color?: TeamColor; icon?: string; starters?: string[] }>;
}

export interface Colleague {
  userId: string;
  name: string;
  email: string;
  image: string | null;
}

export interface DomainJoin {
  domain: string | null;
  enabled: boolean;
  available: boolean;
  reason: string | null;
  enabledBy: { userId: string; name: string } | null;
  enabledAt: string | null;
  joins: Array<{ userId: string; name: string; email: string; joinedAt: string }>;
}

export interface PeopleSuggestions {
  domain: string | null;
  suggested: Colleague[];
  domainJoin: DomainJoin;
}

export interface DatabaseInput {
  name: string;
  teamId?: string;
  connection: { host: string; port?: number; database: string; user: string; password?: string | null; sslMode?: "disable" | "prefer" | "require" };
  schemas?: string[];
}

export interface PersonalColumn {
  schema: string;
  table: string;
  column: string;
  type: string;
  mask: "email" | "phone" | "card" | "name" | "full";
  reason: string;
  /** Older APIs leave these out: every column they listed looked personal, masked. */
  kind?: "personal" | "secret";
  /** What Everyone gets unless the person changes it (the recommended rules). */
  level?: "masked" | "hidden";
}

export interface DatabaseResult {
  source: import("@/features/sources/api").Source;
  check: import("@/features/sources/api").SourceCheck;
  personal: PersonalColumn[];
  columns: number;
}

export interface DatabaseRulesInput {
  columns?: Array<{ schema: string; table: string; column: string; level: "visible" | "masked" | "hidden"; mask?: PersonalColumn["mask"] }>;
}

export interface TeamsResult {
  teams: Team[];
  onboarding: OnboardingState;
}
