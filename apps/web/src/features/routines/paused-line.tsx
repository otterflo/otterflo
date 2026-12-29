import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Alert02Icon, Delete02Icon, HugeiconsIcon, LockKeyIcon, Login03Icon, PauseIcon, UserSwitchIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { atTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { firstName } from "@/features/chats/format";
import { canTakeOver, pausedText } from "./display";
import { nextOnceOn } from "./next-run";
import type { PausedReason, Routine } from "./types";

const ICONS: Partial<Record<PausedReason, IconSvgElement>> = { failures: Alert02Icon, owner_left: Login03Icon, lost_access: LockKeyIcon };

/** Why a paused routine is paused, since when, and what brings it back. */
export function PausedLine({ routine, onTakeOver, onDelete }: { routine: Routine; /** Null while its panel is open. */ onTakeOver: (() => void) | null; onDelete: () => void }) {
  const { me, workspace } = useActiveWorkspace();
  const now = useNow(60_000);
  const reason = routine.pausedReason ?? "manual";
  const failed = reason === "failures";
  const error = failed ? routine.lastRun?.run?.error?.split("\n")[0] : null;
  const next = nextOnceOn(routine, now);
  const mayTake = canTakeOver(routine, { userId: me.user.id, role: workspace.role });
  const itsOwner = routine.owner.userId === me.user.id ? "you" : firstName(routine.owner.name);

  const whatNext = (): ReactNode => {
    switch (reason) {
      case "owner_left":
        return `${routine.owner.name} left ${workspace.name}, and a routine can't run without an owner.${mayTake ? "" : " An owner or admin can take it over."}`;
      case "combined":
        return routine.combinedInto?.name ? (
          <>
            Its work goes on in{" "}
            <Link {...at.routine({ id: routine.combinedInto.id, name: routine.combinedInto.name })} className="text-link hover:underline focus-visible:underline focus-visible:outline-none">
              {routine.combinedInto.name}
            </Link>
            .
          </>
        ) : (
          "Its work goes on in another one."
        );
      case "lost_access":
        return `Turned on again, it checks whether ${itsOwner} can open that folder when it starts next.`;
      case "plugin_disconnected":
        return "Connect the account again under Plugins, then turn it on.";
      default:
        return `Nothing runs until it's on again.${next ? ` The next one would be ${next}.` : ""}`;
    }
  };

  return (
    <div className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
      <HugeiconsIcon icon={ICONS[reason] ?? PauseIcon} strokeWidth={1.75} aria-hidden className={cn("mt-[3px] size-3.5 shrink-0", failed && "text-destructive")} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="wrap-anywhere">
          <span className={failed ? "text-destructive" : "text-foreground"}>{pausedText(routine, { userId: me.user.id }).title}</span>
          {routine.pausedAt ? ` ${atTime(routine.pausedAt, now)}` : null}
        </p>
        {error ? <p className="line-clamp-3 wrap-anywhere text-foreground">{error}</p> : null}
        <p className="wrap-anywhere">{whatNext()}</p>
        {reason === "owner_left" && mayTake && onTakeOver ? (
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            <Button variant="outline" shortcut="t" onClick={onTakeOver}>
              <HugeiconsIcon icon={UserSwitchIcon} strokeWidth={1.75} data-icon="inline-start" />
              Take over
            </Button>
            <Button variant="ghost" shortcut="mod+backspace" onClick={onDelete}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} data-icon="inline-start" />
              Delete
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
