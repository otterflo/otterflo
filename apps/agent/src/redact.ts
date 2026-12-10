// A tool call's `rawInput` is redacted the way an approval card's input is: secrets never go on
// it, and an input over 64 KiB of JSON is cut and carries `inputTruncated: true`. The API's MCP
// cards follow the same rule (apps/api/src/mcp/lib/approval-text.ts).
import { safeText } from './text.js';

const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i;
/** write_file's binary content (contracts/agent-runs.md, "Files as base64"), as the API's cards show it: its size. */
const BASE64_KEY = 'contentBase64';

/** "[a binary file of 3.0 MB]": a file sent as base64, by its size, never its bytes, as the API words it. */
export function base64Summary(value: string): string {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const bytes = Math.max(0, Math.floor((value.length * 3) / 4) - padding);
  return `[a binary file of ${bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`}]`;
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
    out[name] = SECRET_KEY.test(key) ? '[removed]' : key === BASE64_KEY && typeof item === 'string' ? clean(base64Summary(item), depth + 1, budget) : clean(item, depth + 1, budget);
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
  const cleaned = clean(input ?? {}, 0, budget);
  const out = cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? (cleaned as Record<string, unknown>) : { value: cleaned };
  return budget.cut ? { ...out, inputTruncated: true } : out;
}
