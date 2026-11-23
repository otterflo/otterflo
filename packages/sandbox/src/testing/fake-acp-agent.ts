// A scripted ACP agent for tests, behind streams like a process's stdin and stdout. Its
// messages follow what the spike recorded from `opencode acp` 2.3.2.
import { PassThrough } from 'node:stream';
import type {
  InitializeResponse,
  NewSessionResponse,
  PermissionOption,
  PermissionOutcome,
  PromptResponse,
  SessionConfigOption,
  ToolCall,
} from '../acp/protocol.js';
import type { SandboxProcess } from '../types.js';

export interface AgentContext {
  sessionId: string;
  /** The prompt's text. */
  text: string;
  /** Which prompt this is, from 0. */
  turn: number;
  update(update: Record<string, unknown>): void;
  say(text: string, messageId?: string): void;
  tool(call: ToolCall): void;
  askPermission(toolCall: ToolCall, options?: PermissionOption[]): Promise<PermissionOutcome>;
  /** Resolves when the client sends session/cancel. */
  cancelled: Promise<void>;
  readonly isCancelled: boolean;
}

export const DEFAULT_OPTIONS: PermissionOption[] = [
  { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
  { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
  { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
];

export class FakeAcpAgent {
  readonly received: { method: string; params: unknown }[] = [];
  readonly prompts: string[] = [];
  initializeResult: InitializeResponse = {
    protocolVersion: 1,
    agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } },
    authMethods: [],
    agentInfo: { name: 'Fake agent', version: '1.0.0' },
  };
  configOptions: SessionConfigOption[] = [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'anthropic/claude-sonnet-5-5', options: [{ value: 'anthropic/claude-sonnet-5-5', name: 'Sonnet' }, { value: 'anthropic/claude-opus-5-5', name: 'Opus' }] },
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'build', options: [{ value: 'build', name: 'Build' }, { value: 'plan', name: 'Plan' }] },
  ];
  modes: NewSessionResponse['modes'] = null;
  /** `session/new` fails with "Authentication required" until `authenticate` is called. */
  requireAuth = false;
  /** Answer `session/cancel` by ending the prompt. Off: the agent ignores it. */
  honorCancel = true;
  stderrText = '';
  /** Bytes written to stderr as they are, one write each, after `stderrText`. */
  stderrChunks: Uint8Array[] = [];
  script: (context: AgentContext) => Promise<PromptResponse> = async (context) => {
    context.say('Done.');
    return { stopReason: 'end_turn' };
  };

  readonly #stdin = new PassThrough();
  readonly #stdout = new PassThrough();
  readonly #stderr = new PassThrough();
  readonly #waiting = new Map<number, (outcome: PermissionOutcome) => void>();
  #authenticated = false;
  #cancel: (() => void) | undefined;
  #cancelled = false;
  #next = 0;
  #buffer = '';
  #exit: (code: number) => void = () => {};

  process(): SandboxProcess {
    this.#stdin.on('data', (chunk: Buffer) => this.#receive(chunk.toString('utf8')));
    if (this.stderrText) this.#stderr.write(this.stderrText);
    for (const chunk of this.stderrChunks) this.#stderr.write(chunk);
    const exit = new Promise<number>((resolve) => (this.#exit = resolve));
    return {
      stdin: this.#stdin,
      stdout: this.#stdout,
      stderr: this.#stderr,
      exit,
      kill: async () => this.crash(0),
    };
  }

  /** The agent process ends. */
  crash(code = 1): void {
    if (!this.#stdout.writableEnded) this.#stdout.end();
    if (!this.#stderr.writableEnded) this.#stderr.end();
    this.#exit(code);
  }

  #send(message: Record<string, unknown>): void {
    if (!this.#stdout.writableEnded) this.#stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  #receive(text: string): void {
    this.#buffer += text;
    let newline: number;
    while ((newline = this.#buffer.indexOf('\n')) !== -1) {
      const line = this.#buffer.slice(0, newline);
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line.trim()) void this.#handle(JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown });
    }
  }

  async #handle(message: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown }): Promise<void> {
    if (!message.method && typeof message.id === 'number') {
      this.#waiting.get(message.id)?.(message.result as PermissionOutcome);
      this.#waiting.delete(message.id);
      return;
    }
    const method = message.method as string;
    this.received.push({ method, params: message.params });
    const reply = (result: unknown) => this.#send({ id: message.id, result });
    const fail = (code: number, text: string) => this.#send({ id: message.id, error: { code, message: text } });
    switch (method) {
      case 'initialize':
        return reply(this.initializeResult);
      case 'authenticate':
        this.#authenticated = true;
        return reply({});
      case 'session/new':
        if (this.requireAuth && !this.#authenticated) return fail(-32000, 'Authentication required');
        return reply({ sessionId: 'sess_1', configOptions: this.configOptions, ...(this.modes ? { modes: this.modes } : {}) });
      case 'session/set_config_option': {
        const option = this.configOptions.find((item) => item.id === message.params?.configId);
        if (option) option.currentValue = String(message.params?.value);
        return reply({ configOptions: this.configOptions });
      }
      case 'session/set_mode':
        return reply({});
      case 'session/cancel':
        this.#cancelled = true;
        if (this.honorCancel) this.#cancel?.();
        return;
      case 'session/prompt': {
        const text = ((message.params?.prompt as { text?: string }[]) ?? []).map((block) => block.text ?? '').join('');
        this.prompts.push(text);
        const cancelled = new Promise<void>((resolve) => (this.#cancel = resolve));
        const result = await Promise.race([
          this.script(this.#context(text, this.prompts.length - 1, cancelled)),
          cancelled.then((): PromptResponse => ({ stopReason: 'cancelled' })),
        ]);
        return reply(result);
      }
      default:
        if (message.id !== undefined) fail(-32601, 'Method not found');
    }
  }

  #context(text: string, turn: number, cancelled: Promise<void>): AgentContext {
    const agent = this;
    const update = (update: Record<string, unknown>) => agent.#send({ method: 'session/update', params: { sessionId: 'sess_1', update } });
    return {
      sessionId: 'sess_1',
      text,
      turn,
      update,
      say: (words, messageId = `msg_${turn}`) => update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: words } }),
      tool: (call) => update({ sessionUpdate: 'tool_call', ...call }),
      askPermission: (toolCall, options = DEFAULT_OPTIONS) =>
        new Promise((resolve) => {
          const id = agent.#next++;
          agent.#waiting.set(id, resolve);
          agent.#send({ id, method: 'session/request_permission', params: { sessionId: 'sess_1', toolCall, options } });
        }),
      cancelled,
      get isCancelled() {
        return agent.#cancelled;
      },
    };
  }
}
