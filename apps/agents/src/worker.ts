import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { MastraModelConfig } from '@mastra/core/llm';
import { Mastra } from '@mastra/core/mastra';
import { PostgresStore } from '@mastra/pg';
import { Redis } from 'ioredis';
import pg from 'pg';
import { ApiClient, ApiError } from './api-client.js';
import { CodingAgents } from './coding/coding-agents.js';
import type { Env } from './env.js';
import { EventSink, type EventWriter, redisEventWriter } from './events.js';
import type { Harness } from './harness.js';
import { createOtterfloAgent, OTTERFLO_AGENT_ID, otterfloKind, SNAPSHOT_WORKFLOWS } from './kinds/otterflo.js';
import type { AgentKind, SegmentMode, SegmentResult, StopReason } from './kinds/types.js';
import { createLogger, describeError, type Logger } from './log.js';
import { roundUsage, sumUsage } from './models/cost.js';
import { privateEndpointProblem } from './models/endpoints.js';
import { modelFor, modelKey } from './models/model.js';
import {
  type ControlMessage,
  type Decision,
  parseControlEntry,
  parseRunEntry,
  RUN_CONTROL_STREAM,
  type RunContext,
  RUN_STOP_PREFIX,
  RUNS_STREAM,
  type StreamEntry,
  WORKER_ALIVE_PREFIX,
  WORKER_CONTROL_CHANNEL,
  WORKER_GROUP,
} from './protocol.js';
import { ModelProxy } from './proxy/model-proxy.js';
import { RunSegment, type SaveReport } from './segment.js';
import { type RunState, RunStateStore } from './state.js';
import { clipText } from './text.js';

const BLOCK_MS = 2_000;
const HEARTBEAT_MS = 15_000;
const SWEEP_MS = 30_000;
/** How often the worker tells the API which coding agents it can run, and checks their images. */
const REPORT_MS = 30_000;
const IMAGES_MS = 60_000;
/** How often the worker removes kept sandboxes whose time is up. */
const KEPT_SANDBOXES_MS = 5 * 60_000;
/** A run whose worker sent no heartbeat for this long is taken as interrupted. */
const STALE_SECONDS = 90;
/** Stream entries a dead consumer read but never acknowledged are taken over after this long. */
const CLAIM_IDLE_MS = 60_000;
const SHUTDOWN_WAIT_MS = 15_000;
/** How long a stop waits for its run's segment to start (a context read takes about a minute at most). */
const STOP_MARK_MS = 10 * 60_000;

export const INTERRUPTED = 'The agent worker stopped while it was working on this run. Start it again.';

/** Whether this worker takes a run: the built-in agent's always, coding agents' unless CODING_RUNNER=rust. */
export function takesRun(harness: string, codingRunner: 'ts' | 'rust'): boolean {
  return codingRunner === 'ts' || harness === OTTERFLO_AGENT_ID;
}

/**
 * What a coding agent's run says when its worker stops. Coding agents wait in the worker's
 * process and can't be picked up again yet (contracts/agent-runs.md, "Agent kinds").
 */
export function interruptedMessage(agentName: string, savedFiles: number): string {
  const saved = savedFiles > 0 ? ` The ${savedFiles === 1 ? 'file it changed was' : `${savedFiles} files it changed were`} saved.` : '';
  return `The agent worker stopped while ${agentName} was working on this run. Coding agents can't pick up where they left off yet, so start the run again.${saved}`;
}

export interface WorkerOptions {
  env: Env;
  log?: Logger;
  /** The model a run calls. Tests pass the AI SDK's mock models here. */
  modelFor?: (ctx: RunContext) => MastraModelConfig;
  /** More agent kinds, by harness id. */
  kinds?: AgentKind[];
  /**
   * Coding harnesses to run, for tests: they run as coding agents do (model proxy, MCP rules,
   * approvals, budget), without Docker. Otherwise SANDBOX_PROVIDER=docker provides them.
   */
  harnesses?: Harness[];
  /** Where events go. Default: the `otterflo:run-events` stream. */
  events?: EventWriter;
  maxSteps?: number;
  /** How long API calls are tried while the API is unreachable, in ms. Default about a minute; tests set less. */
  apiRetryMs?: number;
}

