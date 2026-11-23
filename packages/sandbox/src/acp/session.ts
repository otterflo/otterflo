// One run's ACP session: starts the agent's session, sends the instruction, turns session
// updates into run events, answers permission requests by the run's rules and approvals,
// and cancels on the signal or the budget.
import { errorMessage } from '../errors.js';
import { clipText, tailText } from '../text.js';
import type { AgentOutcome, StopReason } from '../harness/lifecycle.js';
import { stoppedSummary } from '../harness/lifecycle.js';
import { ruleFor, type ToolRef } from '../opencode/permissions.js';
import { approvalDetails, safeInput, stepTitle } from '../opencode/titles.js';
import type { ApprovalDecision, HarnessCallbacks, HarnessEvent, HarnessRun, HarnessUsage } from '../types.js';
import type { AcpAgent } from '../agents/acp-agents.js';
import { AcpConnection, AcpError, ACP_ERRORS } from './connection.js';
import {
  ACP_PROTOCOL_VERSION,
  type InitializeResponse,
  type NewSessionResponse,
  type PermissionOutcome,
  type PromptResponse,
  type RequestPermissionParams,
  type SessionConfigOption,
  type SessionUpdate,
  type ToolCall,
} from './protocol.js';
import { acpToolRef, isInternal, pickOption } from './tools.js';

export interface AcpSessionOptions {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  agent: AcpAgent;
  run: HarnessRun;
  callbacks: HarnessCallbacks;
  stop: AbortSignal;
  stopReason: () => StopReason | undefined;
  stopTimeoutMs: number;
  usage: (usage: HarnessUsage) => void;
  log: (message: string, details?: Record<string, unknown>) => void;
  /** The agent's recent stderr, for error messages. */
  stderr?: () => string;
}

interface Step {
  call: ToolCall;
  ref: ToolRef;
  started: boolean;
  finished: boolean;
}

/** Denials to tell the agent about: ACP has no field for the reason. */
interface Denial {
  title: string;
  message?: string;
  /** A person said no, rather than a rule. */
  byPerson: boolean;
  /** Nobody answered in time; `message` tells the agent to carry on. */
  expired?: boolean;
}

const MAX_FOLLOW_UPS = 5;
/** What a run's summary says after the agent's words when it stopped at its limit for one turn. */
export const TURN_LIMIT_NOTE = 'The agent stopped at its limit for one turn, so the work may be unfinished.';
/** The most of the agent's last message kept for the run's summary. The worker reads only its start. */
const MAX_SUMMARY_TEXT = 200_000;

export class AcpSession {
  readonly #o: AcpSessionOptions;
  readonly #connection: AcpConnection;
  readonly #steps = new Map<string, Step>();
  readonly #alwaysAllowed = new Set<string>();
  readonly #pending = new Set<() => void>();
  #queue: Promise<unknown> = Promise.resolve();
  #prompting = false;
  #denials: Denial[] = [];
  #sessionId: string | undefined;
  #messageId: string | null | undefined;
  #wroteText = false;
  #text = '';
  #usage: HarnessUsage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
  #cancelled = false;

