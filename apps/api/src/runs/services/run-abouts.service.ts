import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { ChatMessage, MessageAttachment } from '../../chats/entities/chat-message.entity.js';
import {
  ABOUT_NOT_OPEN,
  aboutLineOf,
  aboutLines,
  type AboutTold,
  type AboutUses,
  fileUses,
  fileWords,
  HISTORY_ABOUT_TEXT,
  MAX_ABOUT_TEXT,
  saidLine,
  type StoredAbout,
  storedAbout,
} from '../../chats/lib/message-about.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { AboutKindsService, type AboutReader } from '../../chats/services/about-kinds.service.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ACCOUNT_USE_ROWS } from '../../sharing/lib/plugin-uses.js';
import { parseUseKey } from '../../sharing/lib/source-uses.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import { idSegment, storageJson } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import type { Run } from '../entities/run.entity.js';
import { MAX_USED_AT_ONCE, MAX_VIEW_ROOTS } from '../lib/run-event-data.js';
import { RunStorageService } from './run-storage.service.js';
import { RunStreamsService } from './run-streams.service.js';

/** Of a chat's earlier messages, the newest this many that say what they are about are told again to a later run. */
export const HISTORY_ABOUTS = 5;
/** Of the files attached to messages for the people in a chat, the newest this many are told to an agent that hears of them. */
const SAID_FILES = 20;
/** With more messages than this starting one run, their quotes are cut as an earlier message's are. */
const WHOLE_ABOUTS = 3;

/** A message that says what it is about. */
type AboutMessage = ChatMessage & { about: StoredAbout };

const isAbout = (message: ChatMessage): message is AboutMessage => message.role === 'user' && !!message.about;

/** A thing a message names: what it is about, or a file attached to it. `key`: what is told of it is kept by. */
interface Named {
  key: string;
  about: StoredAbout;
  authorUserId: string | null;
}

const aboutOf = ({ id, about, authorUserId }: AboutMessage): Named => ({ key: id, about, authorUserId });

/**
 * The files attached to messages for the people in a chat, newest message first: no run started
 * with those messages, so the first agent to hear of them hears of their files here. The file a
 * message is about comes with that.
 */
const filesSaid = (messages: readonly ChatMessage[]): Named[] =>
  messages
    .flatMap((message) => (message.forPeople ? attachedByHand(message).map((file) => ({ key: fileKey(message, file), about: fileAbout(file), authorUserId: message.authorUserId })) : []))
    .slice(0, SAID_FILES);
const attachedByHand = (message: ChatMessage): MessageAttachment[] => (message.attachments ?? []).filter((file) => !file.about && file.nodeId !== message.about?.file?.nodeId);
const fileKey = (message: ChatMessage, file: MessageAttachment) => `${message.id} ${file.nodeId}`;
const fileAbout = (file: MessageAttachment): StoredAbout => storedAbout('node', { id: file.nodeId, name: '', file, uses: fileUses(file) }, []);

/** What the run's own messages are about. */
export interface OwnAbouts {
  /** The lines for its instruction, each starting with `Attached`. */
  lines: string[];
  /** The files and folders among them the run can open, as they are now, by node id: one attached for that is told only when it is here. */
  files: ReadonlyMap<string, StorageNode>;
}

/** One reading for a run: its context, or one message sent to it. */
export interface RunAbouts {
  own(messages: readonly ChatMessage[]): Promise<OwnAbouts>;
  /** For earlier messages of its chat, newest first: what follows each one's words, by message id. */
  earlier(messages: readonly ChatMessage[]): Promise<Map<string, string>>;
  /** For messages people wrote for each other, newest first: a line for each, oldest first. */
  said(messages: readonly ChatMessage[]): Promise<string[]>;
}

/** What one reading looks up once: what the run's person opens now, what the run reaches, and what it counts already. */
interface Reach {
  reader: AboutReader;
  /** A chat others read: the folders every reader opens. Null: whatever its person opens. */
  roots: ReadonlySet<string> | null;
  /** Whether anyone else reads the chat. */
  shared: boolean;
  /** The chat's own files, which every reader opens. */
  chatRoot: string | null;
  /** Its person's own root: what only they may see of what the run says counts as used from there. */
  ownRoot: string | null;
  counted: Record<keyof AboutUses, Set<string>>;
}

