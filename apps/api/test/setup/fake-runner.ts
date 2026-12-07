// A server runner for the e2e suites, played over HTTP and Redis the way apps/runner does it
// (contracts/agent-runs.md, "Runner protocol"; contracts/agent-swarms.md, "Runner protocol"), with a
// scripted agent in place of each ACP adapter. It tells the API which coding agents it can run, claims
// runs from `otterflo:runs` with the runners' consumer group, reads each run's context, writes its
// events to `otterflo:run-events` and follows `otterflo:run-control` (stops). At the end of every
// prompt of a run whose context has `swarm` it calls `turn-ended`, and finishes, prompts again or
// parks, as the runner's prompt loop does. A parked run leaves its records; a restarted process ends
// the runs its records still hold (`end_own_runs`). No sandbox and no model: a script calls
// Otterflo's MCP tools with the run's token, each call a step as the runner reports it, and says what
// its model calls cost, which the runner borrows from the run's budget as its model proxy does.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Redis } from 'ioredis';

export type Json = Record<string, any>;

export interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  _meta?: Json;
}

/** What a turn hands back: the run's last words if it finishes now, or that the agent failed. */
export interface TurnEnd {
  summary?: string;
  changedFiles?: string[];
  /** The agent failed: the run ends `failed` with this error. */
  fail?: string;
}

/** One prompt of a run, as its scripted agent sees it. */
export interface Turn {
  runId: string;
  /** 1 for the run's first prompt, then one more each prompt; a woken lead's is its wake's turn. */
  number: number;
  /** What the agent was prompted with: its instruction, a wake's text, or `turn-ended`'s prompt. */
  prompt: string;
  /** The run's context, as the runner read it at this claim. */
  context: Json;
  /** Aborted when the run is stopped (or its runner dies). */
  signal: AbortSignal;
  /** Calls one of Otterflo's MCP tools with the run's token, reported as a step. */
  call(name: string, args?: Json): Promise<ToolResult>;
  /** The same, for a call that must work: its JSON answer. */
  json(name: string, args?: Json): Promise<Json>;
  /** The agent's text. */
  say(text: string): Promise<void>;
  /** Model calls that cost `cents`, borrowed from the run's budget first as the model proxy does. */
  spend(cents: number): Promise<void>;
  /** Waits until the test opens `gate` (FakeRunner.open), or the run is stopped. */
  wait(gate: string): Promise<void>;
}

export type Script = (turn: Turn) => Promise<TurnEnd | void>;

const RUNS_STREAM = 'otterflo:runs';
const RUN_EVENTS_STREAM = 'otterflo:run-events';
const RUN_CONTROL_STREAM = 'otterflo:run-control';
const RUNNER_GROUP = 'runner';
const AGENTS_AVAILABLE_KEY = 'otterflo:agents:available';
/** How long a run waits for the test to give its agent a script. */
const SCRIPT_WAIT_MS = 10_000;

/** What apps/runner's records::lost_message says for a run its runner stopped under. */
export const lostMessage = (agent: string) =>
  `The runner stopped while ${agent} was working on this run. It can't pick up where it left off yet, so start the run again.`;

interface Deferred {
  promise: Promise<void>;
  resolve(): void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

/** What a runner keeps across a restart, as apps/runner keeps it in Redis, and what the test gave it. */
interface Shared {
  scripts: Array<{ match: (context: Json) => boolean; script: Script }>;
  gates: Map<string, Deferred>;
  /** The runs on record: run id → the process (consumer) that holds it and its agent's name. */
  records: Map<string, { owner: string; agent: string }>;
  /** Claims made, by run and turn: a run's entry read twice starts it once. */
  claims: Set<string>;
}

interface Held {
  abort: AbortController;
  stopped: boolean;
}

export class FakeRunner {
  /** Anything a script or the runner did that the test didn't expect: the run failed with it. */
  readonly errors: string[] = [];
  /** Control messages it read for its runs (`yield`, `steer`, `stop`…), in order. */
  readonly controls: Json[] = [];
  /** Turn-ended answers it got, in order: run id, turn, answer. */
  readonly answers: Array<{ runId: string; turn: number; answer: Json }> = [];
  private readonly held = new Map<string, Held>();
  private readonly busy = new Set<Promise<void>>();
  private reader: Redis | null = null;
  private control: Redis | null = null;
  private writer: Redis | null = null;
  private loops: Array<Promise<void>> = [];
  private running = false;
  /** While set, runs read from the queue wait here before they are claimed (`pause`). */
  private paused: Deferred | null = null;
  /** Crashed: it writes nothing more, and leaves its records as they are. */
  private dead = false;

  constructor(
    private readonly options: { url: string; redisUrl: string; serviceToken: string; consumer: string; agents?: string[] },
    private readonly shared: Shared = { scripts: [], gates: new Map(), records: new Map(), claims: new Set() },
  ) {}

