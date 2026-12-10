// The built-in agent's session on Pi (contracts/builtin-agent.md): one Pi agent session per ACP
// session, with the run's model through the proxy, the workspace's MCP tools, and in a sandbox
// Pi's own tools (bash, read, edit, write, grep, find, ls) and code mode. Pi's events become ACP
// session updates ("Updates"); the sandbox tools ask the runner first ("Approvals"); messages
// people send while it works go in as Pi steering and follow-ups ("Steering").
//
// Nothing comes from disk or the workspace: no `.pi` settings, extensions, MCP config, context
// files, skills or prompts. Workspace content is untrusted. Pi gets our system prompt and our
// inline extensions only, in memory.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import {
  type AgentSession,
  type AgentSessionEvent,
  createAgentSession,
  createBashToolDefinition,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  type ExtensionAPI,
  type ExtensionFactory,
  ModelRuntime,
  type ResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { BackgroundCommands, CommandError } from './background.js';
import { COPY_TOOLS, type CopyResult, FETCH_OUTPUT, FETCH_TOOL, FileCopies, SAVE_OUTPUT, SAVE_TOOL, sizeWords } from './files.js';
import { describeModelError, isRefusal, registerProxyModels, thinkingFor } from './model.js';
import { historyOf, instructionsFor, POST_TOOL, personText, type PromptImage } from './prompt.js';
import { redactInput } from './redact.js';
import { effortLines, type LoadRouter, loadRouter, routedModel } from './router-hook.js';
import type { RunFile } from './run-file.js';
import { clipText, safeText } from './text.js';
import { CHECKLIST_TOOL, CODEMODE_TOOL, changedPaths, errorSummary, fileName, SANDBOX_TOOLS, sandboxTitle, stepSummary, stepTitle, type ToolKind, toolKind } from './titles.js';
import { type HttpServer, RunMcp } from './tools.js';

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

/** A model call that failed; its message is plain text for the run's error. */
export class ModelCallError extends Error {}

/** An MCP server of session/new that can't be reached, or didn't list its tools in time. */
export class ToolsUnreachableError extends Error {}

/** A message a person sent while the agent works (contracts/builtin-agent.md, "Steering"). */
export interface SteerMessage {
  messageId: string;
  text: string;
  /** The sender's display name. */
  name: string | null;
  /** `steer`: after the current step. `follow_up`: after the current work, in the same prompt. */
  delivery: 'steer' | 'follow_up';
}

/** What the runner answered a permission request with. */
export type Permission = 'allowed' | 'denied' | 'cancelled';

export interface SessionOptions {
  file: RunFile;
  servers: HttpServer[];
  /** Lines for stderr. Never the token, the run file or tool inputs. */
  log(line: string): void;
  /** Sends one `session/update`'s `update`. */
  update(update: Record<string, unknown>): void;
  /** Asks the runner (ACP `session/request_permission`), with the request's `toolCall` and options. */
  requestPermission(params: { toolCall: Record<string, unknown>; options: Array<Record<string, unknown>> }): Promise<unknown>;
  /** For tests: the router module. */
  loadRouter?: LoadRouter;
}

/** Pi's tools of a sandbox run. MCP tools (`mcp__*`), tool_search and the checklist are on in every run. */
const SANDBOX_TOOL_NAMES = [...Object.keys(SANDBOX_TOOLS), ...COPY_TOOLS, CODEMODE_TOOL];

/** The Otterflo MCP server's name in session/new: fetch_file and save_file call its file tools. */
const OTTERFLO_SERVER = 'otterflo';

/** A copy's answer as a Pi tool result: its text for the model, its details for its step. */
const copyResult = (result: CopyResult) => ({
  content: [{ type: 'text' as const, text: result.text }],
  details: result.details,
  ...(result.value ? { structuredContent: result.value } : {}),
  ...(result.isError ? { isError: true } : {}),
});
const EVERY_RUN_TOOLS = ['mcp__*', 'tool_search', CHECKLIST_TOOL];

/** A checklist item's status, and ACP's for it. */
const CHECKLIST_STATUS: Record<string, 'pending' | 'in_progress' | 'completed'> = { pending: 'pending', in_progress: 'in_progress', done: 'completed' };

