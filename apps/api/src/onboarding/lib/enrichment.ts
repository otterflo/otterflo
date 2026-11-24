// An optional enrichment provider for the onboarding lookup (contracts/onboarding.md, "Enrichment"):
// a company's size, place and industry from its domain. None is configured by default, and a
// self-hosted install has none. Framework-free.

/** What an enrichment provider knows about a domain. Each value may be missing. */
export interface EnrichmentResult {
  size?: string | null;
  location?: string | null;
  industry?: string | null;
}

export interface EnrichmentProvider {
  /** Shown as the finding's source: `{ kind: "enrichment", provider: name }`. */
  readonly name: string;
  /** Null when it knows nothing. Called once per lookup that reads a site, never for a cached one. */
  enrich(domain: string): Promise<EnrichmentResult | null>;
}

/** The Nest token for the provider; its value is null when none is configured. */
export const ENRICHMENT_PROVIDER = Symbol('ENRICHMENT_PROVIDER');

/** The Nest token for the fetcher's policy (safe-fetch.ts): the tests point it at a local server. */
export const LOOKUP_FETCH_POLICY = Symbol('LOOKUP_FETCH_POLICY');
