// Types of the onboarding (contracts/onboarding.md). Framework-free with relative imports only, so
// entity files can use them.

/** Where a finding was read. */
export type FindingSource =
  | { kind: 'page'; url: string; signal: string }
  | { kind: 'logo'; url: string; signal: string }
  | { kind: 'domain'; signal: string }
  | { kind: 'enrichment'; provider: string };

export const TOOL_CATEGORIES = [
  'support',
  'crm',
  'payments',
  'analytics',
  'docs',
  'engineering',
  'commerce',
  'marketing',
  'scheduling',
  'forms',
  'website',
] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export interface DetectedTool {
  id: string;
  name: string;
  category: ToolCategory;
  source: FindingSource;
}

export const BUSINESS_TYPES = ['software', 'agency', 'ecommerce', 'healthcare', 'services', 'nonprofit', 'education', 'other'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  software: 'Software',
  agency: 'Agency',
  ecommerce: 'Online store',
  healthcare: 'Healthcare',
  services: 'Professional services',
  nonprofit: 'Nonprofit',
  education: 'Education',
  other: 'Other',
};

export type LogoKind = 'apple-touch-icon' | 'manifest' | 'header-image' | 'json-ld' | 'og:image' | 'favicon';

export interface LogoCandidate {
  url: string;
  kind: LogoKind;
  source: FindingSource;
  /** From `sizes` or the manifest, when given. */
  size?: number | null;
}

export interface LogoFinding {
  url: string;
  kind: LogoKind;
  mediaType: string;
  width: number | null;
  height: number | null;
  source: FindingSource;
}

export interface ColorFinding {
  hex: string;
  role: 'accent' | 'other';
  source: FindingSource;
}

export interface EnrichmentFinding {
  size: string | null;
  location: string | null;
  industry: string | null;
  source: FindingSource;
}

/** The pages of a company's own site worth pointing an agent at, in the order they are given. */
export const COMPANY_LINK_KINDS = ['help', 'docs', 'changelog', 'blog', 'pricing', 'careers'] as const;
export type CompanyLinkKind = (typeof COMPANY_LINK_KINDS)[number];

/** A page of the company's own site, as its homepage links it. Never opened by the lookup. */
export interface CompanyLink {
  kind: CompanyLinkKind;
  url: string;
}

/** What a lookup found, as stored. `pages` text and the logo's bytes are kept beside it, never returned. */
export interface Findings {
  name: { value: string; short: string; source: FindingSource } | null;
  logo: LogoFinding | null;
  logoCandidates: LogoCandidate[];
  colors: ColorFinding[];
  description: { value: string; source: FindingSource } | null;
  businessType: { value: BusinessType; label: string; signals: string[]; source: FindingSource };
  tools: DetectedTool[];
  enrichment: EnrichmentFinding | null;
  pages: Array<{ url: string; title: string | null }>;
  /** Missing from a lookup kept from before links were read. */
  links?: CompanyLink[];
}

/** A page's text, kept for the company knowledge run. */
export interface PageText {
  url: string;
  title: string | null;
  text: string;
}

export const CHECK_IDS = ['homepage', 'name', 'logo', 'colors', 'businessType', 'description', 'tools', 'enrichment'] as const;
export type CheckId = (typeof CHECK_IDS)[number];
export type CheckStatus = 'pending' | 'found' | 'none' | 'skipped';
export type Checks = Record<CheckId, CheckStatus>;

export const LOOKUP_STATUSES = ['needs_website', 'running', 'done', 'failed'] as const;
export type LookupStatus = (typeof LOOKUP_STATUSES)[number];

export type LookupErrorCode =
  | 'private_address'
  | 'unreachable'
  | 'timeout'
  | 'too_many_redirects'
  | 'not_html'
  | 'http_error'
  | 'refused';

export interface LookupError {
  code: LookupErrorCode;
  message: string;
}

export const STEPS = ['company', 'teams', 'people', 'tools'] as const;
export type Step = (typeof STEPS)[number];
export type StepStatus = 'pending' | 'confirmed' | 'done' | 'skipped';
export type Steps = Record<Step, StepStatus>;
export type CurrentStep = Step | 'first_result' | 'finished';

/** The company as confirmed (W55, W63), kept on the onboarding record. */
export interface ConfirmedCompany {
  name: string;
  shortName: string;
  domain: string | null;
  website: string | null;
  description: string | null;
  businessType: BusinessType;
  colors: string[];
  tools: DetectedTool[];
  enrichment: EnrichmentFinding | null;
  blank: boolean;
  lookupId: string | null;
  /** Workspace paths of the files written on confirm. */
  files: string[];
  logoPath: string | null;
  /** The start of the logo's node id, once it was changed: its address says it, so no browser shows the old one. */
  logoVersion?: string;
  /** The lookup's `links`. Missing from a record made before links were read. */
  links?: CompanyLink[];
  /** A change being made now, or one that broke off. Never returned. */
  pending?: PendingChange;
}

/** A change of the company from its start until it lands (PendingChangesService). */
export interface PendingChange {
  id: string;
  /** Other changes wait until then. After it, whoever made this one is gone. */
  until: string;
  /** The files it writes, noted before the first is written: what to put back when it doesn't land. */
  files: PendingFile[];
}

export interface PendingFile {
  path: string;
  /** Null for a new file. */
  nodeId: string | null;
  /** The version it replaces, or 0 for a new file: what the change writes is the next one. */
  version: number;
  /** What it writes, so that nobody else's words are taken for it. */
  sha256: string;
}

/** What the person chose along the way. */
export interface OnboardingChoices {
  teams: string[];
  sourceId: string | null;
  uploads: { id: string; path: string } | null;
}
