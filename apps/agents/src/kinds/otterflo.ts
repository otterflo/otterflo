import { Agent } from '@mastra/core/agent';
import type { MastraModelConfig } from '@mastra/core/llm';
import type { Mastra } from '@mastra/core/mastra';
import type { StepUsage } from '../models/cost.js';
import { describeModelError, RunError } from '../models/model.js';
import type { RunContext } from '../protocol.js';
import { instructionsFor, messagesFor } from '../otterflo/prompt.js';
import { redactInput } from '../otterflo/redact.js';
import { approvalDetails, changedPaths, errorSummary, stepInput, stepSummary, stepTitle } from '../otterflo/titles.js';
import { connectTools, OTTERFLO_SERVER, type RunTools, toolTimeoutMs } from '../otterflo/tools.js';
import type { AgentKind, Segment, SegmentResult, SuspendedCall } from './types.js';

export const OTTERFLO_AGENT_ID = 'otterflo';

/** Mastra runs an agent call as these workflows; a suspended run keeps a snapshot of each. */
export const SNAPSHOT_WORKFLOWS = ['agentic-loop', 'executionWorkflow'] as const;

/** The model calls a segment makes at most. A run can have several segments. */
export const DEFAULT_MAX_STEPS = 40;

/**
 * A model that refuses to run. Every call passes the run's own model, so this is only a guard
 * against a call that forgets to: it must never reach a real provider.
 */
const NO_MODEL = {
  specificationVersion: 'v2' as const,
  provider: 'otterflo',
  modelId: 'none',
  supportedUrls: {},
  doGenerate: () => Promise.reject(new RunError('No model was given for this run.')),
  doStream: () => Promise.reject(new RunError('No model was given for this run.')),
};

/** The built-in agent, registered once on the worker's Mastra instance. Each run brings its own model and tools. */
export function createOtterfloAgent(): Agent {
  return new Agent({
    id: OTTERFLO_AGENT_ID,
    name: 'Otterflo',
    description: "Otterflo's built-in agent: works on a workspace's files and tasks.",
    instructions: 'You are Otterflo, the built-in agent of an Otterflo workspace.',
    model: NO_MODEL as unknown as MastraModelConfig,
  });
}

export interface OtterfloKindOptions {
  mastra: Mastra;
  /** The model a run calls (the Mastra model router config, or a test model). */
  modelFor: (ctx: RunContext) => MastraModelConfig;
  maxSteps?: number;
}

/**
 * The built-in agent (`otterflo`): a Mastra agent with the workspace's Otterflo MCP tools. A tool
 * under Ask suspends the agent loop; Mastra keeps the snapshot in Postgres, and the run resumes
 * from it, in any worker process, when the approval is answered.
 */
export function otterfloKind(options: OtterfloKindOptions): AgentKind {
  return {
    harness: 'otterflo',
    async run(segment) {
      const { ctx, mode } = segment;
      let model: MastraModelConfig;
      try {
        model = options.modelFor(ctx);
      } catch (error) {
        return { type: 'failed', error: error instanceof RunError ? error.message : describeModelError(error, ctx.model) };
      }
      let tools: RunTools;
      try {
        // An allowed approval goes with the resumed call, so the MCP server lets it through once.
        const allowed = mode.type === 'resume' && mode.decision !== 'deny' ? mode.approval.id : undefined;
        tools = await connectTools(ctx.mcp, ctx.rules, ctx.run.id, allowed, toolTimeoutMs(ctx.approvalTimeoutSeconds));
      } catch (error) {
        return { type: 'failed', error: `The agent could not reach the workspace's tools: ${errorSummary(error)}` };
      }
      try {
        const agent = options.mastra.getAgent(OTTERFLO_AGENT_ID);
        const run = {
          runId: ctx.run.id,
          model,
          instructions: instructionsFor(ctx),
          toolsets: { [OTTERFLO_SERVER]: tools.toolset },
          maxSteps: options.maxSteps ?? DEFAULT_MAX_STEPS,
          abortSignal: segment.signal,
        };
        const stream =
          mode.type === 'start'
            ? await agent.stream(messagesFor(ctx), run)
            : mode.decision === 'deny'
              ? await agent.declineToolCall({ ...run, toolCallId: mode.approval.toolCallId, reason: denyReason(ctx, mode.message) })
              : await agent.approveToolCall({ ...run, toolCallId: mode.approval.toolCallId });
        return await consume(stream.fullStream as AsyncIterable<Chunk>, segment, tools);
      } catch (error) {
        if (segment.signal.aborted) return { type: 'stopped' };
        return { type: 'failed', error: describeModelError(error, ctx.model) };
      } finally {
        await tools.close();
      }
    },
  };
}

