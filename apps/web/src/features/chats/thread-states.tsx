import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { AlertCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { TroubleLine } from "./run-end";

/*
 * What a chat shows in place of its messages: while the first of them load, and when they can't be read.
 */

/**
 * Quiet lines where the last messages will be, over the end of the empty history: what comes takes
 * their place and nothing moves. A chat that loads at once never shows them.
 */
export function MessagesLoading({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading the chat" className={cn("pointer-events-none absolute inset-x-0 bottom-0", className)}>
      <div aria-hidden className="mx-auto flex w-full max-w-[720px] flex-col gap-3 pb-7 opacity-100 transition-opacity delay-300 duration-200 motion-reduce:duration-0 starting:opacity-0">
        <Skeleton className="mb-3 h-10 w-[46%] self-end rounded-[14px]" />
        <Skeleton className="h-2.5 w-[88%]" />
        <Skeleton className="h-2.5 w-[94%]" />
        <Skeleton className="h-2.5 w-[61%]" />
      </div>
    </div>
  );
}

/** What couldn't be read, why, and another try. */
export function CouldNotRead({ what, reason, onRetry }: { what: string; reason: string; onRetry: () => void }) {
  return (
    <TroubleLine icon={AlertCircleIcon} failed>
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 wrap-anywhere">
          Couldn't {what}. {reason}
        </span>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </span>
    </TroubleLine>
  );
}
