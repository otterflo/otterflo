import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import {
  Alert02Icon,
  Cancel01Icon,
  Copy01Icon,
  DatabaseIcon,
  HugeiconsIcon,
  SquareLock02Icon,
  Tick02Icon,
  ViewIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Level, SourceStatus } from "./api";
import type { CheckRow, CheckState } from "./connect";
import { statusLabel, statusTone } from "./connect";

/*
 * Small pieces the source screens share (W37 to W40): the database tile, the masked mark, the
 * read-only chip, level icons, the connection checks and a copy button.
 */

const TILE = {
  16: { box: "size-4 rounded-[4px]", icon: "size-[11px]", stroke: 2 },
  20: { box: "size-5 rounded-[5px]", icon: "size-[13px]", stroke: 2 },
  28: { box: "size-7 rounded-[7px]", icon: "size-[17px]", stroke: 1.75 },
  36: { box: "size-9 rounded-[9px]", icon: "size-[22px]", stroke: 1.6 },
} as const;

/** A Postgres source: Postgres' blue with a white database mark. */
export function DatabaseTile({ size = 16, className }: { size?: keyof typeof TILE; className?: string }) {
  const spec = TILE[size];
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center bg-[#4169E1] text-white", spec.box, className)}>
      <HugeiconsIcon icon={DatabaseIcon} strokeWidth={spec.stroke} className={cn("shrink-0 text-current", spec.icon)} />
    </span>
  );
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

export const LEVEL_LABELS: Record<Level, string> = { visible: "Visible", masked: "Masked", hidden: "Hidden" };

/** A small grey chip: "Read-only", "Optional". */
export function Chip({ icon, children, tone = "muted", className }: { icon?: ReactNode; children: ReactNode; tone?: "muted" | "tint"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-sm pr-1.5 pl-[5px] text-2xs font-medium whitespace-nowrap",
        tone === "muted" ? "border border-border bg-muted text-foreground" : "bg-tint text-tint-foreground",
        !icon && "pl-1.5",
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}

export function ReadOnlyChip() {
  return (
    <Chip icon={<HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-3" />}>Read-only</Chip>
  );
}

const TONE_DOT = {
  success: "bg-success",
  warning: "bg-warning",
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
export function CopyButton({ text, shortcut, label = "Copy", className }: { text: string; shortcut?: string; label?: string; className?: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      shortcut={shortcut}
      className={className}
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => toast.success("Copied"))
          .catch(() => toast.error("Couldn't copy. Select the text instead."));
      }}
    >
      <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
      {label}
    </Button>
  );
}

/** A check's mark: a filled square for done and failed, the warning triangle, a spinner, or a dashed square. */
export function CheckMark({ state }: { state: CheckState }) {
  switch (state) {
    case "ok":
      return (
        <span role="img" aria-label="Passed" className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-success text-background">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-[11px]" />
        </span>
      );
    case "warning":
      return <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} role="img" aria-label="Warning" className="size-4 shrink-0 text-warning" />;
    case "failed":
      return (
        <span role="img" aria-label="Failed" className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-destructive text-background">
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={3} className="size-[11px]" />
        </span>
      );
    case "running":
      return (
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Spinner variant="current" className="size-3.5 text-primary" aria-label="Checking" />
        </span>
      );
    case "waiting":
      return <span aria-label="Not checked yet" role="img" className="size-4 shrink-0 rounded-[4px] border border-dashed border-border-focus" />;
  }
}

/** The connection checks (W37, step 2): one 36px row each, warnings opening into their notes. */
export function CheckList({ rows, action }: { rows: readonly CheckRow[]; action?: ReactNode }) {
  return (
    <ul aria-label="Checks" className="flex flex-col overflow-hidden rounded-xl border border-border">
      {rows.map((row) => (
        <li
          key={row.id}
          className={cn(
            "flex flex-col border-b border-border last:border-b-0",
            row.state === "warning" && "bg-warning/6",
            row.state === "failed" && "bg-destructive/5",
          )}
        >
          <div className="flex min-h-9 items-center gap-2.5 px-3 py-2">
            <CheckMark state={row.state} />
            <span className="w-35 shrink-0 text-sm text-foreground">{row.label}</span>
            <span
              className={cn(
                "min-w-0 flex-1 text-xs",
                row.state === "warning" ? "font-medium text-warning" : row.state === "failed" ? "font-medium text-destructive" : "text-muted-foreground",
              )}
            >
              {row.detail}
            </span>
            {row.state === "warning" || row.state === "failed" ? action : null}
          </div>
          {row.notes?.length || row.sql ? (
            <div className="flex flex-col gap-2 pr-3 pb-3 pl-[38px]">
              {row.sql ? (
                <div className="flex items-start gap-3 rounded-md border border-border bg-background py-2.5 pr-1.5 pl-3">
                  <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-[18px] text-foreground">{row.sql}</pre>
                  <CopyButton text={row.sql} shortcut="shift+mod+c" />
                </div>
              ) : null}
              {row.notes?.map((note) => (
                <p key={note} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {row.sql ? <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" /> : null}
                  {note}
                </p>
              ))}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