/**
 * What a run's agent reads for what messages are about (contracts/agent-runs.md, "What a message is
 * about"), on every way a message reaches it. Each thing is told as its person can open it now, and
 * in a chat others read only when every reader could: else that it is something the run can't open.
 * What is told counts as used by the run from there on (contracts/chat-sharing.md, "Hidden parts"),
 * recorded before the agent hears it.
 */
@Injectable()
export class RunAboutsService {
  private readonly logger = new Logger(RunAboutsService.name);
  private readonly storageUrl: string;

  constructor(
    private readonly kinds: AboutKindsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly shareRoots: ShareRootsService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly storageAccess: StorageAccessService,
    private readonly runStorage: RunStorageService,
    private readonly streams: RunStreamsService,
    @InjectEnv() env: Env,
  ) {
    this.storageUrl = env.STORAGE_INTERNAL_URL;
  }

  private readonly query = (sql: string, params: unknown[]): Promise<unknown> => this.dataSource.query(sql, params);

  /** One reading for a chat run, as its person. Nothing is looked up while no message says what it is about. */
  for(run: Run, actor: Actor): RunAbouts {
    let reach: Promise<Reach> | null = null;
    /** Cards told with what is in them already: once is enough. */
    const cards = new Set<string>();
    const tell = async (named: readonly Named[], own: boolean) =>
      named.length ? this.tell(run, actor, await (reach ??= this.reachOf(run)), named, own) : { told: new Map<string, AboutTold>(), files: new Map<string, StorageNode>() };
    /** For messages the run didn't start with, newest first: what the newest of them are about, and the files of those for the people in the chat. */
    const before = async (messages: readonly ChatMessage[]) => {
      const about = messages.filter(isAbout).slice(0, HISTORY_ABOUTS);
      const { told } = await tell([...about.map(aboutOf), ...filesSaid(messages)], false);
      return {
        line: (message: ChatMessage, start?: string): string | null => {
          const thing = isAbout(message) && told.get(message.id);
          return thing ? aboutLines(once(thing, message.about!, cards, 1), partsFor(thing, message.about!), { quote: HISTORY_ABOUT_TEXT, start }) : null;
        },
        paths: (message: ChatMessage): string[] =>
          attachedByHand(message).flatMap((file) => {
            const thing = told.get(fileKey(message, file));
            return thing && thing !== ABOUT_NOT_OPEN ? [thing.thing] : [];
          }),
      };
    };
    return {
      own: async (messages) => {
        const about = messages.filter(isAbout);
        const { told, files } = await tell(about.map(aboutOf), true);
        const same = about.length === messages.length && new Set(about.map(({ about: { kind, id, parts } }) => JSON.stringify([kind, id, parts]))).size === 1;
        const quote = about.length > WHOLE_ABOUTS ? HISTORY_ABOUT_TEXT : MAX_ABOUT_TEXT;
        return {
          lines: (same ? about.slice(0, 1) : about).map((message) =>
            aboutLines(once(told.get(message.id)!, message.about, cards, WHOLE_ABOUTS), partsFor(told.get(message.id)!, message.about), {
              quote,
              ...(same ? {} : { start: aboutLineOf(message.content) }),
            }),
          ),
          files,
        };
      },
      earlier: async (messages) => {
        const { line, paths } = await before(messages);
        return new Map(
          messages.flatMap((message) => {
            const files = paths(message);
            const lines = [files.length ? `Attached: ${files.join(', ')}` : null, line(message)].filter(Boolean);
            return lines.length ? [[message.id, lines.join('\n\n')] as const] : [];
          }),
        );
      },
      said: async (messages) => {
        const { line, paths } = await before(messages);
        return messages
          .map((message) => {
            const start = saidLine(message, paths(message));
            return line(message, `${start}. It is about`) ?? start;
          })
          .reverse();
      },
    };
  }

