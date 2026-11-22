import { AGENT_ID_PATTERN, AGENTS, BUILT_IN_AGENT_ID, type AgentDefinition, findAgent } from '@otterflo/agent-registry';
import type { RunSandbox, SandboxKind } from './run-types.js';

/**
 * The agents a run can use come from one registry, packages/agent-registry, which the agent
 * worker reads too. Ids are plain strings here and in the database, so adding an agent there
 * needs no migration.
 */
export { AGENT_ID_PATTERN, AGENTS, BUILT_IN_AGENT_ID, findAgent };
export type { AgentDefinition };

/** The built-in agent needs no sandbox; coding agents run where the run says, Docker by default. */
export function sandboxFor(agent: AgentDefinition, where?: SandboxKind | null): RunSandbox | null {
  return agent.builtIn ? null : { kind: where ?? 'docker' };
}

/** Why an agent a workspace turned off can't start. */
export function turnedOffMessage(agentName: string): string {
  return `${agentName} is turned off for this workspace. An owner or admin can turn it on in the agent settings.`;
}
