import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import {
  BubbleChatIcon,
  Cancel01Icon,
  CheckmarkSquare02Icon,
  Clock01Icon,
  FlashIcon,
  HugeiconsIcon,
  Mail01Icon,
  MailReply01Icon,
  Plug01Icon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  SkipForwardIcon,
  Tick02Icon,
  WebhookIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { describeTrigger } from "./triggers";
import { runsTodayTone, type Tone } from "./display";
import type { FiringKind, PersonRef, PluginEvent, Routine, Trigger } from "./types";

/*
 * Small pieces the Routines screens share (W48–W53): the activity's repeat icon, a routine's
 * state mark, trigger tiles, the action, an outcome with its icon, the runs-today bar and the
 * owner's mark.
 */

export { RepeatIcon as RoutineIcon };

/** A plugin trigger's mark (W152–W153): a plug. */
export const PLUGIN_ICON = Plug01Icon;

export const TRIGGER_ICONS: Record<Trigger["kind"] | FiringKind, IconSvgElement> = {
  schedule: Clock01Icon,
  event: FlashIcon,
  webhook: WebhookIcon,
  manual: PlayIcon,
  plugin: PLUGIN_ICON,
};

/** An event's mark: a plug for one Otterflo no longer offers. */
export const eventIcon = (event: string): IconSvgElement => EVENT_ICONS[event as PluginEvent] ?? PLUGIN_ICON;

/** What happens in a plugin account, in W152's event column. */
export const EVENT_ICONS: Record<PluginEvent, IconSvgElement> = {
  "email.received": Mail01Icon,
  "email.reply": MailReply01Icon,
};

export const TONE_TEXT: Record<Tone, string> = {
  muted: "text-muted-foreground",
  success: "text-success",
  agent: "text-tint-foreground",
  waiting: "text-warning",
  destructive: "text-destructive",
  warning: "text-warning",
};

/** An agent's run at work or waiting for the person: the halftone sea, which a waiting run keeps. */
export const isAgentTone = (tone: Tone): boolean => tone === "agent" || tone === "waiting";

/** Active (a green ring), paused (a yellow pause) or running (the halftone sea). */
export function StateMark({ state, running = false, className }: { state: Routine["state"]; running?: boolean; className?: string }) {
  if (running) return <HalftoneSea state="working" size="glyph" label="Running" className={className} />;
  if (state === "paused") {
    return (
      <svg viewBox="0 0 16 16" fill="none" aria-label="Paused" role="img" className={cn("size-3.5 shrink-0 text-warning", className)}>
        <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
        <path d="M6.5 5.75V10.25M9.5 5.75V10.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-label="Active" role="img" className={cn("size-3.5 shrink-0 text-success", className)}>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="2.75" fill="currentColor" />
    </svg>
  );
}

/** A trigger's 20px tile: gray with a 12px icon. */
export function TriggerTile({ kind, muted = false, size = 20 }: { kind: Trigger["kind"] | FiringKind; muted?: boolean; size?: 20 | 24 }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center border border-border bg-muted",
        size === 20 ? "size-5 rounded-[5px]" : "size-6 rounded-sm",
      )}
    >
      <HugeiconsIcon
        icon={TRIGGER_ICONS[kind]}
        strokeWidth={2}
        aria-hidden
        className={cn(size === 20 ? "size-3" : "size-3.5", muted ? "text-muted-foreground" : "text-foreground")}
      />
    </span>
  );
}

/** The list's Triggers cell: a tile for each kind, the first trigger in words, "+1" for more. */
export function TriggerSummary({ triggers, muted = false }: { triggers: readonly Trigger[]; muted?: boolean }) {
  const kinds = [...new Set(triggers.map((trigger) => trigger.kind))];
  const first = triggers[0];
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {kinds.map((kind) => (
        <TriggerTile key={kind} kind={kind} muted={muted} />
      ))}
      <span className={cn("truncate text-xs", muted ? "text-muted-foreground" : "text-foreground")}>{first ? describeTrigger(first, { short: true }) : "No trigger"}</span>
      {triggers.length > 1 ? <span className="shrink-0 text-xs text-muted-foreground">+{triggers.length - 1}</span> : null}
    </span>
  );
}