  get consumer(): string {
    return this.options.consumer;
  }

  /** The agent for runs whose context `match` takes, the first that matches; `first`: before those set already. */
  script(match: (context: Json) => boolean, script: Script, options: { first?: boolean } = {}): void {
    if (options.first) this.shared.scripts.unshift({ match, script });
    else this.shared.scripts.push({ match, script });
  }

  /** The agent of a task's runs; `first`: it takes the task's next runs over from a script set before. */
  onTask(taskId: string, script: Script, options: { first?: boolean } = {}): void {
    this.script((context) => context.run?.taskId === taskId, script, options);
  }

  /** The agent of a chat's runs. */
  onChat(chatId: string, script: Script): void {
    this.script((context) => context.run?.chatId === chatId, script);
  }

  /** The agent of runs whose instruction holds `text`: a helper, by the instructions its lead gave it. */
  onInstruction(text: string, script: Script): void {
    this.script((context) => typeof context.instruction === 'string' && context.instruction.includes(text), script);
  }

  /** Lets scripts waiting on `gate` go on. */
  open(gate: string): void {
    this.gateOf(gate).resolve();
  }

  /**
   * Claims nothing new until `resume`: runs queued meanwhile stay `queued`, as they do while every
   * runner is busy. Runs it holds already go on. For a test that reads what a call answered about
   * runs it queued before a runner could take them.
   */
  pause(): void {
    this.paused ??= deferred();
  }

  /** Claims again, starting with the runs queued while it was paused. */
  resume(): void {
    this.paused?.resolve();
    this.paused = null;
  }

  /** The runs it holds now. */
  holding(): string[] {
    return [...this.held.keys()];
  }