/** The checklist as an ACP plan's entries (contracts/builtin-agent.md, "Checklist"). Throws a plain error on a bad list. */
export function checklistEntries(params: unknown): Array<{ content: string; priority: 'medium'; status: 'pending' | 'in_progress' | 'completed' }> {
  const items = object(params)?.items;
  if (!Array.isArray(items)) throw new Error('update_checklist needs items: a list of { text, status }.');
  return items.slice(0, 50).map((value, index) => {
    const item = object(value);
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    const status = typeof item?.status === 'string' ? CHECKLIST_STATUS[item.status] : undefined;
    if (!text || !status) throw new Error(`Item ${index + 1} needs text and a status: pending, in_progress or done.`);
    return { content: safeText(clipText(text, 200)), priority: 'medium' as const, status };
  });
}

/** A tool result with text the model reads. */
const textResult = (text: string, isError = false) => ({ content: [{ type: 'text' as const, text }], details: {}, ...(isError ? { isError: true } : {}) });

/** The options a permission request offers, as coding agents' requests do. */
const PERMISSION_OPTIONS = [
  { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
  { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
];

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** The runner's answer to a permission request. */
export function permissionOf(result: unknown): Permission {
  const outcome = object(object(result)?.outcome);
  if (outcome?.outcome !== 'selected' || typeof outcome.optionId !== 'string') return 'cancelled';
  if (outcome.optionId.startsWith('allow')) return 'allowed';
  return outcome.optionId.startsWith('reject') ? 'denied' : 'cancelled';
}

/** The runner's answer, and why it refused, when it says (contracts/builtin-agent.md, "Approvals"). */
export interface PermissionAnswer {
  permission: Permission;
  /** The runner's words for the model: what happened and what to do (`_meta.otterflo.reason`). */
  reason: string | null;
  /** Why, for the agent: `plan_pending`, `rule_off`, `denied`… (`_meta.otterflo.code`). */
  code: string | null;
}

/** The runner's answer, with its reason from `_meta.otterflo` beside the outcome (or in it). */
export function permissionAnswerOf(result: unknown): PermissionAnswer {
  const answer = object(result);
  const meta = object(object(answer?._meta)?.otterflo) ?? object(object(object(answer?.outcome)?._meta)?.otterflo);
  const reason = typeof meta?.reason === 'string' && meta.reason.trim() ? safeText(clipText(meta.reason.trim(), 1_000)) : null;
  const code = typeof meta?.code === 'string' && meta.code.trim() ? meta.code.trim() : null;
  return { permission: permissionOf(result), reason, code };
}

/** What the model hears after a refusal it shouldn't retry. */
const CARRY_ON = "Don't try it again; carry on without it, or say what you need in your last message.";

/**
 * Why a sandbox call didn't run, as the model reads it: the runner's own reason when it gives one
 * (a plan not approved yet says what to do, so it never adds "don't try again"); otherwise the
 * person said no, as older runners' answers mean.
 */
export function refusalText(answer: PermissionAnswer, title: string): string {
  if (answer.permission !== 'denied') return 'Stopped: this call did not run.';
  if (!answer.reason) return `The person you work for said no to ${title}. ${CARRY_ON}`;
  return answer.code === 'plan_pending' ? answer.reason : `${answer.reason} ${CARRY_ON}`;
}

/** The text of a Pi tool result, or of its first text block. */
function resultText(result: unknown): string {
  const content = object(result)?.content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => object(block))
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block!.text as string)
    .join('\n');
}

const firstLine = (text: string) => clipText((text.split('\n').find((line) => line.trim()) ?? '').trim(), 300);

/** The text of a user message, for telling a delivered message apart. */
function messageText(message: unknown): string {
  const content = object(message)?.content;
  if (typeof content === 'string') return content;
  return resultText({ content });
}

interface OpenCall {
  name: string;
  args: Record<string, unknown>;
  meta: Record<string, unknown>;
  parent: string | null;
}

/** Background commands end with the agent's process, however it ends. */
const liveBackgrounds = new Set<BackgroundCommands>();
process.once('exit', () => {
  for (const background of liveBackgrounds) background.stopAll();
});

