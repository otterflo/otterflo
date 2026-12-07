// One prompt of the built-in agent: Mastra's tool loop, with the run's model and MCP tools, turned
// into ACP session updates (contracts/builtin-agent.md, "Updates" and "Stop reasons").
import { Agent } from '@mastra/core/agent';
import type { MastraModelConfig } from '@mastra/core/llm';
import { noopLogger } from '@mastra/core/logger';
import { describeModelError } from './model.js';
import { instructionsFor, type ModelMessage, messagesFor, POST_TOOL, type PromptImage } from './prompt.js';
import { redactInput } from './redact.js';
import type { RunFile } from './run-file.js';
import { safeText } from './text.js';
import { changedPaths, errorSummary, stepSummary, stepTitle, toolKind } from './titles.js';
import type { RunTools } from './tools.js';

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

/** What the MCP server says about a call it did not run (contracts/builtin-agent.md, "Approvals"). */
const APPROVALS = new Set(['denied', 'expired', 'canceled']);

export interface PromptOptions {
  file: RunFile;
  model: MastraModelConfig;
  tools: RunTools;
  /** The person's message: the prompt's text. */
  text: string;
  /** The prompt's images, for a model that sees them. */
  images?: readonly PromptImage[];
  /** The session's earlier prompts and answers (`turnMessages`): a later prompt goes on from them. */
  turns?: readonly ModelMessage[];
  signal: AbortSignal;
  /** Sends one `session/update`'s `update`. */
  update(update: Record<string, unknown>): void;
  /** Numbers each assistant message across the session: `msg_1`, `msg_2`, … */
  nextMessageId(): string;
}

/** A model call that failed; its message is plain text for the run's error. */
export class ModelCallError extends Error {}

/** How a prompt ended, and what it said and did, for the session's later prompts. */
export interface PromptResult {
  stopReason: StopReason;
  /** The agent's text, its messages apart. */
  said: string;
  /** The titles of its steps, in order. */
  steps: string[];
}

