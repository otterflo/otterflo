import { Spinner } from "@otterflo/ui/components/spinner";

/*
 * "<Agent> is designing" (W106): an orange strip over the top of the canvas while an agent's run
 * works in the design, with Stop. Esc stops it too, once nothing is selected (the design view
 * reads the key, since Esc first clears a selection).
 */
export function AgentBanner({ text, onStop, stopping }: { text: string; onStop: (() => void) | null; stopping: boolean }) {
  return (
    <div
      role="status"
      className="pointer-events-auto flex h-7.5 items-center gap-2 rounded-md border border-agent/25 bg-agent-tint pr-1 pl-2.5 text-xs text-agent-foreground shadow-xs"
    >
      <Spinner className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate font-semibold">{text}</span>
      <span className="flex-1" />
      {onStop ? (
        <button
          type="button"
          onClick={onStop}
          disabled={stopping}
          className="flex h-5.5 shrink-0 items-center gap-1.5 rounded-sm border border-agent/25 bg-background pr-1 pl-1.75 font-medium text-agent-foreground outline-none hover:bg-agent-tint focus-visible:border-agent disabled:opacity-60"
        >
          <span aria-hidden className="size-2 rounded-[2px] bg-agent-foreground" />
          {stopping ? "Stopping…" : "Stop"}
          <kbd className="flex h-3.5 items-center rounded-[4px] bg-agent-tint px-1 font-sans text-2xs font-medium text-agent-foreground">Esc</kbd>
        </button>
      ) : null}
    </div>
  );
}
