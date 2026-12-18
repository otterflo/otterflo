// Hidden parts of a shared chat (contracts/chat-sharing.md): what each reader sees of a chat's
// messages, of its runs and of their events, worked out every time they read from the share
// roots each part used and what the reader can open now. Framework-free.
import type { MessageAttachment } from '../../chats/entities/chat-message.entity.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { nameKey } from '../../common/lib/name-key.js';
import { filesOf } from '../../my-files/lib/my-files.js';
import type { RunDto } from '../../runs/dto/runs.dto.js';
import type { StoredRunEvent } from '../../runs/lib/run-events.js';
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
import { isHelperResultTool, OTTERFLO_SERVER, teamFolderOf } from './step-places.js';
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
    canOpen: (rootId) => rootId === people.own || reader.canOpen(rootId),
    nameOf: (rootId) => {
      const person = people.names.get(rootId);
      return person === undefined ? reader.nameOf(rootId) : filesOf(person);
    },
    rootsOfPath: (path) => reader.rootsOfPath(path),
  };
}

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

/** Whether the reader can open the team folder a path is in. A path in no known folder is hidden. */
export function canOpenPath(path: string, reader: Reader): boolean {
  const roots = reader.rootsOfPath(path);
  return roots.length > 0 && roots.every((root) => reader.canOpen(root));
}

/** An attachment as a reader sees it: `{ nodeId }`, or hidden with its folder's name. */
export type AttachmentView =
  | { nodeId: string; chatFile?: MessageAttachment['chatFile']; myFile?: MessageAttachment['myFile'] }
  | { hidden: true; name: string | null };

/**
 * An attachment is hidden from a reader who can't open its folder. One attached before chats
 * could be shared has no folder on record: only its author sees it.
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
    return reader.canOpen(attachment.rootId) ? { nodeId: attachment.nodeId } : { hidden: true, name: reader.nameOf(attachment.rootId) };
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
  canOpen: () => true,
  nameOf: () => GONE_FOLDER,
  // Any path counts as in a folder the reader opens: a task run's changed files stay listed.
  rootsOfPath: (path) => [path],
};

/** No data source hides anything: the task-run counterpart of `NO_SOURCES`. */
export const SEES_EVERY_SOURCE: SourceContext = { reader: { canSee: () => true, nameOf: () => '' }, personUses: [], calls: [] };

/** A step or approval card's look at data sources, as its event recorded it. */
interface SourcePart {
  tool: { name: string; server: string } | null;
  recorded: SourceUse[] | null;
  all: boolean;
}