interface Chunk {
  type: string;
  payload?: Record<string, unknown>;
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const argsOf = (payload: Record<string, unknown>) =>
  payload.args && typeof payload.args === 'object' && !Array.isArray(payload.args) ? (payload.args as Record<string, unknown>) : {};
const reasonOf = (payload: Record<string, unknown>) => str((payload.stepResult as { reason?: unknown } | undefined)?.reason);

/** The MCP result's `isError`, or Mastra's flag for a tool that failed. */
function failed(payload: Record<string, unknown>): boolean {
  return payload.isError === true || (payload.result as { isError?: unknown } | null | undefined)?.isError === true;
}

function approvalOf(result: unknown): string | null {
  const approval = (result as { _meta?: { otterflo?: { approval?: unknown } } } | null | undefined)?._meta?.otterflo?.approval;
  return typeof approval === 'string' && APPROVALS.has(approval) ? approval : null;
}

/** Runs the prompt and says why it stopped. Throws ModelCallError when a model call fails. */
export async function runPrompt(options: PromptOptions): Promise<PromptResult> {
  const { file, tools, signal, update } = options;
  const agent = new Agent({
    id: 'otterflo',
    name: file.run.agent.name,
    instructions: instructionsFor(file, { canPost: tools.info.has(POST_TOOL) }),
    model: options.model,
  });
  // A failed model call is reported once, as the prompt's error: Mastra's own log of it would land
  // on stderr, which the runner may show with the run's error.
  agent.__setLogger(noopLogger);
  // Calls the model asked for, by id: they get an update when they end, whatever happens.
  const open = new Map<string, { tool: string; server: string }>();
  let messageId: string | null = null;
  let steps = 0;
  // What it says and does, for the session's later prompts.
  const said: string[] = [];
  const titles: string[] = [];
  let lastReason = '';
  let error: unknown = null;
  let aborted = false;

  const meta = (call: { tool: string; server: string }, extra: Record<string, unknown> = {}) => ({ otterflo: { tool: call.tool, server: call.server, ...extra } });
  const finish = (id: string, status: 'completed' | 'failed', text: string, extra: Record<string, unknown> = {}) => {
    const call = open.get(id);
    if (!call) return;
    open.delete(id);
    update({
      sessionUpdate: 'tool_call_update',
      toolCallId: id,
      status,
      content: [{ type: 'content', content: { type: 'text', text: safeText(text) } }],
      _meta: meta(call, extra),
    });
  };

  try {
    const stream = await agent.stream(messagesFor(file, options.text, options.images, options.turns), {
      toolsets: tools.toolsets,
      maxSteps: file.maxSteps,
      abortSignal: signal,
    });
    for await (const chunk of stream.fullStream as AsyncIterable<Chunk>) {
      const payload = chunk.payload ?? {};
      switch (chunk.type) {
        case 'text-delta': {
          const text = str(payload.text);
          if (!text) break;
          if (!messageId) said.push('');
          said[said.length - 1] += text;
          messageId ??= options.nextMessageId();
          update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: safeText(text) } });
          break;
        }
        case 'reasoning-delta': {
          // What the model streams as its reasoning, when it does (no call asks for it): the
          // agent's thinking, apart from its answer.
          const text = str(payload.text);
          if (!text) break;
          messageId ??= options.nextMessageId();
          update({ sessionUpdate: 'agent_thought_chunk', messageId, content: { type: 'text', text: safeText(text) } });
          break;
        }
        case 'tool-call': {
          const id = str(payload.toolCallId);
          const name = str(payload.toolName);
          const info = tools.info.get(name);
          const call = { tool: name, server: info?.server ?? '' };
          open.set(id, call);
          const title = safeText(stepTitle(name, argsOf(payload), info?.title));
          titles.push(title);
          update({
            sessionUpdate: 'tool_call',
            toolCallId: id,
            title,
            kind: toolKind(name, info?.readOnly ?? false),
            status: 'in_progress',
            rawInput: redactInput(argsOf(payload)),
            _meta: meta(call),
          });
          break;
        }
        case 'tool-result': {
          const id = str(payload.toolCallId);
          const name = str(payload.toolName);
          const result = payload.result;
          // Mastra hands back a call it aborted as a result that says so.
          if (signal.aborted) {
            finish(id, 'failed', 'Stopped');
          } else if (failed(payload)) {
            const approval = approvalOf(result);
            finish(id, 'failed', errorSummary(result), approval ? { approval } : {});
          } else {
            const changed = tools.info.get(name)?.readOnly ? [] : changedPaths(argsOf(payload), result);
            finish(id, 'completed', stepSummary(name, result), changed.length ? { changedPaths: changed } : {});
          }
          break;
        }
        case 'tool-error':
          finish(str(payload.toolCallId), 'failed', signal.aborted ? 'Stopped' : errorSummary(payload.error));
          break;
        case 'step-finish':
          steps++;
          lastReason = reasonOf(payload) || lastReason;
          // The next model call's text is a message of its own.
          messageId = null;
          break;
        case 'finish':
          lastReason = reasonOf(payload) || lastReason;
          break;
        case 'error':
          error = payload.error ?? new Error('The model call failed.');
          break;
        case 'abort':
          aborted = true;
          break;
      }
    }
  } catch (thrown) {
    if (!signal.aborted) error = thrown;
  }

  const stopped = aborted || signal.aborted;
  for (const id of [...open.keys()]) finish(id, 'failed', stopped ? 'Stopped' : 'Did not finish');
  const ended = (stopReason: StopReason): PromptResult => ({
    stopReason,
    said: said
      .map((text) => text.trim())
      .filter(Boolean)
      .join('\n\n'),
    steps: titles,
  });
  if (stopped) return ended('cancelled');
  if (error) throw new ModelCallError(describeModelError(error, file.model));
  if (lastReason === 'tool-calls' && steps >= file.maxSteps) return ended('max_turn_requests');
  if (lastReason === 'length') return ended('max_tokens');
  if (lastReason === 'content-filter') return ended('refusal');
  return ended('end_turn');
}
