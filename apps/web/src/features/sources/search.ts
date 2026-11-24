/** The source page's search (`/connections/:sourceId?tab=masking&table=public.contacts`). */
export type SourceTab = "tables" | "masking" | "access";

export interface SourceSearch {
  tab?: SourceTab;
  /** `schema.table`. */
  table?: string;
}

export function validateSourceSearch(search: Record<string, unknown>): SourceSearch {
  const tab = search.tab === "tables" || search.tab === "masking" || search.tab === "access" ? search.tab : undefined;
  return { tab, table: typeof search.table === "string" && search.table ? search.table : undefined };
}
