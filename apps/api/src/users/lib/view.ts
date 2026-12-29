// "More detail" (contracts/product-api.md, "More detail"): whether the web app shows a person more.
// Framework-free with relative imports only, so entity files can use it.

/** `detailed` while they have "More detail" on. */
export const VIEWS = ['simple', 'detailed'] as const;
export type View = (typeof VIEWS)[number];

/** Someone who never chose. */
export const DEFAULT_VIEW: View = 'simple';
