import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { displayName } from '../../auth/lib/actor.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import type { ReviewDecision } from '../../file-reviews/entities/file-review.entity.js';
import { type FileReviewState, reviewState } from '../../inbox/lib/review-state.js';
import type { RunFileChanges } from '../../runs/lib/run-types.js';
import type { RoutineResultDto } from '../dto/routine-lanes.dto.js';
import { checkLanedRoutine, firstHolder, isLate, LaneError, resultState } from '../lib/lanes.js';
import type { Action, HandedReason, Keeper, Lane, ResultStatus, SkipReason, Trigger } from '../lib/routine-types.js';
import { type Reach, RoutineFoldersService, type TeamFolder } from './routine-folders.service.js';

/** A `routine_results` row as the results view reads it. */
interface ResultRow {
  id: string;
  firing_id: string;
  lane_id: string | null;
  lane_name: string | null;
  team_id: string | null;
  folder_path: string;
  status: ResultStatus;
  reason: SkipReason | null;
  error: string | null;
  run_id: string | null;
  task_id: string | null;
  keeper_id: string | null;
  holder_id: string | null;
  due_at: Date | null;
  late_at: Date | null;
  handed_at: Date | null;
  handed_why: HandedReason | null;
  created_at: Date;
}

/** A result's run as far as its state and review go. */
interface RunRow {
  id: string;
  status: string;
  started_by: string;
  task_id: string | null;
  finished_at: Date | null;
  changed_files: string[];
  file_changes: RunFileChanges | null;
  review_done_at: Date | null;
}

/** What the routine's lanes and keeper need to be saved: checked against the workspace. */
export interface LaneCheck {
  workspaceId: string;
  ownerReach: Reach;
  /** The routine's own folder: a keeper without lanes must open it. */
  folder: { teamId: string; path: string };
  lanes: readonly Lane[];
  keeper: Keeper | null;
  action: Action;
  triggers: readonly Trigger[];
  maxRunsPerDay: number;
  teams: Map<string, TeamFolder>;
}

/**
 * Lanes and keepers (contracts/routines.md, "Lanes", "Keeper" and "Results"): who may be named
 * where, who holds a result, and results as people see them. Starting lanes is
 * RoutineLaneRunsService's.
 */
