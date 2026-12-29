// Hidden parts of a shared chat (contracts/chat-sharing.md): what each reader sees of a chat's
// messages, of its runs and of their events, worked out every time they read from the share
// roots each part used and what the reader can open now. Framework-free.
import type { ApprovalDto } from '../../approvals/dto/approvals.dto.js';
import type { MessageAttachment } from '../../chats/entities/chat-message.entity.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { nameKey } from '../../common/lib/name-key.js';
import { GITHUB_AGENT } from '../../github/lib/github-types.js';
import { unnamedRepoNotice } from '../../github/lib/repo-skips.js';
import { filesOf, MY_FILES, OLD_MY_FILES, SHARED_WITH_YOU } from '../../my-files/lib/my-files.js';
import { ROUTINE_AGENT_ID } from '../../routines/lib/routine-types.js';
import { STARTED_BY_CHANGES } from '../../routines/lib/trigger-text.js';
import type { RunDto } from '../../runs/dto/runs.dto.js';
import type { RunEventType, StoredRunEvent } from '../../runs/lib/run-events.js';
import {
  distinctUses,
  hiddenUses,
  isSourceTool,
  recordedUses,
  SEES_NO_SOURCES,
  type SourceReader,
  type SourceUse,
  sourceNames,
  stepUses,
  usesOfKeys,
} from './source-uses.js';
import { HELPER_TOOL_ARGS, isHelperResultTool, OTTERFLO_SERVER, teamFolderOf } from './step-places.js';
import { accountNames, hiddenAccounts, isPluginCallTool, type PluginReader, recordedAccounts, USES_NO_PLUGINS } from './plugin-uses.js';

/** A team and its folder (share root). */
export interface TeamRoot {
  id: string;
  name: string;
  key: string;
  rootId: string;
}

/** What a person can open: every share root (owners and admins), or these. */
export interface RootAccess {
  all: boolean;
  roots: ReadonlySet<string>;
}

/** The folder name shown for a share root no team has any more. */
export const GONE_FOLDER = 'a deleted folder';

/** One reader's view of a workspace's folders, as their access is now. */
export interface Reader {
  /** They open every team's folder: an owner or admin, and whoever sees a task's run (`OPENS_EVERY_FOLDER`). */
  opensAll?: boolean;
  /** They read what a run of their own did (`forOwnRun`). */
  ownRun?: boolean;
  canOpen(rootId: string): boolean;
  /** The folder's name, for "Hidden: used Finance". */
  nameOf(rootId: string): string;
  /** The share roots a workspace path's team folder could be (one, unless names collide); none when no team folder has its name. */
  rootsOfPath(path: string): string[];
}

/** Folder names are unique in a workspace by their key, as the storage service compares them (common/lib/name-key.ts). */
export const folderKey = (name: string): string => nameKey(name);

export function readerFor(teams: readonly TeamRoot[], access: RootAccess): Reader {
  const names = new Map(teams.map((team) => [team.rootId, team.name]));
  return {
    opensAll: access.all,
    // Opening every folder never opens a private root (a chat's files, someone's My files):
    // contracts/access-token.md, "Private roots".
    canOpen: (rootId) => (access.all && !isPrivateRootId(rootId)) || access.roots.has(rootId),
    nameOf: (rootId) => names.get(rootId) ?? GONE_FOLDER,
    rootsOfPath: (path) => {
      const folder = teamFolderOf(path);
      return folder ? teams.filter((team) => folderKey(team.name) === folderKey(folder)).map((team) => team.rootId) : [];
    },
  };
}

/** A chat's own files' root (a private root: contracts/access-token.md, "Private roots"), by id and name. */
export interface ChatFilesRoot {
  rootId: string;
  name: string;
}

/**
 * A reader of a chat opens the chat's own files (contracts/chat-sharing.md, "Hidden parts"): an
 * attachment there, a step that read there, and what followed are never hidden for it.
 */
export function withChatFiles(reader: Reader, files: ChatFilesRoot | null): Reader {
  if (!files) return reader;
  const key = folderKey(files.name);
  return {
    opensAll: reader.opensAll,
    canOpen: (rootId) => rootId === files.rootId || reader.canOpen(rootId),
    nameOf: (rootId) => (rootId === files.rootId ? "this chat's files" : reader.nameOf(rootId)),
    rootsOfPath: (path) => {
      const folder = teamFolderOf(path);
      return folder && folderKey(folder) === key ? [files.rootId] : reader.rootsOfPath(path);
    },
  };
}

/** Whose My files each private person root is (contracts/product-api.md, "My files and From chats"). */
export interface PeopleFiles {
  /** The reader's own My files, which only they open. */
  own: string | null;
  /** Every person root of the workspace → its person's name. */
  names: ReadonlyMap<string, string>;
}

/**
 * A reader opens their own My files and nobody else's (contracts/chat-sharing.md, "Hidden parts",
 * "My files"): what a run touched in someone else's is hidden from them, named "<Person>'s files".
 */
export function withMyFiles(reader: Reader, people: PeopleFiles): Reader {
  return {
    opensAll: reader.opensAll,
    canOpen: (rootId) => rootId === people.own || reader.canOpen(rootId),
    nameOf: (rootId) => {
      const person = people.names.get(rootId);
      return person === undefined ? reader.nameOf(rootId) : filesOf(person);
    },
    rootsOfPath: (path) => reader.rootsOfPath(path),
  };
}

/**
 * A reader of what a run of their own did (contracts/chat-sharing.md, "My files"). A run reaches private files only with
 * its person's rights: their own, what others shared with them (contracts/person-shares.md, "Agents") and its chat's. So
 * none of them hides what it did from that person, nor does one that isn't shared with them any more. Team folders, and
 * every other reader, stay as they are.
 */
export function forOwnRun(reader: Reader): Reader {
  return { ...reader, ownRun: true, canOpen: (rootId) => isPrivateRootId(rootId) || reader.canOpen(rootId) };
}

/** A message of a chat, as far as whose it is goes. */
export interface MessageOf {
  role: string;
  authorUserId: string | null;
  runId: string | null;
  sourceChats: readonly string[] | null;
}

/**
 * Whether an agent's message is the reader's own: a run of theirs said it, or they opened the answer to a search as a
 * chat, with the chats it quoted on record (`hiddenChats` still asks for those). One opened before they were recorded
 * doesn't say whose words it quoted, so it isn't.
 */
const isOwn = (message: MessageOf, readerId: string): boolean =>
  message.role === 'assistant' && message.authorUserId === readerId && (message.runId !== null || !!message.sourceChats?.length);

