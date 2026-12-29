import type { Check, PcbStats } from "@otterflo/pcb";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, ArrowDown01Icon, ArrowUp01Icon, ArrowUpRight01Icon, CancelCircleIcon, HugeiconsIcon, InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useState } from "react";
import { countLabel, summarizeChecks } from "../model/checks";

/*
 * Design checks under the board: collapsed, the counts ("0 errors · 2 warnings"), the first issue
 * with Locate, then one line of facts ("1 more warning · 48 components · 126 nets · All
 * connections routed"); expanded, every issue. Locate frames the spot and marks it for a moment:
 * the board never carries standing marks.
 */

export function SeverityIcon({ severity, className }: { severity: Check["severity"]; className?: string }) {
  if (severity === "error") return <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={1.75} aria-label="Error" className={cn("size-4 shrink-0 text-destructive", className)} />;
  if (severity === "warning") return <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-label="Warning" className={cn("size-4 shrink-0 text-warning", className)} />;
  return <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-label="Note" className={cn("size-4 shrink-0 text-muted-foreground", className)} />;
}

function CheckRow({ check, onLocate }: { check: Check; onLocate?: () => void }) {
  return (
    <div className="flex min-h-7 items-center gap-2 text-sm">
      <SeverityIcon severity={check.severity} />
      <span className="min-w-0 flex-1 truncate" title={check.message}>
        {check.message}
      </span>
      {onLocate ? (
        <Button variant="link" size="sm" className="-mr-2 shrink-0" onClick={onLocate}>
          Locate
          <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

export function ChecksStrip({
  checks,
  stats,
  building,
  canLocate,
  onLocate,
}: {
  checks: Check[];
  stats: PcbStats;
  building: boolean;
  canLocate(check: Check): boolean;
  onLocate(check: Check): void;
}) {
  const [open, setOpen] = useState(false);
  const summary = summarizeChecks(checks, stats);
  const line = [summary.more, ...summary.facts].filter(Boolean).join(" · ");
  return (
    <section aria-label="Design checks" className="flex shrink-0 flex-col gap-1 border-t border-border bg-background px-4 pt-2 pb-2.5">
      <div className="@container flex h-7 items-center gap-3 whitespace-nowrap">
        <h3 className="truncate text-sm font-semibold">Design checks</h3>
        <span className={cn("text-sm tabular-nums", summary.errors ? "text-destructive" : "text-success")}>{countLabel(summary.errors, "error")}</span>
        <span className={cn("text-sm tabular-nums", summary.warnings ? "text-warning" : "text-muted-foreground")}>{countLabel(summary.warnings, "warning")}</span>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          {building ? (
            <>
              <Spinner variant="current" className="size-3" aria-hidden />
              Checking
            </>
          ) : (
            <span className="@max-[340px]:hidden">Up to date</span>
          )}
        </span>
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon" className="-mr-1.5" aria-label={open ? "Show less" : "Show every check"} aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={checks.length < 2 && !open} />}
          >
            <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowUp01Icon} strokeWidth={1.75} aria-hidden />
          </TooltipTrigger>
          <TooltipContent>{open ? "Show less" : "Show every check"}</TooltipContent>
        </Tooltip>
      </div>
      {open ? (
        <div className="-mx-1 flex max-h-56 flex-col overflow-y-auto px-1">
          {checks.map((c, i) => (
            <CheckRow key={`${c.id}-${i}`} check={c} onLocate={canLocate(c) ? () => onLocate(c) : undefined} />
          ))}
        </div>
      ) : summary.first ? (
        <CheckRow check={summary.first} onLocate={canLocate(summary.first) ? () => onLocate(summary.first!) : undefined} />
      ) : (
        <p className="flex min-h-7 items-center text-sm text-muted-foreground">No issues found.</p>
      )}
      <p className="truncate text-xs text-muted-foreground tabular-nums">{open ? summary.facts.join(" · ") : line}</p>
    </section>
  );
}
