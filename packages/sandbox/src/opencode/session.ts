// One run's OpenCode session: sends the instruction, turns OpenCode's events into run events,
// answers permission requests through approvals, and stops on the signal or the budget.
import type { ApprovalDecision, HarnessCallbacks, HarnessEvent, HarnessRun, HarnessUsage } from '../types.js';
import { errorMessage } from '../errors.js';
import { stoppedSummary, type StopReason } from '../harness/lifecycle.js';
import type { OpencodeClient, OpencodeEvent, PermissionRequest, PermissionRule, TokenUsage } from './client.js';
import { toolRef, type McpServerRef, type ToolRef } from './permissions.js';
import { approvalDetails, failureSummary, safeInput, stepTitle, successSummary } from './titles.js';

export type { StopReason };

export interface SessionOutcome {
  status: 'finished' | 'failed' | 'stopped';
  summary: string;
  usage: HarnessUsage;
  stopReason?: StopReason;
}

export interface SessionOptions {
  client: OpencodeClient;
  run: HarnessRun;
  callbacks: HarnessCallbacks;
  permissions: PermissionRule[];
  model: { providerID: string; id: string };
  /** Aborts when the run must stop: the caller's signal, or the budget. */
  stop: AbortSignal;
  stopReason: () => StopReason | undefined;
  /** How long to wait for OpenCode to confirm a stop. */
  stopTimeoutMs: number;
  log: (message: string, details?: Record<string, unknown>) => void;
}

type End = { kind: 'succeeded' | 'failed' | 'interrupted'; error?: string };

interface Step {
  ref: ToolRef;
  input: unknown;
  started: boolean;
  finished: boolean;
}

/** The most of one text block kept for the run's summary. The worker reads only its start. */
const MAX_SUMMARY_TEXT = 200_000;
const DENIED_MESSAGE = "The person you work for said no. Don't try this again. Carry on without it, or say what you need in your last message.";
const TERMINAL = new Set(['session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted']);

/** OpenCode tokens and USD cost as run usage. Cache reads and writes count as input. */
export function toUsage(cost: number | undefined, tokens: TokenUsage | undefined): HarnessUsage {
  const t = tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
  const cents = (cost ?? 0) * 100;
  return {
    inputTokens: t.input + t.cache.read + t.cache.write,
    outputTokens: t.output + t.reasoning,
    // Whole cents, rounded up, so a run that cost anything never shows as free.
    costCents: cents > 0 ? Math.ceil(cents - 1e-9) : 0,
  };
}

export class OpencodeSession {
  readonly #o: SessionOptions;
  readonly #servers: McpServerRef[];
  readonly #steps = new Map<string, Step>();
  readonly #denied = new Map<string, string>();
  /** Tool calls whose approval nobody answered in time. */
  readonly #expired = new Set<string>();
  readonly #alwaysAllowed = new Set<string>();
  readonly #handled = new Set<string>();
  readonly #queue: PermissionRequest[] = [];
  readonly #texts = new Map<string, Map<number, string>>();
  #draining = false;
  #lastTextMessage: string | undefined;
  #textKey: string | undefined;
  #wroteText = false;
  #sessionID: string | undefined;
  #prompted = false;
  #usage: HarnessUsage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
  #end: End | undefined;
  #resolveEnd: (() => void) | undefined;
  readonly #ended: Promise<void>;
  #events = new AbortController();
  #interrupting = false;

  constructor(options: SessionOptions) {
    this.#o = options;
    this.#servers = options.run.mcpServers;
    this.#ended = new Promise((resolve) => (this.#resolveEnd = resolve));
  }

  get usage(): HarnessUsage {
    return this.#usage;
  }

  /** Called with each usage update, for the budget. */
  onUsage: (usage: HarnessUsage) => void = () => {};

  async execute(): Promise<SessionOutcome> {
    const { client, run, stop } = this.#o;
    const connected = this.#subscribe();
    await connected;
    try {
      if (stop.aborted) return this.#outcome();
      const session = await client.createSession({
        title: `Otterflo run ${run.runId}`,
        agent: 'build',
        model: this.#o.model,
        location: { directory: run.workdir },
        permissions: this.#o.permissions,
      });
      this.#sessionID = session.id;
      const onStop = () => void this.#interrupt();
      stop.addEventListener('abort', onStop, { once: true });
      try {
        if (!stop.aborted) {
          await client.prompt(session.id, run.instruction);
          this.#prompted = true;
          await this.#ended;
        } else {
          this.#finish({ kind: 'interrupted' });
        }
      } finally {
        stop.removeEventListener('abort', onStop);
      }
      await this.#refreshUsage();
      return this.#outcome();
    } finally {
      this.#events.abort();
    }
  }

