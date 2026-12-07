// Reports as posts (contracts/agent-swarms.md, "A lead that stays"): when a helper's run ends while
// its lead, a chat run, is still going, the API posts the run's report in the lead's chat, one per
// run. What decides whether one is posted, and what it says. Framework-free.
import { cut } from './helper-instruction.js';
import { type HelperResult, type HelperStoppedBy, RESULT_TEXT_CHARS } from './swarm-types.js';

/** What decides whether a helper run's end is reported in its lead's chat. */
export interface ReportFacts {
  /** The lead run: its kind, its chat (null for a task run) and its status now. */
  lead: { kind: string; chatId: string | null; going: boolean; chatDeleted: boolean } | null;
  /** Who stopped the helper, as its row keeps it. */
  stoppedBy: HelperStoppedBy | null;
  /** The helper run's own stop came from its lead's (`run.stopped`'s `reason`). */
  cascade: boolean;
}

/**
 * Whether a helper run that ended gets a report: its lead is a chat run still going (a waiting lead
 * included), in a chat that isn't deleted, and nothing cascaded from the lead's own stop or end,
 * since nobody waits for those.
 */
export function reports(facts: ReportFacts): boolean {
  const lead = facts.lead;
  if (!lead || lead.kind !== 'chat' || !lead.chatId || lead.chatDeleted || !lead.going) return false;
  if (facts.cascade || facts.stoppedBy?.kind === 'lead_ended') return false;
  return true;
}

/**
 * The report's words: the run's summary, else its error, else who stopped it ("Stopped by Alex
 * Morgan.", "Stopped by Claude Code." for its lead), else how it ended, cut to 8,000 characters.
 */
export function reportText(result: Pick<HelperResult, 'status' | 'summary' | 'error' | 'stoppedBy'>): string {
  const said = result.summary?.trim() || result.error?.trim();
  if (said) return cut(said, RESULT_TEXT_CHARS).text;
  if (result.status === 'stopped') {
    const by = result.stoppedBy;
    return by && (by.kind === 'person' || by.kind === 'lead') && by.name.trim() ? `Stopped by ${by.name.trim()}.` : 'Stopped.';
  }
  return result.status === 'failed' ? 'Failed.' : 'Finished.';
}
