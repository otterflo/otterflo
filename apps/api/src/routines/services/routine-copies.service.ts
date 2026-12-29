import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, In, type Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { RoutineDto } from '../dto/routines.dto.js';
import type { CombineRoutinesDto, CopyGroupDto } from '../dto/routine-lanes.dto.js';
import { Routine } from '../entities/routine.entity.js';
import { asLaneTemplate, type CopyCandidate, copyDifference, groupCopies, LANE_TASK_ACTION, nameWithoutFolder } from '../lib/lanes.js';
import { lockRoutine } from '../lib/routine-lock.js';
import { LIMITS } from '../lib/routine-types.js';
import { byActor, recordVersion } from '../lib/routine-versions.js';
import { RoutineFoldersService, type TeamFolder } from './routine-folders.service.js';
import { RoutinesService } from './routines.service.js';

/**
 * Combining copies (contracts/routines.md, "Combining copies"): a person's routines that differ
 * only by their folder become one routine with a lane per copy; the copies are paused
 * (`combined`), never deleted.
 */
@Injectable()
export class RoutineCopiesService {
  constructor(
    @InjectRepository(Routine) private readonly routines: Repository<Routine>,
    private readonly folders: RoutineFoldersService,
    private readonly routineService: RoutinesService,
  ) {}

  /** The caller's own copies in a workspace, grouped. */
  async combinable(actor: Actor, workspaceId: string): Promise<CopyGroupDto[]> {
    await this.member(actor, workspaceId);
    const teams = await this.folders.teams(workspaceId);
    const own = await this.routines.findBy({ workspaceId, ownerId: actor.userId });
    return groupCopies(own.map((row) => candidateOf(row, teams))).map((group) => ({
      name: group.name,
      routineIds: group.copies.map((copy) => copy.id),
      lanes: group.copies.map((copy) => ({
        routineId: copy.id,
        name: copy.folderName,
        folder: { teamId: copy.teamId, projectId: null, name: copy.folderName, path: `/${copy.folderName}` },
      })),
      instruction: group.instruction,
    }));
  }

  /**
   * Makes the routine with lanes, one per copy, in `folder`, and pauses the copies (`combined`) in
   * the same transaction. The copies must be the caller's, and copies of each other.
   */
  async combine(actor: Actor, workspaceId: string, input: CombineRoutinesDto): Promise<RoutineDto> {
    const ids = [...new Set(input.routineIds)];
    if (ids.length < 2) throw invalid('Combine at least two routines.');
    if (ids.length > LIMITS.lanes) throw invalid(`A routine has at most ${LIMITS.lanes} lanes.`);
    const views = await Promise.all(ids.map((id) => this.routineService.view(actor, id).catch(() => null)));
    if (views.some((view) => !view || view.routine.workspaceId.toLowerCase() !== workspaceId.toLowerCase())) throw notFound('Routine not found.');
    const rows = views.map((view) => view!.routine);
    const theirs = rows.find((row) => row.ownerId !== actor.userId);
    if (theirs) throw forbidden(`${theirs.name} isn't yours, so you can't combine it. Only its owner can.`);
    const teams = await this.folders.teams(workspaceId);
    const copies = rows.map((row) => candidateOf(row, teams)).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const first = copies[0]!;
    for (const other of copies.slice(1)) {
      const why = copyDifference(first, other);
      if (why) throw invalid(`These routines aren't copies of each other: ${why}`);
    }
    const source = rows.find((row) => row.id === first.id)!;
    const action =
      source.action.kind === 'task'
        ? { kind: 'task' as const, title: asLaneTemplate(source.action.title, first.folderName), description: asLaneTemplate(source.action.description, first.folderName), status: source.action.status }
        : { ...LANE_TASK_ACTION };
    return this.routineService.create(
      actor,
      workspaceId,
      {
        name: input.name ?? nameWithoutFolder(first.name, first.folderName),
        description: '',
        folder: { teamId: input.folder.teamId, projectId: input.folder.projectId ?? null },
        agent: { id: source.agent.id, model: { provider: source.agent.model.provider, id: source.agent.model.id }, effort: source.agent.effort ?? null, where: source.agent.where ?? null },
        mode: source.mode,
        // Copies may differ in this: the combined one plans first if any of them did.
        planFirst: rows.some((row) => row.planFirst),
        budget: { maxCostCents: source.budget.maxCostCents, maxMinutes: source.budget.maxMinutes },
        instruction: asLaneTemplate(source.instruction.trim(), first.folderName),
        action,
        triggers: source.triggers.map((trigger) => (trigger.kind === 'schedule' ? { kind: 'schedule' as const, cron: trigger.cron, timeZone: trigger.timeZone } : { kind: 'webhook' as const })),
        limits: { maxRunsPerDay: Math.min(LIMITS.maxRunsPerDay, source.maxRunsPerDay * copies.length) },
        lanes: copies.map((copy) => ({ name: copy.folderName, folder: { teamId: copy.teamId } })),
        keeper: input.keeper ?? null,
      },
      { inTransaction: (tx, saved) => this.pauseCopies(tx, actor, copies, saved) },
    );
  }

  /** 404 unless the caller is a member of the workspace (with a key, the key's). */
  private async member(actor: Actor, workspaceId: string): Promise<void> {
    const missing = notFound('Workspace not found.');
    if (!isUuid(workspaceId)) throw missing;
    if (actor.apiKey && actor.apiKey.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) throw missing;
    if (!(await this.folders.reach(workspaceId, actor.userId)).role) throw missing;
  }

  /** Pauses the copies as combined into `into`, each under its lock, if they are still the caller's and not combined already. */
  private async pauseCopies(tx: EntityManager, actor: Actor, copies: CopyCandidate[], into: Routine): Promise<void> {
    // In the order of their ids, as everything that locks several routines does.
    for (const copy of [...copies].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      await lockRoutine(tx, copy.id);
      const fresh = await tx.findOneBy(Routine, { id: copy.id });
      if (!fresh || fresh.ownerId !== actor.userId) throw conflict(`${copy.name} changed hands meanwhile, so it wasn't combined. Try again.`);
      // `into` was made from what the copy was when it was read.
      if (!fresh.combinedIntoId && fresh.updatedAt.getTime() !== copy.updatedAt.getTime()) throw conflict(`${copy.name} changed meanwhile, so it wasn't combined. Try again.`);
      if (fresh.combinedIntoId) throw conflict(`${copy.name} was combined into another routine meanwhile.`);
      await recordVersion(tx, { routine: fresh, kind: 'paused', reason: 'combined', by: byActor(actor) });
    }
    await tx.update(
      Routine,
      { id: In(copies.map((copy) => copy.id)) },
      { state: 'paused', pausedReason: 'combined', pausedAt: () => 'now()', pausedBy: actor.userId, combinedIntoId: into.id, updatedAt: () => 'now()' } as never,
    );
  }
}

/** A routine as the copy finder reads it: its team folder's name stands for its lane. */
function candidateOf(row: Routine, teams: Map<string, TeamFolder>): CopyCandidate {
  return {
    id: row.id,
    name: row.name,
    ownerId: row.ownerId,
    teamId: row.teamId,
    projectId: row.projectId,
    folderName: teams.get(row.teamId)?.name ?? '',
    instruction: row.instruction,
    action: row.action,
    triggers: row.triggers,
    agent: row.agent,
    mode: row.mode,
    budget: row.budget,
    maxRunsPerDay: row.maxRunsPerDay,
    lanes: row.lanes,
    combinedIntoId: row.combinedIntoId,
    updatedAt: row.updatedAt,
  };
}
