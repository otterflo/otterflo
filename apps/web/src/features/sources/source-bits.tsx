import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import {
  Alert02Icon,
  Cancel01Icon,
  Copy01Icon,
  HugeiconsIcon,
  Tick02Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { usePageKey } from "@/lib/page-keys";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import type { AudienceRef, Level, SourceStatus } from "./api";
import type { CheckRow, CheckState } from "./connect";
import { statusLabel, statusTone } from "./connect";
import { relationIconKind } from "./relation-icon-kind";

/*
 * Small pieces the screens about databases share: the drawing of one, the masked mark, the signs of the
 * three levels, how its connection stands, the checks and a copy button.
 */

/** A database's page is one thing, so its words keep to a column in the middle. Only a table goes past it. */
export const COLUMN = "mx-auto w-full max-w-[760px]";

export function DatabaseTile({ size = 16, className }: { size?: number; className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.database} size={size} className={className} />;
}

const RELATION_LABELS = { table: "Table", view: "View", materialized: "Materialized view", foreign: "Foreign table" };

export function RelationIcon({ kind, size = 16 }: { kind?: string | null; size?: number }) {
  const icon = relationIconKind(kind);
  return <WorkspaceIcon kind={icon} size={size} label={kind ? RELATION_LABELS[icon] : undefined} />;
}

/** The masked mark: a pill with three dots, as values read once masked. */
export function MaskedIcon({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("size-3.5 shrink-0", className)}
    >
      <rect x="2.5" y="6" width="19" height="12" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="8" cy="12" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="16" cy="12" r="1.5" fill="currentColor" />
    </svg>
  );
}

/** A level's icon: an eye, the masked mark, a crossed eye. */
export function LevelIcon({ level, className }: { level: Level; className?: string }) {
  if (level === "masked") return <MaskedIcon className={className} />;
  return (
    <HugeiconsIcon
      icon={level === "visible" ? ViewIcon : ViewOffSlashIcon}
      strokeWidth={1.75}
      aria-hidden
      className={cn("size-3.5 shrink-0", className)}
    />
  );
}

/** Which columns this person gets: their team's view, or the columns that everyone may see. */
export const viewWords = (audience: AudienceRef): string => (audience.id ? `You see the ${audience.name} view` : "You see what everyone sees");

export const LEVEL_LABELS: Record<Level, string> = { visible: "Visible", masked: "Masked", hidden: "Hidden" };

const TONE_DOT = {
  success: "bg-success",
  // It works. What the warning is about stands on the database's page.
  warning: "bg-success",
  destructive: "bg-destructive",
  muted: "border border-border-focus",
} as const;

/** A 6px dot and the status in words. */
export function StatusDot({ status, withLabel = false, className }: { status: SourceStatus; withLabel?: boolean; className?: string }) {
  const tone = statusTone(status);
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} title={withLabel ? undefined : statusLabel(status)}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} />
      {withLabel ? <span className="text-xs text-muted-foreground">{statusLabel(status)}</span> : <span className="sr-only">{statusLabel(status)}</span>}
    </span>
  );
}

/** Copies text, with a key on the button when one is given. */
export function CopyButton({ text, shortcut, label = "Copy", what = "text", className }: { text: string; shortcut?: string; label?: string; /** What it copies, for the words afterwards: "script". */ what?: string; className?: string }) {
  const keys = usePageKey(shortcut);
  return (
    <Button
      variant="outline"
      size="sm"
      shortcut={keys}
      className={className}
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => toast.success("Copied"))
          .catch(() => toast.error(`Couldn’t copy the ${what}. Select it instead.`));
      }}
    >
      <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
      {label}
    </Button>
  );
}

const CHECKS: Record<CheckState, string> = { ok: "Passed", warning: "Passed, with a warning", failed: "Failed", running: "Checking", waiting: "Not checked yet" };

/** How a check went: a tick, a triangle, a cross, a spinner, or an empty ring while it waits for those before it. */
export function CheckMark({ state }: { state: CheckState }) {
  const sign = { role: "img", "aria-label": CHECKS[state] } as const;
  if (state === "running") return <Spinner variant="current" className="size-4 shrink-0 text-muted-foreground" aria-label={CHECKS.running} />;
  if (state === "waiting") return <span {...sign} className="m-px size-3.5 shrink-0 rounded-full border border-dashed border-border-focus" />;
  const icon = { ok: Tick02Icon, warning: Alert02Icon, failed: Cancel01Icon }[state];
  return <HugeiconsIcon {...sign} icon={icon} strokeWidth={2} className={cn("size-4 shrink-0", state === "ok" ? "text-success" : state === "failed" ? "text-destructive" : "text-foreground")} />;
}

/** The checks of a connection, one row each. What to do about one stands under it, with the SQL for the database's owner. */
export function CheckList({ rows }: { rows: readonly CheckRow[] }) {
  return (
    <ul aria-label="Checks" className="flex flex-col overflow-hidden rounded-xl border border-line-raised bg-background">
      {rows.map((row) => (
        <li key={row.id} className="flex items-start gap-3 border-b border-line-subtle px-4 py-3 text-sm last:border-b-0">
          <span className="flex h-5 items-center">
            <CheckMark state={row.state} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className="flex flex-wrap gap-x-4 gap-y-0.5">
              <span className="w-44 text-foreground">{row.label}</span>
              <span className={cn("min-w-0 flex-[1_1_220px] wrap-anywhere", row.state === "failed" ? "text-destructive" : row.state === "warning" ? "text-foreground" : "text-muted-foreground")}>{row.detail}</span>
            </p>
            {row.sql ? (
              <div className="flex items-start gap-2 rounded-lg bg-muted py-2 pr-2 pl-3">
                <pre tabIndex={0} aria-label="SQL to run" className="min-w-0 flex-1 overflow-x-auto py-0.5 font-mono text-[12px] leading-[18px] text-foreground outline-none">
                  {row.sql}
                </pre>
                <CopyButton text={row.sql} what="SQL" shortcut="shift+mod+c" />
              </div>
            ) : null}
            {row.notes?.map((note) => (
              <p key={note} className="text-xs text-muted-foreground">
                {note}
              </p>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
