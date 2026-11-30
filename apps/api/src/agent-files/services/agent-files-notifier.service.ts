import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { KeyedDebounce } from '../../workspace-map/lib/debounce.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import {
  type AgentFilesReason,
  type AgentFilesTarget,
  generationKey,
  MAX_WAIT_MS,
  type NoteChange,
  QUIET_MS,
  RAISE_GENERATION,
  READ_GENERATION,
  teamNoteRoots,
} from '../lib/notify.js';
import { MeEventsHub } from './me-events.hub.js';

/** What waits to go out for one workspace: each person's latest generation and why. */
type Pending = Map<string, { generation: number; reasons: Set<AgentFilesReason> }>;

/**
 * Keeps people's generated files current (contracts/agents-anywhere.md, "Keeping them current").
 * Each module calls `touch` after a change that alters someone's files commits: it raises the
 * generation of each person it touches (`otterflo:agent-files:gen:<workspaceId>:<userId>`) at
 * once, so their next read sees it, and sends one `agent-files` event per person and burst, once
 * things are quiet for 2 seconds and at most 10 seconds after the first change. `touch` never
 * fails the change that called it: a lost touch costs the app's 30-minute rebuild.
 */
@Injectable()
export class AgentFilesNotifier implements OnModuleDestroy {
  private readonly logger = new Logger(AgentFilesNotifier.name);
  private readonly pending = new Map<string, Pending>();
  private readonly debounce: KeyedDebounce;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly redis: RedisService,
    private readonly hub: MeEventsHub,
  ) {
    this.debounce = new KeyedDebounce((workspaceId) => void this.flush(workspaceId), QUIET_MS, MAX_WAIT_MS);
  }

  onModuleDestroy(): void {
    this.debounce.clear();
  }

  /** A change in `workspaceId` that alters the files of `target`. */
  async touch(workspaceId: string, target: AgentFilesTarget, reason: AgentFilesReason): Promise<void> {
    try {
      if (!isUuid(workspaceId)) return;
      const key = workspaceId.toLowerCase();
      const people = await this.resolve(key, target);
      if (!people.length) return;
      const now = String(Date.now());
      const pipeline = this.redis.client.pipeline();
      for (const userId of people) pipeline.eval(RAISE_GENERATION, 1, generationKey(key, userId), now);
      const replies = (await pipeline.exec()) ?? [];
      const pending = this.pending.get(key) ?? new Map();
      people.forEach((userId, i) => {
        const generation = Number(replies[i]?.[1] ?? 0);
        const entry = pending.get(userId) ?? { generation, reasons: new Set<AgentFilesReason>() };
        entry.generation = Math.max(entry.generation, generation);
        entry.reasons.add(reason);
        pending.set(userId, entry);
      });
      this.pending.set(key, pending);
      this.debounce.touch(key);
    } catch (error) {
      this.logger.warn(`Agent files of ${workspaceId} weren't marked changed (${reason}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** `work`, then a touch once it has succeeded: for a change that commits in `work`. */
  async after<T>(work: Promise<T>, workspaceId: string, target: AgentFilesTarget, reason: AgentFilesReason): Promise<T> {
    const result = await work;
    await this.touch(workspaceId, target, reason);
    return result;
  }

  /** An app account connected, reconnected or changed: its person's files, or everyone's for a workspace account. */
  async touchAccount(accountId: string, reason: AgentFilesReason): Promise<void> {
    if (!isUuid(accountId)) return;
    const rows: Array<{ workspace_id: string; owner_user_id: string | null }> = await this.db
      .query(`SELECT "workspace_id", "owner_user_id" FROM "plugin_accounts" WHERE "id" = $1`, [accountId])
      .catch(() => []);
    const account = rows[0];
    if (account) await this.touch(account.workspace_id, account.owner_user_id ? [account.owner_user_id] : 'everyone', reason);
  }

  /** Storage change events: a team folder's top AGENTS.md changed for its team's people. */
  async teamNotesChanged(entries: readonly StreamEntry[]): Promise<void> {
    const events = entries.map((entry) => (Array.isArray(entry?.[1]) ? parseChangeEntry(entry[1]) : null)).filter((event): event is NonNullable<typeof event> => !!event);
    for (const [workspaceId, roots] of teamNoteRoots(events as unknown as NoteChange[])) await this.touch(workspaceId, { roots }, 'team_instructions');
  }

  /** A person's generation in a workspace now (started the first time it is read). */
  async generation(workspaceId: string, userId: string): Promise<number> {
    return Number(await this.redis.client.eval(READ_GENERATION, 1, generationKey(workspaceId, userId), String(Date.now())));
  }

  /** The workspaces a person is in, with their generation there: what a reconnect that missed events rebuilds. */
  async generationsOf(userId: string): Promise<Array<{ workspaceId: string; generation: number }>> {
    if (!isUuid(userId)) return [];
    const rows: Array<{ workspace_id: string }> = await this.db.query(`SELECT "workspace_id" FROM "workspace_members" WHERE "user_id" = $1 ORDER BY "created_at"`, [userId]);
    return Promise.all(rows.map(async (row) => ({ workspaceId: row.workspace_id, generation: await this.generation(row.workspace_id, userId) })));
  }

  /** Sends what waits for a workspace: one event per person. */
  private async flush(workspaceId: string): Promise<void> {
    const pending = this.pending.get(workspaceId);
    this.pending.delete(workspaceId);
    if (!pending?.size) return;
    await this.hub.publish(
      'agent-files',
      [...pending].map(([userId, entry]) => ({ userId, data: { workspaceId, generation: entry.generation, reasons: [...entry.reasons].sort() } })),
    );
  }

  /** The people a target names, each still in the workspace (or named outright, as someone who just left). */
  private async resolve(workspaceId: string, target: AgentFilesTarget): Promise<string[]> {
    if (target === 'everyone') return this.members(workspaceId);
    if (Array.isArray(target)) return unique(target as readonly string[]);
    const scoped = target as Exclude<AgentFilesTarget, 'everyone' | readonly string[]>;
    const people = new Set(unique(scoped.people ?? []));
    const teams = (scoped.teams ?? []).filter(isUuid);
    const roots = (scoped.roots ?? []).filter(isUuid);
    if (teams.length || roots.length) for (const userId of await this.teamPeople(workspaceId, teams, roots)) people.add(userId);
    return [...people];
  }

  private async members(workspaceId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.db.query(`SELECT "user_id" FROM "workspace_members" WHERE "workspace_id" = $1`, [workspaceId]);
    return unique(rows.map((row) => row.user_id));
  }

  /** Who can open these team folders: everyone for General, else the team's members and the owners and admins. */
  private async teamPeople(workspaceId: string, teamIds: string[], rootIds: string[]): Promise<string[]> {
    const teams: Array<{ id: string; is_general: boolean }> = await this.db.query(
      `SELECT "id", "is_general" FROM "teams" WHERE "workspace_id" = $1 AND ("id" = ANY($2::uuid[]) OR "root_id" = ANY($3::uuid[]))`,
      [workspaceId, teamIds, rootIds],
    );
    if (!teams.length) return [];
    if (teams.some((team) => team.is_general)) return this.members(workspaceId);
    const rows: Array<{ user_id: string; role: string; in_team: boolean }> = await this.db.query(
      `SELECT m."user_id", m."role",
              EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."user_id" = m."user_id" AND tm."team_id" = ANY($2::uuid[])) AS "in_team"
       FROM "workspace_members" m WHERE m."workspace_id" = $1`,
      [workspaceId, teams.map((team) => team.id)],
    );
    return unique(rows.filter((row) => row.in_team || primaryRole(row.role) !== 'member').map((row) => row.user_id));
  }
}

const unique = (ids: readonly string[]) => [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];