/** `isOwn` in SQL, for a row of `chat_messages`. */
export const isOwnSql = (row: string, readerId: string): string =>
  `(${row}."role" = 'assistant' AND ${row}."author_user_id" = ${readerId} AND (${row}."run_id" IS NOT NULL OR cardinality(${row}."source_chats") > 0))`;

/** A reader of a chat's message: `forOwnRun` when it is their own. */
export const readerOfMessage = (message: MessageOf, reader: Reader, readerId: string): Reader => (isOwn(message, readerId) ? forOwnRun(reader) : reader);

/** The roots of `roots` the reader can't open, each once, in order. */
export function hiddenRoots(roots: Iterable<string>, reader: Reader): string[] {
  const hidden: string[] = [];
  for (const root of roots) if (!reader.canOpen(root) && !hidden.includes(root)) hidden.push(root);
  return hidden;
}

/** The folder names of `roots`, each once. */
export function folderNames(roots: readonly string[], reader: Reader): string[] {
  return [...new Set(roots.map((root) => reader.nameOf(root)))];
}

/** What everyone has for themself at the top of a workspace: Private, by either of its names, and Shared with you. */
const PERSONS_FOLDERS: ReadonlySet<string> = new Set([MY_FILES, OLD_MY_FILES, SHARED_WITH_YOU].map(folderKey));

/**
 * Whether the reader can open the team folder a path is in. A path in no team's folder is hidden, except one in
 * `PERSONS_FOLDERS` from the person whose own run named it: it is theirs. In anyone else's run it is that person's.
 */
export function canOpenPath(path: string, reader: Reader): boolean {
  const roots = reader.rootsOfPath(path);
  if (roots.length) return roots.every((root) => reader.canOpen(root));
  const folder = teamFolderOf(path);
  return !!reader.ownRun && !!folder && PERSONS_FOLDERS.has(folderKey(folder));
}

/** An attachment as a reader sees it: `{ nodeId }`, or hidden with its folder's name. */
export type AttachmentView =
  | { nodeId: string; chatFile?: MessageAttachment['chatFile']; myFile?: MessageAttachment['myFile'] }
  | { hidden: true; name: string | null };

/**
 * An attachment is hidden from a reader who can't open its folder. One attached before chats
 * could be shared has no folder on record: only its author sees it. Its author also sees one that
 * someone had shared with them, as they see what a run of theirs did with it (`forOwnRun`).
 */
export function attachmentFor(attachment: MessageAttachment, reader: Reader, readerIsAuthor: boolean): AttachmentView {
  // A chat file is the chat's own: every reader of the chat opens it (contracts/chat-sharing.md).
  if (attachment.chatFile) return { nodeId: attachment.nodeId, chatFile: attachment.chatFile };
  // A file from its author's own My files: theirs alone; anyone else sees whose files it is in.
  if (attachment.myFile) {
    return readerIsAuthor
      ? { nodeId: attachment.nodeId, myFile: attachment.myFile }
      : { hidden: true, name: attachment.rootId ? reader.nameOf(attachment.rootId) : null };
  }
  if (attachment.rootId) {
    const as = readerIsAuthor ? forOwnRun(reader) : reader;
    return as.canOpen(attachment.rootId) ? { nodeId: attachment.nodeId } : { hidden: true, name: reader.nameOf(attachment.rootId) };
  }
  return readerIsAuthor ? { nodeId: attachment.nodeId } : { hidden: true, name: null };
}

/**
 * The share roots an agent's message depends on: what its run had used before it. A message
 * stored before chats could be shared has none on record, so it counts as using every folder
 * its person (`personRoots`) can open.
 */
export function messageRoots(sourceRoots: readonly string[] | null, personRoots: readonly string[]): readonly string[] {
  return sourceRoots ?? personRoots;
}

/**
 * The data sources an agent's message depends on: what its run had used before it (`<sourceId>:<audienceId>`
 * keys). A message stored before this was recorded has none on record, so it counts as every
 * source its person (`personUses`) can query now, as their audience now.
 */
export function messageUses(keys: readonly string[] | null, personUses: readonly SourceUse[]): SourceUse[] {
  return keys ? usesOfKeys(keys) : [...personUses];
}

/** How a hidden message names a chat it quoted that the reader can't read: never by its title. */
export const ANOTHER_CHAT = 'another chat';

/**
 * The chats a message quoted (an answer opened as a chat: contracts/search.md, "Open as chat") that
 * hide it from a reader who can't read one of them (`readable`: those they can): "another chat",
 * once, or nothing.
 */
export function hiddenChats(sourceChats: readonly string[] | null | undefined, readable: ReadonlySet<string>): string[] {
  return (sourceChats ?? []).some((chatId) => !readable.has(chatId)) ? [ANOTHER_CHAT] : [];
}

/** How a chat a run was given words of stands among the folders it used: no share root's id starts like it. */
const CHAT = 'chat:';
const isChat = (place: string): boolean => place.startsWith(CHAT);

/**
 * What hides a part from a reader: folder names (`sources`), data source names (`dataSources`),
 * and app accounts' handles (`plugins`, only when one hides it: contracts/chat-sharing.md, "Plugins").
 */
export interface HiddenBy {
  sources: string[];
  dataSources: string[];
  plugins?: string[];
}

/** The app accounts a part depends on, and the reader's view of them. */
export interface PluginUse {
  accounts: Iterable<string>;
  reader: PluginReader;
}

/** What hides a part that depends on these roots, source uses and app accounts, or null when the reader sees it. */
export function hiddenBy(roots: Iterable<string>, uses: Iterable<SourceUse>, reader: Reader, sources: SourceReader, plugins?: PluginUse): HiddenBy | null {
  const folders = hiddenRoots(roots, reader);
  const looks = hiddenUses(uses, sources);
  const accounts = plugins ? hiddenAccounts(plugins.accounts, plugins.reader) : [];
  if (!folders.length && !looks.length && !accounts.length) return null;
  return {
    sources: folderNames(folders, reader),
    dataSources: sourceNames(looks, sources),
    ...(accounts.length ? { plugins: accountNames(accounts, plugins!.reader) } : {}),
  };
}

/** What a reader gets in place of words Otterflo wrote in a person's name that are hidden from them. */
export const HIDDEN_WORDS = 'A message about something hidden from you';

/** A message of a chat, as far as who may read it goes. */
export interface ChatWords {
  role: string;
  content: string;
  authorAgent: { id: string } | null;
  sourceRoots: readonly string[] | null;
  sourceUses: readonly string[] | null;
  pluginUses: readonly string[] | null;
  sourceChats?: readonly string[] | null;
}

