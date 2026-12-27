// How much of a write's calls its card holds (contracts/plugins.md, "Approval cards for writes"). A
// run's card travels as an event and is sent with every list of cards, so above a size it goes
// without its files' bytes: the person sees the rest, and only the agent's call, which has the
// files as long as it is open, can send it. Framework-free.
import { isDeepStrictEqual } from 'node:util';
import { MAX_INPUT_BYTES } from '@otterflo/policy';

type Json = Record<string, unknown>;

/** A card of up to this much JSON holds its calls as they are, files and all. */
const WHOLE_CARD = 2 * MAX_INPUT_BYTES;
/** The most one holds without its files' bytes: its `input` beside it, it still fits an event (MAX_EVENT_DATA_BYTES). */
const LARGEST_CARD = 6 * MAX_INPUT_BYTES;
/** Letters a value has at least before it counts as a file. */
const FILE_LETTERS = 1_000;
const DATA_URL = /^data:[\w.+/-]*(?:;[\w=.-]+)*;base64,/;

/**
 * How many bytes a file sent as base64 has, in one line or in lines of 60 letters or more, as mail
 * wraps them; null for text. The web's card names the same values by their size (card-calls.ts).
 */
function fileBytes(value: string): number | null {
  if (value.length < FILE_LETTERS) return null;
  const lines = value.slice(DATA_URL.exec(value)?.[0].length ?? 0).trimEnd().split(/\r?\n/);
  const last = lines.pop()!.replace(/={1,2}$/, '');
  if (!last || lines.some((line) => line.length < 60) || [...lines, last].some((line) => /[^A-Za-z0-9+/]/.test(line))) return null;
  return Math.floor((lines.reduce((letters, line) => letters + line.length, last.length) * 3) / 4);
}

/** What a card holds in a file's place: how many bytes it has. */
const isLeftOut = (value: unknown): value is { leftOut: number } =>
  !!value && typeof value === 'object' && typeof (value as Json).leftOut === 'number' && Object.keys(value).length === 1;

const leavesOut = (value: unknown): boolean => isLeftOut(value) || (!!value && typeof value === 'object' && Object.values(value).some(leavesOut));

/** A copy with `{ leftOut: <bytes> }` in place of each file. */
function withoutFiles(value: unknown): unknown {
  if (typeof value === 'string') {
    const bytes = fileBytes(value);
    return bytes === null ? value : { leftOut: bytes };
  }
  if (Array.isArray(value)) return value.map(withoutFiles);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutFiles(item)]));
  return value;
}

/**
 * A write card's `plugin` as it is kept: whole, or without its files' bytes and marked `tooBig`,
 * which lasts only as long as the agent's call. Null when even that is more than a card holds.
 */
export function keptCard(plugin: Json): Json | null {
  if (JSON.stringify(plugin).length <= WHOLE_CARD) return plugin;
  const inputs = withoutFiles(plugin.inputs);
  const kept = isDeepStrictEqual(inputs, plugin.inputs) ? plugin : { ...plugin, inputs, tooBig: true };
  return JSON.stringify(kept).length <= LARGEST_CARD ? kept : null;
}

/**
 * An edited call with the files its card left out put back from `call`. They can't be edited on a
 * card that hasn't got them: throws when one isn't where the card has it, as the card has it.
 */
export function withFiles(edited: unknown, call: unknown): unknown {
  if (!leavesOut(edited)) return edited;
  const at = (key: string | number): unknown => (call && typeof call === 'object' ? (call as Json)[key] : undefined);
  // A list's items as they are: a file goes out under the name beside it.
  if (Array.isArray(edited)) return edited.map((item, i) => (leavesOut(item) ? unchanged(item, at(i)) : item));
  if (isLeftOut(edited)) return unchanged(edited, call);
  return Object.fromEntries(Object.entries(edited as Json).map(([key, item]) => [key, withFiles(item, at(key))]));
}

function unchanged(shown: unknown, real: unknown): unknown {
  if (!isDeepStrictEqual(shown, withoutFiles(real))) throw new Error('The files on this card can’t be changed here. Say Not now, and ask for the change.');
  return real;
}

/** An edited call for checking against its API: a file the card left out is there as a tiny one. */
export function withStandIns(edited: unknown): unknown {
  return JSON.parse(JSON.stringify(edited), (_, item: unknown) => (isLeftOut(item) ? 'AAAA' : item)) as unknown;
}
