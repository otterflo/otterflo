// Who calls a helper tool (contracts/agent-swarms.md, "The MCP tools"): a run, with its run token,
// or a local agent, with an OAuth connection or an API key. They work the same for every caller; the
// differences are which swarm a call belongs to and how `wait_for_helpers` waits. Framework-free.
import type { Actor } from '../../auth/lib/actor.js';
import type { Run } from '../../runs/entities/run.entity.js';

export type HelperCaller =
  | {
      kind: 'run';
      /** The person the run acts for, as the MCP server built them from the run token. */
      actor: Actor;
      run: Run;
      /**
       * The call's own card, answered: the MCP server held this call for a `start_helpers` (or
       * `message_helper`) card and its person allowed it themselves. Helpers on a person's own plan
       * start only so (contracts/agent-swarms.md, "Plans", 6); every other start ignores it.
       */
      answered?: { by: string; approvalId: string | null } | null;
    }
  | {
      kind: 'local';
      actor: Actor;
      /** The OAuth connection the agent signed in with, or null for an API key. */
      connectionId: string | null;
      /** The API key, or null for a connection. */
      keyId: string | null;
      /** The agent, from the connection or the key: never from what the client says. */
      agent: { id: string; name: string };
    };

/** A run's caller, from its token's actor and its record. */
export function runCaller(actor: Actor, run: Run): HelperCaller {
  return { kind: 'run', actor, run };
}

/** A local agent's caller, from the MCP request's actor: its connection when it signed in with OAuth, else its key. */
export function localCaller(actor: Actor, agent: { id: string; name: string }): HelperCaller {
  return { kind: 'local', actor, connectionId: actor.connection?.id ?? null, keyId: actor.connection ? null : (actor.apiKey?.id ?? null), agent };
}
