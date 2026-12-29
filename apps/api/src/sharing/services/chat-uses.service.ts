import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { AboutUses, StoredAbout } from '../../chats/lib/message-about.js';
import { AboutKindsService } from '../../chats/services/about-kinds.service.js';
import { isUuid } from '../../common/lib/ids.js';
import { MAP_ROOTS_REF, MAP_ROOTS_SEQ } from '../../workspace-map/lib/chat-scope.js';
import { type TeamRoot, unplacedNewsSql } from '../lib/hidden-parts.js';
import { PLUGIN_USE_REF } from '../lib/plugin-uses.js';
import { type SourceFacts, type SourceUse, usesOfKeys } from '../lib/source-uses.js';
import { OTTERFLO_SERVER, RECALL_USE_REF } from '../lib/step-places.js';
import { PluginUsesService } from './plugin-uses.service.js';
import { ShareRootsService } from './share-roots.service.js';
import { SourceUsesService } from './source-uses.service.js';

/** A chat as these need it. */
export interface ChatRef {
  id: string;
  workspaceId: string;
}

/** A share root, and how many parts of a chat used it. */
interface RootCount {
  root: string;
  items: number;
}

/** What one message is about counts as using; `attached`: the share roots of the files attached to it by hand, which count there. */
export interface AboutUse extends AboutUses {
  attached: string[];
}

/** The MCP tool that lists the workspace map on demand, as its steps name it (src/workspace-map/lib/mcp-tools.ts). */
const MAP_TOOL = 'workspace_map';

/** Messages from before their folders were kept with them (agents' from before sharing): every folder their person can open now. */
const UNPLACED = `((m."role" = 'assistant' AND m."source_roots" IS NULL) OR ${unplacedNewsSql('m')})`;

/**
 * What a chat used so far (contracts/chat-sharing.md, "Hidden parts"), for the share-check before
 * it is shared ("Endpoints") and before a chat run starts agents in a team (HelperShareCheckService):
 * the folders, data sources and app accounts its attachments, what its messages are about, its steps,
 * agents' messages and news used, each with how many of those parts used it. What messages are about
 * (`abouts`) counts as far as the person who reads the check could open it.
 */
