import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, IsNull } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { conflict, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { Run } from '../../runs/entities/run.entity.js';
import { rowToRun } from '../../runs/lib/run-mapper.js';
import { isActiveStatus, type RunBudget, type RunTurnEnded, type TurnAnswer } from '../../runs/lib/run-types.js';
import { type HistoryEntry, RunContextParts } from '../../runs/services/run-context-parts.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { WaitingRuns, type WakingMessage } from '../../runs/services/waiting-runs.js';
import { SwarmHelper } from '../entities/swarm-helper.entity.js';
import { SwarmMessage } from '../entities/swarm-message.entity.js';
import { Swarm } from '../entities/swarm.entity.js';
import { cut, messagesPrompt, type WakeHelper, wakeText } from '../lib/helper-instruction.js';
import { decideTurn, HELPERS_WAIT_HOURS, wakeDue } from '../lib/helper-state.js';
import { canLead } from '../lib/leading.js';
import { RUN_FOLLOW_UP, RUN_WAITING_HELPERS, RUN_WOKEN } from '../lib/swarm-events.js';
import { type HelperState, isEndedHelper, isGoingHelper, type SwarmContext, type TurnEndedInput, type WakeReason } from '../lib/swarm-types.js';
import { RoutineHelperLimits } from './swarm-seams.js';
import { SwarmViewsService } from './swarm-views.service.js';
import { TurnCards } from './turn-cards.js';

/** Prompts a lead got from the API, kept for its history: at most this many, each cut to this. */
const KEPT_PROMPTS = 20;
const PROMPT_CHARS = 8_000;
/** A woken lead's earlier turns in its history: their texts cut to this. */
const TURN_CHARS = 8_000;

/** What a transaction decided, to write once it committed. */
interface TurnEffects {
  events: Array<{ runId: string; type: typeof RUN_WAITING_HELPERS | typeof RUN_WOKEN | typeof RUN_FOLLOW_UP; data: Record<string, unknown> }>;
  /** Helpers whose views go in `run.woken`, read after the commit. */
  woken?: { leadRunId: string; swarmId: string; reason: WakeReason; turn: number };
}

/**
 * A lead's turns (contracts/agent-swarms.md, "Waiting and waking"): `turn-ended` answers the runner
 * at the end of every prompt of a run whose context has `swarm` (finish, prompt again, or park), the
 * API wakes a parked lead when its helpers have news, a message comes, or it waited too long, and the
 * run context gets its `swarm`, a woken lead's earlier turns and a lead's own budget.
 */
@Injectable()
export class SwarmTurnsService implements OnModuleInit {
  private readonly logger = new Logger(SwarmTurnsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runs: RunsService,
    private readonly streams: RunStreamsService,
    private readonly views: SwarmViewsService,
    private readonly contextParts: RunContextParts,
    private readonly waitingRuns: WaitingRuns,
    private readonly settings: AgentSettingsService,
    private readonly routineLimits: RoutineHelperLimits,
    private readonly ledger: LedgerService,
    // A run that asked its person with a card waits for the answer as a lead does (contracts/agent-swarms.md, "Asking the person").
    private readonly turnCards: TurnCards,
  ) {}

  onModuleInit(): void {
    this.contextParts.set('swarm', (run) => this.contextOf(run));
    this.contextParts.set('budget', (run) => this.leadBudget(run));
    this.contextParts.setHistory((run, base, about) => this.historyOf(run, base, about));
    this.waitingRuns.set((runId, message) => this.wake(runId, 'message', message));
  }

  /**
   * `turn-ended`: `{ next: "finish" }`, `{ next: "prompt", text }` (messages from its lead, or a
   * lead's news from its helpers) or `{ next: "park" }` (helpers still going). The same `turn` again
   * answers the same; an older one is `409`. Decided under the run's and the swarm's row locks, so a
   * helper ending at the same moment is either seen here or wakes the parked lead after.
   */
  async turnEnded(runId: string, input: TurnEndedInput): Promise<TurnAnswer> {
    if (!isUuid(runId)) throw notFound('Run not found.');
    const at = new Date();
    const { answer, effects } = await this.dataSource.transaction(async (tx) => {
      const rows: Array<Record<string, unknown>> = await tx.query(`SELECT * FROM "runs" WHERE "id" = $1 FOR UPDATE`, [runId]);
      if (!rows[0]) throw notFound('Run not found.');
      const run = rowToRun(rows[0]);
      if (run.finishedAt) throw conflict('This run has ended, so it takes no more turns.');
      const last = run.turnEnded;
      if (last && input.turn === last.turn) return { answer: last.answer, effects: null };
      if (last && input.turn < last.turn) throw conflict(`Turn ${input.turn} was answered already: this run is at turn ${last.turn}.`);
      const decided = isActiveStatus(run.status) ? await this.decide(tx, run, input, at) : { answer: { next: 'finish' } as TurnAnswer, effects: null };
      const turnEnded: RunTurnEnded = {
        turn: input.turn,
        answer: decided.answer,
        at: at.toISOString(),
        ...(input.usage.workingSeconds !== undefined ? { workingSeconds: input.usage.workingSeconds } : {}),
      };
      const park = decided.answer.next === 'park';
      await tx.query(`UPDATE "runs" SET "turn_ended" = $2${park ? `, "status" = 'waiting_helpers'` : ''}, "updated_at" = now() WHERE "id" = $1`, [
        run.id,
        JSON.stringify(turnEnded),
      ]);
      // A waiting lead holds nothing: its turn's spend is charged and what it borrowed and didn't spend goes back (contracts/spend.md, "A parked lead holds nothing").
      if (park) await this.ledger.park(run.id, input.spentCents, tx);
      return decided;
    });
    if (effects) await this.write(effects);
    // An answer to its card that came while it worked reaches it now, and wakes it.
    if (answer.next === 'park') await this.turnCards.parked(runId).catch((error: unknown) => this.logger.warn(`Run ${runId}: answers to its cards not delivered yet: ${String(error)}`));
    return answer;
  }

  /** The decision for a run at work, inside the transaction. */
  private async decide(tx: EntityManager, run: Run, input: TurnEndedInput, at: Date): Promise<{ answer: TurnAnswer; effects: TurnEffects | null }> {
    // A helper's messages from its lead come first.
    // Its helper by the run's own swarm and task: a run a move started before its row names it is the helper's too.
    const helperRow = run.swarmId && run.taskId ? await tx.findOne(SwarmHelper, { where: { swarmId: run.swarmId, taskId: run.taskId } }) : null;
    const messages = helperRow ? await tx.find(SwarmMessage, { where: { helperId: helperRow.id, deliveredAt: IsNull() }, order: { createdAt: 'ASC' } }) : [];
    const swarm = await tx.findOne(Swarm, { where: { leadRunId: run.id }, lock: { mode: 'pessimistic_write' } });
    const helpers = swarm ? await tx.find(SwarmHelper, { where: { swarmId: swarm.id }, order: { position: 'ASC' } }) : [];
    const waits = helpers.length ? await this.views.waitStates(helpers) : null;
    const wait = swarm?.wakeUntil ? { until: swarm.wakeUntil, helpers: swarm.wakeHelpers } : null;
    const cards = swarm ? await this.turnCards.waiting(run.id) : 0;
    const decision = decideTurn({ messages: messages.length, helpers: waits, wait, cards });

    if (decision.next === 'messages') {
      await tx.query(`UPDATE "swarm_messages" SET "delivered_at" = now() WHERE "id" = ANY($1::uuid[])`, [messages.map((message) => message.id)]);
      const text = messagesPrompt(messages.map((message) => ({ from: message.from.agent.name, text: message.text })));
      return {
        answer: { next: 'prompt', text },
        effects: {
          events: messages.map((message) => ({
            runId: run.id,
            type: RUN_FOLLOW_UP,
            data: { from: { runId: message.from.runId, agent: message.from.agent }, text: message.text, mode: message.mode },
          })),
        },
      };
    }
    if (!swarm) return { answer: { next: 'finish' }, effects: null };
    if (decision.next === 'results') {
      // Its news now, as the next prompt: what a wake would give it, without a park.
      const turn = input.turn + 1;
      const text = await this.wakeTextFor(helpers, 'helpers', null, undefined, isChatLead(run));
      await this.delivered(tx, swarm, helpers, { reason: 'helpers', text, turn }, at);
      return {
        answer: { next: 'prompt', text },
        effects: { events: [], woken: { leadRunId: run.id, swarmId: swarm.id, reason: 'helpers', turn } },
      };
    }
    if (decision.next === 'park') {
      const going = (waits ?? []).filter((helper) => isGoingHelper(helper.state)).map((helper) => helper.helper);
      // What it waits for: its last wait_for_helpers, else every helper going.
      const wanted = swarm.wakeHelpers?.filter((id) => going.includes(id)) ?? [];
      const until = swarm.wakeUntil ?? 'all';
      const helpersWaited = wanted.length ? wanted : going;
      await tx.update(Swarm, { id: swarm.id }, { waitingSince: at, wakeUntil: until, wakeHelpers: helpersWaited, wakeRequestedAt: null, turn: input.turn });
      return {
        answer: { next: 'park' },
        effects: { events: [{ runId: run.id, type: RUN_WAITING_HELPERS, data: { helpers: helpersWaited, until, turn: input.turn } }] },
      };
    }
    await tx.update(Swarm, { id: swarm.id }, { turn: input.turn });
    return { answer: { next: 'finish' }, effects: null };
  }

  /** A lead got its helpers' news: their results are read, its wait is over, and the prompt is kept for its history. */
  private async delivered(tx: EntityManager, swarm: Swarm, helpers: readonly SwarmHelper[], wake: { reason: WakeReason; text: string; turn: number }, at: Date): Promise<void> {
    const unread = helpers.filter((helper) => isEndedHelper(helper.state) && !helper.resultReadAt).map((helper) => helper.id);
    if (unread.length) await tx.query(`UPDATE "swarm_helpers" SET "result_read_at" = $2 WHERE "id" = ANY($1::uuid[])`, [unread, at]);
    // `quoted`: its helpers' words are quoted in it (helper-instruction.ts), so its history may replay it.
    const prompts = [...(swarm.prompts ?? []), { turn: wake.turn, text: cut(wake.text, PROMPT_CHARS).text, quoted: true }].slice(-KEPT_PROMPTS);
    await tx.update(Swarm, { id: swarm.id }, { wake, turn: wake.turn, prompts, waitingSince: null, wakeUntil: null, wakeHelpers: null, wakeRequestedAt: at });
  }

  /**
   * Wakes a lead waiting for its helpers (contracts/agent-swarms.md, "Waiting and waking"): back to
   * `queued`, `run.woken` with what it carries, and queued where it ran. Only a lead still
   * `waiting_helpers` is woken, once, so it is safe to repeat. A message from its chat wakes it with
   * the message. Returns whether it woke it.
   */
  async wake(leadRunId: string, reason: WakeReason, message?: WakingMessage | null): Promise<boolean> {
    if (!isUuid(leadRunId)) return false;
    const at = new Date();
    const woken = await this.dataSource.transaction(async (tx) => {
      const swarm = await tx.findOne(Swarm, { where: { leadRunId }, lock: { mode: 'pessimistic_write' } });
      const result: unknown[] = await tx.query(
        `UPDATE "runs" SET "status" = 'queued', "claimed_at" = NULL, "woken_at" = $2, "updated_at" = now()
         WHERE "id" = $1 AND "status" = 'waiting_helpers' RETURNING *`,
        [leadRunId, at],
      );
      // UPDATE … RETURNING answers [rows, count].
      const updated = (Array.isArray(result[0]) ? result[0] : result) as Array<Record<string, unknown>>;
      if (!updated[0]) return null;
      const run = rowToRun(updated[0]);
      if (!swarm) return { run, effects: null };
      const helpers = await tx.find(SwarmHelper, { where: { swarmId: swarm.id }, order: { position: 'ASC' } });
      const turn = swarm.turn + 1;
      const text = await this.wakeTextFor(helpers, reason, message, reason === 'timeout' ? HELPERS_WAIT_HOURS : undefined, isChatLead(run));
      await this.delivered(tx, swarm, helpers, { reason, text, turn }, at);
      return { run, effects: { events: [], woken: { leadRunId, swarmId: swarm.id, reason, turn } } satisfies TurnEffects };
    });
    if (!woken) return false;
    if (woken.effects) await this.write(woken.effects);
    try {
      await this.runs.enqueue(woken.run);
    } catch (error) {
      // The run failed as any run that can't be queued does; its helpers are stopped by its end.
      this.logger.warn(`Lead ${leadRunId} was woken but could not be queued: ${String(error)}`);
    }
    return true;
  }

  /** Wakes a lead waiting for its helpers when they have news for it. Safe to repeat. */
  async wakeIfDue(leadRunId: string): Promise<boolean> {
    const rows: Array<{ status: string; swarm_id: string | null; wake_until: string | null; wake_helpers: string[] | null }> = await this.dataSource.query(
      `SELECT r."status", s."id" AS "swarm_id", s."wake_until", s."wake_helpers" FROM "runs" r LEFT JOIN "swarms" s ON s."lead_run_id" = r."id" WHERE r."id" = $1`,
      [leadRunId],
    );
    const row = rows[0];
    if (!row || row.status !== 'waiting_helpers' || !row.swarm_id) return false;
    const helpers = await this.views.rowsOf(row.swarm_id);
    const wait = row.wake_until ? { until: row.wake_until as 'all' | 'any', helpers: row.wake_helpers } : null;
    if (!wakeDue(wait, await this.views.waitStates(helpers))) return false;
    return this.wake(leadRunId, 'helpers');
  }

  /**
   * The wake text from a swarm's helpers: the news of those that ended unread, and the states of those
   * still going. A chat lead's ends asking it to post what it decided (its helpers' reports are in its chat).
   */
  private async wakeTextFor(helpers: readonly SwarmHelper[], reason: WakeReason, message?: WakingMessage | null, waitedHours?: number, chat = false): Promise<string> {
    const states = await this.views.states(helpers);
    const listed: WakeHelper[] = helpers
      .filter((helper) => !isEndedHelper(helper.state) || !helper.resultReadAt)
      .map((helper) => ({
        helper: helper.taskId,
        title: helper.title,
        state: (states.get(helper.id) ?? helper.state) as HelperState,
        result: isEndedHelper(helper.state) && helper.result ? helper.result : null,
      }));
    return wakeText({ reason, helpers: listed, message: message ? { from: message.from, text: message.text } : null, waitedHours, chat });
  }

  /** Writes what a decision changed, once committed: the runs' events, and a wake's `run.woken` with its helpers as they are. */
  private async write(effects: TurnEffects): Promise<void> {
    for (const event of effects.events) await this.streams.appendEvent(event.runId, event.type, event.data);
    if (effects.woken) {
      const helpers = await this.views.views(await this.views.rowsOf(effects.woken.swarmId));
      await this.streams.appendEvent(effects.woken.leadRunId, RUN_WOKEN, { reason: effects.woken.reason, helpers, turn: effects.woken.turn });
    }
  }

  /** The run context's `swarm`: a lead (a run that may start helpers, or does), a helper, or null. */
  async contextOf(run: Run): Promise<SwarmContext | null> {
    const settings = await this.settings.helpers(run.workspaceId);
    const routineMax = run.routineId ? await this.routineLimits.maxHelpers(run.routineId) : null;
    const canStartHelpers = canLead(run, settings, routineMax) === null;
    const [helperRow, swarm] = await Promise.all([
      // By the run's own swarm and task, so a run started before its helper's row names it (a move's) still gets its scope.
      run.swarmId && run.taskId ? this.dataSource.getRepository(SwarmHelper).findOne({ where: { swarmId: run.swarmId, taskId: run.taskId } }) : Promise.resolve(null),
      this.dataSource.getRepository(Swarm).findOne({ where: { leadRunId: run.id } }),
    ]);
    if (!helperRow && !swarm && !canStartHelpers) return null;
    const lead = helperRow ? await this.dataSource.getRepository(Swarm).findOne({ where: { id: helperRow.swarmId } }) : null;
    return {
      role: helperRow ? 'helper' : 'lead',
      depth: run.depth ?? 0,
      canStartHelpers,
      ...(helperRow ? { helper: { leadAgent: lead?.leadAgent.name ?? 'your lead', scope: helperRow.scope, combine: helperRow.combine } } : {}),
      ...(swarm?.wake && run.wokenAt ? { wake: swarm.wake } : {}),
    };
  }

  /**
   * A lead's own budget (contracts/agent-swarms.md, "Runner protocol"): what its pool has left for its
   * own work, past what it spent already and its helpers' slices and spend. The runner counts a claim
   * from zero, so this is what is left, not the whole.
   */
  async leadBudget(run: Run): Promise<RunBudget | undefined> {
    const swarm = await this.dataSource.getRepository(Swarm).findOne({ where: { leadRunId: run.id } });
    if (!swarm) return undefined;
    const helpers = await this.views.rowsOf(swarm.id);
    if (!helpers.length) return undefined;
    const { left } = await this.views.pool(swarm, helpers);
    return { maxCostCents: Math.max(1, left.costCents), maxMinutes: Math.max(1, left.minutes) };
  }

  /**
   * A woken lead's history (contracts/agent-swarms.md, "Runner protocol"): the conversation before
   * the run, then the run's own turns: each prompt as `user` (the first with the lines for what its
   * messages are about), each turn's last text as `assistant`, with the titles of its steps. The turn
   * it wakes for is prompted with `wake.text`, not here.
   */
  async historyOf(run: Run, base: HistoryEntry[], about: readonly string[] = []): Promise<HistoryEntry[]> {
    if (!run.wokenAt) return base;
    const swarm = await this.dataSource.getRepository(Swarm).findOne({ where: { leadRunId: run.id } });
    if (!swarm) return base;
    const rows: Array<{ type: string; data: Record<string, unknown> }> = await this.dataSource.query(
      `SELECT "type", "data" FROM "run_events" WHERE "run_id" = $1 AND "type" IN ('message.completed', 'post.created', 'step.started', 'run.woken') ORDER BY "seq" LIMIT 5000`,
      [run.id],
    );
    const person = await this.runs.personName(run);
    return [...base, ...turnsHistory({ instruction: run.instruction, about, agent: run.agent.name, person, events: rows, prompts: swarm.prompts ?? [], current: swarm.wake?.turn ?? null })];
  }
}

/**
 * A prompt kept before helpers' reports were quoted, as its history replays it: their words were
 * pasted in as they were, and could pose as the person, so they aren't repeated.
 */
export const OLD_PROMPT = 'Otterflo woke you with news from your helpers. Read what they brought back with get_helper_result.';

/**
 * A run's own turns as history entries: the first prompt (its instruction, then the lines for what
 * its messages are about), then for each turn its texts and step titles, then the prompt the API gave
 * for the next turn. The turn being started now (`current`) is left out: its prompt is the wake's text.
 */
export function turnsHistory(input: {
  instruction: string;
  about?: readonly string[];
  agent: string;
  person: string;
  events: ReadonlyArray<{ type: string; data: Record<string, unknown> }>;
  prompts: ReadonlyArray<{ turn: number; text: string; quoted?: boolean }>;
  current: number | null;
}): HistoryEntry[] {
  const entries: HistoryEntry[] = [{ role: 'user', content: [cut(input.instruction, TURN_CHARS).text, ...(input.about ?? [])].join('\n\n'), name: input.person }];
  let texts: string[] = [];
  let steps: string[] = [];
  let turn = 1;
  const closeTurn = () => {
    const said = texts.join('\n\n').trim();
    const stepLine = steps.length ? `Steps: ${steps.slice(-30).join(', ')}` : '';
    const content = [said, stepLine].filter(Boolean).join('\n\n');
    if (content) entries.push({ role: 'assistant', content: cut(content, TURN_CHARS).text, name: input.agent });
    texts = [];
    steps = [];
  };
  for (const event of input.events) {
    if (event.type === 'message.completed' || event.type === 'post.created') {
      if (typeof event.data.text === 'string' && event.data.text.trim()) texts.push(event.data.text.trim());
    } else if (event.type === 'step.started') {
      if (typeof event.data.title === 'string' && event.data.title.trim()) steps.push(event.data.title.trim());
    } else if (event.type === 'run.woken') {
      closeTurn();
      turn = typeof event.data.turn === 'number' ? event.data.turn : turn + 1;
      if (turn === input.current) break;
      const prompt = input.prompts.find((entry) => entry.turn === turn);
      const content = !prompt ? 'Otterflo woke you with news from your helpers.' : prompt.quoted ? prompt.text : OLD_PROMPT;
      entries.push({ role: 'user', content, name: 'Otterflo' });
    }
  }
  if (turn !== input.current) closeTurn();
  return entries;
}

/** A lead whose helpers report in its chat: a chat run (contracts/agent-swarms.md, "A lead that stays"). */
function isChatLead(run: Pick<Run, 'kind' | 'chatId'>): boolean {
  return run.kind === 'chat' && !!run.chatId;
}