  private async reachOf(run: Run): Promise<Reach> {
    const [roots, sources, accounts, narrowing, chatFiles, people, counted] = await Promise.all([
      this.shareRoots.reader(run.workspaceId, run.startedBy, undefined, run.chatId),
      this.sourceUses.reader(run.workspaceId, run.startedBy),
      this.pluginUses.reader(run.workspaceId, run.startedBy),
      this.runStorage.narrowingFor(run),
      this.shareRoots.chatFiles(run.chatId),
      this.shareRoots.peopleFiles(run.workspaceId, run.startedBy),
      // Not what it was given at its start (seq 0 and before), which is listed, not read.
      this.dataSource.query(
        `SELECT rr."roots", rr."sources", CASE WHEN ${ACCOUNT_USE_ROWS} THEN rr."plugins" ELSE '{}' END AS "accounts", rr."chats"
         FROM "run_roots" rr WHERE rr."run_id" = $1 AND rr."seq" > 0`,
        [run.id],
      ) as Promise<AboutUses[]>,
    ]);
    const all = (key: keyof AboutUses) => new Set(counted.flatMap((row) => row[key] ?? []));
    return {
      reader: { workspaceId: run.workspaceId, userId: run.startedBy, roots, sources, accounts },
      roots: narrowing?.roots ? new Set(narrowing.roots) : null,
      shared: narrowing?.shared ?? true,
      chatRoot: chatFiles?.rootId ?? null,
      ownRoot: people.own,
      // The chat it is in is its readers' own to read.
      counted: { roots: all('roots'), sources: all('sources'), accounts: all('accounts'), chats: all('chats').add(run.chatId ?? '') },
    };
  }

  /**
   * What the agent reads for each thing named, by its key, counted as used. A thing the run's
   * person couldn't be shown the answers about (an account no chat of theirs may use, a card drawn
   * from one) counts as from their own files, so what follows is theirs alone. In a chat others read,
   * only the run's own message (`own`) or its person's choice to let it reach those files does that,
   * never something said before.
   */
  private async tell(run: Run, actor: Actor, reach: Reach, named: readonly Named[], own: boolean): Promise<{ told: Map<string, AboutTold>; files: Map<string, StorageNode> }> {
    const { reader } = reach;
    const [seen, chats] = await Promise.all([
      this.kinds.visible(named.map(({ about, authorUserId }) => ({ about, own: authorUserId === run.startedBy })), reader),
      readableChats(this.query, run.workspaceId, run.startedBy, named.flatMap(({ about }) => about.uses.chats)),
    ]);
    const passing = (uses: AboutUses): AboutUses => ({
      roots: uses.roots.filter((root) => reader.roots.canOpen(root)),
      sources: uses.sources.filter((key) => {
        const use = parseUseKey(key);
        return !!use && reader.sources.canSee(use);
      }),
      accounts: uses.accounts.filter((id) => reader.accounts.canUse(id)),
      chats: uses.chats.filter((id) => chats.has(id)),
    });
    /** Whether every reader opens these folders, but for what is their own person's. */
    const reached = (roots: readonly string[]) => !reach.roots || roots.every((root) => root === reach.chatRoot || root === reach.ownRoot || reach.roots!.has(root));
    const open = named.flatMap(({ key, about }, at) => {
      if (!seen[at] || !reached(about.uses.roots)) return [];
      const uses = passing(about.uses);
      if ((Object.keys(uses) as Array<keyof AboutUses>).some((key) => uses[key].length < about.uses[key].length)) {
        if (!reach.ownRoot) return [];
        uses.roots.push(reach.ownRoot);
      }
      if (uses.roots.includes(reach.ownRoot ?? '') && !own && reach.shared && !run.myFiles) return [];
      return [{ key, about, uses }];
    });
    const [words, nodes] = await Promise.all([
      this.kinds.tell(open.map(({ about }) => about), { workspaceId: run.workspaceId, userId: run.startedBy }),
      this.nodes(run, actor, reach, open.flatMap(({ about }) => about.file?.nodeId ?? [])),
    ]);
    const nothing = () => ({ told: new Map<string, AboutTold>(named.map(({ key }) => [key, ABOUT_NOT_OPEN])), files: new Map<string, StorageNode>() });
    const { told, files } = nothing();
    const uses: AboutUses[] = [];
    open.forEach(({ key, about: { file }, uses: used }, at) => {
      const said = words[at];
      // A file's folder now is settled by looking it up with what the run reaches.
      const node = file ? nodes.get(file.nodeId) : null;
      if (!said || (file ? !node : !reached(said.roots ?? []))) return;
      if (node) files.set(file!.nodeId, node);
      told.set(key, node ? { ...said, thing: fileWords(node.path!, said.thing) } : said);
      // The folder it is in now too, when it moved.
      const now = (node ? [node.rootId] : (said.roots ?? [])).filter((root) => root !== reach.chatRoot && reader.roots.canOpen(root));
      uses.push({ ...used, roots: [...used.roots, ...now] });
    });
    try {
      await this.count(run, reach, uses);
    } catch (error) {
      // What isn't counted isn't told: the answer about it would show to who can't open it.
      this.logger.error(`Could not record what the messages of run ${run.id} name, so it isn't told: ${String(error)}`);
      return nothing();
    }
    return { told, files };
  }

