// Types for cases.js: the shared cases, for tests.

/** One case of cases/redaction.json. */
export interface RedactionCase {
  name: string;
  input: unknown;
  output: unknown;
}

/** cases/credentials.json. */
export interface CredentialCases {
  text: Array<{ text: unknown; holds: boolean; masked: unknown }>;
  bytes: Array<{ name: string; bytes: unknown; holds: boolean }>;
  values: Array<{ name: string; value: unknown; finding: 'token' | 'too_deep' | null; masked: unknown }>;
}

/** A case file as written, its generators unexpanded. */
/** Keys read one after another with one folding budget, as an input's keys are. */
export interface BudgetCase {
  name: string;
  budget: number;
  keys: Array<[unknown, unknown]>;
  hidden: boolean[];
}

export function readCases(name: 'redaction'): { about: string; cases: RedactionCase[]; budgets: BudgetCase[] };
export function readCases(name: 'credentials'): CredentialCases & { about: string };
/** `value` with every generator (`$repeat`, `$base64`, `$nest`, …) expanded. */
export function expandCase(value: unknown): unknown;
/** A bytes case's bytes: `{ "$bytes": [[hex, n], …] }`, or text as UTF-8. */
export function caseBytes(value: unknown): Buffer;
