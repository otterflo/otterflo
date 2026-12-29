// What a message is about (contracts/product-api.md, "What a message is about"): the thing its
// sender had in view, or the part of it they pointed at, as it is kept with the message, as each
// reader sees it, and the line an agent reads for it (contracts/agent-runs.md, "What a message is
// about"). Which kinds there are, who may name one and who sees it: services/about-kinds.service.ts.
// Framework-free.
import { idInLine, inQuotes, nameInQuotes, pathInLine } from '../../common/lib/quoted-text.js';
import { safeJson } from '../../common/lib/safe-text.js';
import type { MessageAttachment } from '../entities/chat-message.entity.js';

/** What a message can be about. The module that owns a kind registers its rules (AboutKindsService). */
export const MESSAGE_ABOUT_KINDS = ['node', 'task', 'project', 'routine', 'account', 'database', 'table', 'repo', 'pull', 'branch', 'chat', 'approval', 'guide'] as const;
export type MessageAboutKind = (typeof MESSAGE_ABOUT_KINDS)[number];

export const MAX_ABOUT_ID = 300;
export const MAX_ABOUT_PARTS = 10;
export const MAX_ABOUT_LABEL = 200;
export const MAX_ABOUT_TEXT = 2_000;
/** What an earlier message's quote is cut to in a later run's history: enough to know which part "it" is. */
export const HISTORY_ABOUT_TEXT = 500;

/** What the sender pointed at in the thing: a line, a layer, a row. */
export interface MessageAboutPart {
  /** What it is, in the page's own word: `line`, `layer`, `row`, `check`. */
  kind: string;
  /** The words on the chip. */
  label: string;
  /** What the agent's tools take for it. */
  id?: string;
  /** What it is in: its artboard, its heading, its file. */
  in?: { id?: string; label?: string };
  /** Where it is: "line 14 to 20", "February". */
  place?: string;
  /** What stood there when the message was sent, quoted. */
  text?: string;
  /** The file's version they were looking at, and for a change the version before it. */
  version?: number;
  fromVersion?: number;
}

/** What a message says it is about, as its sender names it: the thing's name and place are looked up here. */
export interface MessageAboutInput {
  kind: MessageAboutKind;
  id: string;
  parts?: MessageAboutPart[];
}

/**
 * What telling an agent about the thing counts as using: share roots, looks at data sources (as
 * `run_roots.sources` keeps them), app accounts and chats (contracts/chat-sharing.md, "Hidden parts").
 */
export interface AboutUses {
  roots: string[];
  sources: string[];
  accounts: string[];
  chats: string[];
}

export const usesOf = (uses: Partial<AboutUses> = {}): AboutUses => ({ roots: uses.roots ?? [], sources: uses.sources ?? [], accounts: uses.accounts ?? [], chats: uses.chats ?? [] });

/** What a message is about, as `chat_messages.about` keeps it. A client gets no more of it than `AboutView`. */
export interface StoredAbout {
  kind: MessageAboutKind;
  id: string;
  /** The thing's name when the message was sent, looked up here, never the client's. */
  name: string;
  /** What its sender's own page calls it, when that isn't for others: a branch by their chat's title. */
  ownName?: string;
  parts: MessageAboutPart[];
  /** A file or folder: as an attachment of it is kept, so its readers are an attachment's. */
  file?: MessageAttachment;
  /** What its kind reads to tell who sees it now, so a page of messages looks nothing up one by one. */
  rule?: Record<string, unknown>;
  uses: AboutUses;
  /** The words an agent reads for it. A file's path is looked up when they are read. */
  said?: string;
}

/** A message's `about` as one reader sees it: whole, with its file when it has one, or that there is one and nothing else. */
export type AboutView = { kind: MessageAboutKind; id: string; name: string; nodeId: string | null; parts: MessageAboutPart[] } | { hidden: true };

/** `seen`: the reader could open the thing now. `own`: they sent the message. */
export function aboutFor(about: StoredAbout | null | undefined, seen: boolean, own: boolean): AboutView | null {
  if (!about) return null;
  if (!seen) return { hidden: true };
  return { kind: about.kind, id: about.id, name: (own && about.ownName) || about.name, nodeId: about.file?.nodeId ?? null, parts: about.parts ?? [] };
}

/** What a kind found for an id: the thing as it is now. */
export interface AboutThing {
  /** The id as it is kept: a task's in capitals. */
  id: string;
  name: string;
  ownName?: string;
  file?: MessageAttachment;
  rule?: Record<string, unknown>;
  uses?: Partial<AboutUses>;
  said?: string;
}

/** What a run given this file or folder counts as using: its folder, but for a chat's own files, which every reader of the chat opens. */
export const fileUses = (file: MessageAttachment): Partial<AboutUses> => ({ roots: file.rootId && !file.chatFile ? [file.rootId] : [] });

/** What is kept with the message for a thing its sender named. */
export function storedAbout(kind: MessageAboutKind, thing: AboutThing, parts: readonly MessageAboutPart[]): StoredAbout {
  return safeJson({
    kind,
    id: thing.id,
    name: thing.name,
    ...(thing.ownName ? { ownName: thing.ownName } : {}),
    parts: parts.map(cleanPart),
    ...(thing.file ? { file: thing.file } : {}),
    ...(thing.rule ? { rule: thing.rule } : {}),
    uses: usesOf(thing.uses),
    ...(thing.said ? { said: thing.said } : {}),
  });
}

