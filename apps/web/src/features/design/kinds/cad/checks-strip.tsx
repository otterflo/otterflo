import type { Check, Severity } from "@otterflo/cad";
import { Button } from "@otterflo/ui/components/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@otterflo/ui/components/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, AlertCircleIcon, ArrowDown01Icon, ArrowUp01Icon, CheckmarkCircle02Icon, HugeiconsIcon, InformationCircleIcon, Location01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { canLocate, checksSummary } from "./lib/checks-summary";

/*
 * Checks, under the canvas. Closed it's one line: the counts in their colors ("0 errors ·
 * 2 warnings"), the first issue and its Locate. Open, every check, most severe first. Locate
 * frames the spot and marks it for a moment; nothing about checks stands on the canvas.
 */

const ICONS: Record<Severity, typeof AlertCircleIcon> = { error: AlertCircleIcon, warning: Alert02Icon, info: InformationCircleIcon };
const COLORS: Record<Severity, string> = { error: "text-destructive", warning: "text-warning", info: "text-muted-foreground" };

function SeverityIcon({ severity, className }: { severity: Severity; className?: string }) {
  return <HugeiconsIcon icon={ICONS[severity]} strokeWidth={1.5} aria-label={severity === "info" ? "Note" : severity === "error" ? "Error" : "Warning"} className={cn("size-4 shrink-0", COLORS[severity], className)} />;
}

function LocateButton({ check, onLocate }: { check: Check; onLocate(check: Check): void }) {
  return (
    <Button variant="ghost" size="sm" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => onLocate(check)}>
      <HugeiconsIcon icon={Location01Icon} strokeWidth={1.75} data-icon="inline-start" />
      Locate
    </Button>
  );
}

export function ChecksStrip({
  checks,
  open,
  onOpenChange,
  onLocate,
  narrow = false,
}: {
  checks: readonly Check[];
  open: boolean;
  onOpenChange(open: boolean): void;
  onLocate(check: Check): void;
  narrow?: boolean;
}) {
  const summary = checksSummary(checks);
  const first = summary.first;
  return (
    <Collapsible open={open && checks.length > 0} onOpenChange={onOpenChange} className="shrink-0 border-t border-border bg-background">
      <section aria-label="Checks" className="flex h-9 items-center gap-2 pr-1.5 pl-3">
        <span className="shrink-0 text-sm font-semibold text-foreground">Checks</span>
        <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums">
          {summary.parts.map((part, i) => (
            <span key={part.severity} className="flex items-center gap-1">
              {i > 0 ? <span className="text-muted-foreground">·</span> : null}
              <span className={part.count > 0 ? COLORS[part.severity] : "text-muted-foreground"}>{part.text}</span>
            </span>
          ))}
        </span>
        {first ? (
          <>
            <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
            <SeverityIcon severity={first.severity} />
            <span className={cn("min-w-0 flex-1 truncate text-xs text-foreground", narrow && open && "invisible")} title={first.message}>
              {first.message}
            </span>
            {canLocate(first) && !open ? <LocateButton check={first} onLocate={onLocate} /> : null}
            <Tooltip>
              <TooltipTrigger render={<CollapsibleTrigger render={<Button variant="ghost" size="icon" aria-label={open ? "Hide every check" : "Show every check"} />} />}>
                <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowUp01Icon} strokeWidth={1.5} />
              </TooltipTrigger>
              <TooltipContent>{open ? "Hide checks" : `Show all ${checks.length}`}</TooltipContent>
            </Tooltip>
          </>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-success" />
            <span className="truncate">No issues</span>
          </span>
        )}
      </section>
      <CollapsibleContent>
        <ul aria-label="Every check" className="max-h-44 overflow-y-auto border-t border-border py-1">
          {summary.sorted.map((check) => (
            <li key={check.id} className="flex min-h-8 items-center gap-2 pr-1.5 pl-3">
              <SeverityIcon severity={check.severity} />
              <span className="min-w-0 flex-1 text-xs text-foreground">{check.message}</span>
              {canLocate(check) ? <LocateButton check={check} onLocate={onLocate} /> : null}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
