import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import type { Author } from '../../storage/lib/storage.types.js';
import { type TaskChange, TaskChangeHooks } from '../../tasks/services/task-change-hooks.js';
import { AUTOMATION_AGENT_ID, DEBOUNCE_MS, type EventKind, type EventTrigger, type FiringChange, LIMITS, type Trigger } from '../lib/automation-types.js';
import { matchesFolder } from '../lib/glob.js';
import { AutomationFoldersService, type Reach } from './automation-folders.service.js';

/** A change an event trigger may hear: a file's, from the change stream, or a task's, from the task index. */
export interface AutomationChange {
  workspaceId: string;
  rootId: string;
  nodeId: string;
  path: string;
  kind: EventKind;
  version: number | null;
  by: Author | null;
  at: string;
  task?: { id: string | null; title: string; from: string | null; to: string | null };
}

/** A storage change event (contracts/change-events.md), as automations read it. */
export interface StreamChange {
  workspaceId: string;
  nodeId?: unknown;
  rootId?: unknown;
  kind?: unknown;
  nodeKind?: unknown;
  path?: unknown;
  version?: unknown;
  by?: unknown;
  at?: unknown;
}

const FILE_KINDS: Record<string, EventKind> = {
  create: 'file.created',
  update: 'file.updated',
  restore: 'file.updated',
  // A file that moved or was renamed counts as changed at its new path.
  rename: 'file.updated',
  move: 'file.updated',
  delete: 'file.deleted',
};

/** How far a run's changes may fall outside its life and still count as its: as RunChangesService counts them. */
const SLACK_SECONDS = 60;

interface Candidate {
  id: string;
  owner_id: string;
  team_id: string;
  project_id: string | null;
  triggers: Trigger[];
  team_name: string;
  project_path: string | null;
}

/**
 * Event triggers (contracts/automations.md, "Event"): changes in an automation's folder that its
 * triggers listen to, its owner could see, and no automation's run made, go into the
 * automation's open debounce window. The scheduler closes the window, in one firing.
 */
@Injectable()
export class AutomationEventsService implements OnModuleInit {
  private readonly logger = new Logger(AutomationEventsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly folders: AutomationFoldersService,
    private readonly taskHooks: TaskChangeHooks,
  ) {}

  onModuleInit(): void {
    this.taskHooks.add((change) => this.taskChanged(change));
  }

  /** A storage change event from `otterflo:changes`. Folders' events, and anything that isn't a change, are left out. */
  async streamChanged(event: StreamChange): Promise<void> {
    if (event.nodeKind !== 'file' || typeof event.path !== 'string' || !isUuid(event.rootId) || !isUuid(event.nodeId)) return;
    const kind = typeof event.kind === 'string' ? FILE_KINDS[event.kind] : undefined;
    if (!kind) return;
    await this.changed({
      workspaceId: event.workspaceId,
      rootId: event.rootId,
      nodeId: event.nodeId,
      path: event.path,
      kind,
      version: typeof event.version === 'number' ? event.version : null,
      by: authorOf(event.by),
      at: typeof event.at === 'string' ? event.at : new Date().toISOString(),
    });
  }

  /** A task file the index stored: new to it, or with another status. */
  async taskChanged(change: TaskChange): Promise<void> {
    await this.changed({
      workspaceId: change.workspaceId,
      rootId: change.rootId,
      nodeId: change.nodeId,
      path: change.path,
      kind: change.created ? 'task.created' : 'task.status_changed',
      version: change.version,
      by: change.by,
      at: change.at,
      task: { id: change.taskId, title: change.title, from: change.from, to: change.to },
    }).catch((error: unknown) => {
      // No automations table yet (the migration hasn't run): nothing can hear it.
      if ((error as { driverError?: { code?: string } })?.driverError?.code === '42P01') return [];
      throw error;
    });
  }

  /** Puts a change into the window of each automation that hears it. Returns their ids. */
  async changed(change: AutomationChange, now: Date = new Date()): Promise<string[]> {
    const candidates: Candidate[] = await this.dataSource.query(
      `SELECT a."id", a."owner_id", a."team_id", a."project_id", a."triggers", t."name" AS "team_name", p."path" AS "project_path"
       FROM "automations" a
       JOIN "teams" t ON t."id" = a."team_id"
       LEFT JOIN "project_index" p ON p."id" = a."project_id"
       WHERE a."workspace_id" = $1 AND t."root_id" = $2 AND a."state" = 'active' AND a."triggers" @> '[{"kind": "event"}]'::jsonb`,
      [change.workspaceId, change.rootId],
    );
    const hearing = candidates.flatMap((candidate) => {
      // A project folder that is gone matches nothing: the next firing pauses the automation.
      if (candidate.project_id && !candidate.project_path) return [];
      const folder = candidate.project_path ?? `/${candidate.team_name}`;
      const trigger = candidate.triggers.find((t): t is EventTrigger => t.kind === 'event' && hears(t, change, folder));
      return trigger ? [{ candidate, trigger }] : [];
    });
    if (!hearing.length) return [];
    if (await this.madeByAutomation(change)) return [];
    const reaches = new Map<string, Reach>();
    const added: string[] = [];
    for (const { candidate, trigger } of hearing) {
      const reach = reaches.get(candidate.owner_id) ?? (await this.folders.reach(change.workspaceId, candidate.owner_id));
      reaches.set(candidate.owner_id, reach);
      // A change its owner couldn't see never fires it.
      if (!this.folders.canRead(reach, candidate.team_id)) continue;
      await this.addToWindow(candidate.id, trigger.id, toFiringChange(change), now);
      added.push(candidate.id);
    }
    return added;
  }