/** A part without what it doesn't say. */
function cleanPart(part: MessageAboutPart): MessageAboutPart {
  const within = part.in && (part.in.id || part.in.label) ? { ...(part.in.id ? { id: part.in.id } : {}), ...(part.in.label ? { label: part.in.label } : {}) } : null;
  return {
    kind: part.kind,
    label: part.label,
    ...(part.id ? { id: part.id } : {}),
    ...(within ? { in: within } : {}),
    ...(part.place ? { place: part.place } : {}),
    ...(part.text?.trim() ? { text: part.text } : {}),
    ...(part.version ? { version: part.version } : {}),
    ...(part.fromVersion ? { fromVersion: part.fromVersion } : {}),
  };
}

/** The GitHub repository's folder (its mount) a message is about: the repo itself, or a pull request or branch of it. */
export function aboutMount(about: StoredAbout | null | undefined): string | null {
  const mountId = about?.rule?.mountId;
  return typeof mountId === 'string' ? mountId : null;
}

// --- what an agent reads -----------------------------------------------------------------------

/**
 * Every line starts with this: Auto's picker and the agents skip lines that start with `Attached`
 * when they judge what a person asks (apps/agent, routing/heuristic.ts).
 */
export const ABOUT_LINE = 'Attached as what this message is about';

/** A thing in the words an agent reads: the thing, then lines of what is in it, each starting with `Attached`. */
export interface AboutTold {
  thing: string;
  more?: string[];
  /** The team folders it is in now, when it has no file: told only where the run reaches them, and counted as used. */
  roots?: string[];
}

/**
 * Told for a thing a run can't open (contracts/agent-runs.md, "What a message is about"): it is gone,
 * its person can't open it now or didn't let the run reach their Private, or the chat has readers who
 * can't. The same words whichever it is, never what the thing is, nor the words quoted from it.
 */
export const ABOUT_NOT_OPEN: AboutTold = { thing: "something this run can't open. It may be gone, in someone's Private, or closed to some of the people who read this chat" };

/** A file or folder in an agent's line: its path, after the words for what it is (a task, a project), if any. */
export const fileWords = (path: string, said = ''): string => (said ? `${said}, ${pathInLine(path)}` : pathInLine(path));

function withinWords(within: NonNullable<MessageAboutPart['in']>): string {
  if (!within.id) return within.label ? ` under ${nameInQuotes(within.label)}` : '';
  return ` in ${within.label ? `${nameInQuotes(within.label)} ` : ''}(id ${idInLine(within.id)})`;
}

function versionWords({ version, fromVersion }: MessageAboutPart): string {
  if (version && fromVersion) return ` (from version ${fromVersion} to ${version})`;
  if (version) return ` (version ${version})`;
  return fromVersion ? ` (from version ${fromVersion})` : '';
}

function partWords(part: MessageAboutPart, quote: number): string {
  const id = part.id ? ` (id ${idInLine(part.id)})` : '';
  const place = part.place ? ` at ${nameInQuotes(part.place)}` : '';
  const says = part.text ? `. It says: ${inQuotes(part.text, quote)}` : '';
  return `the ${part.kind} ${nameInQuotes(part.label)}${id}${part.in ? withinWords(part.in) : ''}${place}${versionWords(part)}${says}`;
}

/** How such a line starts when several messages start one run: with whose words it belongs to. */
export const aboutLineOf = (message: string): string => `Attached as what the message ${nameInQuotes(message, 80)} is about`;

/**
 * What an agent reads for what a message is about: one line for the thing and what was pointed at in
 * it, then the thing's own lines. Every name, label and quote in it is data between quotes it can't
 * close (common/lib/quoted-text.ts). `start`: how the line starts, when not with `ABOUT_LINE`.
 * `quote`: the most characters of a part's words.
 */
export function aboutLines(told: AboutTold, parts: readonly MessageAboutPart[], options: { start?: string; quote?: number } = {}): string {
  const { start = ABOUT_LINE, quote = MAX_ABOUT_TEXT } = options;
  const pointed =
    parts.length > 1
      ? `, pointing at ${parts.length} parts of it: ${parts.map((part, at) => `(${at + 1}) ${partWords(part, quote)}`).join('; ')}`
      : parts[0]
        ? `, pointing at ${partWords(parts[0], quote)}`
        : '';
  return [`${start}: ${told.thing}${pointed}`, ...(told.more ?? [])].join('\n');
}

/** What one message for the people in a chat is cut to where an agent hears of it (contracts/agent-runs.md, "Messages for people only"). */
export const MAX_SAID = 1_000;

/**
 * How the line starts that tells an agent of a message for the people in its chat: who wrote it,
 * their words, and the files attached to it (`fileWords` of each). What it is about follows, when it says.
 */
export function saidLine(message: { authorName: string; content: string }, files: readonly string[]): string {
  const attached = files.length ? `, with ${files.join(', ')} attached` : '';
  return `Attached from this chat: ${nameInQuotes(message.authorName, 100)} wrote to the others in it: ${inQuotes(message.content, MAX_SAID)}${attached}`;
}
