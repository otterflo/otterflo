import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, unavailable } from '../../common/lib/errors.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { RunDto } from '../../runs/dto/runs.dto.js';
import type { StartTaskRunDto } from '../../runs/dto/task-runs.dto.js';
import { turnedOffMessage } from '../../runs/lib/agents-catalog.js';
import { isActiveStatus, type RunModel } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import { type HandoffEvent, sentLine, summarize } from '../../run-locations/lib/handoff.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { macAgentOf } from '../../runners/lib/runner-types.js';
import { type MoveCarry, MoveCarryService } from '../../swarms/services/move-carry.service.js';
import {
  carryOnNote,
  CLAUDE_CODE_PROVIDER,
  cloudModel,
  FROM_OTTERFLO_ITSELF,
  macOnlyAgent,
  noCloudAgent,
  noCloudModel,
  NOT_WAITING_FOR_A_MAC,
  ONLY_THE_PERSON_MOVES_IT,
} from '../lib/finish-in-cloud.js';

/** How long the stop of the Mac's run may take to be stored before the cloud run starts. */
const STOP_WAIT_MS = 10_000;

/**
 * "Finish in Otterflo cloud" (W119; contracts/remote-runners.md, "When the Mac is away"): a run
 * waiting for its person's Mac stops, and a new run carries it on in Otterflo cloud, on the
 * workspace's keys. Only for the run's own person, only when the cloud can run its agent, and
 * never for an agent that runs only on the Mac (Antigravity).
 */
@Injectable()
export class FinishInCloudService {
  constructor(
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly availability: AgentAvailabilityService,
    private readonly settings: AgentSettingsService,
    private readonly providers: ModelProvidersService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly carry: MoveCarryService,
  ) {}

  async finish(actor: Actor, runId: string): Promise<RunDto> {
    if (actor.apiKey || actor.run) throw forbidden(FROM_OTTERFLO_ITSELF);
    // Anyone who can't see the run gets 404 here, as for every run.
    const { run } = await this.runs.findForActor(actor, runId, 'see');
    if (run.startedBy !== actor.userId) throw forbidden(ONLY_THE_PERSON_MOVES_IT);
    if (run.sandbox?.kind !== 'mac' || run.finishedAt || !isActiveStatus(run.status)) throw conflict(NOT_WAITING_FOR_A_MAC);
    const macName = run.sandbox.name || 'your Mac';
    // An agent Otterflo cloud never runs on the person's sign-in (Antigravity), whatever the registry says.
    if (macAgentOf(run.agent.harness)?.cloud === false) throw invalid(macOnlyAgent(run.agent.name, macName));
    // Checked before anything changes: when the cloud can't run it, the run keeps waiting.
    const model = await this.cloudModelFor(run, macName);
    // What holds the run goes with it (contracts/run-locations.md, "What a move carries"); a helper it
    // can't carry (one on its person's plan, as a Mac's are) stops instead.
    const planned = await this.carry.of(run);
    if ('cannot' in planned) return this.carry.stopInstead(actor, run, 'Otterflo cloud', planned.cannot);
    // A handoff: the cloud run carries it on, and takes the messages people sent it (contracts/agent-runs.md, "Messages while a run works").
    await this.runs.stop(actor, run.id, undefined, undefined, { handoff: true });
    await this.stopped(run.id);
    const sent = sentLine(summarize(await this.sentMessages(run.id)).messages);
    const note = sent ? `${carryOnNote(macName, run.agent.name)} ${sent}` : carryOnNote(macName, run.agent.name);
    let created: RunDto;
    let carried: MoveCarry | null = null;
    try {
      // Read again now the old run stopped: a helper's slice counts its whole spend, and its next slice is reserved.
      carried = await this.carry.afterStop(run, 'Otterflo cloud');
      if (run.kind === 'task' && run.taskId) {
        // A run in Ask goes on asking (contracts/agent-runs.md, "Ask").
        const input: StartTaskRunDto = { agent: run.agent.id, model, mode: run.mode, ...(run.permissionMode === 'ask' ? { permissionMode: 'ask' as const } : {}), budget: carried.budget };
        created = await this.taskRuns.start(actor, run.taskId, input, run.workspaceId, {
          extraInstruction: note,
          carriesOn: run.id,
          ...(carried.routine ? { routine: carried.routine } : {}),
          ...(carried.ownFolderOnly ? { ownFolderOnly: true } : {}),
          ...(carried.tree ? { helper: carried.tree } : {}),
        });
      } else {
        if (!run.chatId) throw conflict(NOT_WAITING_FOR_A_MAC);
        created = await this.runs.start({
          workspaceId: run.workspaceId,
          kind: 'chat',
          startedBy: actor,
          instruction: `${run.instruction}\n\n${note}`,
          tellsOf: await this.movedFrom(run.id),
          repeats: run.id,
          agent: run.agent.id,
          model,
          budget: carried.budget,
          mode: run.mode,
          permissionMode: run.permissionMode,
          chatId: run.chatId,
          messageId: run.messageId,
          routine: carried.routine,
          writeScope: carried.writeScope,
          myFiles: carried.myFiles,
        });
      }
    } catch (error) {
      await this.carry.failed(run, carried);
      // Nothing carries it on: what its person sent it while it worked stays in the chat, as a stop leaves it.
      await this.runs.handOffMessages(run, null).catch(() => undefined);
      throw error;
    }
    await this.carry.started(actor, run, created);
    if (run.kind === 'task' && run.taskId) return created;
    // The message now names the run that answers it, so the chat shows the cloud run there.
    if (run.messageId) {
      await this.dataSource.query(`UPDATE "chat_messages" SET "run_id" = $1 WHERE "id" = $2 AND "run_id" = $3`, [created.id, run.messageId, run.id]);
    }
    await this.runs.handOffMessages(run, created.id);
    return created;
  }

