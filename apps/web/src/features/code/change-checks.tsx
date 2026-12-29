import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AskButton, askable } from "@otterflo/ui/components/ask-button";
import { Button } from "@otterflo/ui/components/button";
import { pointedRing } from "@otterflo/ui/components/pointed";
import { Spinner } from "@otterflo/ui/components/spinner";
import { StateLine } from "@otterflo/ui/components/state-line";
import { Tag } from "@otterflo/ui/components/tag";
import { CancelCircleIcon, CheckmarkCircle02Icon, HugeiconsIcon, Loading03Icon, MinusSignCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ExternalMark } from "@/features/github/github-bits";
import { GithubNote } from "@/features/github/github-note";
import { errorText, pullCheckLogQuery } from "@/features/github/pull/api";
import { usePullScope } from "@/features/github/pull/context";
import { checkState, checkText, type CheckState } from "@/features/github/pull/format";
import type { PullCheck } from "@/features/github/pull/types";
import { pageTime } from "@/lib/time";
import type { BranchFacts } from "./branch-view";
import type { ChangeActs } from "./change-acts";
import { checksLine } from "./change-view";
import { usePart } from "./pointing";

/** Those that need somebody first, then those still on their way, then the rest as GitHub lists them. */
const FIRST: Partial<Record<CheckState, number>> = { failed: 0, canceled: 1, running: 2, queued: 2 };
export const byNeed = (checks: readonly PullCheck[]): PullCheck[] =>
  [...checks].sort((one, other) => (FIRST[checkState(one)] ?? 3) - (FIRST[checkState(other)] ?? 3));

/**
 * The checks of a change in one line, which opens each of them. Nothing at all while nobody knows: the
 * line is no place for "No checks", which would say that none ran.
 */
export function ChecksLine({ acts, startOpen = false }: { acts: ChangeActs; startOpen?: boolean }) {
  const { page, now = new Date() } = usePullScope();
  const [open, setOpen] = useState(startOpen);
  const { checks } = page;
  const mayFix = page.state === "open" && page.viewer.can.fix?.allowed;
  if (checks.problem) return <GithubNote message={checks.problem.message} url={checks.problem.url} linkLabel="Where to change it" className="px-1 py-1.5" />;
  const words = checksLine(checks);
  if (!words) return null;
  return (
    <StateLine mark={words.mark} text={words.text} time={words.at ? pageTime(words.at, now) : undefined} open={open} onToggle={() => setOpen(!open)}>
      <CheckList
        checks={checks.items}
        onFix={mayFix ? (check) => acts.run("fix_check", { check }) : undefined}
        fixing={acts.going?.act === "fix_check" ? (acts.going.check ?? null) : null}
        busy={acts.going !== null}
      />
    </StateLine>
  );
}