  // --- Events ---------------------------------------------------------------------------

  /** Reads the event stream, reconnecting while the run is going. Resolves once connected. */
  #subscribe(): Promise<void> {
    let markConnected: () => void = () => {};
    let failConnect: (error: unknown) => void = () => {};
    const connected = new Promise<void>((resolve, reject) => {
      markConnected = resolve;
      failConnect = reject;
    });
    let first = true;
    const loop = async () => {
      for (let attempt = 0; !this.#end && !this.#events.signal.aborted; attempt++) {
        try {
          for await (const event of this.#o.client.events(this.#events.signal)) {
            if (event.type === 'server.connected') {
              if (first) {
                first = false;
                markConnected();
              } else {
                await this.#reconcile();
              }
              attempt = 0;
              continue;
            }
            this.#handle(event);
          }
        } catch (error) {
          if (this.#events.signal.aborted) return;
          if (first && attempt >= 4) {
            failConnect(error);
            return;
          }
          this.#o.log('OpenCode event stream dropped', { error: errorMessage(error) });
        }
        if (this.#end || this.#events.signal.aborted) return;
        await sleep(Math.min(5_000, 250 * 2 ** attempt));
      }
    };
    void loop();
    return connected;
  }

  /** After a reconnect: catch up on what was missed while the stream was down. */
  async #reconcile(): Promise<void> {
    const sessionID = this.#sessionID;
    if (!sessionID) return;
    try {
      const pending = await this.#o.client.listPermissions(sessionID);
      for (const request of pending) this.#ask(request);
      const session = await this.#o.client.getSession(sessionID);
      this.#setUsage(session.cost, session.tokens);
      const outcome = session.outcome;
      if (this.#prompted && (outcome === 'succeeded' || outcome === 'failed' || outcome === 'interrupted')) {
        this.#finish({ kind: outcome, ...(outcome === 'failed' ? { error: 'The model or a tool failed.' } : {}) });
      }
    } catch (error) {
      this.#o.log('Could not catch up after a reconnect', { error: errorMessage(error) });
    }
  }

