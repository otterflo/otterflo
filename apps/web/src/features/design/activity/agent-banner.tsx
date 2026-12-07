import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";

/*
 * "<Agent> is designing" (W106): an indigo strip over the top of the canvas while an agent's run
 * works in the design, with the halftone sea and Stop. Esc stops it too, once nothing is selected
 * (the design view reads the key, since Esc first clears a selection).
 */
export function AgentBanner({ text, onStop, stopping }: { text: string; onStop: (() => void) | null; stopping: boolean }) {
  return (
    <div
      role="status"
      className="pointer-events-auto flex h-7.5 items-center gap-2 rounded-md border border-tint-foreground/20 bg-tint pr-1 pl-2 text-xs text-tint-foreground shadow-xs"
    >
      <HalftoneSea state="working" size="header" />
      <span className="truncate font-semibold">{text}</span>
      <span className="flex-1" />
      {onStop ? (
        <button
          type="button"
          onClick={onStop}
          disabled={stopping}
          className="flex h-5.5 shrink-0 items-center gap-1.5 rounded-sm border border-tint-foreground/20 bg-background pr-1 pl-1.75 font-medium text-tint-foreground outline-none hover:bg-tint focus-visible:border-tint-foreground disabled:opacity-60"
        >
          <span aria-hidden className="size-2 rounded-[2px] bg-tint-foreground" />
          {stopping ? "Stopping…" : "Stop"}
          <kbd className="flex h-3.5 items-center rounded-[4px] bg-tint px-1 font-sans text-2xs font-medium text-tint-foreground">Esc</kbd>
        </button>
      ) : null}
    </div>
  );
}
