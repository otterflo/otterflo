import { Wrench01Icon } from "@otterflo/ui/lib/icons";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { AnyIcon, type AnyIconValue } from "@/features/icons/any-icon";
import type { ActiveRunKind } from "./api";

/*
 * The small parts the list of agents at work and the run sheet share: each kind of run's mark, and the
 * words of one that waits for the reader.
 */

const KIND_ICONS: Record<ActiveRunKind, AnyIconValue> = {
  chat: "chats",
  task: "tasks",
  fix: Wrench01Icon,
  routine: "routines",
};

const KIND_LABELS: Record<ActiveRunKind, string> = { chat: "Chat", task: "Task", fix: "Fix", routine: "Routine" };

/** A run's mark by kind: a chat, a task, a fix or a routine, on a 24px tile. */
export function RunKindIcon({ kind, ended = false, className }: { kind: ActiveRunKind; ended?: boolean; className?: string }) {
  return (
    <span
      role="img"
      aria-label={KIND_LABELS[kind]}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-sm",
        ended ? "border border-border bg-muted text-muted-foreground" : "bg-agent-tint text-agent-foreground",
        className,
      )}
    >
      <AnyIcon icon={KIND_ICONS[kind]} strokeWidth={1.75} className="size-3.5" />
    </span>
  );
}

/** The dot that says a run waits for the person: amber, the color for "needs you" beside the sea. */
function WaitingDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full bg-warning", className)} />;
}

/** "Waiting for you · Save plan.md", in amber. Beside a sea, which says it is a run, without the dot. */
export function WaitingLine({ label, dot = true, className }: { label: string; dot?: boolean; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs font-medium text-warning", className)}>
      {dot ? <WaitingDot /> : null}
      <span className="shrink-0">Waiting for you</span>
      {label ? (
        <span {...CUT} className="min-w-0 truncate font-normal">
          · {label}
        </span>
      ) : null}
    </span>
  );
}
