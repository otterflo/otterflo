import { AGENT_ID_PATTERN, AGENTS, BUILT_IN_AGENT_ID, type AgentDefinition, findAgent } from '@otterflo/agent-registry';
import { type RunSandbox, type RunWhere, runnerIdOf, type SandboxKind } from './run-types.js';

/**
 * The agents a run can use come from one registry, packages/agent-registry. Ids are plain
 * strings here and in the database, so adding an agent there needs no migration.
 */
export { AGENT_ID_PATTERN, AGENTS, BUILT_IN_AGENT_ID, findAgent };
export type { AgentDefinition };

/**
 * Coding agents run where the run says, Docker by default. The built-in agent runs on the
 * server's own runner, unless the run names a remote runner (`runner:<id>`): every agent may run there.
 */
export function sandboxFor(agent: AgentDefinition, where?: RunWhere | null): RunSandbox | null {
  const runnerId = runnerIdOf(where);
  if (runnerId) return { kind: 'runner', runnerId };
  return agent.builtIn ? null : { kind: (where as SandboxKind | null | undefined) ?? 'docker' };
}

/** Why an agent a workspace turned off can't start. */
export function turnedOffMessage(agentName: string): string {
  return `${agentName} is turned off for this workspace. An owner or admin can turn it on in the agent settings.`;
}