  #handle(event: OpencodeEvent): void {
    const data = event.data;
    if (!this.#sessionID || data.sessionID !== this.#sessionID) {
      if (event.type === 'form.created') this.#cancelForm(data);
      return;
    }
    switch (event.type) {
      case 'session.text.started':
        this.#startText(String(data.assistantMessageID), Number(data.ordinal));
        break;
      case 'session.text.delta':
        this.#text(String(data.delta ?? ''));
        break;
      case 'session.text.ended':
        this.#endText(String(data.assistantMessageID), Number(data.ordinal), String(data.text ?? ''));
        break;
      case 'session.tool.input.started':
        this.#toolNamed(String(data.id), String(data.name));
        break;
      case 'session.tool.called':
        this.#toolCalled(String(data.id), data.input);
        break;
      case 'session.tool.success':
        this.#finishStep(String(data.id), 'ok', successSummary(this.#step(String(data.id)).ref, data.metadata));
        break;
      case 'session.tool.failed':
        this.#toolFailed(String(data.id), data.error);
        break;
      case 'permission.asked':
        this.#ask(data as unknown as PermissionRequest);
        break;
      case 'session.usage.updated':
        this.#setUsage(data.cost as number | undefined, data.tokens as TokenUsage | undefined);
        break;
      case 'session.retry.scheduled':
        this.#o.log('OpenCode is retrying a model call', { error: (data.error as { message?: string } | undefined)?.message });
        break;
      default:
        if (TERMINAL.has(event.type)) this.#terminal(event);
    }
  }

  #terminal(event: OpencodeEvent): void {
    if (event.type === 'session.execution.succeeded') this.#finish({ kind: 'succeeded' });
    else if (event.type === 'session.execution.failed') {
      const error = event.data.error as { message?: string } | undefined;
      this.#finish({ kind: 'failed', error: error?.message ?? 'The model or a tool failed.' });
    } else this.#finish({ kind: 'interrupted' });
  }

  #finish(end: End): void {
    if (this.#end) return;
    this.#end = end;
    this.#resolveEnd?.();
  }

  #emit(event: HarnessEvent): void {
    try {
      this.#o.callbacks.onEvent(event);
    } catch (error) {
      this.#o.log('onEvent threw', { error: errorMessage(error) });
    }
  }

  // --- Text -----------------------------------------------------------------------------

  #startText(messageID: string, ordinal: number): void {
    const key = `${messageID}:${ordinal}`;
    if (this.#textKey !== key && this.#wroteText) this.#emit({ type: 'message.delta', text: '\n\n' });
    this.#textKey = key;
  }

  #text(delta: string): void {
    if (!delta) return;
    this.#wroteText = true;
    this.#emit({ type: 'message.delta', text: delta });
  }

  /** Keeps the text blocks of the last message with text, for the summary: earlier messages' go, and each block is cut at MAX_SUMMARY_TEXT. */
  #endText(messageID: string, ordinal: number, text: string): void {
    let blocks = this.#texts.get(messageID);
    if (!blocks) this.#texts.set(messageID, (blocks = new Map()));
    blocks.set(ordinal, text.length > MAX_SUMMARY_TEXT ? text.slice(0, MAX_SUMMARY_TEXT) : text);
    if (!/\S/.test(text)) return;
    this.#lastTextMessage = messageID;
    for (const other of this.#texts.keys()) if (other !== messageID) this.#texts.delete(other);
  }

  #finalText(): string {
    const blocks = this.#lastTextMessage ? this.#texts.get(this.#lastTextMessage) : undefined;
    if (!blocks) return '';
    return [...blocks.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, text]) => text.trim())
      .filter(Boolean)
      .join('\n\n');
  }

  // --- Steps ----------------------------------------------------------------------------

  #step(id: string): Step {
    let step = this.#steps.get(id);
    if (!step) {
      step = { ref: toolRef('tool', this.#servers), input: undefined, started: false, finished: false };
      this.#steps.set(id, step);
    }
    return step;
  }

  #toolNamed(id: string, name: string): void {
    const step = this.#step(id);
    step.ref = toolRef(name, this.#servers);
  }

  #toolCalled(id: string, input: unknown): void {
    const step = this.#step(id);
    step.input = input;
    this.#startStep(id, step);
  }

  #startStep(id: string, step: Step): void {
    if (step.started) return;
    step.started = true;
    this.#emit({ type: 'step.started', stepId: id, tool: step.ref.tool, title: stepTitle(step.ref, step.input, this.#o.run.workdir) });
  }

  #toolFailed(id: string, error: unknown): void {
    const denied = this.#denied.get(id);
    const type = (error as { type?: string } | undefined)?.type;
    if (denied !== undefined || type === 'permission.rejected') {
      const message = denied ?? (error as { message?: string } | undefined)?.message;
      if (this.#expired.has(id)) this.#finishStep(id, 'denied', 'Nobody answered in time');
      else this.#finishStep(id, 'denied', message && message !== DENIED_MESSAGE ? `Denied: ${message}` : 'Denied');
      return;
    }
    this.#finishStep(id, 'error', failureSummary(error));
  }

  #finishStep(id: string, status: 'ok' | 'error' | 'denied', summary: string): void {
    const step = this.#step(id);
    if (step.finished) return;
    this.#startStep(id, step);
    step.finished = true;
    this.#emit({ type: 'step.finished', stepId: id, status, summary });
  }

  // --- Approvals ------------------------------------------------------------------------

  #ask(request: PermissionRequest): void {
    if (!request?.id || this.#handled.has(request.id)) return;
    this.#handled.add(request.id);
    this.#queue.push(request);
    void this.#drain();
  }

  /** One approval at a time, so "Always allow" can answer the next ones for the same tool. */
  async #drain(): Promise<void> {
    if (this.#draining) return;
    this.#draining = true;
    try {
      while (this.#queue.length > 0) {
        const request = this.#queue.shift() as PermissionRequest;
        try {
          await this.#answer(request);
        } catch (error) {
          this.#o.log('Could not answer a permission request', { error: errorMessage(error) });
        }
      }
    } finally {
      this.#draining = false;
    }
  }

  async #answer(request: PermissionRequest): Promise<void> {
    const sessionID = this.#sessionID;
    if (!sessionID || this.#end) return;
    const callID = request.source?.id;
    const known = callID ? this.#steps.get(callID) : undefined;
    // The step's own name is better ("write" rather than "edit"), when the request is for its action.
    const asked = toolRef(request.action, this.#servers);
    const ref = known && known.ref.ruleKey === asked.ruleKey ? known.ref : asked;
    const input = known?.input ?? (request.metadata?.input as unknown) ?? { action: request.action, resources: request.resources };
    if (callID) {
      const step = this.#step(callID);
      if (step.ref.ruleKey === 'tool') step.ref = ref;
      if (step.input === undefined) step.input = input;
      this.#startStep(callID, step);
    }

    if (this.#alwaysAllowed.has(ref.ruleKey)) {
      await this.#o.client.replyPermission(sessionID, request.id, 'once');
      return;
    }

    const decision = await this.#decide({
      tool: ref.ruleKey,
      title: stepTitle(ref, input, this.#o.run.workdir),
      details: approvalDetails(ref, input),
      input: safeInput(input),
    });
    if (!decision || this.#end) return;
    if (decision.decision === 'deny') {
      // For an approval nobody answered, the message says so and tells the agent to carry on.
      const message = decision.message?.trim() || DENIED_MESSAGE;
      if (callID) this.#denied.set(callID, message);
      if (callID && decision.expired) this.#expired.add(callID);
      // A reject without a message would stop the whole run, so there is always one.
      await this.#o.client.replyPermission(sessionID, request.id, 'reject', message);
      return;
    }
    if (decision.decision === 'always_allow') this.#alwaysAllowed.add(ref.ruleKey);
    await this.#o.client.replyPermission(sessionID, request.id, 'once');
  }

  /** Waits for the person's decision, or for the run to stop. */
  #decide(request: Parameters<HarnessCallbacks['requestApproval']>[0]): Promise<ApprovalDecision | undefined> {
    const stop = this.#o.stop;
    if (stop.aborted) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      const onStop = () => resolve(undefined);
      stop.addEventListener('abort', onStop, { once: true });
      this.#o.callbacks.requestApproval(request).then(
        (decision) => {
          stop.removeEventListener('abort', onStop);
          resolve(decision);
        },
        (error: unknown) => {
          stop.removeEventListener('abort', onStop);
          reject(error);
        },
      );
    });
  }

  #cancelForm(data: Record<string, unknown>): void {
    const form = data.form as { id?: string; sessionID?: string } | undefined;
    if (!form?.id || form.sessionID !== this.#sessionID || !this.#sessionID) return;
    this.#o.log('Cancelled an input request no one can answer', { formID: form.id });
    void this.#o.client.cancelForm(this.#sessionID, form.id).catch(() => undefined);
  }

  // --- Usage and stopping ---------------------------------------------------------------

  #setUsage(cost: number | undefined, tokens: TokenUsage | undefined): void {
    if (cost === undefined && tokens === undefined) return;
    this.#usage = toUsage(cost, tokens);
    this.onUsage(this.#usage);
  }

  async #refreshUsage(): Promise<void> {
    if (!this.#sessionID) return;
    try {
      const session = await this.#o.client.getSession(this.#sessionID);
      this.#setUsage(session.cost, session.tokens);
    } catch (error) {
      this.#o.log('Could not read the final usage', { error: errorMessage(error) });
    }
  }

  async #interrupt(): Promise<void> {
    if (this.#interrupting || this.#end || !this.#sessionID) return;
    this.#interrupting = true;
    const timer = setTimeout(() => this.#finish({ kind: 'interrupted' }), this.#o.stopTimeoutMs);
    try {
      const interrupted = await this.#o.client.interrupt(this.#sessionID);
      // Nothing was running, for example while it waited for a prompt to start.
      if (!interrupted) this.#finish({ kind: 'interrupted' });
    } catch (error) {
      this.#o.log('Could not stop OpenCode', { error: errorMessage(error) });
      this.#finish({ kind: 'interrupted' });
    }
    await this.#ended;
    clearTimeout(timer);
  }

  #outcome(): SessionOutcome {
    const reason = this.#o.stopReason();
    for (const [id, step] of this.#steps) {
      if (step.started && !step.finished) this.#finishStep(id, 'error', reason ? 'Stopped' : 'Did not finish');
    }
    const usage = this.#usage;
    if (reason) return { status: 'stopped', summary: stoppedSummary(reason, this.#o.run.budget), usage, stopReason: reason };
    const end = this.#end;
    if (end?.kind === 'succeeded') return { status: 'finished', summary: this.#finalText() || 'Finished.', usage };
    if (end?.kind === 'failed') return { status: 'failed', summary: `The run failed: ${end.error ?? 'unknown error'}`, usage };
    return { status: 'failed', summary: 'OpenCode stopped before the run finished.', usage };
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