  /**
   * Starts: ends what its records still hold, reports its agents, joins the consumer group, and
   * reads runs and controls. `fresh`: the first process of this name in the suite, which leaves runs
   * queued before now to whoever read them (an entry queued before it started is not this one's;
   * each suite file starts on an empty Redis, test/setup/file-state.ts). A restarted process reads
   * on from where its group was.
   */
  async start(options: { fresh?: boolean } = {}): Promise<void> {
    // Its own connections: XREADGROUP and XREAD block theirs while they wait.
    this.reader = new Redis(this.options.redisUrl, { maxRetriesPerRequest: null });
    this.control = new Redis(this.options.redisUrl, { maxRetriesPerRequest: null });
    this.writer = new Redis(this.options.redisUrl, { maxRetriesPerRequest: null });
    for (const client of [this.reader, this.control, this.writer]) client.on('error', () => undefined);
    // A new process ends the runs its records still hold: they can't be picked up where they were.
    for (const [runId, record] of [...this.shared.records]) {
      if (record.owner !== this.consumer) continue;
      this.shared.records.delete(runId);
      await this.write(runId, 'run.failed', { error: lostMessage(record.agent) });
    }
    const until = String(Date.now() + 15 * 60_000);
    for (const agent of [...(this.options.agents ?? []), 'sandbox:docker']) await this.writer.hset(AGENTS_AVAILABLE_KEY, `${agent}|${this.consumer}`, until);
    try {
      await this.reader.xgroup('CREATE', RUNS_STREAM, RUNNER_GROUP, '$', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
      if (options.fresh) await this.reader.xgroup('SETID', RUNS_STREAM, RUNNER_GROUP, '$');
    }
    const controlFrom = (await this.control.xrevrange(RUN_CONTROL_STREAM, '+', '-', 'COUNT', 1))[0]?.[0] ?? '0';
    this.running = true;
    this.loops = [this.claimLoop(), this.controlLoop(controlFrom)];
  }

  /**
   * Dies the way a killed process does: it reads and writes nothing more, its scripts stop where
   * they are, and its records stay for the next process with its name.
   */
  async crash(): Promise<void> {
    this.dead = true;
    for (const held of this.held.values()) held.abort.abort();
    await this.halt();
  }

  /** A new process with this one's name (`RUNNER_CONSUMER` is stable), the same records and scripts. */
  async restart(): Promise<FakeRunner> {
    if (!this.dead) await this.crash();
    const next = new FakeRunner(this.options, this.shared);
    await next.start();
    return next;
  }

  /** Stops for good: its loops end and its report goes. Runs still held end as a crash leaves them. */
  async close(): Promise<void> {
    if (!this.dead) await this.crash();
    const redis = new Redis(this.options.redisUrl);
    for (const agent of [...(this.options.agents ?? []), 'sandbox:docker']) await redis.hdel(AGENTS_AVAILABLE_KEY, `${agent}|${this.consumer}`).catch(() => 0);
    redis.disconnect();
  }

  private async halt(): Promise<void> {
    this.running = false;
    // A paused claim lets go, and claims nothing.
    this.resume();
    this.reader?.disconnect();
    this.control?.disconnect();
    await Promise.allSettled(this.loops);
    await Promise.allSettled([...this.busy]);
    this.writer?.disconnect();
  }

  private gateOf(name: string): Deferred {
    let gate = this.shared.gates.get(name);
    if (!gate) this.shared.gates.set(name, (gate = deferred()));
    return gate;
  }

  // --- reading ----------------------------------------------------------------------------------

  private async claimLoop(): Promise<void> {
    while (this.running) {
      let reply: Array<[string, Array<[string, string[]]>]> | null;
      try {
        reply = (await this.reader!.xreadgroup('GROUP', RUNNER_GROUP, this.consumer, 'COUNT', 10, 'BLOCK', 200, 'STREAMS', RUNS_STREAM, '>')) as typeof reply;
      } catch {
        if (!this.running) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
        continue;
      }
      for (const [id, fields] of reply?.[0]?.[1] ?? []) {
        if (!this.running) return;
        await this.take(id, fieldsOf(fields).runId ?? '');
      }
    }
  }

  private async controlLoop(from: string): Promise<void> {
    let last = from;
    while (this.running) {
      let reply: Array<[string, Array<[string, string[]]>]> | null;
      try {
        reply = (await this.control!.xread('COUNT', 50, 'BLOCK', 200, 'STREAMS', RUN_CONTROL_STREAM, last)) as typeof reply;
      } catch {
        if (!this.running) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
        continue;
      }
      for (const [id, fields] of reply?.[0]?.[1] ?? []) {
        last = id;
        const control = fieldsOf(fields);
        const held = control.runId ? this.held.get(control.runId) : undefined;
        if (!held) continue;
        this.controls.push(control);
        // A stop ends the agent's prompt; the run then ends `stopped`, as apps/runner ends it.
        if (control.type === 'stop') {
          held.stopped = true;
          held.abort.abort();
        }
      }
    }
  }

  /** One `otterflo:runs` entry: its context read, then its run claimed, recorded and started. */
  private async take(entryId: string, runId: string): Promise<void> {
    // Paused: the entry is read but not claimed until the test resumes it.
    while (this.paused && this.running) await this.paused.promise;
    if (!this.running) return;
    const ack = () => this.reader!.xack(RUNS_STREAM, RUNNER_GROUP, entryId);
    const read = await this.internal('GET', `/internal/runs/${runId}/context`);
    // Gone, ended or stopped before a runner read it: nothing to do.
    if (read.status !== 200 || read.body.run?.status !== 'queued') return void (await ack());
    const context = read.body;
    const claim = `${runId}:${context.swarm?.wake?.turn ?? 0}`;
    if (this.shared.claims.has(claim)) return void (await ack());
    this.shared.claims.add(claim);
    this.shared.records.set(runId, { owner: this.consumer, agent: context.run.agent.name });
    await ack();
    const work = this.work(context).finally(() => this.busy.delete(work));
    this.busy.add(work);
  }

  // --- a run ------------------------------------------------------------------------------------

  private async work(context: Json): Promise<void> {
    const runId = context.run.id as string;
    const held: Held = { abort: new AbortController(), stopped: false };
    this.held.set(runId, held);
    const mcp = new Client({ name: 'otterflo-agent', version: '1' });
    // What the run spent and was lent before this claim (a woken lead's turns before its wake) and since.
    let spent = Number(context.run.usage?.costCents ?? 0);
    let lent = 0;
    let tokens = { input: Number(context.run.usage?.inputTokens ?? 0), output: Number(context.run.usage?.outputTokens ?? 0) };
    const changed = new Set<string>(context.run.changedFiles ?? []);
    const usage = () => ({ inputTokens: tokens.input, outputTokens: tokens.output, costCents: spent });
    let steps = 0;
    let lastText: string | null = null;
    try {
      await mcp.connect(new StreamableHTTPClientTransport(new URL(`${this.options.url}/internal/mcp`), { requestInit: { headers: { authorization: `Bearer ${context.mcp.token}` } } }));
      const wake = context.swarm?.wake as { turn: number; text: string } | undefined;
      let number = wake?.turn ?? 1;
      let prompt: string = wake?.text ?? context.instruction;
      await this.write(runId, 'run.started', wake ? { turn: number } : {});
      const script = await this.scriptFor(context, held.abort.signal);
      for (;;) {
        const call = async (name: string, args: Json = {}): Promise<ToolResult> => {
          const stepId = `step-${++steps}`;
          await this.write(runId, 'step.started', { stepId, tool: { name, server: 'otterflo' }, title: name, input: args });
          const result = (await mcp.callTool({ name, arguments: args }, undefined, { signal: held.abort.signal, timeout: 120_000 })) as ToolResult;
          await this.write(runId, 'step.finished', { stepId, status: result.isError ? 'error' : 'ok', summary: '' });
          return result;
        };
        const turn: Turn = {
          runId,
          number,
          prompt,
          context,
          signal: held.abort.signal,
          call,
          json: async (name, args = {}) => {
            const result = await call(name, args);
            if (result.isError) throw new Error(`${name}: ${result.content[0]?.text ?? 'a tool error'}`);
            return JSON.parse(result.content[0]!.text) as Json;
          },
          say: async (text) => {
            lastText = text;
            await this.write(runId, 'message.completed', { text });
          },
          spend: async (cents) => {
            if (spent + cents > lent + Number(context.run.usage?.costCents ?? 0)) {
              const borrowed = await this.internal('POST', `/internal/runs/${runId}/spend/borrow`, { spentCents: spent, minCents: cents, wantCents: Math.max(cents, 100) });
              if (borrowed.status !== 200) throw new Error(`borrow: ${borrowed.status} ${JSON.stringify(borrowed.body)}`);
              lent += Number(borrowed.body.grantedCents);
            }
            spent += cents;
            tokens = { input: tokens.input + 1000 * cents, output: tokens.output + 100 * cents };
          },
          wait: async (gate) => {
            const stopped = new Promise<never>((_, reject) => {
              if (held.abort.signal.aborted) reject(new Error('stopped'));
              held.abort.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
            });
            await Promise.race([this.gateOf(gate).promise, stopped]);
          },
        };
        const end = (await script(turn)) ?? {};
        for (const path of end.changedFiles ?? []) changed.add(path);
        if (held.stopped) break;
        if (end.fail) return void (await this.write(runId, 'run.failed', { error: end.fail, usage: usage(), changedFiles: [...changed] }));
        const summary = end.summary ?? lastText;
        if (!context.swarm) return void (await this.finish(runId, summary, usage(), changed));
        const answered = await this.internal('POST', `/internal/runs/${runId}/turn-ended`, {
          turn: number,
          stopReason: 'end_turn',
          usage: { ...usage(), workingSeconds: 30 * number },
          spentCents: spent,
          summary,
        });
        if (answered.status === 409) return;
        if (answered.status !== 200) throw new Error(`turn-ended: ${answered.status} ${JSON.stringify(answered.body)}`);
        this.answers.push({ runId, turn: number, answer: answered.body });
        if (held.stopped) break;
        if (answered.body.next === 'finish') return void (await this.finish(runId, summary, usage(), changed));
        // Parked: what it used and saved so far, and off the records; the API wakes it later.
        if (answered.body.next === 'park') return void (await this.write(runId, 'run.parked', { turn: number, usage: usage(), workingSeconds: 30 * number, changedFiles: [...changed], conflicts: [] }));
        number += 1;
        prompt = answered.body.text as string;
      }
      await this.write(runId, 'run.finished', { status: 'stopped', summary: 'Stopped.', usage: usage(), changedFiles: [...changed] });
    } catch (error) {
      if (this.dead) return;
      if (held.stopped) return void (await this.write(runId, 'run.finished', { status: 'stopped', summary: 'Stopped.', usage: usage(), changedFiles: [...changed] }));
      const message = error instanceof Error ? error.message : String(error);
      this.errors.push(`Run ${runId}: ${message}`);
      await this.write(runId, 'run.failed', { error: message, usage: usage() });
    } finally {
      this.held.delete(runId);
      // A crash leaves its records for the next process; any other end takes the run off them.
      if (!this.dead) this.shared.records.delete(runId);
      await mcp.close().catch(() => undefined);
    }
  }

  private async finish(runId: string, summary: string | null, usage: Json, changed: Set<string>): Promise<void> {
    await this.write(runId, 'run.finished', { status: 'finished', summary: summary ?? 'Done.', usage, changedFiles: [...changed] });
  }

  /** The run's script, waiting a little for the test to give it one (a helper's is given once its lead started it). */
  private async scriptFor(context: Json, signal: AbortSignal): Promise<Script> {
    const deadline = Date.now() + SCRIPT_WAIT_MS;
    for (;;) {
      const found = this.shared.scripts.find((entry) => entry.match(context));
      if (found) return found.script;
      if (Date.now() > deadline || signal.aborted) throw new Error(`No script for run ${context.run.id} (${String(context.instruction).slice(0, 80)})`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  private async write(runId: string, type: string, data: Json): Promise<void> {
    if (this.dead) return;
    await this.writer!.xadd(RUN_EVENTS_STREAM, '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  }

  private async internal(method: string, path: string, body?: Json): Promise<{ status: number; body: Json }> {
    const res = await fetch(`${this.options.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.options.serviceToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  }
}

function fieldsOf(flat: string[]): Record<string, string> {
  return Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2]!, flat[i * 2 + 1]!]));
}
