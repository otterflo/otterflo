import type { BuildError } from "@otterflo/pcb";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { CancelCircleIcon, ChipIcon, CodeIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";

/*
 * The board's other states: building for the first time, a build error (what, where, and a way
 * to the line in Code) and a circuit with no parts yet.
 */

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full min-h-0 w-full items-center justify-center bg-muted p-6 dark:bg-sidebar">{children}</div>;
}

export function LoadingState() {
  return (
    <Center>
      <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner variant="current" className="size-4" aria-hidden />
        Building the board
      </div>
    </Center>
  );
}

const where = (error: BuildError) => `${error.file}${error.line ? `:${error.line}` : ""}${error.line && error.column ? `:${error.column}` : ""}`;

export function ErrorState({ error, onOpenCode }: { error: BuildError; onOpenCode(): void }) {
  return (
    <Center>
      <div role="alert" className="flex w-full max-w-[440px] flex-col gap-3 rounded-xl border border-border bg-background p-5 shadow-floating">
        <div className="flex items-center gap-2">
          <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={1.75} aria-hidden className="size-4.5 shrink-0 text-destructive" />
          <h2 className="text-sm font-semibold">The board didn't build</h2>
        </div>
        <p className="text-sm break-words">{error.message}</p>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground tabular-nums">{where(error)}</span>
          <Button variant="secondary" onClick={onOpenCode}>
            <HugeiconsIcon icon={CodeIcon} strokeWidth={1.5} data-icon="inline-start" aria-hidden />
            Open Code
          </Button>
        </div>
      </div>
    </Center>
  );
}

export function EmptyState({ onOpenCode }: { onOpenCode(): void }) {
  return (
    <Center>
      <div className="flex max-w-[360px] flex-col items-center gap-2 text-center">
        <HugeiconsIcon icon={ChipIcon} strokeWidth={1.5} aria-hidden className="size-6 text-muted-foreground" />
        <h2 className="text-sm font-semibold">No parts yet</h2>
        <p className="text-sm text-muted-foreground">Parts and nets live in circuit.js. Ask an agent to add them, or write them in Code.</p>
        <Button variant="secondary" className="mt-1" onClick={onOpenCode}>
          <HugeiconsIcon icon={CodeIcon} strokeWidth={1.5} data-icon="inline-start" aria-hidden />
          Open Code
        </Button>
      </div>
    </Center>
  );
}
