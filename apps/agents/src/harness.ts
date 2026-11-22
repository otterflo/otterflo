// The harness interface from contracts/agent-runs.md ("Agent kinds"), owned by
// @otterflo/sandbox. Harness ids are plain strings from the agent registry
// (packages/agent-registry), so any coding agent fits: the worker adapts a Harness to its own
// AgentKind seam (src/kinds/harness-kind.ts).
export type {
  ApprovalDecision,
  ApprovalRequest,
  Harness,
  HarnessCallbacks,
  HarnessEvent,
  HarnessFiles,
  HarnessResult,
  HarnessRun,
  Rule,
} from '@otterflo/sandbox';
