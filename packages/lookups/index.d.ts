/** A category of lookups. New categories are new entries: no schema change. */
export interface LookupCategory {
  /** 'search_seo', 'social', … */
  readonly id: string;
  /** "Search & SEO" */
  readonly title: string;
  /** A Hugeicons name the web app maps: 'SearchAreaIcon'. */
  readonly icon: string;
  /** One line for Discover's card. */
  readonly summary: string;
  /** After the logos on a category's card: "and the open web", or "". */
  readonly platformsNote: string;
  readonly order: number;
}

/** A site or source a lookup reads. */
export interface LookupPlatform {
  /** 'google', 'instagram', … */
  readonly id: string;
  /** "Google" */
  readonly name: string;
  /** A glyph id the web app maps. */
  readonly logo: string;
}

export type LookupPriceUnit = 'call' | 'results' | 'page' | 'match' | 'keyword';

/** Another price when an input has a value: web_answer's `depth: "deep"`, site_crawl's `mode: "pages"`. */
export interface LookupPriceVariant {
  readonly when: Readonly<Record<string, string | number | boolean>>;
  readonly unit: LookupPriceUnit;
  readonly micros: number;
  readonly fromMicros: number;
  readonly usualMicros?: number;
  readonly per?: number;
  readonly unitsFrom?: string;
}

/** What a call costs, at cost. Money is micro-dollars (1 cent = 10,000). */
export interface LookupPrice {
  /** What one unit is. */
  readonly unit: LookupPriceUnit;
  /** The list price of one unit: the most one unit costs (the hold uses it). */
  readonly micros: number;
  /** The least one unit costs, for "from 0.1¢". Equal to `micros` when there is one price. */
  readonly fromMicros: number;
  /** What one unit costs most of the time, when a dearer backup source sets `micros`: "usually 0.09¢, up to 2.5¢". */
  readonly usualMicros?: number;
  /** `results`: the block size, charged per block rounded up (10: per 10 results). */
  readonly per?: number;
  /** The input that sets how many units a call may use: `limit` (results), `maxPages` (page), or a list whose items count (`keywords`). */
  readonly unitsFrom?: string;
  /** `found: false` is free unless this is true. */
  readonly missesCharged: boolean;
  readonly variants?: readonly LookupPriceVariant[];
}

/** One property of a lookup's input: the subset of JSON Schema the catalog allows. */
export interface JsonSchemaProperty {
  readonly type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  readonly description: string;
  readonly default?: string | number | boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly format?: 'uri';
  readonly enum?: readonly (string | number)[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly items?: Omit<JsonSchemaProperty, 'description'> & { readonly description?: string };
  readonly maxProperties?: number;
}

/** A lookup's input: an object with no other properties; `anyOf` only as "at least one of" groups. */
export interface JsonSchemaObject {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required?: readonly string[];
  readonly anyOf?: readonly { readonly required: readonly string[] }[];
  readonly additionalProperties: false;
}

export interface LookupEntry {
  /** The MCP tool name, snake_case: 'company_lookup'. */
  readonly id: string;
  /** "Look up a company" (the MCP title, the category page's row). */
  readonly title: string;
  /** The row's subtitle: "A company's details, logo and brand colors". */
  readonly summary: string;
  /** A LookupCategory id. */
  readonly category: string;
  /** The MCP description; ends with the untrusted-data sentence. */
  readonly description: string;
  readonly input: JsonSchemaObject;
  /** One line: the answer's own fields, for docs and the fake. */
  readonly answer: string;
  /** The field holding the list of items ('results', 'articles'), or null. */
  readonly answerList: string | null;
  /** LookupPlatform ids, in display order. */
  readonly platforms: readonly string[];
  /** Null only while no lookup service can answer it. */
  readonly price: LookupPrice | null;
  /** Step name while running: "Looking up a company". */
  readonly doing: string;
  /** After: "Looked up a company". */
  readonly done: string;
  /** Plugin providers whose own accounts can answer this instead. */
  readonly answerProviders: readonly string[];
  /** web_search and web_fetch: served by the web tools, listed here for the screens only. */
  readonly webTool?: true;
}

export declare const LOOKUPS_VERSION: number;
export declare const LOOKUP_CATEGORIES: readonly LookupCategory[];
export declare const LOOKUP_PLATFORMS: readonly LookupPlatform[];
export declare const LOOKUPS: readonly LookupEntry[];
export declare function lookupById(id: string): LookupEntry | undefined;
export declare function lookupCategoryById(id: string): LookupCategory | undefined;
export declare function lookupPlatformById(id: string): LookupPlatform | undefined;
/** The lookups of a category, in catalog order. */
export declare function lookupsInCategory(category: string): LookupEntry[];
/** The price that applies to this input (a variant's, else the base). */
export declare function priceFor(entry: LookupEntry, price: LookupPrice, input: Record<string, unknown>): LookupPrice;
/** How many units a call may use at most under an applied price: from `unitsFrom` (its default when left out; a list's items), blocks rounded up. */
export declare function unitsFor(entry: LookupEntry, price: LookupPrice, input: Record<string, unknown>): number;
/** The most this call may cost, in micros: units from `unitsFrom` (its default when left out), blocks rounded up, times `micros`. */
export declare function holdMicros(entry: LookupEntry, price: LookupPrice, input: Record<string, unknown>): number;
/** Lookups a provider's account can answer instead. */
export declare function lookupsAnsweredBy(provider: string): string[];