/**
 * Whether a message is news from a folder that isn't on record with it, from before it was: GitHub's, about a repo's
 * pull request, and a routine's, about changes in its folder. It counts as every folder its person can open
 * (`messageRoots`).
 */
export function unplacedNews(message: ChatWords): boolean {
  if (message.role !== 'user' || message.sourceRoots) return false;
  const agent = message.authorAgent?.id;
  return agent === GITHUB_AGENT.id || (agent === ROUTINE_AGENT_ID && message.content.includes(STARTED_BY_CHANGES));
}

/** `unplacedNews` in SQL, for a row of `chat_messages`. */
export const unplacedNewsSql = (row: string): string => {
  const agentIs = (id: string) => `${row}."author_agent"->>'id' IS NOT DISTINCT FROM '${id}'`;
  return `(${row}."role" = 'user' AND ${row}."source_roots" IS NULL
    AND (${agentIs(GITHUB_AGENT.id)} OR (${agentIs(ROUTINE_AGENT_ID)} AND ${row}."content" LIKE '%${STARTED_BY_CHANGES}%')))`;
};

/**
 * What hides a message no agent wrote from a reader, or null: the folders, data sources and app accounts it is on
 * record as telling of. That is a routine's, about a plugin event or changes in its folder (contracts/routines.md,
 * "Plugin" and "Event"), GitHub's, about a repo's pull request (contracts/github.md, "Watching a pull request"), and
 * what Otterflo writes in a person's name: a card's answer, which names what the card asked (contracts/agent-swarms.md,
 * "Asking the person: decision cards"), an ask to fix something in a repo (contracts/pull-request-review.md, "Asking
 * Otterflo"), and what a comment on a file asks an agent (contracts/design.md, "Asking an agent"). What a person writes
 * in the chat has none on record: it never hides.
 */
export function newsHiddenBy(
  message: ChatWords,
  personRoots: readonly string[],
  reader: Reader,
  sources: SourceReader,
  plugins: PluginReader,
  /** Of the chats it tells of, those the reader can read; none, unless given (fail closed). */
  chats: ReadonlySet<string> = new Set(),
): HiddenBy | null {
  if (message.role !== 'user') return null;
  const roots = unplacedNews(message) ? personRoots : (message.sourceRoots ?? []);
  const by = hiddenBy(roots, messageUses(message.sourceUses, []), reader, sources, { accounts: message.pluginUses ?? [], reader: plugins });
  const told = hiddenChats(message.sourceChats, chats);
  if (!told.length) return by;
  return { sources: [...(by?.sources ?? []), ...told], dataSources: by?.dataSources ?? [], ...(by?.plugins ? { plugins: by.plugins } : {}) };
}

/** The roots an event recorded (`roots`); an event stored before sharing has none: every folder its person can open. */
function recordedRoots(data: Record<string, unknown>, personRoots: readonly string[]): string[] {
  return Array.isArray(data.roots) ? data.roots.filter((root): root is string => typeof root === 'string') : [...personRoots];
}

/**
 * The event's data without `roots`, `sourceUses`, and a source tool step's `answerKey` and
 * `answerUse`, which are the API's own and never go to clients.
 */
export function withoutRoots(data: Record<string, unknown>): Record<string, unknown> {
  // `unplaced` (a step whose place couldn't be told) and `pluginUses` (the app accounts it used) are the API's own too.
  if ('unplaced' in data || 'pluginUses' in data) {
    const { unplaced: _unplaced, pluginUses: _plugins, ...rest } = data;
    return withoutRoots(rest);
  }
  if (!('roots' in data) && !('sourceUses' in data) && !('sourceUsesAll' in data) && !('answerKey' in data) && !('answerUse' in data)) return data;
  const { roots: _roots, sourceUses: _uses, sourceUsesAll: _all, answerKey: _key, answerUse: _answerUse, ...rest } = data;
  return rest;
}

/**
 * A run as a reader of its chat sees it. Once the run used a folder they can't open, or looked at
 * a data source as an audience they may not see as, or used an app account they couldn't use
 * (`sourcesHidden`: either of the last two), its summary and error are
 * hidden (the agent's words may carry what it read); changed files they can't open are left out.
 */
