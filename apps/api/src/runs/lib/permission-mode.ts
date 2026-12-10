// The Ask permission mode (contracts/agent-runs.md, "Ask"): the words a run and its person read. Framework-free.
import type { PermissionMode } from './run-types.js';

/** The line an Ask run's instruction gets, for every agent: its changes wait for its person, and why. */
export const ASK_NOTE =
  'Ask: your person approves each change. Every tool that changes something (files, tasks, commands, pushes, apps) waits for their answer on a card; ' +
  "tools that only read don't. Say what each change is for when you make it.";

/** The line "Your access" gets in an Ask run's AGENTS.md: the rules below already have it. */
export const ASK_ACCESS_NOTE = '- Ask: your person approves each change in this run. Every tool that changes something asks, whatever its rule below says; Off stays off.';

/** Why an Always allow on an Ask run's card is refused (400), and its `reason`. */
export const ALWAYS_ALLOW_IN_ASK = 'This run asks before each change (Ask), so its cards take Allow once or Deny, not Always allow.';
export const ALWAYS_ALLOW_IN_ASK_REASON = { reason: 'always_allow_in_ask' } as const;

/** What the agent hears when its plan is approved in an Ask run: its changes still ask. */
export const ASK_AFTER_PLAN = 'Each change still waits for your person to allow it (Ask).';

/** The permission mode a start asks for: `ask`, or null for none (Auto is never sent). A fix run is the person's own ask, and has none. */
export function permissionModeFor(kind: string, asked: PermissionMode | null | undefined): PermissionMode | null {
  return kind !== 'fix' && asked === 'ask' ? 'ask' : null;
}