/** Each run posts in the routine's chat, or makes a task. */
export function ActionLabel({ kind, className }: { kind: Routine["action"]["kind"]; className?: string }) {
  return (
    <span className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <HugeiconsIcon icon={kind === "chat" ? BubbleChatIcon : CheckmarkSquare02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      {kind === "chat" ? "Its chat" : "Task"}
    </span>
  );
}

const TONE_ICONS: Partial<Record<Tone, IconSvgElement>> = {
  success: Tick02Icon,
  destructive: Cancel01Icon,
  muted: SkipForwardIcon,
  warning: PauseIcon,
};

/** An outcome with its icon: a tick, a cross, a skip, a pause, or the halftone sea while an agent works or waits. */
export function OutcomeIcon({ tone, className }: { tone: Tone; className?: string }) {
  if (isAgentTone(tone)) return <HalftoneSea state="working" size="glyph" className={className} />;
  const icon = TONE_ICONS[tone] ?? Tick02Icon;
  return <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0", TONE_TEXT[tone], className)} />;
}

export function Outcome({ tone, label, strong = false, className }: { tone: Tone; label: string; strong?: boolean; className?: string }) {
  const colored = isAgentTone(tone) || tone === "destructive" || strong;
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs", className)}>
      <OutcomeIcon tone={tone} />
      <span className={cn("truncate", colored ? cn(TONE_TEXT[tone], isAgentTone(tone) && "font-medium") : "text-muted-foreground")}>{label}</span>
    </span>
  );
}

/** Runs today against the daily limit: a 28px bar and "7/24". */
export function RunsToday({ runsToday, max, className }: { runsToday: number; max: number; className?: string }) {
  const tone = runsTodayTone(runsToday, max);
  const width = Math.min(100, Math.round((runsToday / Math.max(1, max)) * 100));
  return (
    <span className={cn("flex items-center gap-1.5 text-xs", className)} aria-label={`${runsToday} of ${max} runs today`}>
      <span className="flex h-1 w-7 shrink-0 overflow-hidden rounded-[2px] bg-accent" aria-hidden>
        {runsToday > 0 ? (
          <span
            className={cn("h-1 rounded-[2px]", tone === "normal" ? "bg-foreground" : tone === "warning" ? "bg-warning" : "bg-destructive")}
            style={{ width: `${Math.max(8, width)}%` }}
          />
        ) : null}
      </span>
      <span className={cn("tabular-nums", runsToday === 0 ? "text-muted-foreground" : tone === "normal" ? "text-foreground" : tone === "warning" ? "font-medium text-warning" : "font-medium text-destructive")}>
        {runsToday}
        <span className="font-normal text-muted-foreground">/{max}</span>
      </span>
    </span>
  );
}

/** The owner's initials; dashed once they left. */
export function OwnerMark({ owner, left = false, size = 20 }: { owner: PersonRef; left?: boolean; size?: 16 | 20 }) {
  if (left) {
    return (
      <span
        aria-label={`${owner.name}, left`}
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus font-semibold text-muted-foreground",
          size === 20 ? "size-5 text-[8px]" : "size-4 text-[7px]",
        )}
      >
        {initials(owner.name)}
      </span>
    );
  }
  return (
    <Avatar size={size === 20 ? "xs" : "2xs"} aria-label={owner.name} title={owner.name}>
      <AvatarFallback className="text-[8px]">{initials(owner.name)}</AvatarFallback>
    </Avatar>
  );
}

/** The repeat icon on a tinted square, for a routine's own mark (Inbox rows, proposals). */
export function RoutineTile({ paused = false, className }: { paused?: boolean; className?: string }) {
  return (
    <span className={cn("relative flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted", className)}>
      <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.75} aria-hidden className="size-4 text-foreground" />
      {paused ? (
        <span aria-hidden className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-[4px] border-2 border-background bg-warning">
          <span className="flex gap-[1.5px]">
            <span className="h-1.5 w-[1.5px] rounded-full bg-white" />
            <span className="h-1.5 w-[1.5px] rounded-full bg-white" />
          </span>
        </span>
      ) : null}
    </span>
  );
}