/** One ACP session of the built-in agent. */
export class Session {
  readonly #options: SessionOptions;
  readonly #file: RunFile;
  readonly #mcp: RunMcp;
  readonly #background: BackgroundCommands | null;
  /** fetch_file and save_file, in a sandbox run (contracts/builtin-agent.md, "Files in and out"). */
  readonly #copies: FileCopies | null;
  #session!: AgentSession;
  /** Numbers each assistant message across the session: `msg_1`, `msg_2`, … */
  #messages = 0;
  #messageId: string | null = null;
  /** Tool calls that started and haven't ended, by id. */
  readonly #open = new Map<string, OpenCall>();
  /** Calls the runner refused or cut, by id: their update says so. */
  readonly #refused = new Map<string, 'denied' | 'canceled'>();
  /**
   * MCP calls' input as Pi validated it (the `tool_call` hook's), by id: what the MCP server got, so
   * what its approval outcome is found by. The model's own arguments may differ (`"3"` for 3).
   */
  readonly #inputs = new Map<string, Record<string, unknown>>();
  readonly #pendingPermissions = new Set<(permission: Permission) => void>();
  /** Messages sent while it works, as they were queued, not yet seen in the conversation. */
  readonly #steers: Array<SteerMessage & { queued: string; delivered: boolean }> = [];
  /**
   * Pi is settling the prompt: its last check for queued messages is done or under way, so a
   * message now would not be processed before the prompt answers. Set at `agent_before_settle`,
   * cleared when Pi starts another run of the loop.
   */
  #finishing = false;
  #prompting = false;
  #canceled = false;
  /** Model calls this prompt, and whether it stopped at its step limit. */
  #turns = 0;
  #limited = false;
  #last: Record<string, unknown> | null = null;

