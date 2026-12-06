// Which runs may start helpers (contracts/agent-swarms.md, "Who gets them"): while helpers are on,
// below the workspace's depth, never an agent for chats a person types (Antigravity), never a run
// kept to one folder or file, and a routine's run only once its owner let it. Framework-free.
import { macAgentOf, macChatsOnly } from '../../runners/lib/runner-types.js';
import type { HelperErrorCode } from './helper-errors.js';
import type { HelpersSettings } from './limits.js';

/** Why a run may not start helpers, as the tool error says it; null when it may. */
export interface LeadRefusal {
  code: Extract<HelperErrorCode, 'helpers_off' | 'depth'>;
  message: string;
}

/** An agent a person's Mac runs only for chats they type themselves: its runs never get helper tools. */
export function typesOnly(agent: { id: string; harness?: string | null }): boolean {
  const mac = macAgentOf(agent.harness ?? agent.id);
  return !!mac && macChatsOnly(mac);
}

/** Whether a run may start helpers now; null when it may. `routineMax`: its routine's `limits.maxHelpers`, for a routine's run. */
export function canLead(
  run: { kind: string; depth?: number | null; agent: { id: string; name: string; harness?: string | null }; writeScope?: unknown; routineId?: string | null },
  settings: HelpersSettings,
  routineMax: number | null,
): LeadRefusal | null {
  if (!settings.enabled) return { code: 'helpers_off', message: 'Helpers are off in this workspace.' };
  if (run.kind === 'fix' || run.writeScope) return { code: 'helpers_off', message: "A run kept to one folder or file can't start helpers." };
  if (typesOnly(run.agent)) return { code: 'helpers_off', message: `${run.agent.name}'s runs can't start helpers.` };
  if ((run.depth ?? 0) >= settings.maxDepth) {
    return { code: 'depth', message: `This run is at the workspace's depth limit (${settings.maxDepth}), so it can't start helpers.` };
  }
  if (run.routineId && (routineMax ?? 0) <= 0) {
    return { code: 'helpers_off', message: 'Helpers are off for this routine. Its owner can let it start agents in its settings.' };
  }
  return null;
}