  /** The run this one was moved from, whose words its instruction still repeats, or null. */
  private async movedFrom(runId: string): Promise<string | null> {
    const rows: Array<{ moved_from: string | null }> = await this.dataSource.query(`SELECT "moved_from" FROM "run_placements" WHERE "run_id" = $1`, [runId]);
    return rows[0]?.moved_from ?? null;
  }

  /** The messages people sent the run while it worked that it got (`message.delivered`), oldest first, for the note. */
  private async sentMessages(runId: string): Promise<HandoffEvent[]> {
    return this.dataSource.query(`SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'message.delivered' ORDER BY "seq" LIMIT 200`, [runId]);
  }

  /** The model the cloud run would use: 400, saying what is missing, when its agent can't run there. */
  private async cloudModelFor(run: Run, macName: string): Promise<RunModel> {
    const [agent, settings, models] = await Promise.all([
      this.availability.find(run.agent.id),
      this.settings.resolved(run.workspaceId),
      this.providers.models(run.workspaceId),
    ]);
    if (!agent || !agent.available || !agent.harness) throw invalid(noCloudAgent(run.agent.name, macName));
    if (settings.disabledAgents.includes(agent.id)) throw invalid(turnedOffMessage(agent.name));
    // The agent's own provider: Anthropic for Claude Code, OpenAI for Codex.
    const provider = agent.modelProviders[0] ?? CLAUDE_CODE_PROVIDER;
    const model = cloudModel(settings.defaultModel, models, provider);
    if (!model) throw invalid(noCloudModel(macName, agent.name, provider));
    return model;
  }

  /** Waits for the Mac run's stop to be stored, so a new run may start on its task or chat. */
  private async stopped(runId: string): Promise<void> {
    const deadline = Date.now() + STOP_WAIT_MS;
    for (;;) {
      const rows: Array<{ status: string }> = await this.dataSource.query(`SELECT "status" FROM "runs" WHERE "id" = $1`, [runId]);
      if (!rows[0] || !isActiveStatus(rows[0].status)) return;
      if (Date.now() > deadline) throw unavailable('The run on the Mac is stopping. Try Finish in Otterflo cloud again in a moment.');
      await sleep(100);
    }
  }
}
