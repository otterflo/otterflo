import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { redactInput } from '@otterflo/policy';
import type { DataSource } from 'typeorm';
import { rowToApproval, toApprovalDto } from '../../approvals/lib/approval-mapper.js';
import { DECISION_CARD_SQL } from '../../approvals/lib/decision-cards.js';
import type { ApprovalDto, DecideApprovalDto } from '../../approvals/dto/approvals.dto.js';
import type { Approval, ApprovalCard } from '../../approvals/entities/approval.entity.js';
import { DecisionHooks } from '../../approvals/services/decision-hooks.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { ChatAnswers, type TypedMessage } from '../../chats/services/chat-answers.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { AppError, conflict, invalid, unavailable } from '../../common/lib/errors.js';
import { pathInLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';
import type { MergeCardPull } from '../../github/lib/merge-cards.js';
import { type GithubCaller, GithubToolsService } from '../../github/services/github-tools.service.js';
import { normalizePath, ToolError } from '../../mcp/lib/paths.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { isGoingStatus } from '../../runs/lib/run-types.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunSweeps } from '../../runs/services/run-sweeps.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { runCaller } from '../../swarms/lib/helper-caller.js';
import { SwarmTurnsService } from '../../swarms/services/swarm-turns.service.js';
import { SwarmsService } from '../../swarms/services/swarms.service.js';
import { TurnCards } from '../../swarms/services/turn-cards.js';
import type { DecisionToolset } from '../lib/decision-tools.js';
import {
  answerText,
  type AskAbout,
  type AskPersonInput,
  type AskToMergeInput,
  askDetails,
  chosenAnswer,
  mergeAnswer,
  mergeKey,
  questionAbout,
  typedCard,
} from '../lib/decision-words.js';

/** A merge card's pull request is read again when it was read longer ago than this. */
const REFRESH_MS = 30_000;
/** How long a tool waits for its card to be stored, so a close or an answer right after finds it. */
const STORED_WAIT_MS = 5_000;
/** An answer the sweep delivers when its run waits, or ended, and nobody delivered it for this long. */
const LOST_DELIVERY_MS = 60_000;
/** The most cards one run keeps open at once: a run can't fill its person's Inbox. */
export const MAX_OPEN_CARDS = 5;
/** At most this many merge cards are read again per list of cards, the longest unread first; the rest keep what they said. */
const REFRESH_PER_READ = 10;
/** Merge cards read again at once. */
const REFRESH_AT_ONCE = 4;

type DecisionCard = Extract<ApprovalCard, { kind: 'ask_person' | 'ask_to_merge' }>;

/** A decision card's row, with its run's conversation. */
interface CardRow {
  id: string;
  run_id: string;
  tool: 'ask_person' | 'ask_to_merge';
  title: string;
  input: Record<string, unknown>;
  status: string;
  message: string | null;
  card: DecisionCard;
  workspace_id: string;
  requested_for: string;
}

/** Who calls the decision tools: a run, as the MCP server built it from its token. */
export interface DecisionCaller {
  actor: Actor;
  run: () => Promise<Run>;
  /** The run's reach for the GitHub tools (a task run: its team's repos only). */
  github: GithubCaller;
  /** The files the run can open (a task run: its team's folder only). */
  storage: () => Promise<StorageSession>;
}

/**
 * Decision cards (contracts/agent-swarms.md, "Asking the person: decision cards"): a run asks its
 * person with buttons, or asks to merge a pull request, as an approval that holds nothing. The card
 * waits past its run's end; the answer goes back as the person's message (a chat's, which wakes the
 * run waiting there or starts the next; a task run's next prompt or a wake), once. A run whose turn
 * ends with a card open parks as a lead waiting for its agents does (TurnCards).
 */