const toolOf = (value: unknown): { name: string; server: string } | null => {
  if (!value || typeof value !== 'object') return null;
  const { name, server } = value as Record<string, unknown>;
  return typeof name === 'string' && typeof server === 'string' ? { name, server } : null;
};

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
 * - a step it shows keeps only the `paths` in folders the reader can open;
 * - a plugin call's step on an app account the reader couldn't use arrives as
 *   `{ stepId, hidden, plugin }`, and once a call picked such an account (`plugin.used`, or a
 *   write card's own), what follows arrives hidden with its handle in `plugins`;
 * - reading what the agents the run started brought back (`run.woken`, a `get_helper_result` step)
 *   counts as using what they used: what follows is hidden as after a step that used it;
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
  /** The source parts seen so far, by step id (`s:`) or approval id (`a:`). */
  private readonly sourceParts = new Map<string, SourcePart>();
  /** `usedSources()` until a part or the context changes. */
  private sourceUsesSoFar: SourceUse[] | null = null;

  constructor(
    private reader: Reader,
    /** What the run's person can open now, for events stored before chats could be shared. */
    private readonly personRoots: readonly string[],
    private sourceContext: SourceContext = NO_SOURCES,
    /** Which app accounts the reader could use now; none, unless given (fail closed). */
    private plugins: PluginReader = USES_NO_PLUGINS,
  ) {}

  /** The reader's access as it is now, the data sources' rules and the run's calls, and the accounts they could use. What the run used is kept. */
  setReader(reader: Reader, sources?: SourceContext, plugins?: PluginReader): void {
    this.reader = reader;
    if (sources) {
      this.sourceContext = sources;
      this.sourceUsesSoFar = null;
    }
    if (plugins) this.plugins = plugins;
  }

  /** Whether the run used an app account the reader couldn't use. */
  pluginsHidden(): boolean {
    return hiddenAccounts(this.usedAccounts, this.plugins).length > 0;
  }

  /** Everything that hides the run's summary and error, its later messages and its cards from the reader. */
  contentHidden(): boolean {
    return this.sourcesHidden() || this.pluginsHidden();
  }

  private useAccounts(accounts: readonly string[]): void {
    for (const id of accounts) if (!this.usedAccounts.includes(id)) this.usedAccounts.push(id);
  }

  /** Every share root the run used in the events seen so far. */
  usedRoots(): readonly string[] {
    return this.used;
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

  /** Hidden parts so far: the names of the folders, data sources and app accounts the reader may not see, or null when there are none. */
  private sources(): HiddenBy | null {
    return hiddenBy(this.used, this.usedSources(), this.reader, this.sourceContext.reader, { accounts: this.usedAccounts, reader: this.plugins });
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

  /** A shown step's `paths` without those in a folder the reader can't open. */
  private withOpenPaths(data: Record<string, unknown>): Record<string, unknown> {
    if (!('paths' in data)) return data;
    return { ...data, paths: strings(data.paths).filter((path) => canOpenPath(path, this.reader)) };
  }

  /** A helper row as this reader may see it: whole, or `{ hidden: true, team }` when they can't open its task. */
  private helperFor(value: unknown): Record<string, unknown> {
    const helper = (value && typeof value === 'object' ? value : {}) as { task?: { path?: unknown; team?: unknown } };
    const path = typeof helper.task?.path === 'string' ? helper.task.path : '';
    if (path && canOpenPath(path, this.reader)) return helper as Record<string, unknown>;
    return { hidden: true, team: typeof helper.task?.team === 'string' ? helper.task.team : '' };
  }

  view(event: StoredRunEvent): StoredRunEvent {
    const data = event.data;
    switch (event.type) {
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
        // A helper's result carries what its runs used, accounts included: what follows is hidden as after the call that picked one.
        if (tool && isHelperResultTool(tool)) this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        const hidden = this.hiddenStep(stepId);
        return { ...event, data: hidden ?? this.withOpenPaths(withoutRoots(data)) };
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
        return { ...event, data: this.withOpenPaths(withoutRoots(data)) };
      }
      case 'approval.requested': {
        this.use(recordedRoots(data, this.personRoots));
        // A write card's own account counts as used from the card on, as its call's.
        this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        const approval = (data.approval && typeof data.approval === 'object' ? data.approval : {}) as Record<string, unknown>;
        const id = typeof approval.id === 'string' ? approval.id : '';
        // A card for a source tool from before uses were recorded counts as every source its person can query.
        this.noteSources(`a:${id}`, typeof approval.tool === 'string' ? { name: approval.tool, server: OTTERFLO_SERVER } : null, data);
        const sources = this.sources();
        if (!sources) return { ...event, data: withoutRoots(data) };
        // What the card asks (its tool, title, details, input, a write card's preview and a plan card's plan) stays hidden; whom it waits for and its state don't.
        const { tool: _tool, title: _title, details: _details, input: _input, plugin: _plugin, plan: _plan, ...shown } = approval;
        return { ...event, data: { approval: { ...shown, hidden: true, ...sources } } };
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
      case 'action.done': {
        // "Done · Undo" (contracts/chat-sharing.md, "Hidden parts"): a change to a file in a folder the
        // reader can't open is hidden, its name and undo included; the workspace's Guide shows to anyone.
        const path = typeof data.path === 'string' ? data.path : null;
        if (path && !canOpenPath(path, this.reader)) return { ...event, data: { tool: data.tool, hidden: true } };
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
        // What a recall returned counts as used from here on, as a step that touched those folders
        // (contracts/memory.md, "Hidden parts"). Never sent.
        this.use(recordedRoots(data, []));
        return { ...event, data: {} };
      }
      case 'plugin.used': {
        // The app account a call picked counts as used from here on (contracts/chat-sharing.md, "Plugins"). Never sent.
        this.useAccounts(recordedAccounts(data.accounts) ?? []);
        return { ...event, data: {} };
      }
      case 'run.started': {
        // A chat run's workspace map: the folders it showed count as used from the start
        // (contracts/chat-sharing.md, "The workspace map"). Events from before it carry none.
        if (Array.isArray(data.roots)) this.use(recordedRoots(data, []));
        const run = data.run && typeof data.run === 'object' ? (data.run as RunDto) : null;
        const shown = withoutRoots(data);
        return run ? { ...event, data: { ...shown, run: runFor(run, this.used, this.reader, this.contentHidden()) } } : { ...event, data: shown };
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
        const open = (value: unknown) => strings(value).filter((path) => canOpenPath(path, this.reader));
        return {
          ...event,
          data: {
            ...shown,
            result: { ...result, ...('changedFiles' in result ? { changedFiles: open(result.changedFiles) } : {}), ...('conflicts' in result ? { conflicts: open(result.conflicts) } : {}) },
          },
        };
      }
      case 'run.woken': {
        // Woken with its helpers' results: what they used counts as used from here on (contracts/chat-sharing.md, "Hidden parts"). Never sent.
        this.use(recordedRoots(data, []));
        this.useAccounts(recordedAccounts(data.pluginUses) ?? []);
        this.noteSources(`w:${event.seq}`, null, data);
        const helpers = Array.isArray(data.helpers) ? data.helpers.map((helper) => this.helperFor(helper)) : [];
        return { ...event, data: { ...withoutRoots(data), helpers } };
      }
      case 'run.finished':
      case 'run.failed': {
        const sources = this.sources();
        const shown: Record<string, unknown> = { ...data };
        if ('changedFiles' in data) shown.changedFiles = strings(data.changedFiles).filter((path) => canOpenPath(path, this.reader));
        if ('conflicts' in data) shown.conflicts = strings(data.conflicts).filter((path) => canOpenPath(path, this.reader));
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
        return event;
    }
  }
}