  /** The files and folders as they are now, by id, with what the run reaches: one it can't open isn't there. */
  private async nodes(run: Run, actor: Actor, reach: Reach, nodeIds: readonly string[]): Promise<Map<string, StorageNode>> {
    const ids = [...new Set(nodeIds)];
    if (!ids.length) return new Map();
    try {
      const { token } = await this.storageAccess.issue(actor, run.workspaceId, undefined, { runId: run.id, ...(reach.roots ? { onlyRoots: [...reach.roots] } : {}) });
      const nodes = await Promise.all(ids.map((id) => storageJson<StorageNode>(this.storageUrl, `/v1/nodes/${idSegment(id)}`, { token }).catch(() => null)));
      return new Map(nodes.flatMap((node, at) => (node?.path ? [[ids[at]!, node] as const] : [])));
    } catch (error) {
      this.logger.warn(`Could not look up the files the messages of run ${run.id} name: ${String(error)}`);
      return new Map();
    }
  }

  /**
   * Counts these as used by the run from here on, on its events, so what follows is hidden from
   * readers they are hidden from. Throws when that can't be recorded.
   */
  private async count(run: Run, reach: Reach, uses: readonly AboutUses[]): Promise<void> {
    const fresh = (key: keyof AboutUses, most: number): string[][] => {
      const ids = [...new Set(uses.flatMap((use) => use[key]))].filter((id) => !reach.counted[key].has(id));
      return Array.from({ length: Math.ceil(ids.length / most) }, (_, at) => ids.slice(at * most, (at + 1) * most));
    };
    const [roots, sources, chats] = [fresh('roots', MAX_VIEW_ROOTS), fresh('sources', MAX_USED_AT_ONCE), fresh('chats', MAX_USED_AT_ONCE)];
    for (const accounts of fresh('accounts', MAX_USED_AT_ONCE)) await this.streams.appendEvent(run.id, 'plugin.used', { accounts });
    for (let at = 0; at < Math.max(roots.length, sources.length, chats.length); at++) {
      await this.streams.appendEvent(run.id, 'recall.used', { roots: roots[at] ?? [], sources: sources[at] ?? [], chats: chats[at] ?? [] });
    }
    for (const use of uses) for (const key of Object.keys(use) as Array<keyof AboutUses>) for (const id of use[key]) reach.counted[key].add(id);
  }
}

/** What was pointed at, for a thing that is told. */
const partsFor = (told: AboutTold, about: StoredAbout) => (told === ABOUT_NOT_OPEN ? [] : about.parts);

/** What is in a thing (a card's whole text) is told once in a reading, and for `most` things at most. */
function once(told: AboutTold, about: StoredAbout, before: Set<string>, most: number): AboutTold {
  if (!told.more?.length) return told;
  if (before.has(about.id) || before.size >= most) return { thing: told.thing };
  before.add(about.id);
  return told;
}
