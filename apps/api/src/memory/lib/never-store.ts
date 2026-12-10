// Never stored (contracts/memory.md, "Never stored"): one check for extraction, `remember`, a
// person's add and loading. No password, key, token or credential is stored or loaded, and, as a
// backstop for what Otterflo learns on its own, no health, money or HR details about people (the
// extraction prompt's list is the rule). Framework-free.
import { holdsAnthropicToken } from '../../machines/lib/anthropic-tokens.js';

export type NeverStoreReason = 'secret' | 'category';

export interface NeverStoreOptions {
  /** The workspace's own stored secrets' values: a fact holding one is refused. */
  secrets?: readonly string[];
  /** The categories backstop: for extraction and `remember`, never for a person's own add. */
  categories?: boolean;
}

/** What `remember` (and a person's add) says for each refusal. */
export const NEVER_STORE_MESSAGES: Record<NeverStoreReason, string> = {
  secret: "That looks like a password or key, so Otterflo won't remember it. Keep secrets in Settings › Secrets.",
  category: "Otterflo doesn't remember health, money or HR details about people.",
};

/** Stored secrets shorter than this aren't looked for: they would match ordinary words. */
const MIN_SECRET_CHARS = 6;

/** Credential shapes: keys, tokens, private keys, JWTs and URLs that carry a password. */
const KEY_SHAPES: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  // Otterflo's own: API keys, device and run tokens.
  /\bof[kdr]_[A-Za-z0-9_-]{8,}/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
];

/** A run of 24 or more letters, digits, `-` and `_`. */
const RANDOM_RUN = /[A-Za-z0-9_-]{24,}/g;
const ENTROPY_BITS = 3.5;

/** Shannon entropy of `text`, in bits per character. */
export function entropyPerChar(text: string): number {
  if (!text) return 0;
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** A run that mixes cases and digits and looks random. */
function randomString(text: string): boolean {
  for (const [run] of text.matchAll(RANDOM_RUN)) {
    if (/[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run) && entropyPerChar(run) > ENTROPY_BITS) return true;
  }
  return false;
}

/** The Luhn check, on digits only: every second digit from the right doubled. */
export function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (const char of [...digits].reverse()) {
    let digit = Number(char);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Card numbers: 13 to 19 digits, spaces or dashes allowed between them, that pass Luhn. */
function cardNumber(text: string): boolean {
  for (const [run] of text.matchAll(/(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g)) {
    const digits = run.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && !/^(\d)\1+$/.test(digits) && luhn(digits)) return true;
  }
  return false;
}

/** IBANs: a country, two check digits and up to 30 more, whose mod-97 check is 1. */
function iban(text: string): boolean {
  for (const [run] of text.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g)) {
    const compact = run.replace(/ /g, '');
    if (compact.length < 15 || compact.length > 34) continue;
    const moved = compact.slice(4) + compact.slice(0, 4);
    let remainder = 0;
    for (const char of moved) {
      const value = /\d/.test(char) ? char : String(char.charCodeAt(0) - 55);
      for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
    }
    if (remainder === 1) return true;
  }
  return false;
}

/** US Social Security numbers, as written: ###-##-####, without the numbers never issued. */
function socialSecurityNumber(text: string): boolean {
  for (const match of text.matchAll(/(?<![\d-])(\d{3})-(\d{2})-(\d{4})(?![\d-])/g)) {
    const [, area, group, serial] = match;
    if (area === '000' || area === '666' || area!.startsWith('9') || group === '00' || serial === '0000') continue;
    return true;
  }
  return false;
}

/** Words that, when a value follows, mean the value unlocks something. */
const STRONG_WORDS = String.raw`pass(?:word|code|phrase)s?|pins?|recovery codes?|one[- ]time (?:pass)?codes?|backup codes?`;
const KEY_WORDS = String.raw`secrets?|tokens?|api[ _-]?keys?|access keys?|private keys?|credentials?|auth(?:orization)? (?:keys?|tokens?)|client secrets?`;
/** Words that say where a credential is, not what it is: "The password is in 1Password." */
const NOT_A_VALUE = new Set(
  'is was are in on at the a an kept stored saved managed required shared set changed reset rotated expired needed optional same different never not only always sent emailed with by for to from under inside available ask asked here there below above elsewhere private secret unknown missing'.split(' '),
);
const CREDENTIAL = new RegExp(String.raw`\b(${STRONG_WORDS}|${KEY_WORDS})\b\s*(?:is|was|are|:|=)\s*["'\x60]?([^\s"'\x60]+)`, 'gi');
const STRONG = new RegExp(String.raw`^(?:${STRONG_WORDS})$`, 'i');

/** A credential word followed by `is`, `:` or `=` and a value that looks like one. */
function credentialWithValue(text: string): boolean {
  for (const match of text.matchAll(CREDENTIAL)) {
    const word = match[1]!;
    const value = match[2]!.replace(/[.,;!?)]+$/, '');
    if (value.length < 3 || NOT_A_VALUE.has(value.toLowerCase())) continue;
    if (STRONG.test(word)) {
      if (/\d/.test(value) || /[^A-Za-z]/.test(value) || value.length >= 6) return true;
      continue;
    }
    // A key or token: something that looks generated, not a word like `--brand-primary`.
    if (value.length >= 8 && (/\d/.test(value) || (/[A-Z]/.test(value) && /[a-z]/.test(value)))) return true;
  }
  return false;
}

/**
 * `text` with every key-shaped run (KEY_SHAPES: API keys, tokens, private keys, JWTs, a URL's
 * password) and each of `known` (the exact keys in use) replaced by `[redacted]`: for a provider's
 * error before an agent sees it (generate_image, contracts/model-routing.md, "Images").
 */
export function redactSecrets(text: string, known: ReadonlyArray<string | null | undefined> = []): string {
  let out = text;
  for (const secret of known) {
    if (secret && secret.length >= MIN_SECRET_CHARS) out = out.split(secret).join('[redacted]');
  }
  for (const shape of KEY_SHAPES) out = out.replace(new RegExp(shape.source, `${shape.flags.replace('g', '')}g`), '[redacted]');
  return out;
}

/** The backstop for what Otterflo learns on its own: health, money and HR details about people. */
const CATEGORIES =
  /\b(?:diagnos\w*|pregnan\w*|salary|salaries|fired|laid off|performance reviews?|performance improvement plan|disciplinary|disabilit(?:y|ies)|disabled|religion|religious|immigration status|visa status|criminal records?|union membership|sexual orientation|mental health|health condition|therap(?:y|ist)|sick leave|medical leave|divorce)\b/i;

/**
 * Why `text` must never be stored, or null. `secret` for passwords, keys, tokens, card and
 * account numbers and the workspace's own secrets; `category` (only with `categories`) for the
 * backstop's words.
 */
export function neverStore(text: string, options: NeverStoreOptions = {}): NeverStoreReason | null {
  const value = text.normalize('NFC');
  for (const secret of options.secrets ?? []) {
    if (secret.length >= MIN_SECRET_CHARS && value.includes(secret)) return 'secret';
  }
  if (holdsAnthropicToken(value)) return 'secret';
  if (KEY_SHAPES.some((shape) => shape.test(value))) return 'secret';
  if (randomString(value) || cardNumber(value) || iban(value) || socialSecurityNumber(value) || credentialWithValue(value)) return 'secret';
  if (options.categories && CATEGORIES.test(value)) return 'category';
  return null;
}
