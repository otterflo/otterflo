// The parts of the Agent Client Protocol (v1) this package uses. Field names follow
// schema/v1/schema.json at tag schema-v1.34.1 of github.com/agentclientprotocol/agent-client-protocol.

export const ACP_PROTOCOL_VERSION = 1;

export interface AuthMethod {
  id: string;
  name: string;
  description?: string | null;
  /** Absent for methods the client starts with `authenticate`; `terminal` methods need a person. */
  type?: string;
}

export interface InitializeResponse {
  protocolVersion: number;
  agentCapabilities?: {
    loadSession?: boolean;
    mcpCapabilities?: { http?: boolean; sse?: boolean };
  };
  authMethods?: AuthMethod[];
  agentInfo?: { name: string; title?: string; version: string };
}

export interface ConfigSelectOption {
  value: string;
  name: string;
}

export interface SessionConfigOption {
  id: string;
  name: string;
  category?: string | null;
  type: 'select' | 'boolean';
  currentValue?: string;
  options?: (ConfigSelectOption | { group: string; name: string; options: ConfigSelectOption[] })[];
}

export interface NewSessionResponse {
  sessionId: string;
  modes?: { currentModeId: string; availableModes: { id: string; name: string }[] } | null;
  configOptions?: SessionConfigOption[] | null;
}

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

export interface PromptResponse {
  stopReason: StopReason;
  /** Unstable (RFD end-turn-token-usage), but sent by OpenCode 2.3.2. */
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    thoughtTokens?: number;
    cachedReadTokens?: number;
    cachedWriteTokens?: number;
  } | null;
}

export interface ToolCall {
  toolCallId: string;
  title?: string | null;
  name?: string | null;
  kind?: string | null;
  status?: 'pending' | 'in_progress' | 'completed' | 'failed' | null;
  rawInput?: unknown;
  rawOutput?: unknown;
  content?: { type: string; content?: { type: string; text?: string } }[] | null;
  locations?: { path: string; line?: number | null }[] | null;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
}

export interface RequestPermissionParams {
  sessionId: string;
  toolCall: ToolCall;
  options: PermissionOption[];
}

export type PermissionOutcome = { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } };

export type SessionUpdate =
  | { sessionUpdate: 'agent_message_chunk'; content: { type: string; text?: string }; messageId?: string | null }
  | ({ sessionUpdate: 'tool_call' } & ToolCall)
  | ({ sessionUpdate: 'tool_call_update' } & ToolCall)
  | { sessionUpdate: 'usage_update'; used: number; size: number; cost?: { amount: number; currency: string } | null }
  | { sessionUpdate: string; [key: string]: unknown };