@Injectable()
export class ChatUsesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly shareRoots: ShareRootsService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly aboutKinds: AboutKindsService,
  ) {}

  /**
   * What the chat's messages are about, but for what this person can't open now: a message tells
   * them only that there is something then, so neither does a check they read.
   */
  async abouts(chat: ChatRef, userId: string): Promise<AboutUse[]> {
    const rows: Array<{ about: StoredAbout; author: string | null; attached: string[] }> = await this.dataSource.query(
      `SELECT m."about", m."author_user_id" AS "author",
         ARRAY(SELECT a."value"->>'rootId' FROM jsonb_array_elements(m."attachments") a WHERE a."value" ? 'rootId' AND NOT a."value" ? 'about') AS "attached"
       FROM "chat_messages" m WHERE m."chat_id" = $1 AND m."about" IS NOT NULL AND m."delivery_state" IS DISTINCT FROM 'removed'`,
      [chat.id],
    );
    if (!rows.length) return [];
    const [roots, sources, accounts] = await Promise.all([
      this.shareRoots.reader(chat.workspaceId, userId, undefined, chat.id),
      this.sourceUses.reader(chat.workspaceId, userId),
      this.pluginUses.reader(chat.workspaceId, userId),
    ]);
    const seen = await this.aboutKinds.visible(rows.map(({ about, author }) => ({ about, own: author === userId })), { workspaceId: chat.workspaceId, userId, roots, sources, accounts });
    return rows.filter((_row, at) => seen[at]).map(({ about, attached }) => ({ ...about.uses, attached }));
  }

  /**
   * The share roots the chat used, with how many of its parts used each: attachments, what messages
   * are about (one with its message's attachments when one of them is there too), steps and agents'
   * messages. The records of what a run was told, or its recall returned (`recall.used`), aren't
   * parts anyone sees, so they count only with `records`: what was used, not what will be hidden.
   */
  async roots(chat: ChatRef, teams: readonly TeamRoot[], abouts: readonly AboutUse[], options: { records?: boolean } = {}): Promise<Map<string, number>> {
    const [attachments, steps, messages, legacy] = (await Promise.all([
      // The file a message is about, which nobody attached, counts there.
      this.dataSource.query(
        `SELECT a."value"->>'rootId' AS "root", count(*)::int AS "items"
         FROM "chat_messages" m, jsonb_array_elements(m."attachments") a
         WHERE m."chat_id" = $1 AND a."value" ? 'rootId' AND NOT a."value" ? 'about' AND m."delivery_state" IS DISTINCT FROM 'removed' GROUP BY 1`,
        [chat.id],
      ),
      this.dataSource.query(
        `SELECT u."root"::text AS "root", count(*)::int AS "items"
         FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id", unnest(rr."roots") AS u("root")
         WHERE r."chat_id" = $1 AND rr."kind" = 'step' AND ($3::boolean OR rr."ref" <> $2) GROUP BY 1`,
        [chat.id, RECALL_USE_REF, options.records === true],
      ),
      this.dataSource.query(
        `SELECT u."root"::text AS "root", count(*)::int AS "items"
         FROM "chat_messages" m, unnest(m."source_roots") AS u("root")
         WHERE m."chat_id" = $1 GROUP BY 1`,
        [chat.id],
      ),
      this.dataSource.query(
        `SELECT m."author_user_id" AS "person", count(*)::int AS "items" FROM "chat_messages" m
         WHERE m."chat_id" = $1 AND ${UNPLACED} AND m."author_user_id" IS NOT NULL GROUP BY 1`,
        [chat.id],
      ),
    ])) as [RootCount[], RootCount[], RootCount[], Array<{ person: string; items: number }>];
    const used = new Map<string, number>();
    const add = (root: string, items: number) => used.set(root, (used.get(root) ?? 0) + items);
    for (const row of [...attachments, ...steps, ...messages]) if (isUuid(row.root)) add(row.root, row.items);
    for (const about of abouts) for (const root of about.roots) if (isUuid(root) && !about.attached.includes(root)) add(root, 1);
    for (const row of legacy) for (const root of await this.shareRoots.rootsOf(chat.workspaceId, row.person, teams)) add(root, row.items);
    return used;
  }

  /**
   * The share roots the chat only listed (contracts/chat-sharing.md, "The workspace map"): ones a
   * run's workspace map showed, or a `workspace_map` call counts as used, and nothing else of the
   * chat used. Listing names a folder (and what the map says of it) without reading anything in
   * it, so the start card words such folders apart (HelperShareCheckService). Anything else counts
   * as a use: an attachment (a My files attachment shares the map's row), what a message is about,
   * any other step or card of the chat's runs, and an agent's message its own run doesn't account
   * for (one with no run here, or saved before chats could be shared). `teams`: the workspace's, for
   * those old messages.
   */
  async listedOnly(chat: ChatRef, teams: readonly TeamRoot[], abouts: readonly AboutUse[]): Promise<Set<string>> {
    const [recorded, legacy] = (await Promise.all([
      this.dataSource.query(
        `WITH "recorded" AS (
           SELECT u."root"::text AS "root",
             bool_and(
               (rr."seq" = $2 AND rr."ref" = $3)
               OR (rr."kind" = 'step' AND EXISTS (
                 SELECT 1 FROM "run_events" e
                 WHERE e."run_id" = rr."run_id" AND e."seq" = rr."seq" AND e."type" = 'step.started'
                   AND e."data"->'tool'->>'server' = $4 AND e."data"->'tool'->>'name' = $5))
             ) AS "listed"
           FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id", unnest(rr."roots") AS u("root")
           WHERE r."chat_id" = $1 GROUP BY 1
         ), "elsewhere" AS (
           SELECT lower(a."value"->>'rootId') AS "root"
           FROM "chat_messages" m, jsonb_array_elements(m."attachments") a
           WHERE m."chat_id" = $1 AND a."value" ? 'rootId' AND NOT a."value" ? 'about' AND m."delivery_state" IS DISTINCT FROM 'removed'
           UNION
           SELECT u."root"::text FROM "chat_messages" m, unnest(m."source_roots") AS u("root")
           WHERE m."chat_id" = $1
             AND (m."role" <> 'assistant' OR NOT EXISTS (SELECT 1 FROM "runs" r WHERE r."id" = m."run_id" AND r."chat_id" = $1))
         )
         SELECT rec."root" FROM "recorded" rec
         WHERE rec."listed" AND NOT EXISTS (SELECT 1 FROM "elsewhere" el WHERE el."root" = rec."root")`,
        [chat.id, MAP_ROOTS_SEQ, MAP_ROOTS_REF, OTTERFLO_SERVER, MAP_TOOL],
      ),
      this.dataSource.query(
        `SELECT DISTINCT m."author_user_id" AS "person" FROM "chat_messages" m
         WHERE m."chat_id" = $1 AND ${UNPLACED} AND m."author_user_id" IS NOT NULL`,
        [chat.id],
      ),
    ])) as [Array<{ root: string }>, Array<{ person: string }>];
    const listed = new Set(recorded.map((row) => row.root).filter(isUuid));
    for (const about of abouts) for (const root of about.roots) listed.delete(root);
    // Agents' messages with no roots on record count as every folder their person can open now, as in `roots`.
    for (const row of listed.size ? legacy : []) for (const root of await this.shareRoots.rootsOf(chat.workspaceId, row.person, teams)) listed.delete(root);
    return listed;
  }

  /**
   * The data source uses of the chat's steps, of what its messages are about and of agents'
   * messages, one list per part: a step's own with what its run's calls ran as on the same sources,
   * a message's as recorded (or, from before they were, every source its person can query now).
   * `records`: as in `roots`.
   */
  async sources(chat: ChatRef, sources: readonly SourceFacts[], abouts: readonly AboutUse[], options: { records?: boolean } = {}): Promise<SourceUse[][]> {
    const [steps, messages] = (await Promise.all([
      this.dataSource.query(
        `SELECT rr."run_id", rr."sources" FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id"
         WHERE r."chat_id" = $1 AND rr."kind" = 'step' AND cardinality(rr."sources") > 0 AND ($3::boolean OR rr."ref" <> $2)`,
        [chat.id, RECALL_USE_REF, options.records === true],
      ),
      this.dataSource.query(
        `SELECT "source_uses", "author_user_id" FROM "chat_messages"
         WHERE "chat_id" = $1 AND "role" = 'assistant' AND ("source_uses" IS NULL OR cardinality("source_uses") > 0)`,
        [chat.id],
      ),
    ])) as [Array<{ run_id: string; sources: string[] }>, Array<{ source_uses: string[] | null; author_user_id: string | null }>];
    const calls = await this.sourceUses.callsOfRuns([...new Set(steps.map((row) => row.run_id))]);
    const parts: SourceUse[][] = steps.map((row) => {
      const own = usesOfKeys(row.sources);
      const looked = new Set(own.map((use) => use.sourceId));
      return [...own, ...(calls.get(row.run_id) ?? []).filter((use) => looked.has(use.sourceId))];
    });
    for (const about of abouts) if (about.sources.length) parts.push(usesOfKeys(about.sources));
    const legacy = new Map<string, Promise<SourceUse[]>>();
    for (const row of messages) {
      if (row.source_uses) {
        parts.push(usesOfKeys(row.source_uses));
      } else if (row.author_user_id) {
        const person = row.author_user_id;
        if (!legacy.has(person)) legacy.set(person, this.sourceUses.personUses(chat.workspaceId, person, sources));
        parts.push(await legacy.get(person)!);
      }
    }
    return parts;
  }

  /**
   * The app accounts the chat's parts used, with how many used each: plugin calls' steps, approval
   * cards, what messages are about and agents' messages (contracts/chat-sharing.md, "Plugins"). The
   * calls' own records (`plugin.used`) aren't parts anyone sees, so they count only with `calls`:
   * what was used, not what will be hidden.
   */
  async accounts(chat: ChatRef, abouts: readonly AboutUse[], options: { calls?: boolean } = {}): Promise<Map<string, number>> {
    const rows: Array<{ account: string; items: number }> = await this.dataSource.query(
      `SELECT x."account", sum(x."items")::int AS "items" FROM (
         SELECT p."account"::text AS "account", count(*) AS "items"
         FROM "run_roots" rr JOIN "runs" r ON r."id" = rr."run_id", unnest(rr."plugins") AS p("account")
         WHERE r."chat_id" = $1 AND ($3::boolean OR rr."ref" <> $2) GROUP BY 1
         UNION ALL
         SELECT p."account"::text, count(*) FROM "chat_messages" m, unnest(m."plugin_uses") AS p("account")
         WHERE m."chat_id" = $1 AND m."role" = 'assistant' GROUP BY 1
       ) x GROUP BY 1`,
      [chat.id, PLUGIN_USE_REF, options.calls === true],
    );
    const used = new Map(rows.map((row) => [row.account, row.items]));
    for (const about of abouts) for (const account of about.accounts) if (isUuid(account)) used.set(account, (used.get(account) ?? 0) + 1);
    return used;
  }
}
