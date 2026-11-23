// @otterflo/sandbox: pluggable sandboxes for agent runs, and the coding harnesses that run in
// them. The interfaces are in contracts/agent-runs.md, under "Agent kinds".
export type {
  ApprovalDecision,
  ApprovalRequest,
  ExecOptions,
  ExecResult,
  Harness,
  HarnessCallbacks,
  HarnessEvent,
  HarnessFiles,
  HarnessResult,
  HarnessRun,
  HarnessUsage,
  Rule,
  Sandbox,
  SandboxCreateOptions,
  SandboxFile,
  SandboxLimits,
  SandboxNetwork,
  SandboxProcess,
  SandboxProvider,
} from './types.js';
export { SandboxError, isSandboxError, type SandboxErrorCode } from './errors.js';

export { DockerEngine, dockerTarget, findDockerSocket, type DockerEngineOptions } from './docker/engine.js';
export {
  DEFAULT_DISK,
  DEFAULT_EGRESS_NETWORK,
  DEFAULT_LIMITS,
  DEFAULT_RUN_SUBNETS,
  DockerSandbox,
  DockerSandboxProvider,
  RUN_NETWORK_LABEL,
  SANDBOX_LABEL,
  subnetPool,
  type DockerSandboxProviderOptions,
  type RunNetworks,
  type SandboxDisk,
} from './docker/provider.js';

export { StorageClient, StorageError, type StorageClientOptions } from './storage/client.js';
export {
  DEFAULT_EXCLUDE,
  SaveBackError,
  WorkspaceError,
  copyIn,
  saveBack,
  type SaveResult,
  type WorkspaceLimits,
  type WorkspaceSnapshot,
} from './workspace/sync.js';
export { KEEP_FAILED_SANDBOX_MS, type WorkspaceOptions } from './harness/lifecycle.js';

export { createHarness, HARNESS_IDS, type HarnessOptions } from './harnesses.js';
export { APPROVAL_PRESETS, rulesForPreset, type ApprovalPreset } from './presets.js';

export { OpencodeHarness, type OpencodeHarnessOptions } from './opencode/harness.js';
export {
  isSandboxRuleKey,
  OTTERFLO_READ_ONLY,
  planPermissions,
  ruleFor,
  SANDBOX_RULE_KEYS,
  toolRef,
  type PermissionPlan,
  type ToolRef,
} from './opencode/permissions.js';
export { MCP_TOOL_TIMEOUT_MS } from './opencode/config.js';
export { DEFAULT_SANDBOX_IMAGE, OPENCODE_PORT, OPENCODE_VERSION } from './opencode/version.js';

export { AcpHarness, type AcpHarnessOptions } from './acp/harness.js';
export { AcpConnection, AcpError } from './acp/connection.js';
export {
  ACP_AGENTS,
  CLAUDE_CODE,
  CLAUDE_CODE_VERSION,
  CODEX,
  CODEX_VERSION,
  OPENCODE_ACP,
  codexMode,
  type AcpAgent,
} from './agents/acp-agents.js';
export { claudeManagedSettings, CLAUDE_MANAGED_SETTINGS_PATH } from './agents/claude.js';