@Injectable()
export class DecisionCardsService implements OnModuleInit {
  private readonly logger = new Logger(DecisionCardsService.name);
  /** A run's new cards, one at a time (several calls at once, a batch among them), so its count of open cards holds. */
  private readonly asking = new Map<string, Promise<unknown>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hooks: DecisionHooks,
    private readonly turnCards: TurnCards,
    private readonly chatAnswers: ChatAnswers,
    private readonly chats: ChatsService,
    private readonly runs: RunsService,
    private readonly streams: RunStreamsService,
    private readonly taskRuns: TaskRunsService,
    private readonly swarms: SwarmsService,
    private readonly turns: SwarmTurnsService,
    private readonly github: GithubToolsService,
    private readonly sweeps: RunSweeps,
  ) {}

  onModuleInit(): void {
    this.hooks.decide = (actor, approval, input) => this.decide(actor, approval, input);
    this.hooks.refresh = (approvals) => this.refresh(approvals);
    this.turnCards.set(
      (runId) => this.waitingFor(runId),
      (runId) => this.deliverFor({ runId }),
    );
    this.chatAnswers.set((actor, message) => this.typed(actor, message));
    // An answer that waited for its run's end (it worked when the person answered) goes now.
    this.runs.onRunEnded((event) => this.runEnded(event));
    this.sweeps.add('decision-cards', () => this.sweep());
  }

  // --- the tools -------------------------------------------------------------------------------------

  /** ask_person, ask_to_merge and close_card for one run. */
  for(caller: DecisionCaller): DecisionToolset {
    return {
      ask: (input) => this.ask(caller, input),
      askToMerge: (input) => this.askToMerge(caller, input),
      close: (input) => this.close(caller, input),
    };
  }

  private async ask(caller: DecisionCaller, input: AskPersonInput) {
    const run = await caller.run();
    const key = input.id.trim();
    const images = (input.images ?? []).map((image) => ({ path: normalizePath(image.path), ...(image.alt?.trim() ? { alt: image.alt.trim() } : {}) }));
    const labels = input.options.map((option) => option.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) throw new ToolError('Each answer on a card has its own label.');
    const place = input.about ? await this.placeOf(caller, input.about) : null;
    const args: Record<string, unknown> = {
      id: key,
      title: input.title.trim(),
      ...(input.summary?.trim() ? { summary: input.summary.trim() } : {}),
      options: input.options.map((option) => ({ label: option.label.trim(), primary: option.primary === true })),
      other: input.other === true,
      images,
      ...(place && 'about' in place ? { about: place.about } : {}),
    };
    const approvalId = await this.newCard(caller, run, 'ask_person', key, {
      title: clipText(input.title.trim(), 200),
      details: clipText(askDetails(run.agent.name, input), 500),
      input: args,
      card: { kind: 'ask_person', key, deliveredAt: null },
    });
    return {
      card: { id: key, approvalId, status: 'asked' },
      note:
        `Asked ${await this.personName(run)}. ${place && 'without' in place ? `The question went out without its place: ${place.without}. ` : ''}` +
        `End your turn when you have nothing else to do: their answer comes back as their message ("<answer> (on ${key})"), which wakes you.`,
    };
  }

  /**
   * The place a question is about, found with what its run can open, or why it goes out without one:
   * a file the run can't open and one that isn't there are the same words. It never keeps the question back.
   */
  private async placeOf(caller: DecisionCaller, { path, quote }: AskAbout): Promise<{ about: Record<string, unknown> } | { without: string }> {
    const nothing = { without: `this run can open nothing at ${pathInLine(path)}` };
    try {
      const node = await (await caller.storage()).resolve(normalizePath(path));
      return node ? { about: { ...questionAbout(node, quote) } } : nothing;
    } catch (error) {
      if (error instanceof ToolError || (error instanceof StorageError && error.status < 500)) return nothing;
      this.logger.warn(`A question's place could not be looked up: ${String(error)}`);
      return { without: `${pathInLine(path)} couldn't be looked up just now` };
    }
  }

  private async askToMerge(caller: DecisionCaller, input: AskToMergeInput) {
    const run = await caller.run();
    const target = await this.github.mergeTarget(caller.github, { repo: input.repo, path: input.path });
    const pull = await this.github.mergeView(caller.actor, target.mountId, input.number, input.headSha);
    const key = mergeKey(target.repo, input.number);
    if (pull.state !== 'open') throw new ToolError(`${key} is ${pull.state} already: there is nothing to merge.`);
    // Only the tree's own pull requests, never a fork's (contracts/agent-swarms.md, "Only the tree's own pull requests").
    if (pull.fromFork) throw new ToolError(`#${input.number} comes from a fork, so Otterflo doesn't ask to merge it.`);
    if (!(await this.github.isTreePull(run, target.mountId, pull.headBranch, input.number))) {
      throw new ToolError(`#${input.number} isn't a pull request from your conversation's branch or the branches of the agents it started, so you can't ask to merge it.`);
    }
    if (pull.headSha.toLowerCase() !== input.headSha.toLowerCase()) {
      throw new ToolError(`${key}'s head moved past ${input.headSha.slice(0, 7)}: it is at ${pull.headSha.slice(0, 7)} now. Check it again, then ask with its head now.`);
    }
    const args: Record<string, unknown> = {
      repo: target.repo,
      ...(input.path ? { path: input.path } : {}),
      number: input.number,
      headSha: input.headSha.toLowerCase(),
      // The base it was asked with: Merge holds to it.
      base: pull.baseBranch,
      ...(input.summary?.trim() ? { summary: input.summary.trim() } : {}),
    };
    const approvalId = await this.newCard(caller, run, 'ask_to_merge', key, {
      title: clipText(`Merge #${input.number} ${pull.title}?`, 200),
      details: clipText(input.summary?.trim() || `${run.agent.name} asks to merge ${key} (${pull.headBranch} into ${pull.baseBranch}): ${pull.title}.`, 500),
      input: args,
      card: { kind: 'ask_to_merge', key, mountId: target.mountId, pullRequest: cardPull(pull), checkedAt: new Date().toISOString(), deliveredAt: null },
    });
    return {
      card: { id: key, approvalId, status: 'asked', pullRequest: cardPull(pull) },
      note: `Asked ${await this.personName(run)} to merge ${key}. End your turn when you have nothing else to do: their answer comes back as their message, which wakes you.`,
    };
  }

  private async close(caller: DecisionCaller, input: { id: string }) {
    const run = await caller.run();
    const closed = await this.cancelOpen(run, input.id.trim(), true);
    if (!closed) throw new ToolError(`No card "${input.id}" of yours is waiting for an answer.`);
    return { closed: true, id: input.id.trim() };
  }

  /**
   * A new card on the run's events (the run-events consumer stores it), after the run's swarm (which
   * carries its wait) and after its person's older card with the same key in the conversation is
   * closed. A run keeps at most MAX_OPEN_CARDS open. Waits a moment for it to be stored, so a close,
   * an answer or the run's next card right after finds it.
   */
  private async newCard(
    caller: DecisionCaller,
    run: Run,
    tool: 'ask_person' | 'ask_to_merge',
    key: string,
    card: { title: string; details: string; input: Record<string, unknown>; card: DecisionCard },
  ): Promise<string> {
    const before = this.asking.get(run.id) ?? Promise.resolve();
    const mine = before.then(
      () => this.askOne(caller, run, tool, key, card),
      () => this.askOne(caller, run, tool, key, card),
    );
    const settled = mine.catch(() => undefined);
    this.asking.set(run.id, settled);
    try {
      return await mine;
    } finally {
      if (this.asking.get(run.id) === settled) this.asking.delete(run.id);
    }
  }

  private async askOne(
    caller: DecisionCaller,
    run: Run,
    tool: 'ask_person' | 'ask_to_merge',
    key: string,
    card: { title: string; details: string; input: Record<string, unknown>; card: DecisionCard },
  ): Promise<string> {
    await this.swarms.ensureSwarm(runCaller(caller.actor, run));
    await this.cancelOpen(run, key, false);
    const open: Array<{ count: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS "count" FROM "approvals" WHERE "run_id" = $1 AND "status" = 'pending' AND ${DECISION_CARD_SQL}`,
      [run.id],
    );
    if ((open[0]?.count ?? 0) >= MAX_OPEN_CARDS) {
      throw new ToolError(`This run has ${MAX_OPEN_CARDS} cards waiting for answers. Close one with close_card, or wait for an answer, before you ask again.`);
    }
    const approvalId = randomUUID();
    await this.streams.appendEvent(run.id, 'approval.requested', {
      approval: {
        id: approvalId,
        runId: run.id,
        tool,
        title: card.title,
        details: card.details,
        input: redactInput(card.input),
        requestedFor: run.startedBy,
        createdAt: new Date().toISOString(),
        status: 'pending',
        source: 'mcp',
        expiresAt: null,
        card: card.card,
      },
    });
    const deadline = Date.now() + STORED_WAIT_MS;
    while (Date.now() < deadline) {
      const rows: unknown[] = await this.dataSource.query(`SELECT 1 FROM "approvals" WHERE "id" = $1`, [approvalId]);
      if (rows.length) break;
      await sleep(100);
    }
    return approvalId;
  }

  /**
   * Closes the open cards with this key in the run's conversation (its chat, or its task) that ask
   * the run's own person, never someone else's in a shared chat: `canceled`. How many.
   */
  private async cancelOpen(run: Run, key: string, ownOnly: boolean): Promise<number> {
    // The run's own cards, or its conversation's: its chat's, or its task's runs'.
    const where = ownOnly
      ? { sql: `a."run_id" = $4`, params: [run.id] }
      : run.kind === 'chat' && run.chatId
        ? { sql: `r."kind" = 'chat' AND r."chat_id" = $4`, params: [run.chatId] }
        : run.kind === 'task' && run.taskId
          ? { sql: `r."kind" = 'task' AND upper(r."task_id") = upper($4)`, params: [run.taskId] }
          : { sql: `a."run_id" = $4`, params: [run.id] };
    const rows: Array<{ id: string; run_id: string }> = await this.dataSource.query(
      `SELECT a."id", a."run_id" FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
       WHERE a."status" = 'pending' AND ${aliased(DECISION_CARD_SQL)} AND lower(a."card"->>'key') = lower($1) AND a."workspace_id" = $2
         AND a."requested_for" = $3 AND ${where.sql}`,
      [key, run.workspaceId, run.startedBy, ...where.params],
    );
    for (const row of rows) await this.cancel(row.id, row.run_id);
    return rows.length;
  }

  private async cancel(approvalId: string, runId: string): Promise<void> {
    await this.dataSource.query(`UPDATE "approvals" SET "status" = 'canceled', "decided_at" = now() WHERE "id" = $1 AND "status" = 'pending'`, [approvalId]);
    await this.streams
      .appendEvent(runId, 'approval.resolved', { approvalId, status: 'canceled', decision: null, by: null })
      .catch((error: unknown) => this.logger.warn(`Could not record that card ${approvalId} closed: ${String(error)}`));
  }

  // --- answering ------------------------------------------------------------------------------------

  /**
   * The person's answer (`POST /v1/approvals/:id`, contracts/agent-swarms.md, "Asking the person"): an
   * option or their own words for ask_person, Merge or Not yet for ask_to_merge. Merge merges first,
   * as the App, only while the head is the card's and GitHub can merge it; otherwise it answers 409
   * and the card stays, saying why. The answer then goes back to the run as the person's message.
   */
  async decide(actor: Actor, approval: Approval, input: DecideApprovalDto): Promise<ApprovalDto> {
    const card = approval.card as DecisionCard;
    const person = displayName(actor);
    let message: string;
    let status: 'allowed' | 'denied';
    if (approval.tool === 'ask_person') {
      const chosen = chosenAnswer(approval.input as unknown as AskPersonInput, input.decision, input.message);
      if ('problem' in chosen) throw invalid(chosen.problem);
      message = chosen.answer;
      status = input.decision === 'deny' ? 'denied' : 'allowed';
      await this.claim(approval.id, status, input.decision === 'deny' ? 'deny' : 'allow_once', message, actor.userId);
    } else if (input.decision === 'deny') {
      message = 'Not yet';
      status = 'denied';
      await this.claim(approval.id, status, 'deny', message, actor.userId);
    } else {
      // Merge: the card is claimed first, so two presses never merge twice; a refusal puts it back.
      status = 'allowed';
      message = 'Merged';
      await this.claim(approval.id, status, 'allow_once', message, actor.userId);
      const number = Number((approval.input as { number?: unknown }).number);
      const headSha = String((approval.input as { headSha?: unknown }).headSha ?? '');
      const base = pinnedBase(approval.input);
      let outcome: { merged: boolean; pull: MergeCardPull };
      try {
        if (!card.mountId) throw new ToolError("This card doesn't say which repo its pull request is in.");
        outcome = await this.github.mergeAsApp(actor, card.mountId, number, headSha, base);
      } catch (error) {
        await this.unclaim(approval.id);
        if (error instanceof ToolError) throw conflict(error.message);
        if (error instanceof AppError) throw error;
        throw unavailable('GitHub could not be asked to merge it just now. Try again in a moment.');
      }
      await this.setPull(approval.id, outcome.pull);
      if (!outcome.merged) {
        await this.unclaim(approval.id);
        throw conflict(outcome.pull.blocked ?? "GitHub didn't merge it.");
      }
    }
    await this.streams
      .appendEvent(approval.runId!, 'approval.resolved', { approvalId: approval.id, decision: status === 'denied' ? 'deny' : 'allow_once', by: { userId: actor.userId, name: person }, message })
      .catch((error: unknown) => this.logger.warn(`Could not record the answer on card ${approval.id}: ${String(error)}`));
    await this.deliver(approval.id).catch((error: unknown) => this.logger.warn(`Card ${approval.id}: its answer waits to be delivered: ${String(error)}`));
    const rows: Array<Record<string, unknown>> = await this.dataSource.query(`SELECT * FROM "approvals" WHERE "id" = $1`, [approval.id]);
    return toApprovalDto(rowToApproval(rows[0]!), approval.run ?? null, person);
  }

  /** The answer, once: only a card still pending takes it. */
  private async claim(approvalId: string, status: 'allowed' | 'denied', decision: 'allow_once' | 'deny', message: string, userId: string): Promise<void> {
    const result: unknown[] = await this.dataSource.query(
      `UPDATE "approvals" SET "status" = $2, "decision" = $3, "message" = $4, "decided_at" = now(), "decided_by" = $5
       WHERE "id" = $1 AND "status" = 'pending' RETURNING "id"`,
      [approvalId, status, decision, clipText(message, 2000), userId],
    );
    if (!returned(result).length) throw conflict('This card was already answered, or closed.');
  }

  /** A merge GitHub refused: the card waits again. */
  private async unclaim(approvalId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE "approvals" SET "status" = 'pending', "decision" = NULL, "message" = NULL, "decided_at" = NULL, "decided_by" = NULL WHERE "id" = $1 AND "status" = 'allowed'`,
      [approvalId],
    );
  }

  private async setPull(approvalId: string, pull: MergeCardPull): Promise<void> {
    await this.dataSource.query(`UPDATE "approvals" SET "card" = "card" || $2::jsonb WHERE "id" = $1`, [
      approvalId,
      JSON.stringify({ pullRequest: cardPull(pull), checkedAt: new Date().toISOString() }),
    ]);
  }

  /**
   * A typed message in a chat that names an open card's id or title answers that card with the
   * message (contracts/agent-swarms.md, "Asking the person"). The message itself reaches the run as
   * any message does, so the card counts as delivered.
   */
  private async typed(actor: Actor, message: TypedMessage): Promise<void> {
    const rows: Array<{ id: string; run_id: string; title: string; card: DecisionCard }> = await this.dataSource.query(
      `SELECT a."id", a."run_id", a."title", a."card" FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
       WHERE a."status" = 'pending' AND a."tool" = 'ask_person' AND a."card" IS NOT NULL AND a."requested_for" = $2 AND r."chat_id" = $1`,
      [message.chatId, actor.userId],
    );
    const found = typedCard(
      message.content,
      rows.map((row) => ({ approvalId: row.id, key: row.card.key, title: row.title })),
    );
    if (!found) return;
    const result: unknown[] = await this.dataSource.query(
      `UPDATE "approvals" SET "status" = 'allowed', "decision" = 'allow_once', "message" = $2, "decided_at" = now(), "decided_by" = $3,
         "card" = "card" || jsonb_build_object('deliveredAt', now()::text)
       WHERE "id" = $1 AND "status" = 'pending' RETURNING "run_id"`,
      [found.approvalId, clipText(message.content, 2000), actor.userId],
    );
    const runId = returned<{ run_id: string }>(result)[0]?.run_id;
    if (runId) {
      await this.streams
        .appendEvent(runId, 'approval.resolved', { approvalId: found.approvalId, decision: 'allow_once', by: { userId: actor.userId, name: displayName(actor) }, message: message.content })
        .catch(() => undefined);
    }
  }

  // --- delivering the answer -----------------------------------------------------------------------

  /** Open cards of a run, and answers on their way to it: its turn's end parks it while any. */
  private async waitingFor(runId: string): Promise<number> {
    const rows: Array<{ count: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS "count" FROM "approvals" WHERE "run_id" = $1 AND ${DECISION_CARD_SQL}
         AND ("status" = 'pending' OR ("status" IN ('allowed', 'denied') AND "card"->>'deliveredAt' IS NULL))`,
      [runId],
    );
    return rows[0]?.count ?? 0;
  }

  /** Delivers the answers not delivered yet: a run's (it parked), or a conversation's (a run of it ended). */
  private async deliverFor(where: { runId: string } | { chatId: string } | { workspaceId: string; taskId: string }): Promise<void> {
    const filter =
      'runId' in where
        ? { sql: `a."run_id" = $1`, params: [where.runId] }
        : 'chatId' in where
          ? { sql: `r."chat_id" = $1`, params: [where.chatId] }
          : { sql: `r."workspace_id" = $1 AND r."kind" = 'task' AND upper(r."task_id") = upper($2)`, params: [where.workspaceId, where.taskId] };
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT a."id" FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
       WHERE ${filter.sql} AND ${aliased(DECISION_CARD_SQL)} AND a."status" IN ('allowed', 'denied') AND a."card"->>'deliveredAt' IS NULL
       ORDER BY a."decided_at"`,
      filter.params,
    );
    for (const row of rows) await this.deliver(row.id);
  }

  /**
   * One answer, to its run, once (contracts/agent-swarms.md, "Asking the person"): a chat run's chat
   * gets the person's message, which wakes the run waiting there or starts the chat's next run; a
   * task run waiting is woken with it, and one that ended gets a new run on its task with it. While
   * its run still works the answer waits: the run's turn end (it parks) or its end delivers it.
   */
  async deliver(approvalId: string): Promise<void> {
    // Claimed first, so two deliveries never post twice; put back when it must wait.
    const claimed = returned<CardRow>(
      (await this.dataSource.query(
        `UPDATE "approvals" SET "card" = "card" || jsonb_build_object('deliveredAt', now()::text)
         WHERE "id" = $1 AND ${DECISION_CARD_SQL} AND "status" IN ('allowed', 'denied') AND "card"->>'deliveredAt' IS NULL
         RETURNING "id", "run_id", "tool", "title", "input", "status", "message", "card", "workspace_id", "requested_for"`,
        [approvalId],
      )) as unknown[],
    )[0];
    if (!claimed) return;
    const wait = async () => {
      await this.dataSource.query(`UPDATE "approvals" SET "card" = "card" - 'deliveredAt' WHERE "id" = $1`, [approvalId]);
    };
    const run = await this.runs.byId(claimed.run_id);
    if (!run) return;
    const person = await this.person(claimed.requested_for, claimed.workspace_id);
    if (!person) return;
    const text = claimed.tool === 'ask_to_merge' ? mergeAnswer(claimed.status === 'allowed', claimed.card.key) : answerText(claimed.message ?? '', claimed.card.key);
    // A run that asked while it planned, and ended before its plan was approved: the run the answer starts plans first too
    // (contracts/agent-runs.md, "Plan first"), so the answer never opens changes nobody approved.
    const planFirst = run.planStatus === 'planning';
    // A run in Ask: the run the answer starts asks before each change too (contracts/agent-runs.md, "Ask").
    const kept = { ...(planFirst ? { planFirst: true } : {}), ...(run.permissionMode === 'ask' ? { permissionMode: 'ask' as const } : {}) };
    const keeps = Object.keys(kept).length > 0;
    try {
      if (run.kind === 'chat' && run.chatId) {
        try {
          await this.chats.postMessage(person, run.chatId, { content: text, ...(keeps ? { agent: { id: run.agent.id, ...kept } } : {}) }, { cardAnswer: run.id });
        } catch (error) {
          // A run at work in the chat: the answer goes at its turn's end, or its end.
          if (error instanceof AppError && error.getStatus() === 409) return await wait();
          // The chat is gone, or the person can't reply there any more: nobody to tell.
          if (error instanceof AppError) {
            this.logger.warn(`Card ${approvalId}: its answer couldn't be posted in its chat: ${error.message}`);
            return;
          }
          throw error;
        }
        return;
      }
      if (run.status === 'waiting_helpers') {
        if (await this.turns.wake(run.id, 'message', { messageId: approvalId, from: displayName(person), text })) return;
      }
      if (isGoingStatus(run.status)) return await wait();
      if (run.kind === 'task' && run.taskId) {
        try {
          await this.taskRuns.start(person, run.taskId, { agent: run.agent.id, mode: run.mode, ...kept }, run.workspaceId, {
            extraInstruction: `${displayName(person)} answered your card "${claimed.title}": ${text}`,
            tellsOf: run.id,
            carriesOn: run.id,
          });
        } catch (error) {
          // Another run works on the task: the answer goes when it ends.
          if (error instanceof AppError && error.getStatus() === 409) return await wait();
          if (error instanceof AppError) {
            this.logger.warn(`Card ${approvalId}: its answer couldn't start a run on ${run.taskId}: ${error.message}`);
            return;
          }
          throw error;
        }
      }
    } catch (error) {
      await wait();
      throw error;
    }
  }

  /** A run ended: answers to its conversation's cards that waited for it go now. */
  private async runEnded(event: RunEndedEvent): Promise<void> {
    if (event.kind === 'chat' && event.chatId) await this.deliverFor({ chatId: event.chatId });
    else if (event.kind === 'task' && event.taskId) await this.deliverFor({ workspaceId: event.workspaceId, taskId: event.taskId });
  }

  /** Answers whose delivery was lost: their run waits, or ended, and nobody delivered them for a minute. */
  private async sweep(): Promise<void> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT a."id" FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
       WHERE ${aliased(DECISION_CARD_SQL)} AND a."status" IN ('allowed', 'denied') AND a."card"->>'deliveredAt' IS NULL
         AND (r."status" = 'waiting_helpers' OR r."finished_at" IS NOT NULL) AND a."decided_at" < $1
       ORDER BY a."decided_at" LIMIT 50`,
      [new Date(Date.now() - LOST_DELIVERY_MS)],
    );
    for (const row of rows) await this.deliver(row.id).catch((error: unknown) => this.logger.warn(`Card ${row.id}: ${String(error)}`));
  }

  // --- merge cards kept current ---------------------------------------------------------------------

  /**
   * Merge cards' pull requests as they are now (contracts/agent-swarms.md, "Asking the person"): read
   * again when they were read over 30 seconds ago, at most 10 per list, the longest unread first, 4
   * at a time; the others keep what they said until a later list. Each is claimed first (its
   * `checkedAt` moved on), so lists at once, or on other API instances, never read one twice. One
   * that merged or closed elsewhere folds: its card ends, `canceled`. Never throws: a card GitHub
   * doesn't answer for keeps what it said.
   */
  async refresh(approvals: readonly Approval[]): Promise<void> {
    const now = Date.now();
    const lastRead = (approval: Approval) => {
      const at = approval.card?.kind === 'ask_to_merge' && approval.card.checkedAt ? Date.parse(approval.card.checkedAt) : Number.NaN;
      return Number.isFinite(at) ? at : 0;
    };
    const due = approvals
      .filter((approval) => approval.tool === 'ask_to_merge' && approval.card?.kind === 'ask_to_merge' && !!approval.card.mountId && approval.status === 'pending')
      .filter((approval) => now - lastRead(approval) >= REFRESH_MS)
      .sort((a, b) => lastRead(a) - lastRead(b))
      .slice(0, REFRESH_PER_READ);
    const people = new Map<string, Promise<Actor | null>>();
    const personOf = (approval: Approval) => {
      const key = `${approval.workspaceId}:${approval.requestedFor}`;
      if (!people.has(key)) people.set(key, this.person(approval.requestedFor, approval.workspaceId));
      return people.get(key)!;
    };
    const queue = [...due];
    const worker = async () => {
      for (let approval = queue.shift(); approval; approval = queue.shift()) await this.refreshOne(approval, personOf, now);
    };
    await Promise.all(Array.from({ length: Math.min(REFRESH_AT_ONCE, queue.length) }, worker));
  }

  private async refreshOne(approval: Approval, personOf: (approval: Approval) => Promise<Actor | null>, now: number): Promise<void> {
    const card = approval.card;
    if (card?.kind !== 'ask_to_merge' || !card.mountId) return;
    try {
      const checkedAt = new Date(now).toISOString();
      // Claimed: only a card still pending and still unread for 30 seconds (ISO times compare as text).
      const claimed = returned(
        (await this.dataSource.query(
          `UPDATE "approvals" SET "card" = "card" || jsonb_build_object('checkedAt', $2::text)
           WHERE "id" = $1 AND "status" = 'pending' AND "tool" = 'ask_to_merge'
             AND ("card"->>'checkedAt' IS NULL OR "card"->>'checkedAt' <= $3)
           RETURNING "id"`,
          [approval.id, checkedAt, new Date(now - REFRESH_MS).toISOString()],
        )) as unknown[],
      );
      if (!claimed.length) return;
      const person = await personOf(approval);
      if (!person) return;
      const input = approval.input as { number?: unknown; headSha?: unknown };
      const pull = await this.github.mergeView(person, card.mountId, Number(input.number), String(input.headSha ?? ''), pinnedBase(approval.input));
      await this.setPull(approval.id, pull);
      approval.card = { ...card, pullRequest: cardPull(pull), checkedAt: new Date().toISOString() };
      if (pull.state !== 'open' && approval.runId) {
        await this.cancel(approval.id, approval.runId);
        approval.status = 'canceled';
      }
    } catch (error) {
      this.logger.warn(`Merge card ${approval.id}: its pull request wasn't read again: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // --- people ---------------------------------------------------------------------------------------

  /** The person a card asks, as they act when their answer is posted or starts a run. */
  private async person(userId: string, workspaceId: string): Promise<Actor | null> {
    const rows: Array<{ id: string; name: string; email: string; image: string | null }> = await this.dataSource.query(
      `SELECT u."id", u."name", u."email", u."image" FROM "users" u JOIN "workspace_members" m ON m."user_id" = u."id" AND m."workspace_id" = $2 WHERE u."id" = $1`,
      [userId, workspaceId],
    );
    const found = rows[0];
    return found ? { userId: found.id, name: found.name, email: found.email, image: found.image, apiKey: null, activeWorkspaceId: workspaceId } : null;
  }

  private async personName(run: Run): Promise<string> {
    return this.runs.personName(run);
  }
}

/** A merge card's pull request as the card carries it. */
function cardPull(pull: MergeCardPull): Record<string, unknown> {
  return {
    repo: pull.repo,
    number: pull.number,
    title: pull.title,
    url: pull.url,
    state: pull.state,
    checks: pull.checks,
    files: pull.files,
    lines: pull.lines,
    blocked: pull.blocked,
    headBranch: pull.headBranch,
    baseBranch: pull.baseBranch,
    author: pull.author,
    fromFork: pull.fromFork,
  };
}

/** The base a merge card was asked with (`input.base`); null on a card from before bases were pinned. */
function pinnedBase(input: unknown): string | null {
  const base = (input as { base?: unknown } | null)?.base;
  return typeof base === 'string' && base ? base : null;
}

/** DECISION_CARD_SQL over the `a` alias. */
function aliased(sql: string): string {
  return sql.replaceAll('"tool"', 'a."tool"').replaceAll('"card"', 'a."card"');
}

/** `RETURNING` rows from a `dataSource.query` UPDATE: Postgres answers `[rows, count]`. */
function returned<T>(result: unknown[]): T[] {
  return (Array.isArray(result[0]) ? result[0] : result) as T[];
}
