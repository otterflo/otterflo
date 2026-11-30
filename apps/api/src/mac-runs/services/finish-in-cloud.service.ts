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
import type { Run } from '../../runs/entities/run.entity.js';
import { macAgentOf } from '../../runners/lib/runner-types.js';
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
    await this.runs.stop(actor, run.id);
    await this.stopped(run.id);
    const note = carryOnNote(macName, run.agent.name);
    if (run.kind === 'task' && run.taskId) {
      const input: StartTaskRunDto = { agent: run.agent.id, model, mode: run.mode };
      return this.taskRuns.start(actor, run.taskId, input, run.workspaceId, { extraInstruction: note });
    }
    if (!run.chatId) throw conflict(NOT_WAITING_FOR_A_MAC);
    const created = await this.runs.start({
      workspaceId: run.workspaceId,
      kind: 'chat',
      startedBy: actor,
      instruction: `${run.instruction}\n\n${note}`,
      agent: run.agent.id,
      model,
      mode: run.mode,
      chatId: run.chatId,
      messageId: run.messageId,
    });
    // The message now names the run that answers it, so the chat shows the cloud run there.
    if (run.messageId) {
      await this.dataSource.query(`UPDATE "chat_messages" SET "run_id" = $1 WHERE "id" = $2 AND "run_id" = $3`, [created.id, run.messageId, run.id]);
    }
    return created;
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
