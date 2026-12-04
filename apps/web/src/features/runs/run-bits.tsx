import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowTurnBackwardIcon,
  CheckmarkSquare02Icon,
  HugeiconsIcon,
  LinkSquare02Icon,
  MagicWand01Icon,
  MessageCircleIcon,
  RepeatIcon,
  Tick02Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { openHere } from "@/features/chats/item-cards/item-card";
import { displayNameAt, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import type { ActiveRunKind } from "./api";
import type { ReviewFile } from "./to-review";

/*
 * The small parts the Running list, the run sheet, the end-of-run toast and To review share: each
 * kind of run's mark, the "waiting for you" dot, one file waiting for review and the Keep all /
 * Rewind all pair.
 */

const KIND_ICONS: Record<ActiveRunKind, IconSvgElement> = {
  chat: MessageCircleIcon,
  task: CheckmarkSquare02Icon,
  fix: MagicWand01Icon,
  routine: RepeatIcon,
};

const KIND_LABELS: Record<ActiveRunKind, string> = { chat: "Chat", task: "Task", fix: "Fix", routine: "Routine" };

/** A run's mark by kind: a chat, a task, a fix (the wand) or a routine, on a 24px tile. */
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
      <HugeiconsIcon icon={KIND_ICONS[kind]} strokeWidth={1.75} aria-hidden className="size-3.5" />
    </span>
  );
}

/** The dot that says a run waits for the person: amber, the color for "needs you" beside the sea. */
export function WaitingDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full bg-warning", className)} />;
}

/** "Waiting for you · Save plan.md", in amber. Beside a sea, which says it is a run, without the dot. */
export function WaitingLine({ label, dot = true, className }: { label: string; dot?: boolean; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs font-medium text-warning", className)}>
      {dot ? <WaitingDot /> : null}
      <span className="shrink-0">Waiting for you</span>
      {label ? <span className="min-w-0 truncate font-normal">· {label}</span> : null}
    </span>
  );
}

/**
 * One file waiting for review: its mark and name, "New" for a file the agent made, and Rewind, Keep
 * and Open. With `href` its name is a link: a plain click opens it here, ⌘ or Ctrl or the middle
 * button in a new tab.
 */
export function ReviewFileRow({
  file,
  isNew = false,
  onKeep,
  onRewind,
  onOpen,
  href,
  busy = false,
}: {
  file: Pick<ReviewFile, "name" | "path" | "node">;
  isNew?: boolean;
  onKeep: () => void;
  onRewind: () => void;
  onOpen: () => void;
  href?: string;
  busy?: boolean;
}) {
  const name = displayNameAt(file.name, file.path);
  return (
    <div role="listitem" className="group/review flex h-8 items-center gap-2 rounded-md pr-1 pl-2 hover:bg-accent">
      <NodeIcon name={file.name} mediaType={file.node.mediaType} role={fileRoleAt(file.name, file.path)} strokeWidth={1.75} className="size-3.5 shrink-0 text-muted-foreground" />
      {href ? (
        <a
          href={href}
          title={file.path}
          onClick={(event) => openHere(event, onOpen)}
          className="min-w-0 flex-1 truncate rounded-sm text-sm text-foreground no-underline outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {name}
        </a>
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={file.path}>
          {name}
        </span>
      )}
      {isNew ? <span className="shrink-0 text-xs text-muted-foreground">New</span> : null}
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-agent group-hover/review:hidden" />
      <span className="hidden items-center gap-0.5 group-focus-within/review:flex group-hover/review:flex">
        <IconAction label={`Rewind ${name}`} icon={ArrowTurnBackwardIcon} onClick={onRewind} disabled={busy} />
        <IconAction label={`Keep ${name}`} icon={Tick02Icon} onClick={onKeep} disabled={busy} />
        <IconAction label={`Open ${name}`} icon={LinkSquare02Icon} onClick={onOpen} />
      </span>
    </div>
  );
}

function IconAction({ label, icon, onClick, disabled }: { label: string; icon: IconSvgElement; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} disabled={disabled} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.75} />
      </TooltipTrigger>
      <TooltipContent>{label.split(" ")[0]}</TooltipContent>
    </Tooltip>
  );
}

/** Keep all and Rewind all, side by side: Rewind quiet, Keep filled. */
export function KeepAllButtons({
  count,
  onKeepAll,
  onRewindAll,
  size = "sm",
  shortcuts = false,
}: {
  count: number;
  onKeepAll: () => void;
  onRewindAll: () => void;
  size?: "sm" | "default";
  /** ⌘↵ and ⌘⌫ inside the surface around them (a sheet's footer). */
  shortcuts?: boolean;
}) {
  return (
    <>
      <Button variant="ghost" size={size} shortcut={shortcuts ? "mod+backspace" : undefined} onClick={onRewindAll}>
        <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={2} data-icon="inline-start" className="size-3" />
        {count > 1 ? "Rewind all" : "Rewind"}
      </Button>
      <Button size={size} shortcut={shortcuts ? "mod+enter" : undefined} onClick={onKeepAll}>
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" className="size-3" />
        {count > 1 ? "Keep all" : "Keep"}
      </Button>
    </>
  );
}

/** A section's heading inside a popover or sheet: its name, a count, and something at the right. */
export function SectionHeading({ title, count, children }: { title: string; count?: number; children?: ReactNode }) {
  return (
    <div className="flex h-7 items-center gap-1.5 px-2">
      <span className="text-xs font-semibold text-foreground">{title}</span>
      {count ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
      <span className="flex-1" />
      {children}
    </div>
  );
}
