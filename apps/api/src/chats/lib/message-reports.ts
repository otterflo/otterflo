// A chat message's report (contracts/product-api.md, "Chats"; contracts/agent-swarms.md, "A lead
// that stays"): the agent a chat run started, its run and how that run ended, as a reader sees it.
// A reader the report is hidden from gets its team only, as a hidden agent row does. Framework-free.
import type { MessageReport } from '../entities/chat-message.entity.js';

/** A report as one reader sees it: whole, or its team alone when it is hidden from them. */
export type ShownReport = MessageReport | { hidden: true; team: string };

/** The report a message carries for a reader (`hidden`: the message is hidden from them); null on every other message. */
export function reportFor(report: MessageReport | null | undefined, hidden: boolean): ShownReport | null {
  if (!report || typeof report !== 'object') return null;
  const team = typeof report.task?.team === 'string' ? report.task.team : '';
  if (hidden) return { hidden: true, team };
  return {
    helper: report.helper,
    runId: report.runId,
    status: report.status,
    task: { id: report.task?.id ?? report.helper, title: report.task?.title ?? '', team },
  };
}
