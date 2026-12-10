// A tool call's `rawInput` is redacted the way an approval card's input is: secrets never go on
// it, and an input over 64 KiB of JSON is cut and carries `inputTruncated: true`. The API's MCP
// cards follow the same rule (apps/api/src/mcp/lib/approval-text.ts).
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { safeText } from './text.js';

const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i;
/** write_file's file as base64 (contracts/agent-runs.md, "Files as base64"). */
const BASE64_KEY = 'contentBase64';

const MIB = 1024 * 1024;
const sizeWords = (bytes: number) => (bytes >= MIB ? `${(bytes / MIB).toFixed(bytes >= 10 * MIB ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** A binary file's type by its first bytes, as the API sniffs it, for its summary. */
function sniffed(bytes: Uint8Array): string {
  const starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  if (starts(0x50, 0x4b, 0x03, 0x04)) return 'application/zip';
  return 'application/octet-stream';
}

/**
 * "[a binary file: chart.png, 3.0 MB, image/png, sha256 1a2b3c4d5e6f]": a file sent as base64 that
 * isn't text, by its name, size, type and a short hash, never its bytes, as the API's cards word it.
 */
export function binarySummary(path: string | null, bytes: Uint8Array): string {
  const name = path?.split('/').filter(Boolean).pop() ?? null;
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  return `[a binary file: ${name ? `${name}, ` : ''}${sizeWords(bytes.length)}, ${sniffed(bytes)}, sha256 ${hash}]`;
}

/**
 * A call's input with its file shown as the API's cards show it: text (UTF-8, no NUL), which is
 * what write_file writes it as, as `content`, cut as text is; other bytes summed up.
 */
function withFileShown(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const { [BASE64_KEY]: base64, ...rest } = input as Record<string, unknown>;
  if (typeof base64 !== 'string') return input;
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.indexOf(0) === -1 && isUtf8(bytes)) return { ...rest, content: bytes.toString('utf8') };
  return { ...rest, [BASE64_KEY]: binarySummary(typeof rest.path === 'string' ? rest.path : null, bytes) };
}

/** A file as base64 deeper in an input: "[a binary file of 3.0 MB]", by its size. */
function base64Summary(value: string): string {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return `[a binary file of ${sizeWords(Math.max(0, Math.floor((value.length * 3) / 4) - padding))}]`;
}
/** The most of a tool's input an approval card keeps, as JSON. */
export const MAX_CARD_INPUT_BYTES = 64 * 1024;
const MAX_DEPTH = 12;

interface Budget {
  left: number;
  cut: boolean;
}

/** The longest start of `value` that is at most `maxBytes` of UTF-8, cut between characters. */
function clipBytes(value: string, maxBytes: number): string {
  let bytes = 0;
  let out = '';
  for (const character of value) {
    bytes += Buffer.byteLength(character);
    if (bytes > maxBytes) break;
    out += character;
  }
  return out;
}

function clean(value: unknown, depth: number, budget: Budget): unknown {
  if (typeof value === 'string') {
    const text = safeText(value);
    const size = Buffer.byteLength(text) + 2;
    if (size <= budget.left) {
      budget.left -= size;
      return text;
    }
    budget.cut = true;
    const room = budget.left - 5;
    budget.left = 0;
    return room > 0 ? `${clipBytes(text, room)}…` : '…';
  }
  if (value === null || typeof value !== 'object') {
    budget.left -= String(JSON.stringify(value) ?? '').length + 1;
    return value;
  }
  if (depth >= MAX_DEPTH) {
    budget.cut = true;
    budget.left -= 5;
    return '…';
  }
  budget.left -= 2;
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) {
      if (budget.left <= 0) {
        budget.cut = true;
        break;
      }
      items.push(clean(item, depth + 1, budget));
    }
    return items;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (budget.left <= 0) {
      budget.cut = true;
      break;
    }
    const name = safeText(key);
    budget.left -= Buffer.byteLength(name) + 4;
    // A top-level file is shown already (withFileShown); one deeper, by its size.
    out[name] = SECRET_KEY.test(key) ? '[removed]' : key === BASE64_KEY && typeof item === 'string' && depth > 0 ? clean(base64Summary(item), depth + 1, budget) : clean(item, depth + 1, budget);
  }
  return out;
}

/**
 * A copy of a tool input that is safe to show and store: secrets removed, at most `maxBytes` of
 * JSON, and `inputTruncated: true` when anything was cut. Input that isn't an object comes back
 * as `{ value }`. An input a harness already cut keeps its own `inputTruncated`.
 */
export function redactInput(input: unknown, maxBytes = MAX_CARD_INPUT_BYTES): Record<string, unknown> {
  const budget: Budget = { left: maxBytes, cut: false };
  const cleaned = clean(withFileShown(input) ?? {}, 0, budget);
  const out = cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? (cleaned as Record<string, unknown>) : { value: cleaned };
  return budget.cut ? { ...out, inputTruncated: true } : out;
}
