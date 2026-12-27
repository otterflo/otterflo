import { Injectable } from '@nestjs/common';

/** A decision on a write to an app account, as the plugins module hears it. */
export interface PluginDecision {
  approvalId: string;
  status: 'allowed' | 'denied';
  by: { userId: string; name: string };
  /** The edited calls, when the person changed them ("Edit the draft"). */
  inputs: Array<Record<string, unknown> | null> | null;
}

/**
 * The plugins module's part in answering a write card (contracts/plugins.md, "Approval cards for
 * writes"), so ApprovalsModule needn't depend on it: it checks edited inputs before the answer is
 * saved, and runs a waiting action once allowed. Unset (no plugins module), plugin cards take no
 * edits and nothing runs them later.
 */
@Injectable()
export class PluginDecisions {
  /** Before a yes is saved: throws (400) when the edited inputs don't fit the card's API, and (409) when nothing is left that could send it. */
  check: ((approvalId: string, plugin: Record<string, unknown>, inputs: Array<Record<string, unknown> | null> | null) => Promise<void>) | null = null;
  /** After a decision is saved: runs (or records) the call when no MCP server instance holds it any more. */
  decided: ((decision: PluginDecision) => Promise<void>) | null = null;
}
