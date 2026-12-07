import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, forbidden } from '../../common/lib/errors.js';
import { Run } from '../../runs/entities/run.entity.js';
import { BUILT_IN_AGENT_ID } from '../../runs/lib/agents-catalog.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import { ACTIVE_RUN_STATUSES, type RunMode } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import { ToolRulesService } from '../../tool-rules/services/tool-rules.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { FixStartedDto, StartFixDto } from '../dto/fixes.dto.js';
import { FIX_MAX_MINUTES, fixInstruction } from '../lib/fix-instruction.js';
import { FileProblemsService } from './file-problems.service.js';

/** The rule key that turns Fix with agent off (contracts/agent-runs.md, "Rule keys"). */
export const FIX_RULE = 'fix_file';

/**
 * Starts on one file take turns on a Postgres advisory lock, so two at once can't both pass the
 * check. The first key of the two-key form ("offx"), apart from the task runs' ("ofrt").
 */
const FIX_LOCK = 0x6f66_6678;

/**
 * Fix with agent (contracts/agent-runs.md, "Fix with agent"): a run of the built-in agent that
 * repairs one file that reads as broken, for the person who asked, in Accept edits, kept to that
 * file, for 2 minutes, on the workspace's fast model. One at a time per file.
 */
@Injectable()
export class FixesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly toolRules: ToolRulesService,
    private readonly settings: AgentSettingsService,
    private readonly runs: RunsService,
    private readonly problems: FileProblemsService,
  ) {}

  async start(actor: Actor, workspaceId: string, input: StartFixDto): Promise<FixStartedDto> {
    await this.access.membership(actor, workspaceId);
    // Off hides the button; a workspace's Off holds over a person's own rule (mergeRules).
    if (ruleForTool(FIX_RULE, await this.toolRules.rulesFor(workspaceId, actor.userId), false) === 'off') {
      throw forbidden('Fix with agent is turned off in this workspace.');
    }
    const problem = await this.problems.find(actor, workspaceId, input.path);
    // Accept edits, or the workspace's highest mode when that is lower: its one save asks nothing then.
    const { maxRunMode } = await this.settings.resolved(workspaceId);
    const mode: RunMode = modeRank('accept_edits') <= modeRank(maxRunMode) ? 'accept_edits' : maxRunMode;
    const prepared = await this.runs.prepare({
      workspaceId,
      kind: 'fix',
      startedBy: actor,
      instruction: fixInstruction(problem),
      agent: BUILT_IN_AGENT_ID,
      mode,
      budget: { maxMinutes: FIX_MAX_MINUTES },
      fast: true,
      writeScope: { rootId: problem.rootId, path: problem.path, file: true, nodeId: problem.nodeId },
      chargeTeamId: await this.teamOf(workspaceId, problem.rootId),
    });
    const outcome = await this.dataSource.transaction(async (tx): Promise<{ created: Run } | { busy: Run }> => {
      await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [FIX_LOCK, `${workspaceId}:${problem.nodeId}`]);
      const busy = await this.activeFix(workspaceId, problem.nodeId, tx);
      return busy ? { busy } : { created: await this.runs.insert(prepared, tx) };
    });
    if ('busy' in outcome) {
      const person = await this.runs.personName(outcome.busy, actor);
      throw conflict(`${outcome.busy.agent.name} is already fixing ${problem.path} for ${person}. Wait for it to finish.`, { runId: outcome.busy.id });
    }
    await this.runs.enqueue(outcome.created);
    return { runId: outcome.created.id };
  }

  /** The fix still going on a file, if any. */
  private async activeFix(workspaceId: string, nodeId: string, manager: EntityManager): Promise<Run | null> {
    return manager
      .createQueryBuilder(Run, 'r')
      .where(`r.workspaceId = :workspaceId AND r.kind = 'fix' AND r.status IN (:...statuses)`, { workspaceId, statuses: [...ACTIVE_RUN_STATUSES] })
      .andWhere(`r.write_scope ->> 'nodeId' = :nodeId`, { nodeId })
      .orderBy('r.createdAt', 'DESC')
      .getOne();
  }

  /** The team whose folder holds the file: a fix run charges it (contracts/spend.md). */
  private async teamOf(workspaceId: string, rootId: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.dataSource.query(`SELECT "id" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2`, [workspaceId, rootId]);
    return rows[0]?.id ?? null;
  }
}
