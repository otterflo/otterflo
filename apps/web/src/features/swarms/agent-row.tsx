import { Fragment, useId, useState } from "react";
import { Tag } from "@otterflo/ui/components/tag";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName } from "@/lib/agents";
import { Markdown } from "@/lib/markdown";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { clockTime } from "@/features/chats/format";
import { RunMade } from "@/features/chats/run-made";
import { summaryLinkParts } from "@/features/runs/summary-text";
import { taskFileOf } from "@/shell/open-item";
import { OpenLink } from "@/shell/open-link";
import { AgentMark } from "./agent-mark";
import { reportHeading, reportsText, type AgentReport } from "./reports";
import { isHiddenHelper, type Helper, type HelperRow } from "./types";
import { changedText, hiddenRowText, money, rowWords, stepsText, type RowPerson } from "./words";

/*
 * One subagent in the card of the agent that started it (./agents-card.tsx) and on In flight: how it
 * stands, its task, which agent it is and what it does or asks. What a finished one says it did and what
 * it changed open under it. A row the reader can't see says only its team.
 */

export interface AgentRowProps {
  row: HelperRow;
  /** Whom its cards wait for. */
  person: RowPerson | null;
  /** How its task stands, for one that finished: null until that is known. */
  task?: TaskStatus | null;
  /** What its runs said when they ended, posted in the chat. */
  reports?: readonly AgentReport[];
  /** Where it runs, on In flight. */
  place?: string | null;
}

const NONE: readonly AgentReport[] = [];

/** What it spent so far; nothing where that is the person's own plan. */
const costOf = (row: Helper): string | null => (row.spent && row.spent.costCents > 0 && row.where?.billing?.model !== "plan" ? money(row.spent.costCents) : null);

export function AgentRow({ row, person, task = null, reports = NONE, place }: AgentRowProps) {
  const [open, setOpen] = useState(false);
  const content = useId();
  if (isHiddenHelper(row)) {
    return (
      <li className="flex min-w-0 items-center gap-2.5 px-3 py-2">
        <AgentMark row={row} person={person} />
        <span className="min-w-0 text-sm wrap-anywhere text-muted-foreground">{hiddenRowText(row.team)}</span>
      </li>
    );
  }
  const words = rowWords(row, person, task);
  const changed = row.state === "finished" ? changedText(row.review) : null;
  const opens = [reportsText(reports.length), changed].filter(Boolean).join(" · ");
  const facts = [row.task.id, agentDisplayName(row.agent), words.detail, place, costOf(row)].filter((fact) => fact !== null && fact !== undefined && fact !== "");
  return (
    <li data-agent-state={row.state} className="flex min-w-0 gap-2.5 px-3 py-2">
      <span className="flex h-5 shrink-0 items-center">
        <AgentMark row={row} person={person} task={task} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div onPointerEnter={showCutText} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <TaskLink row={row} />
          {words.tone === "waiting" ? (
            <Tag tone="amber">{words.label}</Tag>
          ) : row.state === "working" ? null : (
            <span className={cn("text-[12px] leading-4", row.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{words.label}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-start gap-x-2.5 gap-y-0.5 text-[12px] leading-4 text-muted-foreground">
          <p title={stepsText(row) ?? undefined} className="line-clamp-2 min-w-0 wrap-anywhere tabular-nums">
            {facts.map((fact, index) => (
              <Fragment key={index}>
                {index > 0 ? " · " : null}
                {fact === words.detail && words.tone === "bad" ? <span className="text-destructive">{fact}</span> : fact}
              </Fragment>
            ))}
          </p>
          {opens ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? content : undefined}
              onClick={() => setOpen((now) => !now)}
              className="relative flex items-center gap-1 text-left tabular-nums outline-none after:absolute after:-inset-x-1 after:-inset-y-1 hover:text-foreground focus-visible:text-foreground pointer-coarse:after:-inset-y-2.5"
            >
              {opens}
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
            </button>
          ) : null}
        </div>
        {open && opens ? (
          <div id={content} className="flex min-w-0 flex-col gap-2.5 pt-1.5 pb-1">
            {reports.length ? <Reports reports={reports} /> : null}
            {changed && row.run ? <RunMade runId={row.run.id} mine={person?.isViewer ?? false} /> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Its task, where that opens from here: its page in Tasks, its file in Files. */
function TaskLink({ row }: { row: Helper }) {
  const tree = useTreeState();
  return (
    <OpenLink
      item={{ kind: "task", id: row.task.id, title: row.task.title, file: taskFileOf({ path: row.task.path }, tree) ?? undefined }}
      className="min-w-0 flex-[1_1_140px] text-sm text-foreground outline-none hover:underline focus-visible:underline"
    >
      <span {...CUT} className="block truncate">
        {row.task.title}
      </span>
    </OpenLink>
  );
}

/** What its runs said when they ended, oldest first, each with how it ended when that says something. */
export function Reports({ reports }: { reports: readonly AgentReport[] }) {
  return reports.map((report, index) => (
    <div key={report.id} className="flex min-w-0 flex-col gap-1">
      <span className="text-[12px] leading-4 text-muted-foreground">
        <span className={report.status === "failed" ? "text-destructive" : undefined}>{reportHeading(report, index, reports.length)}</span> · {clockTime(report.at)}
      </span>
      <Markdown text={report.text} size="chat" components={summaryLinkParts} className="gap-2 wrap-anywhere [&_li]:text-sm/5 [&_p]:text-sm/5 [&_p]:whitespace-pre-line" />
    </div>
  ));
}