  constructor(options: AcpSessionOptions) {
    this.#o = options;
    this.#connection = new AcpConnection({
      input: options.input,
      output: options.output,
      onRequest: (method, params) => this.#onRequest(method, params),
      onNotification: (method, params) => this.#onNotification(method, params),
      log: options.log,
    });
  }

  async execute(): Promise<AgentOutcome> {
    const { agent, run, stop } = this.#o;
    const onStop = () => void this.#cancel();
    stop.addEventListener('abort', onStop, { once: true });
    try {
      const init = await this.#connection.request<InitializeResponse>('initialize', {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'otterflo', title: 'Otterflo', version: '0.0.0' },
      });
      if (init.protocolVersion !== ACP_PROTOCOL_VERSION) {
        throw new Error(`${agent.name} speaks ACP version ${init.protocolVersion}; Otterflo speaks version ${ACP_PROTOCOL_VERSION}.`);
      }
      const methods = (init.authMethods ?? []).filter((method) => !method.type || method.type === 'agent').map((method) => method.id);
      if (agent.authMethod && methods.includes(agent.authMethod)) await this.#connection.request('authenticate', { methodId: agent.authMethod });

      if (run.mcpServers.length > 0 && !init.agentCapabilities?.mcpCapabilities?.http) {
        throw new Error(`${agent.name} can't use MCP servers over HTTP, so it can't reach the workspace's tools.`);
      }
      const session = await this.#connection.request<NewSessionResponse>('session/new', {
        cwd: run.workdir,
        mcpServers: run.mcpServers.map((server) => ({
          type: 'http',
          name: server.name,
          url: server.url,
          headers: Object.entries(server.headers).map(([name, value]) => ({ name, value })),
        })),
      });
      this.#sessionId = session.sessionId;
      await this.#configure(session);
      return await this.#prompts();
    } catch (error) {
      if (this.#o.stopReason()) return this.#stopped();
      const stderr = this.#o.stderr?.().trim();
      const reason = error instanceof AcpError && error.code === ACP_ERRORS.authRequired ? `${agent.name} needs to sign in: ${error.message}` : errorMessage(error);
      throw new Error(stderr && this.#connection.isClosed ? `${reason} The agent said: ${tailText(stderr, 500)}` : reason);
    } finally {
      stop.removeEventListener('abort', onStop);
      this.#connection.close('The run ended.');
    }
  }

  /** Picks the run's model and the mode that asks before acting. */
  async #configure(session: NewSessionResponse): Promise<void> {
    const { agent, run } = this.#o;
    let options = session.configOptions ?? [];
    const set = async (option: SessionConfigOption, value: string) => {
      if (option.currentValue === value) return;
      const result = await this.#connection.request<{ configOptions?: SessionConfigOption[] }>('session/set_config_option', {
        sessionId: session.sessionId,
        configId: option.id,
        value,
      });
      if (result?.configOptions) options = result.configOptions;
    };

    const model = agent.model?.(run);
    if (model) {
      const option = options.find((item) => item.category === 'model' || item.id === 'model');
      if (option) {
        const values = flatten(option);
        if (!values.includes(model)) {
          throw new Error(`${agent.name} doesn't offer the model ${model}. It offers: ${values.slice(0, 12).join(', ')}.`);
        }
        await set(option, model);
      } else {
        this.#o.log('The agent has no model option; it uses its own default model', { model });
      }
    }

    const mode = agent.mode?.(run);
    if (mode) {
      const option = options.find((item) => item.category === 'mode' || item.id === 'mode');
      if (option && flatten(option).includes(mode)) await set(option, mode);
      else if (session.modes?.availableModes.some((item) => item.id === mode)) {
        if (session.modes.currentModeId !== mode) await this.#connection.request('session/set_mode', { sessionId: session.sessionId, modeId: mode });
      } else {
        throw new Error(`${agent.name} has no "${mode}" mode to run in.`);
      }
    }
  }

  /** Sends the instruction, then tells the agent about denials when it stopped because of one. */
  async #prompts(): Promise<AgentOutcome> {
    let text = this.#o.run.instruction;
    for (let turn = 0; ; turn++) {
      if (this.#o.stop.aborted) return this.#stopped();
      this.#prompting = true;
      let result: PromptResponse;
      try {
        result = await this.#connection.request<PromptResponse>('session/prompt', {
          sessionId: this.#sessionId,
          prompt: [{ type: 'text', text }],
        });
      } finally {
        this.#prompting = false;
      }
      this.#promptUsage(result);
      if (this.#o.stopReason()) return this.#stopped();
      const denials = this.#denials;
      this.#denials = [];
      // The person's own words, or a request nobody answered, go back to the agent; other denials only when one stopped it.
      const told = denials.some((denial) => (denial.byPerson && denial.message) || denial.expired);
      if (denials.length > 0 && (result.stopReason === 'cancelled' || told) && turn < MAX_FOLLOW_UPS) {
        // ACP can't carry a reason with a denial, and some agents end the turn on one.
        text = followUp(denials);
        this.#text = '';
        continue;
      }
      return this.#finished(result);
    }
  }

  #finished(result: PromptResponse): AgentOutcome {
    this.#closeSteps('Did not finish');
    const usage = this.#usage;
    const summary = this.#text.trim();
    switch (result.stopReason) {
      case 'end_turn':
        return { status: 'finished', summary: summary || 'Finished.', usage };
      // A note of its own: the worker keeps only the summary's first paragraph.
      case 'max_tokens':
      case 'max_turn_requests':
        return { status: 'finished', summary: summary || 'Finished.', usage, notes: [TURN_LIMIT_NOTE] };
      case 'refusal':
        return { status: 'failed', summary: 'The model refused to go on.', usage };
      default:
        return { status: 'failed', summary: `${this.#o.agent.name} stopped before the run finished.`, usage };
    }
  }

  #stopped(): AgentOutcome {
    this.#closeSteps('Stopped');
    const reason = this.#o.stopReason() ?? 'signal';
    return { status: 'stopped', summary: stoppedSummary(reason, this.#o.run.budget), usage: this.#usage };
  }

  // --- Agent requests -------------------------------------------------------------------

  async #onRequest(method: string, params: unknown): Promise<unknown> {
    if (method === 'session/request_permission') {
      // One at a time, so "Always allow" can answer the next ones for the same tool.
      const answer = this.#queue.then(() => this.#permission(params as RequestPermissionParams));
      this.#queue = answer.catch(() => undefined);
      return answer;
    }
    // Otterflo offers no client file system or terminals: agents use their own in the sandbox.
    throw new AcpError(ACP_ERRORS.methodNotFound, `Otterflo does not offer ${method}.`);
  }

  async #permission(params: RequestPermissionParams): Promise<PermissionOutcome> {
    if (this.#cancelled || this.#o.stop.aborted) return { outcome: { outcome: 'cancelled' } };
    const call = params.toolCall;
    const step = this.#track(call);
    const ref = step.ref;
    const input = step.call.rawInput ?? {};
    const title = this.#title(step);
    const choose = (kind: 'allow_once' | 'reject_once'): PermissionOutcome => {
      const option = pickOption(params.options, kind);
      return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } };
    };
    if (isInternal(step.call)) return choose('allow_once');
    this.#start(call.toolCallId, step);
    const rule = ruleFor(ref, this.#o.run.rules ?? {});
    if (rule === 'allowed' || this.#alwaysAllowed.has(ref.ruleKey)) return choose('allow_once');
    if (rule === 'off') {
      this.#deny(call.toolCallId, { title, message: 'That tool is turned off in this workspace.', byPerson: false });
      return choose('reject_once');
    }

    const decision = await this.#decide({
      tool: ref.ruleKey,
      title,
      details: approvalDetails(ref, input),
      input: safeInput(input),
    });
    if (!decision) return { outcome: { outcome: 'cancelled' } };
    if (decision.decision === 'deny') {
      const message = decision.message?.trim();
      this.#deny(call.toolCallId, { title, byPerson: !decision.expired, ...(decision.expired ? { expired: true } : {}), ...(message ? { message } : {}) });
      return choose('reject_once');
    }
    if (decision.decision === 'always_allow') this.#alwaysAllowed.add(ref.ruleKey);
    return choose('allow_once');
  }

  #deny(toolCallId: string, denial: Denial): void {
    this.#denials.push(denial);
    const step = this.#steps.get(toolCallId);
    if (step) {
      step.finished = true;
      const summary = denial.expired ? 'Nobody answered in time' : denial.message ? `Denied: ${denial.message}` : 'Denied';
      this.#emit({ type: 'step.finished', stepId: toolCallId, status: 'denied', summary });
    }
  }

  /** Waits for the person's decision, or for the run to stop. */
  #decide(request: Parameters<HarnessCallbacks['requestApproval']>[0]): Promise<ApprovalDecision | undefined> {
    return new Promise((resolve, reject) => {
      const cancel = () => {
        this.#pending.delete(cancel);
        resolve(undefined);
      };
      this.#pending.add(cancel);
      this.#o.callbacks.requestApproval(request).then(
        (decision) => {
          if (this.#pending.delete(cancel)) resolve(this.#cancelled ? undefined : decision);
        },
        (error: unknown) => {
          if (this.#pending.delete(cancel)) reject(error);
        },
      );
    });
  }

  // --- Session updates ------------------------------------------------------------------

  #onNotification(method: string, params: unknown): void {
    if (method !== 'session/update') return;
    const { sessionId, update } = params as { sessionId?: string; update?: SessionUpdate };
    if (!update || (this.#sessionId && sessionId !== this.#sessionId)) return;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const chunk = update as Extract<SessionUpdate, { sessionUpdate: 'agent_message_chunk' }>;
        if (chunk.content?.type !== 'text' || !chunk.content.text) return;
        if (this.#wroteText && chunk.messageId !== undefined && chunk.messageId !== this.#messageId) {
          this.#emit({ type: 'message.delta', text: '\n\n' });
          this.#text = '';
        }
        this.#messageId = chunk.messageId;
        this.#wroteText = true;
        // Kept for the summary, up to a limit: an agent can stream a message without end.
        if (this.#text.length < MAX_SUMMARY_TEXT) this.#text += chunk.content.text.slice(0, MAX_SUMMARY_TEXT - this.#text.length);
        this.#emit({ type: 'message.delta', text: chunk.content.text });
        return;
      }
      case 'tool_call':
      case 'tool_call_update':
        this.#toolUpdate(update as ToolCall & { sessionUpdate: string });
        return;
      case 'usage_update': {
        const cost = (update as Extract<SessionUpdate, { sessionUpdate: 'usage_update' }>).cost;
        if (cost && cost.currency === 'USD' && Number.isFinite(cost.amount)) {
          const cents = cost.amount * 100;
          this.#usage = { ...this.#usage, costCents: cents > 0 ? Math.ceil(cents - 1e-9) : 0 };
          this.#o.usage(this.#usage);
        }
        return;
      }
      default:
        return;
    }
  }

  #toolUpdate(update: ToolCall): void {
    const isNew = !this.#steps.has(update.toolCallId);
    const step = this.#track(update);
    if (isInternal(step.call)) return;
    // The final message is the text after the last tool call.
    if (isNew) this.#text = '';
    const status = step.call.status;
    const hasInput = step.call.rawInput && typeof step.call.rawInput === 'object' && Object.keys(step.call.rawInput).some((key) => key !== 'cwd');
    if (status === 'in_progress' || status === 'completed' || status === 'failed' || hasInput) this.#start(update.toolCallId, step);
    if (status === 'completed') this.#finish(update.toolCallId, step, 'ok', summaryOf(step.call));
    if (status === 'failed') this.#finish(update.toolCallId, step, 'error', failureOf(step.call));
  }

  /** Merges an update into what is known about a tool call. */
  #track(update: ToolCall): Step {
    let step = this.#steps.get(update.toolCallId);
    const merged: ToolCall = { ...step?.call, ...stripNulls(update), toolCallId: update.toolCallId };
    if (!step) {
      step = { call: merged, ref: acpToolRef(merged, this.#o.run.mcpServers), started: false, finished: false };
      this.#steps.set(update.toolCallId, step);
    } else {
      step.call = merged;
      if (update.name || (!step.started && (update.kind || update.title))) step.ref = acpToolRef(merged, this.#o.run.mcpServers);
    }
    return step;
  }

  #title(step: Step): string {
    if (step.ref.tool.server === 'agent') return clip(step.call.title || step.ref.tool.name);
    const input = { ...(step.call.locations?.[0]?.path ? { path: step.call.locations[0].path } : {}), ...asObject(step.call.rawInput) };
    return stepTitle(step.ref, input, this.#o.run.workdir);
  }

  #start(id: string, step: Step): void {
    if (step.started) return;
    step.started = true;
    this.#emit({ type: 'step.started', stepId: id, tool: step.ref.tool, title: this.#title(step) });
  }

  #finish(id: string, step: Step, status: 'ok' | 'error', summary: string): void {
    if (step.finished) return;
    this.#start(id, step);
    step.finished = true;
    this.#emit({ type: 'step.finished', stepId: id, status, summary });
  }

  #closeSteps(summary: string): void {
    for (const [id, step] of this.#steps) if (step.started && !step.finished) this.#finish(id, step, 'error', summary);
  }

  #emit(event: HarnessEvent): void {
    try {
      this.#o.callbacks.onEvent(event);
    } catch (error) {
      this.#o.log('onEvent threw', { error: errorMessage(error) });
    }
  }

  // --- Usage and stopping ---------------------------------------------------------------

  #promptUsage(result: PromptResponse): void {
    const usage = result?.usage;
    if (!usage) return;
    const input = (usage.inputTokens ?? 0) + (usage.cachedReadTokens ?? 0) + (usage.cachedWriteTokens ?? 0);
    const output = (usage.outputTokens ?? 0) + (usage.thoughtTokens ?? 0);
    // Agents differ on whether this is per turn or for the session; take whichever is larger.
    const cumulative = input >= this.#usage.inputTokens;
    this.#usage = {
      ...this.#usage,
      inputTokens: cumulative ? input : this.#usage.inputTokens + input,
      outputTokens: cumulative ? Math.max(output, this.#usage.outputTokens) : this.#usage.outputTokens + output,
    };
    this.#o.usage(this.#usage);
  }

  /** Cancels the turn: pending permission requests are answered `cancelled`, as ACP requires. */
  async #cancel(): Promise<void> {
    if (this.#cancelled) return;
    this.#cancelled = true;
    for (const cancel of [...this.#pending]) cancel();
    if (!this.#prompting || !this.#sessionId) {
      // Nothing is running yet: stop waiting for the agent at once.
      this.#connection.close('Stopped.');
      return;
    }
    this.#connection.notify('session/cancel', { sessionId: this.#sessionId });
    // An agent that does not answer the prompt in time is cut off.
    const timer = setTimeout(() => this.#connection.close('The agent did not stop in time.'), this.#o.stopTimeoutMs);
    await this.#connection.closed;
    clearTimeout(timer);
  }
}

function followUp(denials: Denial[]): string {
  const answered = denials.filter((denial) => !denial.expired);
  const unanswered = denials.filter((denial) => denial.expired);
  const lines: string[] = [];
  if (answered.length) {
    lines.push(
      'The person you work for answered your requests:',
      ...answered.map((denial) => (denial.message ? `- ${denial.title}: no. ${denial.message}` : `- ${denial.title}: no.`)),
    );
  }
  // The message says nobody answered in time and what to do instead.
  for (const denial of unanswered) lines.push(denial.message ? `- ${denial.title}: ${denial.message}` : `- ${denial.title}: nobody answered in time, so it did not run.`);
  if (answered.length) lines.push("Don't try those again. Carry on without them, or say what you need in your last message.");
  return lines.join('\n');
}

function summaryOf(call: ToolCall): string {
  const exit = (asObject(asObject(call.rawOutput).metadata).exit ?? asObject(call.rawOutput).exitCode ?? asObject(call.rawOutput).exit_code) as unknown;
  if (typeof exit === 'number' && exit !== 0) return `Exited with code ${exit}`;
  return 'Done';
}

function failureOf(call: ToolCall): string {
  const text = call.content?.find((item) => item.type === 'content' && item.content?.type === 'text')?.content?.text;
  const error = asObject(call.rawOutput).error;
  const message = (typeof error === 'string' ? error : text) ?? 'Failed';
  const line = message.split('\n').find((part) => part.trim() && !part.startsWith('[')) ?? message;
  return clip(line, 200);
}

function flatten(option: SessionConfigOption): string[] {
  return (option.options ?? []).flatMap((item) => ('options' in item ? item.options.map((inner) => inner.value) : [item.value]));
}

function stripNulls<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== null && item !== undefined && key !== 'sessionUpdate')) as Partial<T>;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function clip(value: string, max = 80): string {
  return clipText(value.replace(/\s+/g, ' ').trim(), max);
}
