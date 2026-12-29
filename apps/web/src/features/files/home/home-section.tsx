import type { MouseEventHandler } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";

/** What a section says when it couldn't be read. The rest of the page goes on without it. */
export function TryAgain({ children, onRetry }: { children: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex min-h-[54px] items-center gap-3 px-1 text-sm text-muted-foreground">
      {children}
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Rows on their way, as high as they will be. */
export function RowSkeletons({ count }: { count: number }) {
  return (
    <div aria-hidden className="flex flex-col">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex h-[54px] items-center gap-3 border-b border-line-subtle px-1">
          <Skeleton className="size-7 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={cn("h-2.5 max-w-full", index % 2 ? "w-52" : "w-72")} />
            <Skeleton className="h-2 w-36 max-w-full" />
          </div>
          <Skeleton className="h-2.5 w-24 shrink-0 @max-[700px]/page:hidden" />
          <Skeleton className="h-2.5 w-14 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** Adds rows to a long list. Under the rows' own words, not under their pictures. */
export function MoreRows({ onClick }: { onClick: MouseEventHandler<HTMLButtonElement> }) {
  return (
    <Button variant="ghost" size="sm" className="mt-2 ml-9 self-start text-muted-foreground hover:text-foreground focus-visible:text-foreground" onClick={onClick}>
      Show more
    </Button>
  );
}
