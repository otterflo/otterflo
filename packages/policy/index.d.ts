// Types for index.js. The rules are README.md's; cases/ pins them for both languages.

// --- Text -------------------------------------------------------------------------------------

/** The same text without NUL, with each lone surrogate replaced by U+FFFD: what Postgres stores. */
export function safeText(value: string): string;
/**
 * At most `max` characters (code points), made safe, never cut through one, with "…" as the last
 * character when something was cut.
 */
export function clipText(value: string, max: number): string;
/** Negative, zero or positive as `a` comes before, with or after `b` in code point order (Rust's `str` order). */
export function compareCodePoints(a: string, b: string): number;

// --- Tool inputs on cards and steps -----------------------------------------------------------

/** The most of a tool's input a card keeps: UTF-8 bytes of compact JSON (64 KiB). */
export const MAX_INPUT_BYTES: number;
/** The most items kept from one list (500). */
export const MAX_INPUT_ITEMS: number;
/** The most keys kept from one object (200). */
export const MAX_INPUT_KEYS: number;
/** Objects and lists at this depth or deeper (the input itself is at 0) become "…" (32). */
export const MAX_INPUT_DEPTH: number;
/** Words that name a secret anywhere in a folded key without separators: `password`, `token`, `apikey`, `bearer`… */
export const SECRET_WORDS: readonly string[];
/** Ordinary words that hold a secret word and name none: `tokenizer`, `secretary`… */
export const ORDINARY_WORDS: readonly string[];
/** Words ending in `pass` that name no secret: `bypass`, `compass`… */
export const PASS_WORDS: readonly string[];
/** A key longer than this (4096 characters), before or after folding, has its value removed unread. */
export const MAX_KEY_CHARS: number;
/** The most characters folding may make for one input (2,000,000); past it, keys are hidden unread. */
export const FOLD_BUDGET: number;
/** Words that make `token` beside them a number of tokens (`max_token`, `token_count`). */
export const COUNT_WORDS: readonly string[];
/** What a secret's value becomes: "[removed]". */
export const REMOVED: string;
/** The note an input too large to show at all becomes. */
export const TOO_LARGE_NOTE: string;

/** Folding left for one input; `secretKind` and `hidesValue` spend it. */
export interface FoldBudget {
  left: number;
}
/** A fresh budget: FOLD_BUDGET characters, or `left`. */
export function foldBudget(left?: number): FoldBudget;
/**
 * How a key names a secret: `secret`; `count` (`token` is its only secret word and it reads as a
 * number of tokens); `token` (`token` is its only secret word); or null. Spends `budget`.
 */
export function secretKind(key: string, budget?: FoldBudget): 'secret' | 'count' | 'token' | null;
/** Whether a key names a secret, `token` alone included. */
export function namesSecret(key: string): boolean;
/** Whether the value under `key` is removed: only a `count` key keeps a number or a boolean. */
export function hidesValue(key: string, value: unknown, budget?: FoldBudget): boolean;
/**
 * A copy of a tool's input that is safe to show and store: secret-named keys' values removed, a
 * file sent as base64 shown as text or summed up, and as much of the rest as fits in
 * MAX_INPUT_BYTES of JSON, with `inputTruncated: true` when anything was cut (or a harness had cut
 * it). Input that isn't an object comes back as `{ value }`; none, as `{}`. Idempotent.
 */
export function redactInput(input: unknown): Record<string, unknown>;
/** "[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]": by name (from `path`), size, type and hash. */
export function binarySummary(path: unknown, bytes: Uint8Array): string;
/** "48 KB", "3.0 MB", "12 MB". */
export function sizeWords(bytes: number): string;
/**
 * A file's type by its first bytes: PNG, JPEG, GIF, WebP, PDF, zip (a Word, Excel or PowerPoint
 * type when `name` ends so), else `application/octet-stream`.
 */
export function sniffMediaType(bytes: Uint8Array, name?: string | null): string;

// --- Files sent as base64 ---------------------------------------------------------------------

/** How many bytes standard base64 (spaces and line breaks allowed, `=` only at the end) stands for, else -1. */
export function base64Size(value: string): number;
/**
 * Every letter of either base64 alphabet in turn, anything else skipped: what any decoder could
 * read. With `restartAtPadding`, each run of `=` ends a piece and the next letter starts a byte.
 */
export function looseBase64Bytes(value: string, restartAtPadding?: boolean): Uint8Array;

// --- Text shaped like an Anthropic credential -------------------------------------------------

/** `sk-ant-`. */
export const TOKEN_PREFIX: string;
/** "[Anthropic credential]". */
export const TOKEN_MASK: string;
/** Objects and lists deeper than this (32; the value itself is at 0) can't be checked. */
export const MAX_TOKEN_DEPTH: number;

/** Whether `text` holds the prefix followed by a letter, digit, `_` or `-`. */
export function holdsAnthropicToken(text: string): boolean;
/** `text` with every token-shaped run masked. The prefix alone stays. */
export function maskAnthropicTokens(text: string): string;
/** Whether bytes hold the prefix's bytes followed by a token byte. */
export function bytesHoldAnthropicToken(bytes: Uint8Array): boolean;
/**
 * `token`: a string, a key or a file sent as base64 holds token-shaped text. `too_deep`: none
 * found, but an object or list lies deeper than MAX_TOKEN_DEPTH. Null: none.
 */
export function anthropicTokenFinding(value: unknown): 'token' | 'too_deep' | null;
/** Whether `anthropicTokenFinding` found anything: a token, or a place it couldn't look. */
export function valueHoldsAnthropicToken(value: unknown): boolean;
/**
 * `value` with token-shaped text masked in every string and key, a file sent as base64 holding
 * one masked whole, and objects or lists deeper than MAX_TOKEN_DEPTH replaced by "…".
 */
export function maskAnthropicTokensIn(value: unknown): unknown;