  /**
   * Loop guard: whether an automation made this change, itself (its task) or through a run it
   * started. A change made with a run's storage token names its run (`by.runId`, from the
   * token's `run` claim): it is an automation's exactly when that run is. A change with an agent
   * and no run id (from before runs were recorded, or made with a token minted before) falls back
   * to the old rule: its person's with its agent, from a minute before a run was made until a
   * minute after its run-ended listeners finished. That fallback fails closed: when another run of
   * that person and agent overlaps, its changes don't fire automations either.
   */
  private async madeByAutomation(change: AutomationChange): Promise<boolean> {
    const agent = change.by?.agent;
    if (!agent) return false;
    if (agent.id === AUTOMATION_AGENT_ID) return true;
    // Runs act for people: an author that isn't a person (Otterflo itself) is no run's.
    if (!isUuid(change.by?.userId)) return false;
    const runId = change.by?.runId;
    if (isUuid(runId)) {
      const runs: Array<{ automated: boolean }> = await this.dataSource.query(
        `SELECT "automation_id" IS NOT NULL AS "automated" FROM "runs" WHERE "id" = $1 AND "workspace_id" = $2`,
        [runId, change.workspaceId],
      );
      if (runs[0]) return runs[0].automated;
      // A run this workspace has no record of: decide as for a change without a run id.
    }
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "runs"
       WHERE "workspace_id" = $1 AND "automation_id" IS NOT NULL AND "started_by" = $2 AND "agent"->>'id' = $3
         AND "created_at" <= $4::timestamptz + make_interval(secs => $5)
         AND COALESCE("ended_hook_at", now()) >= $4::timestamptz - make_interval(secs => $5)
       LIMIT 1`,
      [change.workspaceId, change.by!.userId, agent.id, change.at, SLACK_SECONDS],
    );
    return rows.length > 0;
  }

  /**
   * Opens the automation's window (closing in DEBOUNCE_MS), or adds the change to the one open.
   * A change delivered twice is listed once; at most LIMITS.changesListed are listed, and `total`
   * counts every one.
   */
  private async addToWindow(automationId: string, triggerId: string, change: FiringChange, now: Date): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO "automation_pending" ("automation_id", "trigger_id", "opened_at", "fire_at", "changes", "total")
       VALUES ($1, $2, $3, $4, jsonb_build_array($5::jsonb), 1)
       ON CONFLICT ("automation_id") DO UPDATE SET
         "changes" = CASE
           WHEN "automation_pending"."changes" @> jsonb_build_array(jsonb_build_object('key', $6::text)) THEN "automation_pending"."changes"
           WHEN jsonb_array_length("automation_pending"."changes") >= $7 THEN "automation_pending"."changes"
           ELSE "automation_pending"."changes" || jsonb_build_array($5::jsonb) END,
         "total" = "automation_pending"."total" +
           CASE WHEN "automation_pending"."changes" @> jsonb_build_array(jsonb_build_object('key', $6::text)) THEN 0 ELSE 1 END`,
      [automationId, triggerId, now, new Date(now.getTime() + DEBOUNCE_MS), JSON.stringify(change), change.key, LIMITS.changesListed],
    );
  }
}

/** Whether an event trigger hears a change in its automation's folder. */
export function hears(trigger: EventTrigger, change: AutomationChange, folder: string): boolean {
  if (!trigger.on.includes(change.kind)) return false;
  if (change.task && trigger.status && !(change.task.to && trigger.status.includes(change.task.to))) return false;
  return matchesFolder(change.path, folder, trigger.path);
}

export function authorOf(value: unknown): Author | null {
  if (!value || typeof value !== 'object') return null;
  const by = value as { userId?: unknown; name?: unknown; agent?: unknown; runId?: unknown };
  if (typeof by.userId !== 'string') return null;
  const agent = by.agent && typeof by.agent === 'object' ? (by.agent as { id?: unknown; name?: unknown }) : null;
  return {
    userId: by.userId,
    name: typeof by.name === 'string' ? by.name : '',
    agent: agent && typeof agent.id === 'string' ? { id: agent.id, name: typeof agent.name === 'string' ? agent.name : agent.id } : null,
    runId: isUuid(by.runId) ? by.runId : null,
  };
}

/** Who made a change, as people read it: "Claude Code for Priya Shah". */
const byText = (by: Author | null) => (by ? (by.agent ? `${by.agent.name} for ${by.name}` : by.name) : null);

function toFiringChange(change: AutomationChange): FiringChange {
  return {
    key: `${change.kind}:${change.nodeId}:${change.version ?? ''}:${change.task?.to ?? ''}`,
    kind: change.kind,
    path: change.path,
    ...(change.task
      ? { taskId: change.task.id ?? undefined, title: change.task.title, ...(change.kind === 'task.status_changed' ? { from: change.task.from } : {}), to: change.task.to }
      : {}),
    by: byText(change.by),
    at: change.at,
  };
}