/** What the model hears when the person denies a tool call. */
function denyReason(ctx: RunContext, message: string | null): string {
  return message ? `${ctx.person.name} denied this: ${message}` : `${ctx.person.name} denied this.`;
}

interface Chunk {
  type: string;
  payload?: Record<string, unknown>;
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const argsOf = (payload: Record<string, unknown>) => (payload.args && typeof payload.args === 'object' ? (payload.args as Record<string, unknown>) : {});

/** Turns Mastra's stream into the run's events, and says how the segment ended. */
async function consume(chunks: AsyncIterable<Chunk>, segment: Segment, tools: RunTools): Promise<SegmentResult> {
  const { ctx } = segment;
  let suspended: SuspendedCall | null = null;
  let error: unknown = null;
  let aborted = false;
  for await (const chunk of chunks) {
    const payload = chunk.payload ?? {};
    switch (chunk.type) {
      case 'text-delta':
        segment.text(str(payload.text));
        break;
      case 'tool-call': {
        const name = str(payload.toolName);
        segment.stepStarted({
          stepId: str(payload.toolCallId),
          tool: { name, server: OTTERFLO_SERVER },
          title: stepTitle(name, argsOf(payload), tools.info.get(name)?.title),
          // Where the call works, so the API can hide the step from chat readers who can't open it.
          input: stepInput(argsOf(payload)),
        });
        break;
      }
      case 'tool-result': {
        const name = str(payload.toolName);
        if (payload.isError) {
          segment.stepFinished({ stepId: str(payload.toolCallId), status: 'error', summary: errorSummary(payload.result) });
        } else {
          segment.stepFinished({ stepId: str(payload.toolCallId), status: 'ok', summary: stepSummary(name, payload.result) });
          if (!tools.info.get(name)?.readOnly) segment.changed(changedPaths(argsOf(payload), payload.result));
        }
        break;
      }
      case 'tool-error':
        segment.stepFinished({ stepId: str(payload.toolCallId), status: 'error', summary: errorSummary(payload.error) });
        break;
      case 'tool-output-denied': {
        const reason = str((payload.approval as { reason?: unknown } | undefined)?.reason);
        segment.stepFinished({ stepId: str(payload.toolCallId), status: 'denied', summary: reason ? `Denied: ${reason}` : 'Denied' });
        break;
      }
      case 'tool-call-approval': {
        const name = str(payload.toolName);
        const args = argsOf(payload);
        const title = tools.info.get(name)?.title;
        suspended = {
          toolCallId: str(payload.toolCallId),
          toolName: name,
          title: stepTitle(name, args, title),
          details: approvalDetails(ctx.run.agent.name, name, args, title),
          input: redactInput(args),
        };
        segment.pausedStep(payload.usage as StepUsage | undefined);
        break;
      }
      case 'step-finish':
        segment.modelStep((payload.output as { usage?: StepUsage } | undefined)?.usage);
        break;
      case 'error':
        error = payload.error ?? new Error('The model call failed.');
        break;
      case 'abort':
        aborted = true;
        break;
    }
  }
  if (aborted || segment.signal.aborted) return { type: 'stopped' };
  if (error) return { type: 'failed', error: describeModelError(error, ctx.model) };
  if (suspended) return { type: 'suspended', call: suspended };
  return { type: 'finished' };
}