export function runFor(run: RunDto, used: Iterable<string>, reader: Reader, sourcesHidden = false): RunDto {
  const hidden = sourcesHidden || hiddenRoots(used, reader).length > 0;
  return {
    ...run,
    summary: hidden ? null : run.summary,
    error: hidden ? null : run.error,
    changedFiles: run.changedFiles.filter((path) => canOpenPath(path, reader)),
    conflicts: run.conflicts.filter((path) => canOpenPath(path, reader)),
  };
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** What a run's events view knows of data sources (source-uses.ts), as they are now. */
export interface SourceContext {
  reader: SourceReader;
  /** Every source the run's person can query now, as their audience now: for steps stored before uses were recorded. */
  personUses: readonly SourceUse[];
  /** What the run's calls to the source tools actually ran as. */
  calls: readonly SourceUse[];
}

/** No data sources known: a part that used one stays hidden (fail closed). */
export const NO_SOURCES: SourceContext = { reader: SEES_NO_SOURCES, personUses: [], calls: [] };

/**
 * A task run's readers (contracts/plugins.md, "Task runs", "What people see"): everyone who sees
 * one reaches its task's team, so no folder and no data source hides anything there; only what
 * it drew from someone's own account does. With these, `RunEventsView` hides by app accounts only.
 */
export const OPENS_EVERY_FOLDER: Reader = {
  opensAll: true,
  canOpen: () => true,
  nameOf: () => GONE_FOLDER,
  // Any path counts as in a folder the reader opens: a task run's changed files stay listed.
  rootsOfPath: (path) => [path],
};

/** No data source hides anything: the task-run counterpart of `NO_SOURCES`. */
export const SEES_EVERY_SOURCE: SourceContext = { reader: { canSee: () => true, nameOf: () => '' }, personUses: [], calls: [] };

/**
 * A card as a reader it is hidden from gets it, field by field: `true` as it is, `null` emptied,
 * `false` left out. Whom it waits for and its state show; what it asks doesn't, nor what was
 * answered. Every field of a card is here, so a new one goes out only once it says how.
 */
const HIDDEN_CARD: Record<keyof ApprovalDto, true | null | false> = {
  id: true,
  runId: true,
  requestedFor: true,
  createdAt: true,
  status: true,
  decision: true,
  decidedAt: true,
  expiresAt: true,
  run: true,
  agent: true,
  // The agents a start card would start, a merge card's pull request, a lead's title: null on every other card.
  start: null,
  pullRequest: null,
  lead: null,
  message: null,
  tool: false,
  title: false,
  details: false,
  input: false,
  plugin: false,
  plan: false,
  // What a routine would get more of.
  routine: false,
  // What became of a write: never in an event, and its person's alone.
  outcome: false,
};

function hiddenCard(approval: Record<string, unknown>, by: HiddenBy): Record<string, unknown> {
  const card: Record<string, unknown> = {};
  for (const [field, shows] of Object.entries(HIDDEN_CARD)) if (shows !== false && field in approval) card[field] = shows ? approval[field] : null;
  return { ...card, hidden: true, ...by };
}

/**
 * How a reader gets each type of a run's events (contracts/chat-sharing.md, "Hidden parts"): worked out
 * for them, by a case of its own in `RunEventsView.view`, or as it is, because it names nothing a folder,
 * a data source or an app account could hide. Every type is here: a new one doesn't compile until it says
 * which, nor does one worked out without its case. One that isn't here (stored by a version that had it)
 * goes out as its type alone.
 */
export const EVENTS_FOR_READERS = {
  'run.started': 'worked out',
  'message.delta': 'worked out',
  'message.completed': 'worked out',
  'thought.delta': 'worked out',
  'plan.updated': 'worked out',
  'step.started': 'worked out',
  'step.finished': 'worked out',
  'model.routed': { asItIs: 'a model, and how hard it thinks' },
  'approval.requested': 'worked out',
  'approval.resolved': 'worked out',
  'post.created': 'worked out',
  'action.done': 'worked out',
  'view.roots': 'worked out',
  'plugin.used': 'worked out',
  'recall.used': 'worked out',
  'run.finished': 'worked out',
  'run.failed': 'worked out',
  'run.stopped': { asItIs: 'who stopped it and why, and the computer that carries it on, which its Run names too' },
  'run.rerouted': { asItIs: 'the computers it went from and to, which its Run names too, and who pays' },
  'run.waiting': { asItIs: 'the computer it waits for and those that could take it, which its Run names too' },
  'run.notice': 'worked out',
  'helper.started': 'worked out',
  'helper.updated': 'worked out',
  'helper.ended': 'worked out',
  'run.waiting_helpers': 'worked out',
  'run.woken': 'worked out',
  'run.follow_up': 'worked out',
  'run.plan_approved': { asItIs: 'who approved the plan, and the mode it works in; the plan is on its card' },
  'run.parked': 'worked out',
  'message.queued': 'worked out',
  'message.delivered': 'worked out',
  'message.removed': { asItIs: "a message's id" },
  'git.changes': 'worked out',
} as const satisfies Record<RunEventType, 'worked out' | { asItIs: string }>;

type WorkedOut = { [Type in RunEventType]: (typeof EVENTS_FOR_READERS)[Type] extends 'worked out' ? Type : never }[RunEventType];

const isListed = (type: string): type is RunEventType => Object.hasOwn(EVENTS_FOR_READERS, type);
const isWorkedOut = (type: RunEventType): type is WorkedOut => EVENTS_FOR_READERS[type] === 'worked out';

/** A step or approval card's look at data sources, as its event recorded it. */
interface SourcePart {
  tool: { name: string; server: string } | null;
  recorded: SourceUse[] | null;
  all: boolean;
}

/**
 * What an approval card depends on: how much the run had used when it came (how many of the folders,
 * app accounts and source parts on record, in order), and where the agents it is about work.
 */
interface CardUse {
  roots: number;
  accounts: number;
  parts: number;
  helpers: string[];
}

const toolOf = (value: unknown): { name: string; server: string } | null => {
  if (!value || typeof value !== 'object') return null;
  const { name, server } = value as Record<string, unknown>;
  return typeof name === 'string' && typeof server === 'string' ? { name, server } : null;
};

/** What a coding agent's own searches say without what they look for. */
const SEARCHES: ReadonlyMap<string, string> = new Map([
  ['grep', 'Search files'],
  ['glob', 'Find files'],
]);

/**
 * A step's title without the agent's own words, which the runners write in it: what a search looks
 * for ('Search files for "q4"', "Find files matching q4*"), what it calls a new task ('Create task "…"').
 */
function plainTitle(title: string, tool: string): string {
  const search = /^(?:Search|Find) files\b/u.exec(title);
  if (search) return search[0];
  // Some agents word a search themselves ("Search q4 in General"). A folder's listing names only the folder.
  const own = title.startsWith('List ') ? undefined : SEARCHES.get(tool.toLowerCase());
  if (own) return own;
  const name = tool.replace(/[_-]+/gu, ' ');
  const plain = name.charAt(0).toUpperCase() + name.slice(1);
  return title.startsWith(`${plain} "`) ? plain : title;
}

/** Whether a step starts, reads, messages or stops the agents its run starts. */
const isHelperTool = (tool: { name: string; server: string }): boolean => tool.server === OTTERFLO_SERVER && Object.hasOwn(HELPER_TOOL_ARGS, tool.name);

/**
 * A chat run's events as one reader sees them, fed in order (contracts/chat-sharing.md, "Hidden
 * parts"). It remembers the folders and data sources the run used so far:
 * - a step that used a folder the reader can't open arrives as `{ stepId, hidden, source }`, and
 *   one that looked at a data source as an audience the reader may not see as, as
 *   `{ stepId, hidden, dataSource }`; a step whose place couldn't be told (`unplaced`, so it
 *   counts as every folder) as `{ stepId, hidden, unplaced }`, naming no folder it may never
 *   have touched;
 * - once the run used either, the agent's text (`message.*`), its thinking (`thought.delta`)
 *   and plan (`plan.updated`), its approval cards and the run's summary and error arrive hidden,
 *   with the folders' names in `sources` and the data sources' in `dataSources`;
 * - the answer to a card that arrived hidden says how it was answered and by whom, and nothing of
 *   what was said with it;
 * - a step it shows keeps only the `paths` in folders the reader can open, and after a part hidden
 *   from them its title without the agent's words and no words on why it failed or was refused;
 * - a plugin call's step on an app account the reader couldn't use arrives as
 *   `{ stepId, hidden, plugin }`, and once a call picked such an account (`plugin.used`, or a
 *   write card's own), what follows arrives hidden with its handle in `plugins`;
 * - reading what the agents the run started brought back (`run.woken`, a `get_helper_result` step)
 *   counts as using what they used: what follows is hidden as after a step that used it;
 * - once the run was given words of a chat the reader can't read, or told that a message is about
 *   one (`recall.used`), what follows arrives hidden with "another chat" in `sources`;
 * - changed files the reader can't open are left out.
 * `roots`, `sourceUses` and `pluginUses` (recorded by the API) never reach a client, nor do `plugin.used` and `recall.used`.
 */
export class RunEventsView {
  private readonly used: string[] = [];
  private readonly steps = new Map<string, string[]>();
  /** App accounts the run's calls picked so far (`plugin.used`, write cards). */
  private readonly usedAccounts: string[] = [];
  /** A plugin call step's own accounts, by step id. */
  private readonly stepAccounts = new Map<string, string[]>();
  /** Steps whose place couldn't be told: hidden without naming a folder or a data source. */
  private readonly unplaced = new Set<string>();
  /** Steps of the tools for the agents the run starts. */
  private readonly helperSteps = new Set<string>();
  /** The source parts seen so far, by step id (`s:`) or approval id (`a:`). */
  private readonly sourceParts = new Map<string, SourcePart>();
  /** What each approval card depends on, by approval id. */
  private readonly cards = new Map<string, CardUse>();
  /** Where each helper's task is, by its ID, as the newest row of the run's events says. */
  private readonly helperPaths = new Map<string, string>();
  /** `usedSources()` until a part or the context changes. */
  private sourceUsesSoFar: SourceUse[] | null = null;
  /** Which of the chats the run was given words of the reader can read now; none, until told (fail closed). */
  private readable: ReadonlySet<string> | 'all' = new Set();
  /** Paths of files the run changed that have left the reader's sight since (left-files.ts). */
  private left: ReadonlySet<string> = new Set();

  constructor(
    private reader: Reader,
    /** What the run's person can open now, for events stored before chats could be shared. */
    private readonly personRoots: readonly string[],
    private sourceContext: SourceContext = NO_SOURCES,
    /** Which app accounts the reader could use now; none, unless given (fail closed). */
    private plugins: PluginReader = USES_NO_PLUGINS,
    /** The reader is the run's own person. */
    private readonly ownRun = false,
  ) {
    this.setReader(reader);
  }

  /** The reader's access as it is now, the data sources' rules and the run's calls, and the accounts they could use. What the run used is kept. */
  setReader(reader: Reader, sources?: SourceContext, plugins?: PluginReader): void {
    this.reader = this.withChats(this.ownRun ? forOwnRun(reader) : reader);
    if (sources) {
      this.sourceContext = sources;
      this.sourceUsesSoFar = null;
    }
    if (plugins) this.plugins = plugins;
  }

  /**
   * The reader, for whom a chat the run was given words of is one more place it used: what follows is
   * hidden from them while they can't read it, as after a folder they can't open.
   */
  private withChats(reader: Reader): Reader {
    const canRead = (place: string) => this.readable === 'all' || this.readable.has(place.slice(CHAT.length));
    return {
      ...reader,
      canOpen: (place) => (isChat(place) ? canRead(place) : reader.canOpen(place)),
      nameOf: (place) => (isChat(place) ? ANOTHER_CHAT : reader.nameOf(place)),
    };
  }

  /** The run was given words of these chats: they count from here on. */
  useChats(chatIds: readonly string[]): void {
    this.use(chatIds.map((id) => `${CHAT}${id}`));
  }

  /** The chats the run was given words of so far. */
  chatsUsed(): readonly string[] {
    return this.used.filter(isChat).map((place) => place.slice(CHAT.length));
  }

  /** Which of `chatsUsed()` the reader can read now (chats/lib/readable-chats.ts); `all`: a task run's, whose readers it hides none from. */
  setReadableChats(readable: ReadonlySet<string> | 'all'): void {
    this.readable = readable;
  }

  /** What the run says it saved is told without these paths. */
  leaveOut(left: ReadonlySet<string> | undefined): void {
    if (left) this.left = left;
  }

  /** Whether the run used an app account the reader couldn't use. */
  pluginsHidden(): boolean {
    return hiddenAccounts(this.usedAccounts, this.plugins).length > 0;
  }

  /** Everything that hides the run's summary and error, its later messages and its cards from the reader. */
  contentHidden(): boolean {
    return this.sourcesHidden() || this.pluginsHidden() || hiddenRoots(this.used.filter(isChat), this.reader).length > 0;
  }

  /**
   * Whether the reader may have the prompt of one of the run's later turns, which may tell of the
   * agents it started: nothing the run used is hidden from them, and they can open each agent's task.
   */
  readsPrompts(): boolean {
    return !this.sources() && this.helpersFor([...this.helperPaths.keys()]).length === this.helperPaths.size;
  }

  private useAccounts(accounts: readonly string[]): void {
    for (const id of accounts) if (!this.usedAccounts.includes(id)) this.usedAccounts.push(id);
  }

  /** Every share root the run used in the events seen so far. */
  usedRoots(): readonly string[] {
    return this.used.filter((place) => !isChat(place));
  }

  /** The run itself, as the reader sees it after the events seen so far. */
  run(run: RunDto): RunDto {
    return runFor(run, this.used, this.reader, this.contentHidden());
  }

  /** Every data source use of the events seen so far, with the run's calls. */
  usedSources(): SourceUse[] {
    this.sourceUsesSoFar ??= distinctUses([...this.sourceParts.values()].flatMap((part) => this.usesOf(part)));
    return this.sourceUsesSoFar;
  }

  /** Whether the run looked at a data source as an audience the reader may not see as. */
  sourcesHidden(): boolean {
    return hiddenUses(this.usedSources(), this.sourceContext.reader).length > 0;
  }

  private use(roots: readonly string[]): void {
    for (const root of roots) if (!this.used.includes(root)) this.used.push(root);
  }

  private usesOf(part: SourcePart): SourceUse[] {
    return stepUses({ ...part, calls: this.sourceContext.calls, personNow: this.sourceContext.personUses });
  }

  /** Records a step's or card's look at data sources; a step started again keeps what it recorded before. */
  private noteSources(key: string, tool: SourcePart['tool'], data: Record<string, unknown>): SourceUse[] {
    const before = this.sourceParts.get(key);
    const recorded = recordedUses(data.sourceUses);
    // Only source tools look at data sources (and anything that recorded a look).
    if (!before && recorded === null && !(tool && isSourceTool(tool))) return [];
    const part: SourcePart = {
      tool: before?.tool ?? tool,
      recorded: before?.recorded || recorded ? distinctUses([...(before?.recorded ?? []), ...(recorded ?? [])]) : null,
      all: (before?.all ?? false) || data.sourceUsesAll === true,
    };
    this.sourceParts.set(key, part);
    this.sourceUsesSoFar = null;
    return this.usesOf(part);
  }

  /**
   * Whether the reader opens every team folder the run's person can: what an event asks for when it
   * names something without saying where it is. Not when nobody knows what its person could open.
   */
  private opensWhatItsPersonDoes(): boolean {
    return this.reader.opensAll === true || (this.personRoots.length > 0 && !hiddenRoots(this.personRoots, this.reader).length);
  }

  /** Hidden parts so far: the names of the folders, data sources and app accounts the reader may not see, or null when there are none. */
  private sources(): HiddenBy | null {
    return hiddenBy(this.used, this.usedSources(), this.reader, this.sourceContext.reader, { accounts: this.usedAccounts, reader: this.plugins });
  }

  /** What hides an approval card from the reader, or null: what its run used before it, and where the agents it is about work. */
  private hidesCard(card: CardUse): HiddenBy | null {
    const uses = [...this.sourceParts.values()].slice(0, card.parts).flatMap((part) => this.usesOf(part));
    const roots = [...this.used.slice(0, card.roots), ...card.helpers.flatMap((path) => this.rootsAt(path))];
    return hiddenBy(roots, uses, this.reader, this.sourceContext.reader, { accounts: this.usedAccounts.slice(0, card.accounts), reader: this.plugins });
  }

  /**
   * The share roots of a path's team folder. One no team has any more, or one nobody knows (''), counts
   * as a folder only a reader who opens every folder the run's person can opens.
   */
  private rootsAt(path: string): readonly string[] {
    const roots = this.reader.rootsOfPath(path);
    return roots.length || this.opensWhatItsPersonDoes() ? roots : [path];
  }

  /**
   * Where the agents a card is about work (contracts/agent-swarms.md, "Approvals"): the folders a
   * start puts their tasks in, or the task of the one it messages. The card names those tasks.
   */
  private helpersOf(approval: Record<string, unknown>): string[] {
    if (!isHelperTool({ name: String(approval.tool), server: OTTERFLO_SERVER })) return [];
    const { helpers } = (approval.start ?? {}) as { helpers?: unknown };
    const { helper } = (approval.input ?? {}) as { helper?: unknown };
    const started = (Array.isArray(helpers) ? helpers : []).map((each) => `/${String((each as { team?: unknown } | null)?.team ?? '')}`);
    return typeof helper === 'string' ? [...started, this.helperPath(helper)] : started;
  }

  /**
   * A step's hidden marker: the first folder it used that the reader can't open, else the first
   * data source. A step whose place couldn't be told used every folder only to fail closed, so its
   * marker says `unplaced` and names none.
   */
  private hiddenStep(stepId: string, status?: unknown): Record<string, unknown> | null {
    const folders = hiddenRoots(this.steps.get(stepId) ?? [], this.reader);
    const extra = status === undefined ? {} : { status };
    const part = folders.length ? undefined : this.sourceParts.get(`s:${stepId}`);
    const looks = part ? hiddenUses(this.usesOf(part), this.sourceContext.reader) : [];
    // A plugin call's step: its own account, and once it finished, every account the run's calls picked before (its own call's among them).
    const own = this.stepAccounts.get(stepId);
    const accounts = folders.length || looks.length || !own ? [] : hiddenAccounts(status === undefined ? own : [...own, ...this.usedAccounts], this.plugins);
    if (!folders.length && !looks.length && !accounts.length) return null;
    if (this.unplaced.has(stepId)) return { stepId, ...extra, hidden: true, unplaced: true };
    if (folders.length) return { stepId, ...extra, hidden: true, source: this.reader.nameOf(folders[0]!) };
    if (looks.length) return { stepId, ...extra, hidden: true, dataSource: this.sourceContext.reader.nameOf(looks[0]!.sourceId) };
    return { stepId, ...extra, hidden: true, plugin: this.plugins.nameOf(accounts[0]!) };
  }

  /**
   * A step the reader may see: its `paths` without those in a folder they can't open. After a part
   * hidden from them it says what it did, not in the agent's words, nor why it failed or was refused
   * (a no's reason is in them); a step for the agents the run starts names theirs, so it says why only
   * to a reader who opens every folder the run's person can.
   */
  private shownStep(stepId: string, stored: Record<string, unknown>): Record<string, unknown> {
    const data = withoutRoots(stored);
    const shown = 'paths' in data ? { ...data, paths: strings(data.paths).filter((path) => canOpenPath(path, this.reader)) } : data;
    const refused = data.status === 'denied' ? 'Denied' : data.status === 'error' ? 'Failed' : null;
    if (!this.sources() && !(refused && this.helperSteps.has(stepId) && !this.opensWhatItsPersonDoes())) return shown;
    if (refused) return { ...shown, summary: refused };
    const tool = toolOf(data.tool);
    return tool && typeof data.title === 'string' ? { ...shown, title: plainTitle(data.title, tool.name) } : shown;
  }

  /** What a run says it saved: only the files in folders the reader can open that haven't left since, as `runFor` gives them. */
  private withOpenFiles(data: Record<string, unknown>): Record<string, unknown> {
    const open = (value: unknown) => strings(value).filter((path) => canOpenPath(path, this.reader) && !this.left.has(path));
    return { ...data, ...('changedFiles' in data ? { changedFiles: open(data.changedFiles) } : {}), ...('conflicts' in data ? { conflicts: open(data.conflicts) } : {}) };
  }

  /**
   * What a moved run says it pushed and couldn't (contracts/github.md, "Moving keeps the code"): its
   * branches, by their repo's mount. Their names are for a reader who opens every folder the run's person can.
   */
  private withOpenBranches(data: Record<string, unknown>): Record<string, unknown> {
    if (!('pushed' in data || 'unpushed' in data) || this.opensWhatItsPersonDoes()) return data;
    return { ...data, ...('pushed' in data ? { pushed: [] } : {}), ...('unpushed' in data ? { unpushed: [] } : {}) };
  }

  /** Whether the reader may read a repo's name: they open the folder it is mounted in, or, once it is gone, every folder the run's person can. */
  opensRepoIn(rootId: string | undefined): boolean {
    return rootId === undefined ? this.opensWhatItsPersonDoes() : this.reader.canOpen(rootId);
  }

  /** A helper row as this reader may see it: whole, or `{ hidden: true, team }` when they can't open its task. */
  private helperFor(value: unknown): Record<string, unknown> {
    const helper = (value && typeof value === 'object' ? value : {}) as { helper?: unknown; task?: { path?: unknown; team?: unknown } };
    const path = typeof helper.task?.path === 'string' ? helper.task.path : '';
    if (typeof helper.helper === 'string') this.helperPaths.set(helper.helper.toUpperCase(), path);
    if (path && canOpenPath(path, this.reader)) return helper as Record<string, unknown>;
    return { hidden: true, team: typeof helper.task?.team === 'string' ? helper.task.team : '' };
  }

  /** The helpers a lead waits for, by ID: those whose tasks this reader can open. */
  helpersFor(ids: readonly string[]): string[] {
    return ids.filter((id) => !hiddenRoots(this.rootsAt(this.helperPath(id)), this.reader).length);
  }

  /** Where a helper's task is, or '' when no row of the run placed it. */
  private helperPath(id: string): string {
    return this.helperPaths.get(id.trim().toUpperCase()) ?? '';
  }

  /**
   * One event as the reader gets it. `itemName`: for a line about a thing without a file (a routine),
   * its name now if the reader may open it now (ActionItemsService); without one the line is hidden.
   */
  view(event: StoredRunEvent, itemName: string | null = null): StoredRunEvent {
    const { type, data } = event;
    if (!isListed(type)) return { ...event, data: { hidden: true } };
    if (!isWorkedOut(type)) return event;
    switch (type) {
      case 'step.started': {
        const stepId = typeof data.stepId === 'string' ? data.stepId : '';
        // A step started again (a resumed call) keeps what it used before too.
        const roots = [...new Set([...(this.steps.get(stepId) ?? []), ...recordedRoots(data, this.personRoots)])];
        this.use(roots);
        this.steps.set(stepId, roots);
        // A step started again keeps it: its roots still hold every folder.
        if (data.unplaced === true) this.unplaced.add(stepId);
        this.noteSources(`s:${stepId}`, toolOf(data.tool), data);
        // A plugin call's step: the accounts its input named (every one its person could use, when it named none).
        const tool = toolOf(data.tool);
        if (tool && (isPluginCallTool(tool) || isHelperResultTool(tool))) {
          this.stepAccounts.set(stepId, [...new Set([...(this.stepAccounts.get(stepId) ?? []), ...(recordedAccounts(data.pluginUses) ?? [])])]);
        }
        if (tool && isHelperTool(tool)) this.helperSteps.add(stepId);
        // A helper's result carries what its runs used, accounts included: what follows is hidden as after the call that picked one.
        if (tool && isHelperResultTool(tool)) this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        const hidden = this.hiddenStep(stepId);
        return { ...event, data: hidden ?? this.shownStep(stepId, data) };
      }
      case 'step.finished': {
        const stepId = typeof data.stepId === 'string' ? data.stepId : '';
        const hidden = this.hiddenStep(stepId, data.status);
        if (hidden) return { ...event, data: hidden };
        // A source tool's answer (its rows or columns) also needs the reader to see what its call
        // ran as; without that on record, the step is hidden (fail closed). Its SQL is the agent's
        // own words, and can select what the agent read before as a literal, so like the agent's
        // messages it shows only while nothing the run used so far is hidden from the reader.
        if ('answer' in data) {
          const [use] = recordedUses([data.answerUse]) ?? [];
          const earlier = this.sources();
          if (!use || !this.sourceContext.reader.canSee(use) || earlier) {
            const place = earlier?.sources.length
              ? { source: earlier.sources[0] }
              : { dataSource: earlier?.dataSources[0] ?? this.sourceContext.reader.nameOf(use?.sourceId ?? '') };
            return { ...event, data: { stepId, status: data.status, hidden: true, ...place } };
          }
        }
        return { ...event, data: this.shownStep(stepId, data) };
      }
      case 'approval.requested': {
        this.use(recordedRoots(data, this.personRoots));
        // A write card's own account counts as used from the card on, as its call's.
        this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        const approval = (data.approval && typeof data.approval === 'object' ? data.approval : {}) as Record<string, unknown>;
        const id = typeof approval.id === 'string' ? approval.id : '';
        // A card for a source tool from before uses were recorded counts as every source its person can query.
        this.noteSources(`a:${id}`, typeof approval.tool === 'string' ? { name: approval.tool, server: OTTERFLO_SERVER } : null, data);
        const card = { roots: this.used.length, accounts: this.usedAccounts.length, parts: this.sourceParts.size, helpers: this.helpersOf(approval) };
        this.cards.set(id, card);
        const sources = this.hidesCard(card);
        if (!sources) return { ...event, data: withoutRoots(data) };
        return { ...event, data: { approval: hiddenCard(approval, sources) } };
      }
      case 'approval.resolved': {
        // What was said with the answer to a hidden card (a reason, how a plan was answered) is about what it
        // asked, so it is hidden with it, whether or not anything was said. That it was answered, how and by whom isn't.
        const card = this.cards.get(String(data.approvalId));
        if (!(card ? this.hidesCard(card) : this.sources())) return event;
        return { ...event, data: { approvalId: data.approvalId, status: data.status, decision: data.decision, by: data.by, message: null, hidden: true } };
      }
      // The agent's thinking and its plan are its words too: hidden where its text would be.
      case 'message.delta':
      case 'thought.delta':
      case 'plan.updated': {
        const sources = this.sources();
        return sources ? { ...event, data: { hidden: true, ...sources } } : event;
      }
      case 'message.completed': {
        const sources = this.sources();
        return sources ? { ...event, data: { messageId: data.messageId ?? null, hidden: true, ...sources } } : event;
      }
      case 'post.created': {
        // An agent's post (contracts/agent-runs.md, "Posts and the session"): hidden as its message
        // is, by what the run used before it (the roots recorded when it was saved, its attachments'
        // among them, and the data sources seen so far); its attachments follow the attachment rule.
        const hidden = hiddenBy([...recordedRoots(data, this.personRoots), ...this.used], this.usedSources(), this.reader, this.sourceContext.reader, {
          accounts: this.usedAccounts,
          reader: this.plugins,
        });
        if (hidden) return { ...event, data: { messageId: data.messageId ?? null, source: data.source, hidden: true, ...hidden } };
        const attachments = (Array.isArray(data.attachments) ? data.attachments : []) as MessageAttachment[];
        return { ...event, data: { ...withoutRoots(data), attachments: attachments.map((attachment) => attachmentFor(attachment, this.reader, false)) } };
      }
      case 'message.queued':
      case 'message.delivered': {
        // A person's own words, a message every reader of the chat has. What Otterflo wrote in their name about a repo
        // is hidden with the repo's folder, as it is in the chat.
        const hidden = hiddenBy(recordedRoots(data, []), [], this.reader, this.sourceContext.reader);
        return { ...event, data: { ...withoutRoots(data), ...(hidden ? { text: HIDDEN_WORDS, hidden: true, ...hidden } : {}) } };
      }
      case 'action.done': {
        // "Done · Undo" (contracts/chat-sharing.md, "Hidden parts"): a change to a file in a folder the
        // reader can't open is hidden, its name and undo included; the workspace's Guide shows to anyone.
        const path = typeof data.path === 'string' ? data.path : null;
        if (path && !canOpenPath(path, this.reader)) return { ...event, data: { tool: data.tool, hidden: true } };
        // One about a thing without a file is stored without its name: whoever may open the thing gets it here.
        if ('item' in data) return itemName ? { ...event, data: { ...data, item: { ...(data.item as object), name: itemName } } } : { ...event, data: { tool: data.tool, hidden: true } };
        return event;
      }
      case 'git.changes': {
        // What a turn changed in a repo (contracts/git-changes.md, "Events"): its place is the
        // repo's folder, all or nothing; a reader who can't open it gets the turn's number alone.
        const path = typeof data.path === 'string' ? data.path : '';
        if (!path || !canOpenPath(path, this.reader)) return { ...event, data: { turn: data.turn, hidden: true } };
        return event;
      }
      case 'view.roots': {
        // What the run's workspace view touched counts as used from here on, as a step that
        // touched those folders (contracts/chat-sharing.md, "The workspace view"). Never sent.
        this.use(recordedRoots(data, []));
        return { ...event, data: {} };
      }
      case 'recall.used': {
        // What a recall returned, or a message told the run of or is about, counts as used from here
        // on, as a step that touched those folders (contracts/memory.md, "Hidden parts";
        // contracts/agent-runs.md, "What a message is about"). Never sent.
        this.use(recordedRoots(data, []));
        this.noteSources(`r:${event.seq}`, null, data);
        this.useChats(strings(data.chats));
        return { ...event, data: {} };
      }
      case 'plugin.used': {
        // The app account a call picked counts as used from here on (contracts/chat-sharing.md, "Plugins"). Never sent.
        this.useAccounts(recordedAccounts(data.accounts) ?? []);
        return { ...event, data: {} };
      }
      case 'run.started': {
        // The folders a chat run's workspace map showed count as used from the start, and all that the run it carries
        // on had used (contracts/chat-sharing.md, "The workspace map" and "Moved runs"). Others carry none.
        this.use(recordedRoots(data, []));
        this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        this.noteSources('r:', null, data);
        const run = data.run && typeof data.run === 'object' ? (data.run as RunDto) : null;
        const shown = withoutRoots(data);
        return run ? { ...event, data: { ...shown, run: this.run(run) } } : { ...event, data: shown };
      }
      // A lead's helpers (contracts/agent-swarms.md, "Who sees a helper"): a reader who can't open a
      // helper's task gets its row as `{ hidden: true, team }`, and nothing of what it brought back.
      case 'helper.started':
      case 'helper.updated': {
        const helper = this.helperFor(data.helper);
        if (!helper.hidden) return event;
        return { ...event, data: { helper } };
      }
      case 'helper.ended': {
        const helper = this.helperFor(data.helper);
        if (helper.hidden) return { ...event, data: { helper } };
        // What it brought back (its summary, its files) shows as its report does: only to a reader who
        // could open what its runs used, recorded on the event (contracts/chat-sharing.md, "Hidden parts").
        // It isn't the lead reading the result, so it counts nothing for what the lead does next.
        const shown = withoutRoots(data);
        if (!shown.result || typeof shown.result !== 'object') return { ...event, data: shown };
        const result = shown.result as Record<string, unknown>;
        const uses = recordedUses(data.sourceUses) ?? [...this.sourceContext.personUses];
        const hidden = hiddenBy(recordedRoots(data, this.personRoots), uses, this.reader, this.sourceContext.reader, {
          accounts: recordedAccounts(data.pluginUses) ?? [],
          reader: this.plugins,
        });
        if (hidden) return { ...event, data: { ...shown, result: { status: result.status, summary: null, changedFiles: [], conflicts: [], hidden: true, ...hidden } } };
        return { ...event, data: { ...shown, result: this.withOpenFiles(result) } };
      }
      case 'run.woken': {
        // Woken with its helpers' results: what they used counts as used from here on (contracts/chat-sharing.md, "Hidden parts"). Never sent.
        this.use(recordedRoots(data, []));
        this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        this.noteSources(`w:${event.seq}`, null, data);
        const helpers = Array.isArray(data.helpers) ? data.helpers.map((helper) => this.helperFor(helper)) : [];
        return { ...event, data: { ...withoutRoots(data), helpers } };
      }
      case 'run.notice': {
        // For the run's person (contracts/github.md, "When a run gets no repos"): its words name repos
        // in folders they can open. A reader who can't open those gets it without the names.
        const open = 'roots' in data ? !hiddenRoots(recordedRoots(data, this.personRoots), this.reader).length : this.opensWhatItsPersonDoes();
        return { ...event, data: open ? withoutRoots(data) : { ...(unnamedRepoNotice(data) ?? { hidden: true }) } };
      }
      case 'run.waiting_helpers':
        return { ...event, data: { ...data, helpers: this.helpersFor(strings(data.helpers)) } };
      case 'run.follow_up': {
        // What a lead writes to an agent it started, on that agent's run (contracts/agent-swarms.md, "Events"):
        // an agent's words too, hidden where the run's own would be.
        const sources = this.sources();
        return sources ? { ...event, data: { from: data.from, mode: data.mode, hidden: true, ...sources } } : event;
      }
      // What a waiting lead saved so far (contracts/agent-swarms.md, "Waiting and waking"): as at its end.
      case 'run.parked':
        return { ...event, data: this.withOpenFiles(data) };
      case 'run.finished':
      case 'run.failed': {
        const sources = this.sources();
        const shown = this.withOpenBranches(this.withOpenFiles(data));
        if (sources) {
          if ('summary' in data) shown.summary = null;
          if ('error' in data) shown.error = null;
          shown.hidden = true;
          shown.sources = sources.sources;
          shown.dataSources = sources.dataSources;
          if (sources.plugins) shown.plugins = sources.plugins;
        }
        return { ...event, data: shown };
      }
      default:
        // Each type worked out has its case above: without one, this doesn't compile.
        return { ...event, type: type satisfies never, data: { hidden: true } };
    }
  }
}