/**
 * The agent worker: takes runs from `otterflo:runs`, runs them with their agent kind, reports
 * on `otterflo:run-events`, and answers `otterflo:run-control` (stops, resumes after approvals,
 * and the holds of the MCP server). Its state, Mastra's included, lives in Postgres, so a
 * built-in agent's run waiting for an approval survives restarts and can resume in any worker.
 * With SANDBOX_PROVIDER=docker it also runs coding agents in sandboxes, with its model proxy
 * (src/coding/coding-agents.ts, src/kinds/harness-kind.ts, src/proxy/model-proxy.ts).
 */
export class Worker {
  private readonly env: Env;
  private readonly log: Logger;
  private readonly consumer: string;
  private readonly api: ApiClient;
  private readonly kinds = new Map<string, AgentKind>();
  private readonly active = new Map<string, RunSegment>();
  private readonly waiters = new Map<string, (answer: { decision: Decision; message: string | null }) => void>();
  private readonly tasks = new Set<Promise<void>>();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly loops: Promise<void>[] = [];
  private running = false;
  private redis!: Redis;
  private runsReader!: Redis;
  private controlReader!: Redis;
  private subscriber!: Redis;
  private pool!: pg.Pool;
  private store!: RunStateStore;
  private mastra!: Mastra;
  private writer!: EventWriter;
  private proxy: ModelProxy | null = null;
  /**
   * With ALLOW_PRIVATE_MODEL_ENDPOINTS=false: the built-in agent's calls to an address a
   * workspace chose go through it, on this machine only (see builtInModel).
   */
  private localProxy: ModelProxy | null = null;
  private readonly builtInTokens = new Map<string, string>();
  private coding: CodingAgents | null = null;

  constructor(private readonly options: WorkerOptions) {
    this.env = options.env;
    this.log = options.log ?? createLogger(options.env.LOG_LEVEL, 'agents');
    this.consumer = options.env.consumer;
    this.api = new ApiClient(options.env.API_INTERNAL_URL, options.env.AGENTS_SERVICE_TOKEN, options.apiRetryMs);
  }