@Injectable()
export class RoutineLanesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly folders: RoutineFoldersService,
  ) {}

  // --- checks ----------------------------------------------------------------------------------

  /**
   * Checks lanes and a keeper before they are saved: the shape a routine with lanes needs, each
   * lane's team folder (the owner opens it: 403 otherwise), and each person named (a member who
   * opens the folders they'd keep: 400 otherwise).
   */
  async check(input: LaneCheck): Promise<void> {
    try {
      checkLanedRoutine(input.lanes, input.action, input.triggers, input.maxRunsPerDay);
    } catch (error) {
      if (error instanceof LaneError) throw invalid(error.message);
      throw error;
    }
    if (input.keeper && input.action.kind !== 'task') throw invalid('A keeper reviews the tasks a routine makes, so its action is a task.');
    const pathOf = new Map<string, string>();
    for (const lane of input.lanes) {
      const team = input.teams.get(lane.teamId);
      if (!team) throw invalid(`${lane.name}'s folder is not a team folder of this workspace.`);
      const path = `/${team.name}`;
      pathOf.set(lane.id, path);
      if (!this.folders.canRead(input.ownerReach, team.id)) throw forbidden(`You can't open ${path}, so it can't be a lane of a routine of yours.`);
    }
    const people = [...new Set([...input.lanes.flatMap((lane) => (lane.keeperId ? [lane.keeperId] : [])), ...(input.keeper ? [input.keeper.userId, ...(input.keeper.backupUserId ? [input.keeper.backupUserId] : [])] : [])])];
    if (!people.length) return;
    const known = await this.people(input.workspaceId, people);
    const named = (userId: string) => known.get(userId);
    const member = (userId: string) => {
      const person = named(userId);
      if (!person?.reach.role) throw invalid(`${person?.name ?? 'That person'} is not a member of this workspace.`);
      return person;
    };
    for (const lane of input.lanes) {
      if (!lane.keeperId) continue;
      const person = member(lane.keeperId);
      if (!this.folders.canRead(person.reach, lane.teamId)) throw invalid(`${person.name} can't open ${pathOf.get(lane.id)}, so they can't keep the ${lane.name} lane.`);
    }
    if (!input.keeper) return;
    const keeper = member(input.keeper.userId);
    const keeps = input.lanes.filter((lane) => !lane.keeperId);
    if (!input.lanes.length) {
      if (!this.folders.canRead(keeper.reach, input.folder.teamId)) throw invalid(`${keeper.name} can't open ${input.folder.path}, so they can't keep what this routine makes.`);
    }
    for (const lane of keeps) {
      if (!this.folders.canRead(keeper.reach, lane.teamId)) {
        throw invalid(`${keeper.name} can't open ${pathOf.get(lane.id)}, so they can't keep the ${lane.name} lane. Give that lane a keeper of its own, or pick someone who opens every lane's folder.`);
      }
    }
    if (!input.keeper.backupUserId) return;
    const backup = member(input.keeper.backupUserId);
    const folders = input.lanes.length ? input.lanes.map((lane) => ({ teamId: lane.teamId, path: pathOf.get(lane.id)! })) : [input.folder];
    for (const folder of folders) {
      if (!this.folders.canRead(backup.reach, folder.teamId)) throw invalid(`${backup.name} can't open ${folder.path}, so they can't be the backup.`);
    }
  }

  /** People by id: their name and what they open in the workspace (no role: not a member). */
  private async people(workspaceId: string, userIds: string[], manager?: EntityManager): Promise<Map<string, { name: string; reach: Reach }>> {
    const rows: Array<{ id: string; name: string; email: string }> = await (manager ?? this.dataSource.manager).query(
      `SELECT "id", "name", "email" FROM "users" WHERE "id" = ANY($1::uuid[])`,
      [userIds],
    );
    const found = new Map<string, { name: string; reach: Reach }>();
    for (const row of rows) found.set(row.id, { name: displayName(row), reach: await this.folders.reach(workspaceId, row.id, manager) });
    return found;
  }

  // --- who holds a result ----------------------------------------------------------------------

  /**
   * Who holds a new result for a lane's folder (or the routine's): its keeper when they can take
   * it, else the backup (away), else the owner. Returns the people to record with it.
   */
  async holderFor(
    manager: EntityManager,
    input: { workspaceId: string; ownerId: string; teamId: string; keeperId: string | null; backupId: string | null },
    /** What each person opens, kept across a firing's lanes. */
    reaches: Map<string, Reach> = new Map(),
  ): Promise<{ keeperId: string | null; backupId: string | null; holderId: string; handed: 'away' | null }> {
    const ids = [...new Set([input.keeperId, input.backupId].filter((id): id is string => !!id && id !== input.ownerId))];
    for (const id of ids) if (!reaches.has(id)) reaches.set(id, await this.folders.reach(input.workspaceId, id, manager));
    const canTake = (userId: string) => {
      const reach = reaches.get(userId);
      return !!reach && this.folders.canRead(reach, input.teamId);
    };
    const { holderId, handed } = firstHolder({ keeperId: input.keeperId, backupId: input.backupId, ownerId: input.ownerId, canTake });
    return { keeperId: input.keeperId ?? input.ownerId, backupId: input.backupId, holderId, handed };
  }

  /** Whether a person can still take a result in a folder: a member who opens it. */
  async canTake(workspaceId: string, userId: string, teamId: string | null, manager?: EntityManager): Promise<boolean> {
    if (!teamId) return false;
    const reach = await this.folders.reach(workspaceId, userId, manager);
    return this.folders.canRead(reach, teamId);
  }

  // --- results as people see them --------------------------------------------------------------

  /** The results of these firings, each list in its lanes' order. Firings without results are left out. */
  async resultsOf(firingIds: string[], now: Date = new Date()): Promise<Map<string, RoutineResultDto[]>> {
    const byFiring = new Map<string, RoutineResultDto[]>();
    if (!firingIds.length) return byFiring;
    const rows: ResultRow[] = await this.dataSource.query(
      `SELECT "id", "firing_id", "lane_id", "lane_name", "team_id", "folder_path", "status", "reason", "error", "run_id", "task_id",
              "keeper_id", "holder_id", "due_at", "late_at", "handed_at", "handed_why", "created_at"
       FROM "routine_results" WHERE "firing_id" = ANY($1::uuid[]) ORDER BY "firing_id", "position", "created_at"`,
      [firingIds],
    );
    if (!rows.length) return byFiring;
    const runIds = rows.flatMap((row) => (row.run_id ? [row.run_id] : []));
    const runs: RunRow[] = runIds.length
      ? await this.dataSource.query(
          `SELECT "id", "status", "started_by", "task_id", "finished_at", "changed_files", "file_changes", "review_done_at" FROM "runs" WHERE "id" = ANY($1::uuid[])`,
          [runIds],
        )
      : [];
    const runById = new Map(runs.map((run) => [run.id, run]));
    const holderOf = (row: ResultRow) => row.holder_id ?? (row.run_id ? runById.get(row.run_id)?.started_by : null) ?? null;
    const reviews = await this.reviewsOf(
      rows.flatMap((row) => {
        const run = row.run_id ? runById.get(row.run_id) : undefined;
        const holder = holderOf(row);
        return run?.file_changes && holder ? [{ userId: holder, nodeIds: run.file_changes.files.map((file) => file.nodeId) }] : [];
      }),
    );
    const userIds = [...new Set(rows.flatMap((row) => [row.keeper_id, holderOf(row)].filter((id): id is string => !!id)))];
    const names = await this.namesOf(userIds);
    const person = (userId: string | null) => (userId ? { userId, name: names.get(userId) ?? 'Former member' } : null);
    for (const row of rows) {
      const run = row.run_id ? (runById.get(row.run_id) ?? null) : null;
      const holder = holderOf(row);
      const review =
        run && run.status === 'finished'
          ? reviewState(
              { changedFiles: run.changed_files ?? [], fileChanges: run.file_changes, reviewDoneAt: run.review_done_at },
              holder ? (reviews.get(holder) ?? new Map()) : new Map(),
            )
          : null;
      const state = resultState(row.status, run ? { status: run.status, finishedAt: run.finished_at } : null, !!review?.handledAt);
      const dto: RoutineResultDto = {
        id: row.id,
        firingId: row.firing_id,
        lane: row.lane_id ? { id: row.lane_id, name: row.lane_name ?? '' } : null,
        folder: row.folder_path ? { teamId: row.team_id, name: row.folder_path.split('/').filter(Boolean).at(-1) ?? '', path: row.folder_path } : null,
        state,
        late: isLate(row.late_at, row.due_at, state, now),
        reason: row.reason,
        error: row.error,
        run: run ? { id: run.id, status: run.status } : null,
        taskId: run?.task_id ?? row.task_id,
        keeper: person(row.keeper_id),
        holder: person(holder),
        handedOver: row.handed_at && row.handed_why ? { at: row.handed_at, why: row.handed_why } : null,
        dueAt: row.due_at,
        review: review ? { files: review.files, kept: review.kept, rewound: review.rewound, handledAt: review.handledAt } : null,
        createdAt: row.created_at,
      };
      byFiring.set(row.firing_id, [...(byFiring.get(row.firing_id) ?? []), dto]);
    }
    return byFiring;
  }

  /** Each person's reviews of these files, by node id. */
  private async reviewsOf(wanted: Array<{ userId: string; nodeIds: string[] }>): Promise<Map<string, Map<string, FileReviewState>>> {
    const out = new Map<string, Map<string, FileReviewState>>();
    const userIds = [...new Set(wanted.map((item) => item.userId))];
    const nodeIds = [...new Set(wanted.flatMap((item) => item.nodeIds))];
    if (!userIds.length || !nodeIds.length) return out;
    const rows: Array<{ user_id: string; node_id: string; version: number; decision: ReviewDecision; decided_at: Date }> = await this.dataSource.query(
      `SELECT "user_id", "node_id", "version", "decision", "decided_at" FROM "file_reviews" WHERE "user_id" = ANY($1::uuid[]) AND "node_id" = ANY($2::uuid[])`,
      [userIds, nodeIds],
    );
    for (const row of rows) {
      const mine = out.get(row.user_id) ?? new Map<string, FileReviewState>();
      mine.set(row.node_id, { version: row.version, decision: row.decision, decidedAt: row.decided_at });
      out.set(row.user_id, mine);
    }
    return out;
  }

  /** Display names by user id. */
  async namesOf(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows: Array<{ id: string; name: string; email: string }> = await this.dataSource.query(
      `SELECT "id", "name", "email" FROM "users" WHERE "id" = ANY($1::uuid[])`,
      [[...new Set(userIds)]],
    );
    return new Map(rows.map((row) => [row.id, displayName(row)]));
  }
}
