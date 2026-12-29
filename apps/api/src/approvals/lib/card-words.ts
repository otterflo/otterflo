// An approval card as an agent reads it, when a message is about it (contracts/agent-runs.md, "What
// a message is about"): which card it is and how it stands, then what is in it, so "make it shorter"
// or "leave Sam out" can be done. Its title and answer are names between quotes. What it holds is
// JSON on one line, as its tool takes it, without secrets, and with a file as its size. Every line
// starts with `Attached`, which Auto's picker and the agents skip. Framework-free.
import { base64Size, redactInput, sizeWords } from '@otterflo/policy';
import type { MessageAboutPart } from '../../chats/lib/message-about.js';
import { idInLine, jsonInLine, nameInQuotes } from '../../common/lib/quoted-text.js';
import type { Approval } from '../entities/approval.entity.js';
import { isDecisionCard } from './decision-cards.js';
import { isPlanCard } from './plan-cards.js';
import { replacedByOf } from './write-cards.js';

/** What is read of a card. */
export type CardFacts = Pick<Approval, 'id' | 'tool' | 'title' | 'input' | 'status' | 'message' | 'plugin' | 'card' | 'expiresAt'>;

/** The most an agent reads of what is in one card, in characters. */
export const MAX_CARD_TEXT = 32 * 1024;
/** A longer text of base64 letters, with none of the spaces words have, is a file. */
const FILE_TEXT = 1_000;
const FILE_LETTERS = /^[A-Za-z0-9+/]{60}[^ \t]*$/;
const LINE = 'Attached with that card';

/** The card in an agent's line: `the card "Send the email" (id …, waiting for an answer)`. */
export function cardThing(card: CardFacts, now = Date.now()): string {
  return `the card ${nameInQuotes(card.title)} (id ${card.id}, ${standing(card, now)})`;
}

function standing(card: CardFacts, now: number): string {
  const answer = card.message?.trim() ? nameInQuotes(card.message, 500) : null;
  const saying = answer ? `, saying ${answer}` : '';
  if (card.status === 'pending') return card.expiresAt && card.expiresAt.getTime() <= now ? 'not answered in time' : 'waiting for an answer';
  if (card.status === 'expired') return 'not answered in time';
  const newer = replacedByOf(card.plugin);
  if (card.status === 'canceled') return newer ? `replaced by a newer card, id ${idInLine(newer)}` : 'closed before it was answered';
  if (isDecisionCard(card)) return answer ? `answered ${answer}` : 'answered';
  if (card.status === 'allowed') return isPlanCard(card) ? 'approved' : `allowed${saying}`;
  if (isPlanCard(card)) return card.card.answer === 'canceled' ? 'canceled' : `sent back${saying}`;
  return `turned down${saying}`;
}

/** What is in the card, a line for each thing. `parts`: what the message points at, whose call comes first when they don't all fit. */
export function cardLines(card: CardFacts, parts: readonly MessageAboutPart[] = []): string[] {
  if (card.plugin) return callLines(card.plugin, card.tool, parts);
  if (isPlanCard(card)) return [`${LINE}: its plan: ${shown(card.card.plan, MAX_CARD_TEXT)}`];
  const holds = Object.keys(card.input ?? {}).length > 0;
  const lines = [`${LINE}: a call of ${idInLine(card.tool)}${holds ? `, its input: ${shown(card.input, MAX_CARD_TEXT)}` : ''}`];
  const pull = card.card?.kind === 'ask_to_merge' ? card.card.pullRequest : null;
  if (pull) lines.push(`${LINE}: its pull request, as last read: ${shown(pull, 4_096)}`);
  return lines;
}

/** How a write that still waits is changed (contracts/plugins.md, "Changing a card that waits"): no line for any other card. */
export function howToChange(card: CardFacts, now = Date.now()): string[] {
  const waits = card.plugin && card.status === 'pending' && !(card.expiresAt && card.expiresAt.getTime() <= now);
  return waits ? [`${LINE}: to change what it would send, call ${idInLine(card.tool)} again, as it should be, with replaces set to its id. The new card takes its place.`] : [];
}

/** A write to an app account or a custom plugin: what is called, then each call's input, in the card's order. */
function callLines(plugin: Record<string, unknown>, tool: string, parts: readonly MessageAboutPart[]): string[] {
  const edited = listOf(plugin.edited);
  const inputs = edited ?? listOf(plugin.inputs) ?? [];
  const { account, api } = plugin as { account?: { id?: unknown; name?: unknown }; api?: { sku?: unknown; title?: unknown } };
  const what = [
    `${LINE}: a call of ${idInLine(tool)}`,
    typeof api?.sku === 'string' ? `api ${idInLine(api.sku)}${typeof api.title === 'string' ? ` (${nameInQuotes(api.title)})` : ''}` : null,
    typeof account?.id === 'string' ? `plugin ${idInLine(account.id)}${typeof account.name === 'string' ? ` (${nameInQuotes(account.name)})` : ''}` : null,
    inputs.length > 1 ? `${inputs.length} inputs` : null,
  ];
  const pointed = new Set(parts.flatMap((part) => (part.in?.id && /^\d{1,3}$/.test(part.in.id) ? [Number(part.in.id)] : [])));
  const order = inputs.map((_input, at) => at).sort((a, b) => Number(pointed.has(b)) - Number(pointed.has(a)) || a - b);
  const lines = new Map<number, string>();
  let left = MAX_CARD_TEXT;
  let first = Math.max(1, order.filter((at) => pointed.has(at)).length);
  for (const at of order) {
    // The ones pointed at (else the first) are cut to fit; another one goes whole or not at all.
    const cutTo = first > 0 ? Math.floor(left / first) : left;
    const input = jsonInLine(redactInput(withoutFiles(inputs[at])), cutTo);
    if (input && (!input.cut || first > 0)) {
      lines.set(at, `${LINE}: its input${inputs.length > 1 ? ` ${at + 1} of ${inputs.length}` : ''} (id ${at})${edited ? ', as the person edited it' : ''}${input.cut ? ', its longest texts cut' : ''}: ${input.json}`);
      left -= input.json.length;
    }
    first -= 1;
  }
  const out = inputs.length - lines.size;
  return [
    what.filter((part) => part !== null).join(', '),
    ...inputs.flatMap((_input, at) => lines.get(at) ?? []),
    ...(out ? [`${LINE}: ${out} more ${out === 1 ? 'input, too long' : 'inputs, too long'} to show here`] : []),
  ];
}

const listOf = (value: unknown): unknown[] | null => (Array.isArray(value) && value.length ? value : null);

function shown(value: unknown, max: number): string {
  const line = jsonInLine(redactInput(withoutFiles(value)), max);
  if (!line) return '(too long to show here)';
  return line.cut ? `${line.json} (its longest texts cut)` : line.json;
}

/** The value with each file sent as text (a data URL, base64) as its size. */
function withoutFiles(value: unknown): unknown {
  if (typeof value === 'string') {
    if (value.length <= FILE_TEXT) return value;
    const head = /^data:[^,]{0,200},/.exec(value)?.[0].length ?? 0;
    const letters = value.slice(head);
    const size = FILE_LETTERS.test(letters) ? base64Size(letters) : -1;
    return size >= 0 ? `[a file of ${sizeWords(size)}]` : head ? '[a file]' : value;
  }
  if (Array.isArray(value)) return value.map(withoutFiles);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutFiles(item)]));
  return value;
}
