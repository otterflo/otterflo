import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentSettingsService } from '../../../agent-settings/services/agent-settings.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../../common/lib/errors.js';
import { PLAN_FIRST_NOT_HERE, PLAN_FIRST_NOT_HERE_REASON, planFirstGoesTo } from '../../../plans/lib/plan-words.js';
import { cleanPushed, cleanUnpushed } from '../../../runs/lib/run-event-data.js';
import { WorkspaceAccessService } from '../../../workspaces/services/workspace-access.service.js';
import { isUuid } from '../../../common/lib/ids.js';
import { cloudModel, noCloudModel } from '../../../mac-runs/lib/finish-in-cloud.js';
import { NO_MACHINE, ROUTINES_NEVER_ON_A_PLAN } from '../../../machines/lib/machine-types.js';
import { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import type { RunDto } from '../../../runs/dto/runs.dto.js';
import type { StartTaskRunDto } from '../../../runs/dto/task-runs.dto.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import { isActiveStatus, type RunModel, type RunWhere } from '../../../runs/lib/run-types.js';
import { RunsService } from '../../../runs/services/runs.service.js';
import { type MoveCarry, MoveCarryService } from '../../../swarms/services/move-carry.service.js';
import { TaskRunsService } from '../../../runs/services/task-runs.service.js';
import type { InboxRunPlaceDto } from '../../dto/run-locations.dto.js';
import type { MovedRunsDto } from '../dto/run-moves.dto.js';
import { type HandoffEvent, handoffNote, type MovedCode, summarize } from '../../lib/handoff.js';
import { billingWords, parseWhere, type Place, placementCost, sameWhere } from '../../lib/places.js';
import {
  type AllowedBy,
  askSentence,
  type FallbackReason,
  locationOf,
  movingAskSentence,
  type NotPushed,
  refOf,
  type RunLocation,
  type RunWaiting,
  waitingSentence,
} from '../../lib/placement.js';
import { presence, RUNNER_PLACE_COLUMNS, type RunnerPlaceRow } from '../../lib/runner-rows.js';
import { PlacesService } from '../../services/places.service.js';
import { RunLocationSettingsService } from '../../services/run-location-settings.service.js';
import { RunLocationsService } from '../../services/run-locations.service.js';
import { RunOrdersService } from '../../services/run-orders.service.js';

/** How long the stop of the old run may take to be stored before the new one starts. */
const STOP_WAIT_MS = 10_000;
/**
 * How long a place that answers has to commit, push and end the old run before the new one starts
 * (contracts/github.md, "Moving keeps the code").
 */
export const MOVE_PUSH_WAIT_MS = 60_000;
/** The events a handoff note reads, newest first. */
const HANDOFF_EVENTS = 2_000;

export const MOVE_FROM_OTTERFLO = 'Move a run from Otterflo itself, signed in: not with an API key or from an agent.';
export const ONLY_THE_PERSON_MOVES = 'Only the person this run works for can move it.';
export const NOT_WAITING_FOR_A_PLACE = "This run isn't waiting for a place.";

/** Who asks for a move: the person, or the API acting as them (its own moves). */
export interface MoveOptions {
  /** The API's own move (`whenAway: move`): `setting` when the person's `whenItCosts: allow` let it cost. */
  allowedBy?: AllowedBy;
}

/**
 * Moving a run (contracts/run-locations.md, "While it works: moving"): Finish in Otterflo cloud for
 * any place. The old run stops, as its person; a new run on the same task or chat carries it on at
 * the new place with a handoff note built from the old run's events (no model call). Only the run's
 * own person, signed in, moves it; the API's own moves go through here acting as them.
 */
@Injectable()
export class RunMovesService {
  /** How long a move waits for the old place to save the code: MOVE_PUSH_WAIT_MS (tests shorten it). */
  pushWaitMs = MOVE_PUSH_WAIT_MS;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly places: PlacesService,
    private readonly orders: RunOrdersService,
    private readonly settings: RunLocationSettingsService,
    private readonly locations: RunLocationsService,
    private readonly agentSettings: AgentSettingsService,
    private readonly providers: ModelProvidersService,
    private readonly access: WorkspaceAccessService,
    private readonly carry: MoveCarryService,
  ) {}

  async move(actor: Actor, runId: string, where: string, options: MoveOptions = {}): Promise<RunDto> {
    if (actor.apiKey || actor.run) throw forbidden(MOVE_FROM_OTTERFLO);
    // Anyone who can't see the run gets 404 here, as for every run.
    const { run } = await this.runs.findForActor(actor, runId, 'see');
    if (run.startedBy !== actor.userId) throw forbidden(ONLY_THE_PERSON_MOVES);
    if (run.finishedAt || !isActiveStatus(run.status) || !run.runnerId) throw conflict(NOT_WAITING_FOR_A_PLACE);
    const target = parseWhere(where);
    if (!target) throw invalid(`You can't send this run to ${where}.`);
    // An agent another run started never reaches a person's own place (contracts/run-locations.md, "Guards").
    this.carry.checkPlace(run, target.kind);
    // A person's cloud machine (contracts/agent-runs.md, "Which runs"): as a start, never a routine's run.
    if (target.kind === 'machine' && run.routineId) throw forbidden(ROUTINES_NEVER_ON_A_PLAN);
    // A run that plans first, as a start would be (contracts/agent-runs.md, "Plan first"): refused before the old run stops.
    const planFirst = run.planStatus === 'planning';
    if (planFirst && !planFirstGoesTo(target.kind)) throw invalid(PLAN_FIRST_NOT_HERE, PLAN_FIRST_NOT_HERE_REASON);
    const from = await this.currentPlace(run);
    if (sameWhere(from.location.where, where)) throw invalid(`This run is on ${from.location.name} already.`);
    const asker = await this.orders.askerFor(actor, run.workspaceId);
    const settings = await this.settings.of(run.workspaceId);
    const { places, overage } = await this.places.fill(asker, settings, [{ where }], run.agent.id);
    const place = places[0];
    if (!place && target.kind === 'machine') throw invalid(NO_MACHINE);
    if (!place || place.state === 'off') throw invalid(place?.reason ?? `You can't send this run to ${where}.`);
    if (place.state !== 'ready' && place.state !== 'busy') throw invalid(place.reason ?? `${place.name} can't take this run now.`);
    // Checked before anything changes: when the new place can't run it, the run keeps waiting.
    const model = await this.modelFor(run, place, from.location.name);
    const cost = placementCost(from.location.billing, place.billing, overage);
    const summary = summarize(await this.handoffEvents(run.id));
    // A helper the move can't carry stops instead, before anything else changes (contracts/agent-swarms.md, "Where helpers run").
    const planned = await this.carry.of(run);
    if ('cannot' in planned) return this.carry.stopInstead(actor, run, place.name, planned.cannot);
    // A place that can still answer (a server, an awake Mac) saves the code first: it commits and
    // pushes the conversation's branches, then ends the run (contracts/github.md, "Moving keeps
    // the code"). An away place can't: its stop is a plain one.
    const answers = from.reason === 'moved';
    await this.runs.stop(actor, run.id, { where: place.where, name: place.name }, answers ? { from: from.location.name } : undefined);
    await this.stopped(run.id, from.location.name);
    const code = answers ? await this.savedCode(run, from.location.name) : null;
    const note = handoffNote({ agentName: run.agent.name, fromName: from.location.name, reason: from.reason, summary, code: code?.note ?? null });
    const startWhere = (place.kind === 'cloud' ? undefined : place.where) as RunWhere | undefined;
    let created: RunDto;
    let carried: MoveCarry | null = null;
    try {
      // Read again now the old run stopped: a helper's slice counts its whole spend, and its next slice is reserved.
      carried = await this.carry.afterStop(run, place.name);
      if (run.kind === 'task' && run.taskId) {
        const input: StartTaskRunDto = {
          agent: run.agent.id,
          ...(model ? { model } : {}),
          mode: run.mode,
          ...(planFirst ? { planFirst: true } : {}),
          // A run in Ask goes on asking (contracts/agent-runs.md, "Ask").
          ...(run.permissionMode === 'ask' ? { permissionMode: 'ask' as const } : {}),
          budget: carried.budget,
          ...(startWhere ? { where: startWhere } : {}),
        };
        created = await this.taskRuns.start(actor, run.taskId, input, run.workspaceId, {
          extraInstruction: note,
          tellsOf: run.id,
          carriesOn: run.id,
          ...(carried.routine ? { routine: carried.routine } : {}),
          ...(carried.ownFolderOnly ? { ownFolderOnly: true } : {}),
          ...(carried.tree ? { helper: carried.tree } : {}),
        });
      } else {
        if (!run.chatId) throw conflict(NOT_WAITING_FOR_A_PLACE);
        created = await this.runs.start({
          workspaceId: run.workspaceId,
          kind: 'chat',
          startedBy: actor,
          instruction: `${run.instruction}\n\n${note}`,
          tellsOf: run.id,
          agent: run.agent.id,
          model,
          budget: carried.budget,
          mode: run.mode,
          planFirst,
          permissionMode: run.permissionMode,
          chatId: run.chatId,
          messageId: run.messageId,
          where: startWhere ?? null,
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
    if (run.kind !== 'task' || !run.taskId) {
      // The message now names the run that answers it, so the chat shows the new run there.
      if (run.messageId) {
        await this.dataSource.query(`UPDATE "chat_messages" SET "run_id" = $1 WHERE "id" = $2 AND "run_id" = $3`, [created.id, run.messageId, run.id]);
      }
      // What its person sent it while it worked, and it didn't get, goes to the run that carries it on
      // (contracts/agent-runs.md, "Messages while a run works").
      await this.runs.handOffMessages(run, created.id);
    }
    const allowedBy: AllowedBy = cost.costs ? (options.allowedBy ?? 'person') : null;
    await this.locations.record(
      { id: created.id, workspaceId: run.workspaceId, startedBy: run.startedBy },
      {
        auto: false,
        location: locationOf(place),
        fallback: {
          from: refOf(from.location),
          reason: 'moved',
          billingChanged: cost.billingChanged,
          allowedBy,
          at: new Date().toISOString(),
          ...(code ? { notPushed: code.notPushed } : {}),
        },
        waiting: null,
        ask: false,
        movedFrom: run.id,
      },
    );
    await this.dataSource.query(`UPDATE "run_placements" SET "waiting" = NULL, "ask" = false, "updated_at" = now() WHERE "run_id" = $1`, [run.id]);
    return created;
  }

  /**
   * Moves several runs to one place (contracts/github.md, "Running several at once"), each by
   * `move`, all at once: each may wait for its old place to save its code. A run that can't move
   * now is skipped with the move's own words.
   */
  async moveMany(actor: Actor, workspaceId: string, runIds: readonly string[], where: string): Promise<MovedRunsDto> {
    if (actor.apiKey || actor.run) throw forbidden(MOVE_FROM_OTTERFLO);
    await this.access.membership(actor, workspaceId);
    const ids = [...new Set(runIds.map((id) => id.toLowerCase()))];
    const result: MovedRunsDto = { moved: [], skipped: [] };
    await Promise.all(
      ids.map(async (runId) => {
        try {
          const run = await this.runs.byId(runId);
          // A run of another workspace reads as one that isn't there, as everywhere.
          if (run && run.workspaceId !== workspaceId) throw notFound('Run not found.');
          result.moved.push({ runId, run: await this.move(actor, runId, where) });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          result.skipped.push({ runId, reason: error.message });
        }
      }),
    );
    // In the order they were asked for.
    const order = (runId: string) => ids.indexOf(runId);
    result.moved.sort((a, b) => order(a.runId) - order(b.runId));
    result.skipped.sort((a, b) => order(a.runId) - order(b.runId));
    return result;
  }

  /** Keep waiting: the run's card leaves Needs you; the run waits on as before. Its person only. */
  async keepWaiting(actor: Actor, runId: string): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden(MOVE_FROM_OTTERFLO);
    const { run } = await this.runs.findForActor(actor, runId, 'see');
    if (run.startedBy !== actor.userId) throw forbidden(ONLY_THE_PERSON_MOVES);
    const updated: unknown[] = await this.dataSource.query(
      `UPDATE "run_placements" SET "kept_waiting_at" = now(), "updated_at" = now() WHERE "run_id" = $1 AND "waiting" IS NOT NULL RETURNING "run_id"`,
      [run.id],
    );
    if (!(Array.isArray(updated[0]) ? (updated[0] as unknown[]) : updated).length || !isActiveStatus(run.status)) throw conflict(NOT_WAITING_FOR_A_PLACE);
  }

  /** The caller's `run_place` cards: their active runs waiting for an away place with something to offer, newest first. */
  async inbox(actor: Actor, workspaceId: string, status: 'open' | 'all' = 'open'): Promise<InboxRunPlaceDto[]> {
    const asker = await this.orders.askerFor(actor, workspaceId);
    const rows: Array<{ run_id: string; kind: 'task' | 'chat'; task_id: string | null; chat_id: string | null; agent: { id: string; name: string }; status: string; claimed_at: Date | null; waiting: RunWaiting; kept_waiting_at: Date | null }> =
      await this.dataSource.query(
        `SELECT p."run_id", r."kind", r."task_id", r."chat_id", r."agent", r."status", r."claimed_at", p."waiting", p."kept_waiting_at"
         FROM "run_placements" p JOIN "runs" r ON r."id" = p."run_id"
         WHERE p."user_id" = $1 AND p."workspace_id" = $2 AND p."waiting" IS NOT NULL AND p."ask"
           AND r."finished_at" IS NULL AND r."status" IN ('queued', 'running', 'waiting_approval')
           AND ($3::boolean OR p."kept_waiting_at" IS NULL)
         ORDER BY p."updated_at" DESC LIMIT 100`,
        [asker.userId, asker.workspaceId, status === 'all'],
      );
    return rows.map((row) => {
      const offer = row.waiting.offers[0];
      const words = offer ? billingWords(offer.billing, { workspaceName: asker.workspaceName }) : '';
      const working = row.claimed_at !== null;
      const kind = offer ? (parseWhere(offer.where)?.kind ?? 'cloud') : 'cloud';
      const message = !offer
        ? waitingSentence(row.waiting.for, row.waiting.reason, null)
        : working
          ? movingAskSentence(row.waiting.for, row.waiting.reason, row.agent.name, { name: offer.name, kind })
          : askSentence(row.waiting.for, row.waiting.reason, { name: offer.name, kind, words });
      return {
        runId: row.run_id,
        kind: 'run_place' as const,
        runKind: row.kind,
        taskId: row.task_id,
        chatId: row.chat_id,
        agent: { id: row.agent.id, name: row.agent.name },
        working,
        waiting: row.waiting,
        message,
        keptWaitingAt: row.kept_waiting_at ? row.kept_waiting_at.toISOString() : null,
      };
    });
  }

  /** Where the run is now, and why it would leave: asleep, offline, or simply moved. */
  private async currentPlace(run: Run): Promise<{ location: RunLocation; reason: FallbackReason }> {
    const fields = (await this.locations.fieldsFor([run])).get(run.id);
    const rows: RunnerPlaceRow[] = run.runnerId ? await this.dataSource.query(`SELECT ${RUNNER_PLACE_COLUMNS('n')} FROM "runners" n WHERE n."id" = $1`, [run.runnerId]) : [];
    const row = rows[0];
    const location = fields?.location ?? { where: `runner:${run.runnerId}`, kind: 'runner' as const, name: row?.name ?? 'A runner', billing: { model: 'keys' as const, compute: 'own' as const } };
    const here = row ? presence(row) : 'offline';
    return { location, reason: here === 'asleep' ? 'asleep' : here === 'offline' ? 'offline' : 'moved' };
  }

  /**
   * The model the new run uses. A Mac or a server uses the person's own CLI's model (prepare sets
   * it). Otterflo cloud and a team server use the workspace's model of the agent's provider, as
   * Finish in Otterflo cloud does: 400 when there is none, and the run keeps waiting.
   */
  private async modelFor(run: Run, place: Place, fromName: string): Promise<RunModel | null> {
    // A Mac's, a server's or a cloud machine's agent uses the model the person's own CLI picks.
    if (place.kind === 'mac' || place.kind === 'server' || place.kind === 'machine') return null;
    if (run.model.id !== 'default') return { provider: run.model.provider, id: run.model.id };
    const [settings, models] = await Promise.all([this.agentSettings.resolved(run.workspaceId), this.providers.models(run.workspaceId)]);
    const model = cloudModel(settings.defaultModel, models, run.model.provider);
    if (!model) throw invalid(noCloudModel(fromName, run.agent.name, run.model.provider));
    return model;
  }

  /** The old run's messages and steps, oldest first, for the handoff note. */
  private async handoffEvents(runId: string): Promise<HandoffEvent[]> {
    const rows: Array<{ type: string; data: Record<string, unknown> }> = await this.dataSource.query(
      `SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 AND "type" IN ('message.delta', 'message.completed', 'step.started', 'message.delivered') ORDER BY "seq" DESC LIMIT $2`,
      [runId, HANDOFF_EVENTS],
    );
    return rows.reverse();
  }

  /**
   * What the old place did with the run's code, once the run ended there or after `pushWaitMs`
   * (contracts/github.md, "Moving keeps the code"): the branches it pushed and those it couldn't,
   * from its `run.finished`. When it didn't answer in time, the branches the run worked on count as
   * not pushed: what it did with them isn't known here.
   */
  private async savedCode(run: Run, placeName: string): Promise<{ note: MovedCode; notPushed: NotPushed[] }> {
    const deadline = Date.now() + this.pushWaitMs;
    let ended = false;
    for (;;) {
      const rows: Array<{ finished_at: Date | null }> = await this.dataSource.query(`SELECT "finished_at" FROM "runs" WHERE "id" = $1`, [run.id]);
      if (!rows[0] || rows[0].finished_at) {
        ended = true;
        break;
      }
      if (Date.now() >= deadline) break;
      await sleep(200);
    }
    const repos = new Map(
      (
        (await this.dataSource.query(`SELECT "id", "repo" FROM "repo_mounts" WHERE "workspace_id" = $1`, [run.workspaceId])) as Array<{ id: string; repo: string }>
      ).map((row) => [row.id, row.repo]),
    );
    if (!ended) {
      const worked: Array<{ mount_id: string }> = await this.dataSource.query(`SELECT "mount_id" FROM "github_task_branches" WHERE "last_run_id" = $1`, [run.id]);
      const notPushed = worked.flatMap((row) => {
        const repo = repos.get(row.mount_id);
        return repo ? [{ mountId: row.mount_id, repo, reason: `${placeName} didn't say in time whether it pushed them.` }] : [];
      });
      return { note: { answered: false, pushed: [], notPushed: [] }, notPushed };
    }
    const finished: Array<{ data: { pushed?: unknown; unpushed?: unknown } }> = await this.dataSource.query(
      `SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.finished' ORDER BY "seq" DESC LIMIT 1`,
      [run.id],
    );
    const pushed = (cleanPushed(finished[0]?.data.pushed) ?? []).flatMap((push) => {
      const repo = repos.get(push.mountId);
      return repo ? [{ repo, branch: push.branch }] : [];
    });
    const notPushed = (cleanUnpushed(finished[0]?.data.unpushed) ?? []).flatMap((entry): NotPushed[] => {
      const repo = repos.get(entry.mountId);
      return repo ? [{ mountId: entry.mountId, repo, reason: entry.reason }] : [];
    });
    return { note: { answered: true, pushed, notPushed: notPushed.map(({ repo }) => ({ repo })) }, notPushed };
  }

  /** Waits for the old run's stop to be stored, so a new run may start on its task or chat. */
  private async stopped(runId: string, placeName: string): Promise<void> {
    if (!isUuid(runId)) return;
    const deadline = Date.now() + STOP_WAIT_MS;
    for (;;) {
      const rows: Array<{ status: string }> = await this.dataSource.query(`SELECT "status" FROM "runs" WHERE "id" = $1`, [runId]);
      if (!rows[0] || !isActiveStatus(rows[0].status)) return;
      if (Date.now() > deadline) throw unavailable(`The run on ${placeName} is stopping. Try moving it again in a moment.`);
      await sleep(100);
    }
  }
}