  async start(): Promise<void> {
    const { env } = this;
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
    this.redis.on('error', (error) => this.log.warn(`Redis: ${error.message}`));
    // Blocking reads and pub/sub hold their connections.
    this.runsReader = this.redis.duplicate({ maxRetriesPerRequest: null });
    this.controlReader = this.redis.duplicate({ maxRetriesPerRequest: null });
    this.subscriber = this.redis.duplicate({ maxRetriesPerRequest: null });
    for (const connection of [this.runsReader, this.controlReader, this.subscriber]) connection.on('error', () => undefined);
    this.writer = this.options.events ?? redisEventWriter(this.redis);

    this.pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10, application_name: 'otterflo-agents' });
    this.pool.on('error', (error) => this.log.warn(`Postgres: ${error.message}`));
    this.store = new RunStateStore(this.pool, env.AGENTS_DB_SCHEMA);
    await this.store.init();
    this.mastra = new Mastra({
      storage: new PostgresStore({ id: 'otterflo-agents', pool: this.pool, schemaName: env.AGENTS_DB_SCHEMA }),
      agents: { [OTTERFLO_AGENT_ID]: createOtterfloAgent() },
      logger: false,
      // Mastra as a library: no background workers or recovery loops. The worker drives every run.
      workers: false,
      recovery: { workflows: 'off' },
    });
    await this.mastra.getStorage()?.init();

    if (!env.ALLOW_PRIVATE_MODEL_ENDPOINTS) {
      this.localProxy = new ModelProxy({ host: '127.0.0.1', port: 0, allowPrivateEndpoints: false, log: this.log });
      await this.localProxy.start();
    }
    this.kinds.set(
      'otterflo',
      otterfloKind({ mastra: this.mastra, modelFor: this.options.modelFor ?? ((ctx) => this.builtInModel(ctx)), maxSteps: this.options.maxSteps }),
    );
    for (const kind of this.options.kinds ?? []) this.kinds.set(kind.harness, kind);
    await this.startCodingAgents();

    await this.ensureGroup(RUNS_STREAM, '0');
    // Control messages matter only for runs a worker has seen, so a new group starts at the end.
    await this.ensureGroup(RUN_CONTROL_STREAM, '$');

    // Runs this worker was working on when it last stopped can't be picked up mid-call.
    for (const state of await this.store.takeInterrupted(this.consumer, null)) await this.failInterrupted(state);
    // Their sandboxes too: a coding agent can't pick up where it left off yet.
    const leftovers = await this.coding?.removeLeftovers().catch((error: unknown) => {
      this.log.warn(`Could not remove the sandboxes this worker left behind: ${describeError(error)}`);
      return 0;
    });
    if (leftovers) this.log.info(`Removed ${leftovers} sandbox${leftovers === 1 ? '' : 'es'} this worker left behind`);

    this.subscriber.on('message', (_channel: string, message: string) => this.onBroadcast(message));
    await this.subscriber.subscribe(WORKER_CONTROL_CHANNEL);

    this.running = true;
    this.loops.push(this.readLoop(this.runsReader, RUNS_STREAM, (entry) => this.takeRun(entry)));
    this.loops.push(this.readLoop(this.controlReader, RUN_CONTROL_STREAM, (entry) => this.takeControl(entry)));
    await this.markAlive();
    this.timers.push(
      setInterval(() => {
        void this.store.heartbeat(this.consumer).catch(() => undefined);
        void this.markAlive();
      }, HEARTBEAT_MS),
    );
    this.timers.push(setInterval(() => void this.sweep(), SWEEP_MS));
    if (this.coding) {
      this.timers.push(setInterval(() => void this.reportCodingAgents(), REPORT_MS));
      this.timers.push(
        setInterval(
          () =>
            void this.coding
              ?.refresh()
              .then(() => this.reportCodingAgents())
              .catch((error: unknown) => this.log.warn(`Checking the sandbox images: ${describeError(error)}`)),
          IMAGES_MS,
        ),
      );
      this.timers.push(
        setInterval(
          () =>
            void this.coding
              ?.removeExpired()
              .catch((error: unknown) => this.log.warn(`Removing kept sandboxes whose time is up: ${describeError(error)}`)),
          KEPT_SANDBOXES_MS,
        ),
      );
    }
    const coding = this.coding?.available.length ? `; coding agents: ${this.coding.available.join(', ')}` : '';
    this.log.info(`Agent worker ${this.consumer} is running (${this.env.AGENTS_CONCURRENCY} runs at once${coding})`);
  }

  /** The model proxy and the coding agents whose images are here, when this worker runs any. */
  private async startCodingAgents(): Promise<void> {
    const { env } = this;
    if (env.CODING_RUNNER === 'rust') {
      this.log.info('Coding agents run on the Rust runner (CODING_RUNNER=rust); this worker skips their runs');
      return;
    }
    if (env.SANDBOX_PROVIDER !== 'docker' && !this.options.harnesses?.length) return;
    this.proxy = new ModelProxy({
      host: env.MODEL_PROXY_HOST,
      port: env.MODEL_PROXY_PORT,
      ...(env.MODEL_PROXY_URL ? { publicUrl: env.MODEL_PROXY_URL } : {}),
      allowPrivateEndpoints: env.ALLOW_PRIVATE_MODEL_ENDPOINTS,
      log: this.log,
    });
    await this.proxy.start();
    this.coding = await CodingAgents.create({
      env,
      proxy: this.proxy,
      api: this.api,
      redis: this.redis,
      log: this.log,
      ...(this.options.harnesses ? { harnesses: this.options.harnesses } : {}),
    });
    await this.coding?.refresh();
    await this.reportCodingAgents();
  }

  private async reportCodingAgents(): Promise<void> {
    await this.coding?.report().catch((error: unknown) => this.log.warn(`Could not tell the API which coding agents can run: ${describeError(error)}`));
  }

  /** The model proxy's own address, for tests. */
  get proxyUrl(): string | null {
    return this.proxy?.localUrl ?? null;
  }

  /** Stops reading, ends the runs in progress as interrupted, and closes connections. */
  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    for (const timer of this.timers) clearInterval(timer);
    for (const segment of this.active.values()) segment.abort({ kind: 'shutdown' });
    this.runsReader.disconnect();
    this.controlReader.disconnect();
    this.subscriber.disconnect();
    await this.coding?.withdraw().catch(() => undefined);
    await Promise.race([Promise.allSettled([...this.tasks]), sleep(SHUTDOWN_WAIT_MS)]);
    await Promise.allSettled(this.loops);
    await this.proxy?.stop().catch(() => undefined);
    await this.localProxy?.stop().catch(() => undefined);
    await this.redis.del(`${WORKER_ALIVE_PREFIX}${this.consumer}`).catch(() => undefined);
    await this.redis.quit().catch(() => this.redis.disconnect());
    await this.pool.end().catch(() => undefined);
  }

  /** Runs in progress in this worker, for tests and logs. */
  get activeRuns(): string[] {
    return [...this.active.keys()];
  }

  // --- streams ---------------------------------------------------------------------------------

  private async ensureGroup(stream: string, from: '0' | '$'): Promise<void> {
    try {
      await this.redis.xgroup('CREATE', stream, WORKER_GROUP, from, 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
  }

  /**
   * Reads a stream with the `agents` group: first this consumer's own unacknowledged entries
   * (after a restart), then new ones, and now and then entries a dead consumer left behind.
   */
  private async readLoop(reader: Redis, stream: string, handle: (entry: StreamEntry) => Promise<void>): Promise<void> {
    let from: '0' | '>' = '0';
    let lastClaim = Date.now();
    while (this.running) {
      try {
        if (stream === RUNS_STREAM && this.busy() >= this.env.AGENTS_CONCURRENCY) {
          await sleep(250);
          continue;
        }
        if (Date.now() - lastClaim > CLAIM_IDLE_MS) {
          lastClaim = Date.now();
          const [, claimed] = (await reader.xautoclaim(stream, WORKER_GROUP, this.consumer, CLAIM_IDLE_MS, '0-0', 'COUNT', 20)) as [string, StreamEntry[]];
          for (const entry of claimed) if (Array.isArray(entry[1])) await handle(entry);
        }
        const count = stream === RUNS_STREAM ? Math.max(1, this.env.AGENTS_CONCURRENCY - this.busy()) : 20;
        const args = ['GROUP', WORKER_GROUP, this.consumer, 'COUNT', String(count), ...(from === '>' ? ['BLOCK', String(BLOCK_MS)] : []), 'STREAMS', stream, from];
        const reply = (await reader.call('XREADGROUP', ...args)) as Array<[string, StreamEntry[]]> | null;
        const entries = reply?.[0]?.[1] ?? [];
        if (from === '0' && entries.length === 0) {
          from = '>';
          continue;
        }
        for (const entry of entries) await handle(entry);
      } catch (error) {
        if (!this.running) break;
        this.log.warn(`Reading ${stream}: ${describeError(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ack(stream: string, id: string): Promise<void> {
    await this.redis.xack(stream, WORKER_GROUP, id);
  }

  /**
   * Runs that take a place in AGENTS_CONCURRENCY. A coding agent waiting for a person keeps its
   * sandbox but uses no model, so it doesn't count, like the built-in agent's durable waits.
   */
  private busy(): number {
    let count = 0;
    for (const segment of this.active.values()) if (!segment.waiting) count++;
    return count;
  }

  // --- runs ------------------------------------------------------------------------------------

  private async takeRun([entryId, fields]: StreamEntry): Promise<void> {
    const runId = parseRunEntry(fields);
    if (!runId) return this.ack(RUNS_STREAM, entryId);
    let ctx: RunContext;
    try {
      ctx = await this.api.context(runId);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return this.ack(RUNS_STREAM, entryId);
      // The person left the workspace, or the API stayed unreachable: the run can't go on.
      const state = await this.store.claimStart(runId, this.consumer);
      await this.ack(RUNS_STREAM, entryId);
      if (state) await this.endEarly(state, `The run could not start: ${describeError(error)}`);
      return;
    }
    // Stopped (or failed) before a worker picked it up.
    if (ctx.run.status !== 'queued') return this.ack(RUNS_STREAM, entryId);
    // With CODING_RUNNER=rust, the Rust runner (apps/runner) takes coding agents' runs.
    if (!takesRun(ctx.run.agent.harness, this.env.CODING_RUNNER)) return this.ack(RUNS_STREAM, entryId);
    const state = await this.store.claimStart(runId, this.consumer);
    await this.ack(RUNS_STREAM, entryId);
    if (!state) return;
    this.launch(ctx, state, { type: 'start' });
  }

  private launch(ctx: RunContext, state: RunState, mode: SegmentMode): void {
    const task = this.runSegment(ctx, state, mode)
      .catch((error) => this.log.error(`Run ${ctx.run.id}: ${describeError(error)}`))
      .finally(() => this.tasks.delete(task));
    this.tasks.add(task);
  }

  private async runSegment(ctx: RunContext, state: RunState, mode: SegmentMode): Promise<void> {
    const runId = ctx.run.id;
    const events = new EventSink(this.writer, runId);
    const segment = new RunSegment(ctx, mode, state, events, {
      wait: (id, signal) => this.waitForApproval(id, signal),
      expire: (id) => this.api.expireApproval(runId, id),
    });
    this.active.set(runId, segment);
    let result: SegmentResult;
    let suspended = false;
    let ran = false;
    try {
      // A stop that came while this segment's context was read, before it was in the list, left a
      // mark. From here on a stop finds the segment itself.
      if (await this.stopMarked(runId)) segment.abort({ kind: 'stop' });
      if (mode.type === 'start') await events.send('run.started', { run: ctx.run });
      const harness = ctx.run.agent.harness;
      const kind = this.kinds.get(harness) ?? this.coding?.kinds.get(harness);
      const refused = kind && !segment.signal.aborted ? await this.refusedEndpoint(ctx) : null;
      if (segment.signal.aborted) {
        // Stopped before the agent began: a resumed tool call does not run.
        result = { type: 'stopped' };
      } else if (!kind) {
        const why =
          this.coding && harness !== OTTERFLO_AGENT_ID
            ? `${ctx.run.agent.name} can't run on this agent worker: its sandbox image is not on this machine.`
            : `${ctx.run.agent.name} isn't connected to this agent worker yet.`;
        result = { type: 'failed', error: why };
      } else if (refused) {
        result = { type: 'failed', error: refused };
      } else {
        this.log.info(`Run ${runId}: ${mode.type === 'start' ? 'starting' : `resuming (${mode.decision})`} with ${ctx.run.agent.id} on ${ctx.model.provider}/${ctx.model.id}`);
        ran = true;
        try {
          result = await kind.run(segment);
        } catch (error) {
          result = segment.signal.aborted ? { type: 'stopped' } : { type: 'failed', error: describeError(error) };
        }
      }
      suspended = await this.finishSegment(ctx, segment, events, result);
      // A resumed run stopped before it ran keeps no suspended snapshot.
      if (!ran && mode.type === 'resume') await this.dropSnapshot(runId);
    } finally {
      segment.dispose();
      this.active.delete(runId);
      const token = this.builtInTokens.get(runId);
      if (token) this.localProxy?.close(token);
      this.builtInTokens.delete(runId);
    }
    // A stop that came while the segment suspended found it still here, after it had read its
    // stop reason. The run waits for an approval now: end it as a stop while waiting does.
    if (suspended && segment.stopReason()?.kind === 'stop') {
      const waiting = await this.store.claimStopWaiting(runId);
      if (waiting) await this.endWaiting(waiting);
    }
  }

  /** Reports how the segment ended. True when the run now waits for an approval. */
  private async finishSegment(ctx: RunContext, segment: RunSegment, events: EventSink, result: SegmentResult): Promise<boolean> {
    const runId = ctx.run.id;
    const reason = segment.stopReason();
    const coding = ctx.run.agent.harness !== OTTERFLO_AGENT_ID;
    if (reason?.kind === 'shutdown') result = { type: 'failed', error: coding ? interruptedMessage(ctx.run.agent.name, segment.changedFiles().length) : INTERRUPTED };
    else if (reason && result.type !== 'failed') result = { type: 'stopped' };
    // A model call that already spent the budget doesn't get to ask.
    if (result.type === 'suspended' && segment.overBudget()) {
      await this.dropSnapshot(runId);
      result = { type: 'stopped' };
    }
    await segment.completeMessage();
    const usage = roundUsage(segment.usage());
    const changedFiles = segment.changedFiles();

    if (result.type === 'suspended') {
      const approval = { id: randomUUID(), toolCallId: result.call.toolCallId, toolName: result.call.toolName, title: result.call.title };
      await this.store.markWaiting({
        runId,
        usage: segment.committedUsage(),
        pendingUsage: segment.pendingUsage(),
        activeMs: segment.activeMs(),
        changedFiles,
        approval,
      });
      await events.send('approval.requested', {
        approval: {
          id: approval.id,
          runId,
          tool: result.call.toolName,
          title: result.call.title,
          details: result.call.details,
          input: result.call.input,
          requestedFor: ctx.person.userId,
          createdAt: new Date().toISOString(),
          status: 'pending',
        },
      });
      await events.flush();
      this.log.info(`Run ${runId}: waiting for approval of ${result.call.toolName}`);
      return true;
    }

    const report = segment.saveReport();
    const { conflicts } = report;
    const notes = segment.notes();
    // The harness's notes, then what save-back didn't do, after whatever the summary is.
    const explained = (text: string) => withSaveNotes(withNotes(text, notes), report);
    await this.store.markEnded({ runId, usage, activeMs: segment.activeMs(), changedFiles });
    if (result.type === 'failed') {
      const error = explained(result.error);
      await events.send('run.failed', { error, usage, changedFiles, conflicts });
      this.log.info(`Run ${runId}: failed (${result.error})`);
    } else if (result.type === 'stopped') {
      const summary = explained(stopSummary(reason ?? { kind: 'stop' }, ctx));
      await events.send('run.finished', { status: 'stopped', summary, usage, changedFiles, conflicts });
      this.log.info(`Run ${runId}: stopped`);
    } else {
      const summary = explained(finishSummary(result.summary ?? segment.lastMessage, changedFiles));
      await events.send('run.finished', { status: 'finished', summary, usage, changedFiles, conflicts });
      this.log.info(`Run ${runId}: finished`);
    }
    await events.flush();
    return false;
  }

  /**
   * The built-in agent's model. With ALLOW_PRIVATE_MODEL_ENDPOINTS=false, a model at an address
   * the workspace chose (an OpenAI-compatible endpoint, or OpenAI through a proxy) is called
   * through this worker's own model proxy, on this machine. The proxy checks each address as it
   * connects and never follows a redirect. Mastra's own client would follow a redirect, and look
   * the name up again after the check made before the segment.
   */
  private builtInModel(ctx: RunContext): MastraModelConfig {
    // Checks the key first: a run without one fails with the reason.
    const direct = modelFor(ctx.model, this.env);
    if (!this.localProxy || !ctx.model.baseUrl) return direct;
    const proxied = this.localProxy.open(
      {
        runId: ctx.run.id,
        route: { api: 'openai', provider: ctx.model.provider, baseUrl: ctx.model.baseUrl, apiKey: modelKey(ctx.model, this.env), model: ctx.model.id },
        // The worker counts the built-in agent's calls itself, from Mastra's steps.
        onUsage: () => undefined,
        refusal: () => null,
      },
      this.localProxy.localUrl,
    );
    this.builtInTokens.set(ctx.run.id, proxied.token);
    return modelFor({ ...ctx.model, apiKey: proxied.token, baseUrl: proxied.baseUrl }, this.env);
  }

  /**
   * With ALLOW_PRIVATE_MODEL_ENDPOINTS off, why the run's model endpoint can't be called, or
   * null. Checked before every segment: a name can point somewhere else since it was saved.
   */
  private async refusedEndpoint(ctx: RunContext): Promise<string | null> {
    if (this.env.ALLOW_PRIVATE_MODEL_ENDPOINTS || !ctx.model.baseUrl) return null;
    return privateEndpointProblem(ctx.model.baseUrl);
  }

  /** Ends a run that never got going (it was claimed, but its context couldn't be read). */
  private async endEarly(state: RunState, error: string): Promise<void> {
    const events = new EventSink(this.writer, state.runId);
    await this.store.markEnded({ runId: state.runId, usage: state.usage, activeMs: 0, changedFiles: [] });
    await events.send('run.failed', { error });
    await events.flush();
  }

  private async failInterrupted(state: RunState): Promise<void> {
    const events = new EventSink(this.writer, state.runId);
    await events.send('run.failed', { error: INTERRUPTED, usage: roundUsage(sumUsage(state.usage, state.pendingUsage)), changedFiles: state.changedFiles });
    await events.flush();
    this.log.warn(`Run ${state.runId}: ended as interrupted`);
  }

  /**
   * Runs whose worker stopped sending heartbeats (it crashed or lost its connection). A run is
   * taken only once its worker is confirmed gone: a worker that is only slow to write to
   * Postgres still renews its Redis key (`otterflo:agents:alive:<worker>`) and keeps its runs.
   * Public for tests; a timer runs it every 30 seconds.
   */
  async sweep(): Promise<void> {
    try {
      for (const stale of await this.store.staleRuns(STALE_SECONDS)) {
        if (stale.owner === this.consumer && this.active.has(stale.runId)) continue;
        if (stale.owner && (await this.redis.exists(`${WORKER_ALIVE_PREFIX}${stale.owner}`))) continue;
        const state = await this.store.claimStale(stale.runId, stale.owner, STALE_SECONDS);
        if (!state) continue;
        await this.failInterrupted(state);
        // A coding agent's sandbox, on a Docker host this worker shares.
        await this.coding?.removeRunSandbox(state.runId).catch(() => undefined);
      }
    } catch (error) {
      this.log.warn(`Looking for interrupted runs: ${describeError(error)}`);
    }
  }

  /** Whether a stop for the run came while no segment of it was in a worker's list. */
  private async stopMarked(runId: string): Promise<boolean> {
    return (await this.redis.exists(`${RUN_STOP_PREFIX}${runId}`).catch(() => 0)) === 1;
  }

  /** Renews this worker's Redis key, which says it is alive, for as long as a heartbeat counts. */
  private async markAlive(): Promise<void> {
    await this.redis.set(`${WORKER_ALIVE_PREFIX}${this.consumer}`, String(Date.now()), 'PX', STALE_SECONDS * 1000).catch(() => undefined);
  }

  /** Forgets Mastra's snapshot of a suspended run that will never resume. */
  private async dropSnapshot(runId: string): Promise<void> {
    try {
      const workflows = await this.mastra.getStorage()?.getStore('workflows');
      for (const workflowName of SNAPSHOT_WORKFLOWS) await workflows?.deleteWorkflowRunById({ runId, workflowName });
    } catch (error) {
      this.log.debug(`Run ${runId}: could not remove its snapshot: ${describeError(error)}`);
    }
  }

  // --- control: stop and resume ----------------------------------------------------------------

  private async takeControl([entryId, fields]: StreamEntry): Promise<void> {
    const control = parseControlEntry(fields);
    try {
      if (control) await this.applyControl(control, true);
    } finally {
      await this.ack(RUN_CONTROL_STREAM, entryId);
    }
  }

  /**
   * Applies a stop or a resume. `fromStream`: this worker read it from the stream, so it also
   * handles runs nobody holds (a run waiting for an approval) and tells the other workers.
   */
  private async applyControl(control: ControlMessage, fromStream: boolean): Promise<void> {
    if (control.type === 'stop') {
      const local = this.active.get(control.runId);
      if (local) return local.abort({ kind: 'stop' });
      // A run waiting for an approval ends here, once, whichever worker claims it. A worker that
      // finished a segment after another worker tried this hears the stop again, so it tries too.
      const waiting = await this.store.claimStopWaiting(control.runId);
      if (waiting) return this.endWaiting(waiting);
      // The run may be between its claim and its segment (a start or a resume reading its context):
      // leave a mark the segment checks once it is in the list, then look for it once more.
      await this.redis.set(`${RUN_STOP_PREFIX}${control.runId}`, '1', 'PX', STOP_MARK_MS).catch(() => undefined);
      const started = this.active.get(control.runId);
      if (started) return started.abort({ kind: 'stop' });
      // Another worker may be working on it.
      if (fromStream) await this.redis.publish(WORKER_CONTROL_CHANNEL, JSON.stringify(control));
      return;
    }
    if (control.type === 'hold' || control.type === 'release') {
      // The MCP server holds one of the run's tool calls for an approval: its clock stops meanwhile.
      const local = this.active.get(control.runId);
      if (local) return local.held(control.approvalId, control.type === 'hold');
      if (fromStream) await this.redis.publish(WORKER_CONTROL_CHANNEL, JSON.stringify(control));
      return;
    }
    // An approval a harness waits for in this process.
    const waiter = this.waiters.get(control.approvalId);
    if (waiter) return waiter({ decision: control.decision, message: control.message });
    if (!fromStream) return;
    // A run suspended in Postgres, waiting on this approval: resume it here, once.
    const state = await this.store.claimResume(control.runId, control.approvalId, this.consumer);
    if (state?.approval) {
      let ctx: RunContext;
      try {
        ctx = await this.api.context(control.runId);
      } catch (error) {
        const usage = roundUsage(sumUsage(state.usage, state.pendingUsage));
        await this.store.markEnded({ runId: state.runId, usage, activeMs: state.activeMs, changedFiles: state.changedFiles });
        await this.dropSnapshot(state.runId);
        const events = new EventSink(this.writer, state.runId);
        await events.send('run.failed', { error: `The run could not resume: ${describeError(error)}`, usage, changedFiles: state.changedFiles, conflicts: [] });
        await events.flush();
        return;
      }
      this.launch(ctx, state, { type: 'resume', approval: state.approval, decision: control.decision, message: control.message });
      return;
    }
    // Maybe another worker's harness waits for it; otherwise it was already answered.
    await this.redis.publish(WORKER_CONTROL_CHANNEL, JSON.stringify(control));
  }

  private onBroadcast(message: string): void {
    let control: ControlMessage;
    try {
      control = JSON.parse(message) as ControlMessage;
    } catch {
      return;
    }
    void this.applyControl(control, false).catch((error) => this.log.warn(`Control message: ${describeError(error)}`));
  }

  /** Ends a run stopped while it waited for an approval. */
  private async endWaiting(state: RunState): Promise<void> {
    await this.dropSnapshot(state.runId);
    const usage = roundUsage(sumUsage(state.usage, state.pendingUsage));
    await this.store.markEnded({ runId: state.runId, usage, activeMs: state.activeMs, changedFiles: state.changedFiles });
    const events = new EventSink(this.writer, state.runId);
    await events.send('run.finished', { status: 'stopped', summary: 'Stopped while it waited for an approval.', usage, changedFiles: state.changedFiles });
    await events.flush();
    this.log.info(`Run ${state.runId}: stopped while waiting`);
  }

  private waitForApproval(approvalId: string, signal: AbortSignal): Promise<{ decision: Decision; message: string | null }> {
    return new Promise((resolve, reject) => {
      const done = () => {
        this.waiters.delete(approvalId);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        done();
        reject(new Error('The run stopped while it waited for an approval.'));
      };
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.set(approvalId, (answer) => {
        done();
        resolve(answer);
      });
    });
  }
}

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** "/a.md", "/a.md, /b.md and 3 more": a few paths, each cut to a readable length. */
function listPaths(paths: string[], shown = 3): string {
  const listed = paths.slice(0, shown).map((path) => clipText(path, 200));
  if (paths.length <= shown) return listed.length > 1 ? `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)}` : (listed[0] ?? '');
  return `${listed.join(', ')} and ${paths.length - shown} more`;
}

/** A summary followed by notes, such as that the agent stopped at its limit for one turn. */
export function withNotes(summary: string, notes: string[]): string {
  return notes.reduce((text, note) => `${text} ${note}`, summary);
}

/**
 * A summary that also says what the run's save-back didn't do: files someone else saved
 * meanwhile (as withConflicts), files not saved and why, files the agent deleted that were kept,
 * and why the changed files could not be saved at all.
 */
export function withSaveNotes(summary: string, report: SaveReport): string {
  let text = withConflicts(summary, report.conflicts);
  if (report.skipped.length > 0) {
    const items = report.skipped.map((item) => `${item.path} (${item.reason.replace(/\.$/, '')})`);
    text += ` Not saved: ${listPaths(items)}.`;
  }
  if (report.deleted.length > 0) text += ` Deleted in the sandbox but kept in the workspace: ${listPaths(report.deleted)}.`;
  if (report.saveError) text += ` The changed files could not be saved: ${report.saveError}`;
  return text;
}

export function stopSummary(reason: StopReason, ctx: RunContext): string {
  if (reason.kind === 'budget' && reason.limit === 'cost') return `Stopped: the run reached its spending limit of ${money(ctx.budget.maxCostCents)}.`;
  if (reason.kind === 'budget') return `Stopped: the run reached its time limit of ${ctx.budget.maxMinutes} minutes.`;
  return 'Stopped before it finished.';
}

/** A summary that says which files were not saved because someone else saved them during the run. */
export function withConflicts(summary: string, conflicts: string[]): string {
  if (!conflicts.length) return summary;
  const which = conflicts.length === 1 ? conflicts[0] : `${conflicts.length} files`;
  return `${summary} Not saved, because someone else changed ${conflicts.length === 1 ? 'it' : 'them'} during the run: ${which}.`;
}

/** The most of a last message read for its summary: only its first paragraph, cut to 280 characters, is kept. */
const SUMMARY_INPUT_CHARS = 10_000;

/** The run's summary: the start of the agent's last message, or what it changed. */
export function finishSummary(lastMessage: string, changedFiles: string[]): string {
  const text = lastMessage.trimStart().slice(0, SUMMARY_INPUT_CHARS).trim().split(/\n\s*\n/)[0]!.replace(/\s+/g, ' ').trim();
  if (text) return clipText(text, 280);
  if (!changedFiles.length) return 'Done.';
  return `Done. Changed ${changedFiles.length === 1 ? changedFiles[0] : `${changedFiles.length} files`}.`;
}