  private constructor(options: SessionOptions) {
    this.#options = options;
    this.#file = options.file;
    this.#mcp = new RunMcp(options.servers, options.file.mcpToolTimeoutMs, options.log, { lead: options.file.swarm?.canStartHelpers === true });
    this.#background = options.file.sandbox ? new BackgroundCommands(options.file.sandbox.workspace) : null;
    if (this.#background) liveBackgrounds.add(this.#background);
    this.#copies = options.file.sandbox
      ? new FileCopies(
          options.file.sandbox,
          (tool, args, signal) => this.#mcp.callTool(OTTERFLO_SERVER, tool, args, signal),
          (tool) => this.#mcp.offers(OTTERFLO_SERVER, tool),
        )
      : null;
  }

  /** Opens the session: the model, the MCP servers (all of them reached, or it throws), the sandbox. */
  static async open(options: SessionOptions): Promise<Session> {
    const session = new Session(options);
    try {
      await session.#start();
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  /** The servers' tools, by Pi's name. */
  get tools() {
    return this.#mcp.info;
  }

  get prompting() {
    return this.#prompting;
  }

  async #start() {
    const file = this.#file;
    // Pi never reaches the network on its own: no catalog refresh, no tool downloads, no version check.
    process.env.PI_OFFLINE ??= '1';
    process.env.PI_SKIP_VERSION_CHECK ??= '1';
    const cwd = file.sandbox?.workspace ?? process.cwd();
    if (file.sandbox) {
      try {
        mkdirSync(file.sandbox.scratch, { recursive: true });
      } catch (error) {
        this.#options.log(`The scratch folder could not be made: ${errorSummary(error)}`);
      }
    }
    // Pi's own folder for anything it keeps, empty and never read: the run keeps nothing.
    const agentDir = join(tmpdir(), `otterflo-pi-${randomUUID()}`);
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false });
    const [fixed] = registerProxyModels(runtime, [file.model]);
    // The router module, when the build has it: Auto's router and the effort's prompt lines.
    const router = await (this.#options.loadRouter ?? loadRouter)();
    const model = (await routedModel(runtime, file, router)) ?? fixed!;
    const extraLines = effortLines(router, file.effort);

    const settingsManager = SettingsManager.inMemory({
      enableAnalytics: false,
      cacheWarming: 'off',
      defaultProjectTrust: 'never',
      quietStartup: true,
      retry: { enabled: true, maxRetries: 2 },
      codemode: { mode: 'on' },
      steeringMode: 'all',
      followUpMode: 'all',
    });
    const extensionFactories: ExtensionFactory[] = [
      createMcpExtension({
        loadConfig: () => ({ servers: this.#mcp.entries(), autoEnableCodemode: false, errors: [] }),
        createTransport: this.#mcp.createTransport,
        logPath: '/dev/null',
        openUrl: () => undefined,
        updateConfig: () => undefined,
        startupWaitMs: 30_000,
      }),
      createToolSearchExtension(),
      ...(file.sandbox ? [createCodemodeExtension({ mode: 'on', models: false })] : []),
      (pi: ExtensionAPI) => this.#extension(pi, cwd),
    ];
    const instructions = () => instructionsFor(file, { canPost: [...this.#mcp.info.values()].some((tool) => tool.name === POST_TOOL), effortLines: extraLines });
    const inner = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      extensionFactories,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: instructions(),
      appendSystemPrompt: [],
      // Only our inline extensions, whatever is on disk.
      extensionsOverride: (base) => ({ ...base, extensions: base.extensions.filter((extension) => extension.path.startsWith('<inline:')) }),
    });
    await inner.reload();
    const resourceLoader: ResourceLoader = {
      getExtensions: () => inner.getExtensions(),
      getSkills: () => ({ skills: [], diagnostics: [] }),
      getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }),
      getAgentsFiles: () => ({ agentsFiles: [] }),
      // Read when the tools change: once the MCP server listed post_message, the prompt says how to post.
      getSystemPrompt: () => instructions(),
      getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => [],
      getAppendSystemPromptSources: () => [],
      extendResources: () => undefined,
      reload: async () => undefined,
    };

    // The chat so far, from the run file; the session's own prompts follow in the session itself.
    const sessionManager = SessionManager.inMemory(cwd);
    const now = Date.now();
    for (const message of historyOf(file)) {
      if (message.role === 'user') {
        sessionManager.appendMessage({ role: 'user', content: [{ type: 'text', text: message.text }], timestamp: now });
      } else {
        sessionManager.appendMessage({
          role: 'assistant',
          content: [{ type: 'text', text: message.text }],
          api: model.api,
          provider: model.provider,
          model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: 'stop',
          timestamp: now,
        } as Parameters<SessionManager['appendMessage']>[0]);
      }
    }

    const { session } = await createAgentSession({
      cwd,
      agentDir,
      modelRuntime: runtime,
      model,
      thinkingLevel: thinkingFor(file.effort),
      resourceLoader,
      sessionManager,
      settingsManager,
      // MCP tools are declared to the model (`mcp__*`); the sandbox tools only with a sandbox.
      tools: [...(file.sandbox ? SANDBOX_TOOL_NAMES : []), ...EVERY_RUN_TOOLS],
    });
    this.#session = session;
    this.#limitSteps();
    session.subscribe((event) => this.#event(event));
    // Starts the extensions: the MCP servers connect now.
    await session.bindExtensions({});
    try {
      await this.#mcp.connected();
    } catch (error) {
      throw new ToolsUnreachableError(errorSummary(error));
    }
  }

  /**
   * Our own extension: the checklist, background commands (bash with `background`, command_output,
   * stop_command), and the sandbox tools asking the runner before they run.
   */
  #extension(pi: ExtensionAPI, cwd: string) {
    pi.registerTool({
      name: CHECKLIST_TOOL,
      label: 'Checklist',
      description:
        'Replace your checklist with this list. People watch it live while you work. Send every item each time, with its status: pending, in_progress or done.',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: { text: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'done'] } },
              required: ['text', 'status'],
            },
          },
        },
        required: ['items'],
      } as never,
      execute: async (_id: string, params: unknown) => {
        let entries;
        try {
          entries = checklistEntries(params);
        } catch (error) {
          return textResult(errorSummary(error), true);
        }
        this.#options.update({ sessionUpdate: 'plan', entries });
        const done = entries.filter((entry) => entry.status === 'completed').length;
        return textResult(`Checklist updated: ${done} of ${entries.length} done.`);
      },
    } as never);
    const background = this.#background;
    if (background) {
      const bash = createBashToolDefinition(cwd, { exposeSessionEnvironment: false }) as unknown as Record<string, unknown> & {
        parameters: { properties?: Record<string, unknown>; required?: string[] };
        execute: (...args: unknown[]) => Promise<unknown>;
      };
      pi.registerTool({
        ...bash,
        description: `${String(bash.description)} With background: true it starts the command and answers at once with its commandId; read its output with command_output and stop it with stop_command.`,
        parameters: {
          ...bash.parameters,
          properties: {
            ...bash.parameters.properties,
            background: { type: 'boolean', description: 'Run it in the background, for servers and long builds.' },
          },
        },
        execute: async (...args: unknown[]) => {
          const params = object(args[1]) ?? {};
          if (params.background !== true) return bash.execute(...args);
          try {
            const started = background.start(String(params.command ?? ''));
            const text = JSON.stringify({ ...started, running: true });
            return { ...textResult(text), structuredContent: { output: text, truncated: false, exit_code: 0, wall_time_seconds: 0 } };
          } catch (error) {
            if (error instanceof CommandError) return textResult(error.message, true);
            throw error;
          }
        },
      } as never);
      pi.registerTool({
        name: 'command_output',
        label: 'Command output',
        description:
          'What a background command wrote since `since` (the `next` of your last read; 0 or left out for the start), and whether it still runs, with its exit code once it ended.',
        parameters: { type: 'object', properties: { commandId: { type: 'string' }, since: { type: 'number' } }, required: ['commandId'] } as never,
        execute: async (_id: string, params: unknown) => {
          const input = object(params) ?? {};
          try {
            return textResult(JSON.stringify(background.output(input.commandId, input.since)));
          } catch (error) {
            return textResult(errorSummary(error), true);
          }
        },
      } as never);
      pi.registerTool({
        name: 'stop_command',
        label: 'Stop command',
        description: 'Stop a background command and everything it started.',
        parameters: { type: 'object', properties: { commandId: { type: 'string' } }, required: ['commandId'] } as never,
        execute: async (_id: string, params: unknown) => {
          try {
            return textResult(JSON.stringify(await background.stop(object(params)?.commandId)));
          } catch (error) {
            return textResult(errorSummary(error), true);
          }
        },
      } as never);
    }
    const copies = this.#copies;
    if (copies) {
      const scratch = this.#file.sandbox!.scratch;
      pi.registerTool({
        name: FETCH_TOOL,
        label: 'Fetch file',
        description:
          'Copy a workspace file into your sandbox, whole: any kind up to 25 MB (a CSV, a spreadsheet, an image, a PDF), for your scripts and tools to use. ' +
          "Its bytes never pass through you: the answer is where it is in your sandbox, its size and its version. It reads through read_file, under read_file's rules.",
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'The workspace path, such as /Finance/q4-sales.csv.' },
            to: { type: 'string', description: `Where in your sandbox: a file, or a folder for it. Defaults to ${scratch}/ and its own name.` },
          },
          required: ['from'],
        } as never,
        outputSchema: FETCH_OUTPUT as never,
        execute: async (_id: string, params: unknown, signal?: AbortSignal) => copyResult(await copies.fetch(params, signal)),
      } as never);
      pi.registerTool({
        name: SAVE_TOOL,
        label: 'Save file',
        description:
          'Save a file from your sandbox to the workspace, whole: any kind up to 25 MB (a chart, a spreadsheet, a document, a deck), as a new file or a new version of one. ' +
          "It is write_file with the file's bytes, under write_file's rules and approvals. To replace a file someone may have changed, pass the version you read as baseVersion. " +
          'The answer is its workspace path, version, size and url.',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: `The file in your sandbox, such as ${scratch}/q4-chart.png.` },
            to: { type: 'string', description: 'The workspace path to save it at, in a team folder, such as /Finance/reports/q4-chart.png.' },
            baseVersion: { type: 'integer', description: 'The version you based it on. Leave it out to create a file, or to save over the latest version.' },
          },
          required: ['from', 'to'],
        } as never,
        outputSchema: SAVE_OUTPUT as never,
        execute: async (_id: string, params: unknown, signal?: AbortSignal) => copyResult(await copies.save(params, signal)),
      } as never);
    }
    // The prompt is settling: messages from now on miss it (`taken: false`, "Steering").
    pi.on('agent_before_settle', () => {
      this.#finishing = true;
      return undefined;
    });
    pi.on('tool_call', async (event) => {
      if (this.#mcp.toolOf(event.toolName)) this.#inputs.set(event.toolCallId, (event.input ?? {}) as Record<string, unknown>);
      const tool = SANDBOX_TOOLS[event.toolName];
      if (!tool) return undefined;
      const input = (event.input ?? {}) as Record<string, unknown>;
      const answer = await this.#ask(event.toolCallId, event.toolName, input, event.parentToolCallId ?? null);
      if (answer.permission === 'allowed') return undefined;
      this.#refused.set(event.toolCallId, answer.permission === 'denied' ? 'denied' : 'canceled');
      return { block: true, reason: refusalText(answer, sandboxTitle(event.toolName, input)) };
    });
  }

  async #ask(id: string, name: string, args: Record<string, unknown>, parent: string | null): Promise<PermissionAnswer> {
    const cancelled = { permission: 'cancelled' as const, reason: null, code: null };
    if (this.#canceled) return cancelled;
    const call = this.#open.get(id);
    const tool = SANDBOX_TOOLS[name]!;
    const toolCall = {
      toolCallId: id,
      title: safeText(sandboxTitle(name, args, (id) => this.#background?.commandOf(id) ?? null)),
      kind: tool.kind,
      status: 'pending',
      rawInput: redactInput(args),
      _meta: { otterflo: call?.meta ?? { tool: tool.key, server: 'sandbox', ...(parent ? { parentToolCallId: parent } : {}) } },
    };
    let settle: (permission: Permission) => void = () => {};
    const cut = new Promise<Permission>((resolve) => (settle = resolve));
    this.#pendingPermissions.add(settle);
    try {
      return await Promise.race([
        this.#options.requestPermission({ toolCall, options: PERMISSION_OPTIONS }).then(permissionAnswerOf, (error: unknown) => {
          this.#options.log(`A permission request failed: ${errorSummary(error)}`);
          return { permission: 'denied' as const, reason: null, code: null };
        }),
        cut.then((permission) => ({ ...cancelled, permission })),
      ]);
    } finally {
      this.#pendingPermissions.delete(settle);
    }
  }

  /** Stops after `maxSteps` model calls, once that call's tools ran: `max_turn_requests`. */
  #limitSteps() {
    const agent = this.#session.agent;
    const previous = agent.finishTurn;
    agent.finishTurn = (async (turn: Parameters<NonNullable<typeof previous>>[0], signal?: AbortSignal) => {
      const decision = await previous?.(turn, signal);
      if (this.#turns >= this.#file.maxSteps && turn.toolResults.length > 0) {
        this.#limited = true;
        return { action: 'end' as const };
      }
      return decision ?? undefined;
    }) as typeof agent.finishTurn;
  }

  #meta(name: string, parent: string | null): Record<string, unknown> {
    const sandbox = SANDBOX_TOOLS[name];
    const base = sandbox
      ? { tool: sandbox.key, server: 'sandbox' }
      : name === CODEMODE_TOOL
        ? { tool: CODEMODE_TOOL, server: 'agent' }
        : COPY_TOOLS.includes(name)
          ? // The workspace's tools, run by the agent (contracts/builtin-agent.md, "Files in and out").
            { tool: name, server: OTTERFLO_SERVER }
          : (() => {
              const tool = this.#mcp.toolOf(name);
              return { tool: tool?.name ?? name, server: tool?.server ?? '' };
            })();
    return parent ? { ...base, parentToolCallId: parent } : base;
  }

  #title(name: string, args: Record<string, unknown>): { title: string; kind: ToolKind } {
    const sandbox = SANDBOX_TOOLS[name];
    if (sandbox) return { title: sandboxTitle(name, args, (id) => this.#background?.commandOf(id) ?? null), kind: sandbox.kind };
    if (name === CODEMODE_TOOL) return { title: sandboxTitle(name, args), kind: 'execute' };
    if (name === FETCH_TOOL) return { title: `Copy ${fileName(typeof args.from === 'string' ? args.from : null)} into the sandbox`, kind: 'read' };
    if (name === SAVE_TOOL) return { title: `Save ${fileName(typeof args.to === 'string' ? args.to : null)}`, kind: 'edit' };
    const tool = this.#mcp.toolOf(name);
    const toolName = tool?.name ?? name;
    return { title: stepTitle(toolName, args, tool?.title), kind: toolKind(toolName, tool?.readOnly ?? false) };
  }

  #event(event: AgentSessionEvent) {
    const update = this.#options.update;
    switch (event.type) {
      case 'agent_start':
        // Another run of the loop (queued messages, a retry): messages go in again.
        this.#finishing = false;
        break;
      case 'message_start': {
        const message = event.message as unknown as Record<string, unknown>;
        // Each model call's text is a message of its own.
        if (message.role === 'assistant') this.#messageId = null;
        if (message.role === 'user' && this.#prompting) this.#delivered(messageText(message));
        break;
      }
      case 'message_update': {
        const part = event.assistantMessageEvent as { type: string; delta?: string };
        if ((part.type !== 'text_delta' && part.type !== 'thinking_delta') || !part.delta) break;
        this.#messageId ??= `msg_${++this.#messages}`;
        update({
          sessionUpdate: part.type === 'text_delta' ? 'agent_message_chunk' : 'agent_thought_chunk',
          messageId: this.#messageId,
          content: { type: 'text', text: safeText(part.delta) },
        });
        break;
      }
      case 'message_end': {
        const message = event.message as unknown as Record<string, unknown>;
        if (message.role !== 'assistant') break;
        this.#last = message;
        if (message.stopReason !== 'error' && message.stopReason !== 'aborted') this.#turns++;
        break;
      }
      case 'tool_execution_start': {
        // The checklist is a plan update of its own, never a step.
        if (event.toolName === CHECKLIST_TOOL) break;
        const args = object(event.args) ?? {};
        const parent = (event as { parentToolCallId?: string }).parentToolCallId ?? null;
        const meta = this.#meta(event.toolName, parent);
        this.#open.set(event.toolCallId, { name: event.toolName, args, meta, parent });
        const { title, kind } = this.#title(event.toolName, args);
        // A copy's workspace file, as ACP locations: the runner gives the step its path.
        const place = event.toolName === FETCH_TOOL ? args.from : event.toolName === SAVE_TOOL ? args.to : null;
        update({
          sessionUpdate: 'tool_call',
          toolCallId: event.toolCallId,
          title: safeText(title),
          kind,
          status: 'in_progress',
          rawInput: redactInput(args),
          ...(typeof place === 'string' && place.startsWith('/') ? { locations: [{ path: safeText(place) }] } : {}),
          _meta: { otterflo: meta },
        });
        break;
      }
      case 'tool_execution_end':
        this.#finished(event.toolCallId, event.result, event.isError);
        break;
    }
  }

  /** A tool call's end: its status, a short summary, and what it changed or why it didn't run. */
  #finished(id: string, result: unknown, isError: boolean) {
    const call = this.#open.get(id);
    if (!call) return;
    this.#open.delete(id);
    const refused = this.#refused.get(id);
    this.#refused.delete(id);
    const input = this.#inputs.get(id) ?? call.args;
    this.#inputs.delete(id);
    const mcp = SANDBOX_TOOLS[call.name] || call.name === CODEMODE_TOOL ? null : this.#mcp.toolOf(call.name);
    const approval = refused ?? (mcp ? this.#mcp.takeApproval(call.name, input) : null);
    const extra: Record<string, unknown> = {};
    let status: 'completed' | 'failed' = 'completed';
    let text: string;
    const structured = object(result)?.structuredContent ?? result;
    // fetch_file and save_file say what they did in their details: never the file.
    const copy = COPY_TOOLS.includes(call.name) ? (object(object(result)?.details) as CopyResult['details'] | null) : null;
    if (copy && (isError || refused) && !this.#canceled) {
      status = 'failed';
      text = firstLine(resultText(result)) || 'Failed';
      if (copy.approval) extra.approval = copy.approval;
    } else if (copy && !isError && !refused) {
      if (call.name === SAVE_TOOL) {
        text = copy.created ? 'Created version 1' : copy.version ? `Saved version ${copy.version}` : 'Saved';
        if (copy.workspacePath?.startsWith('/')) extra.changedPaths = [copy.workspacePath];
      } else {
        text = `Copied ${sizeWords(copy.size ?? 0)}${copy.version ? ` (version ${copy.version})` : ''}`;
      }
    } else if (this.#canceled && (isError || refused)) {
      status = 'failed';
      text = 'Stopped';
    } else if (isError || refused) {
      status = 'failed';
      text = refused === 'denied' ? 'Denied' : refused === 'canceled' ? 'Stopped' : mcp ? errorSummary(structured) : firstLine(resultText(result)) || 'Failed';
      if (approval) extra.approval = approval;
    } else if (mcp) {
      text = stepSummary(mcp.name, structured);
      // Workspace paths, for the run's changed files. A sandbox tool's paths are the runner's to map.
      const changed = mcp.readOnly ? [] : changedPaths(input, structured);
      if (changed.length) extra.changedPaths = changed;
    } else {
      text = call.name === CODEMODE_TOOL ? firstLine(resultText(result)) || 'Done' : 'Done';
    }
    this.#options.update({
      sessionUpdate: 'tool_call_update',
      toolCallId: id,
      status,
      content: [{ type: 'content', content: { type: 'text', text: safeText(text) } }],
      _meta: { otterflo: { ...call.meta, ...extra } },
    });
  }

  /** A message sent while it worked entered the conversation: said once, with its id. */
  #delivered(text: string) {
    const at = this.#steers.findIndex((steer) => steer.queued === text && !steer.delivered);
    if (at === -1) return;
    const [steer] = this.#steers.splice(at, 1);
    steer!.delivered = true;
    this.#options.update({
      sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: safeText(text) },
      _meta: { otterflo: { messageId: steer!.messageId, delivery: steer!.delivery } },
    });
  }

  /** Runs one prompt and says why it stopped. Throws ModelCallError when a model call fails. */
  async prompt(text: string, images: readonly PromptImage[] = []): Promise<StopReason> {
    this.#prompting = true;
    this.#canceled = false;
    this.#finishing = false;
    this.#turns = 0;
    this.#limited = false;
    this.#last = null;
    let thrown: unknown = null;
    try {
      await this.#session.prompt(text, {
        // Nothing the person typed runs as a command or a template.
        expandPromptTemplates: false,
        images: images.map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
      });
    } catch (error) {
      thrown = error;
    } finally {
      this.#prompting = false;
      // A message it took that a cancel kept out of this prompt stays queued: it goes into the
      // session's next prompt, and says so then (user_message_chunk). It is never lost.
    }
    for (const id of [...this.#open.keys()]) this.#finished(id, { content: [{ type: 'text', text: this.#canceled ? 'Stopped' : 'Did not finish' }] }, true);
    if (this.#canceled) return 'cancelled';
    if (thrown) throw new ModelCallError(describeModelError(thrown, this.#file.model));
    const last = this.#last as { stopReason?: string; errorMessage?: string } | null;
    switch (last?.stopReason) {
      case 'aborted':
        return 'cancelled';
      case 'error':
        if (isRefusal(last.errorMessage)) return 'refusal';
        throw new ModelCallError(describeModelError(last.errorMessage ?? 'The model call failed.', this.#file.model));
      case 'length':
        return 'max_tokens';
      case 'toolUse':
        return this.#limited ? 'max_turn_requests' : 'end_turn';
      default:
        return 'end_turn';
    }
  }

  /**
   * A message a person sent while the agent works (`_otterflo/steer`): `steer` enters after the
   * current step, a `follow_up` after the current work, both in the running prompt, which answers
   * only once Pi settled. True (`taken`) only when Pi's `steer()` or `followUp()` queued it while the
   * prompt runs and before it started to settle, so it is processed before the prompt answers.
   * False when no prompt runs, it is being canceled, or it is already settling: the runner then
   * sends the message as the next prompt.
   */
  async steer(message: SteerMessage): Promise<boolean> {
    if (!this.#prompting || this.#canceled || this.#finishing) return false;
    const text = personText(this.#file, message.name, message.text);
    // Pi's steer() and followUp() refuse a text that reads as one of its commands.
    const queued = text.startsWith('/') ? ` ${text}` : text;
    const record = { ...message, queued, delivered: false };
    this.#steers.push(record);
    let disposition: string;
    try {
      disposition = await this.#session[message.delivery === 'follow_up' ? 'followUp' : 'steer'](queued);
    } catch (error) {
      this.#options.log(`A message could not be queued: ${errorSummary(error)}`);
      disposition = 'refused';
    }
    if (disposition !== 'queued' && disposition !== 'handled') {
      const at = this.#steers.indexOf(record);
      if (at !== -1) this.#steers.splice(at, 1);
      return false;
    }
    // Queued before Pi's last look at its queues: in this prompt, unless the prompt was canceled.
    return record.delivered || (this.#prompting && !this.#canceled);
  }

  /** Stops the prompt: its model call, its tool calls and its permission requests. */
  cancel() {
    if (!this.#prompting || this.#canceled) return;
    this.#canceled = true;
    for (const settle of this.#pendingPermissions) settle('cancelled');
    void this.#session.abort().catch(() => undefined);
    this.#background?.stopAll();
    // A call the MCP server holds for an approval hangs up, which cancels its card.
    void this.#mcp.hangUp();
  }

  async close() {
    for (const settle of this.#pendingPermissions) settle('cancelled');
    if (this.#background) {
      this.#background.stopAll();
      liveBackgrounds.delete(this.#background);
    }
    try {
      this.#session?.dispose();
    } catch {
      // Already gone.
    }
    await this.#mcp.close();
  }
}
