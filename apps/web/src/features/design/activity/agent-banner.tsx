import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * "<Agent> is designing" (W106), over the canvas while an agent's run works in the design, with Stop.
 * Esc stops it too, once nothing is picked (the design view reads the key, since Esc first clears a
 * selection).
 */
export function AgentBanner({ text, onStop, stopping }: { text: string; onStop: (() => void) | null; stopping: boolean }) {
  return (
    <div
      role="status"
      className={cn("pointer-events-auto flex h-7 max-w-full items-center gap-2 rounded-lg bg-popover pl-2.5 text-xs text-popover-foreground shadow-floating", onStop ? "pr-0.5" : "pr-2.5")}
    >
      <WorkingDots label="" />
      <span className="truncate font-medium text-foreground">{text}</span>
      {onStop ? (
        <Button variant="ghost" size="sm" onClick={onStop} disabled={stopping} className="gap-1.5 pr-1 pl-2 text-xs">
          <span aria-hidden className="size-2 rounded-[2px] bg-current" />
          {stopping ? "Stopping…" : "Stop"}
          <Kbd variant="quiet" size="sm">
            Esc
          </Kbd>
        </Button>
      ) : null}
    </div>
  );
}