/** The checks of a branch, on its page and on its task. A chat's branch has them in one word, so there is nothing to open. */
export function BranchChecks({ checks, now, startOpen = false }: { checks: BranchFacts["checks"]; now: Date; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  if (!checks) return null;
  const { line, items } = checks;
  return (
    <StateLine mark={line.mark} text={line.text} time={line.at ? pageTime(line.at, now) : undefined} {...(items.length > 0 ? { open, onToggle: () => setOpen(!open) } : {})}>
      <CheckList checks={items} />
    </StateLine>
  );
}

interface Fixes {
  /** Sends an agent to one that failed. Left out for someone who may not. */
  onFix?: (check: string) => void;
  /** The one that is on its way, and whether anything is. */
  fixing?: string | null;
  busy?: boolean;
}

/** Each check, those that failed first. */
export function CheckList({ checks, ...fixes }: Fixes & { checks: readonly PullCheck[] }) {
  return (
    <ul className="flex min-w-0 flex-col">
      {byNeed(checks).map((check) => (
        <CheckRow key={check.id} check={check} {...fixes} />
      ))}
    </ul>
  );
}

const SIGNS: Record<CheckState, { icon: typeof CancelCircleIcon; className: string }> = {
  passed: { icon: CheckmarkCircle02Icon, className: "text-tag-green-foreground" },
  failed: { icon: CancelCircleIcon, className: "text-tag-red-foreground" },
  running: { icon: Loading03Icon, className: "animate-spin text-muted-foreground" },
  queued: { icon: Loading03Icon, className: "text-muted-foreground" },
  skipped: { icon: MinusSignCircleIcon, className: "text-muted-foreground" },
  canceled: { icon: MinusSignCircleIcon, className: "text-muted-foreground" },
  neutral: { icon: MinusSignCircleIcon, className: "text-muted-foreground" },
};

/** One check: how it went and how long it took; for one that failed what GitHub says about it, its log and who can fix it. */
function CheckRow({ check, onFix, fixing = null, busy = false }: Fixes & { check: PullCheck }) {
  const [log, setLog] = useState(false);
  const { pointed, onAsk, here } = usePart({ kind: "check", id: check.id, name: check.name });
  const state = checkState(check);
  const failed = state === "failed";
  const fixes = failed && onFix !== undefined;
  const sign = SIGNS[state];
  const going = fixing === check.name;
  return (
    <li data-check={check.name} className={cn(askable, "flex min-w-0 flex-col gap-1 rounded-md py-1", pointed && cn(pointedRing, "outline-offset-2"))}>
      <div className="flex min-h-6 min-w-0 items-center gap-2">
        <HugeiconsIcon icon={sign.icon} strokeWidth={1.75} aria-hidden className={cn("size-4 shrink-0", sign.className)} />
        <span className="min-w-0 truncate text-sm text-foreground" title={check.name}>
          {check.name}
        </span>
        {check.required ? <Tag tone="gray">Required</Tag> : null}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {onAsk ? <AskButton place="line" onAsk={onAsk} /> : null}
          {checkText(check)}
          {check.url ? (
            <a
              href={check.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${check.name} on GitHub`}
              title="Open on GitHub"
              className="flex size-6 items-center justify-center rounded-sm outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/8 focus-visible:text-foreground"
            >
              <ExternalMark />
            </a>
          ) : null}
        </span>
      </div>
      {failed && check.summary ? (
        <p dir="auto" className="pl-6 text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {check.summary}
        </p>
      ) : null}
      {fixes || (failed && check.logAvailable) ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-6">
          {fixes ? (
            <Button variant="outline" loading={going} disabled={busy && !going} onClick={() => onFix(check.name)}>
              Fix with Otterflo
            </Button>
          ) : null}
          {check.logAvailable ? (
            <Button variant="ghost" aria-expanded={log} onClick={() => setLog(!log)}>
              {log ? "Hide the log" : "Show the log"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {failed && check.logAvailable && log ? <CheckLog check={check} /> : null}
      {here ? <div className="py-1.5 pl-6">{here}</div> : null}
    </li>
  );
}

function CheckLog({ check }: { check: PullCheck }) {
  const { api, where } = usePullScope();
  const log = useQuery(pullCheckLogQuery(api, where, check.id));
  if (log.isPending) {
    return (
      <span className="flex items-center gap-2 pl-6 text-xs text-muted-foreground">
        <Spinner variant="current" className="size-3.5" />
        Reading the log…
      </span>
    );
  }
  if (log.isError) return <p className="pl-6 text-xs text-muted-foreground">{errorText(log.error, "The log didn't load.")}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-1 pl-6">
      {log.data.truncated ? <span className="text-xs text-muted-foreground">The end of the log</span> : null}
      <pre tabIndex={0} aria-label={`The log of ${check.name}`} className="max-h-80 overflow-auto rounded-[10px] border border-line-raised px-3 py-2 font-mono text-code whitespace-pre text-foreground">
        {log.data.lines.join("\n")}
      </pre>
    </div>
  );
}
