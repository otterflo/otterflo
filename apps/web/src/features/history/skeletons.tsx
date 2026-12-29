import { Skeleton } from "@otterflo/ui/components/skeleton";

const WIDTHS = [288, 208, 320, 240, 272, 192];

/** Changes on their way, each as high as its first two lines. */
export function LineSkeletons({ count }: { count: number }) {
  return (
    <div aria-hidden className="flex flex-col gap-5 px-1">
      {WIDTHS.slice(0, count).map((width) => (
        <div key={width} className="flex h-[38px] items-center gap-3">
          <Skeleton className="size-7 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-2.5 max-w-full" style={{ width }} />
            <Skeleton className="h-2 w-36 max-w-full" />
          </div>
          <Skeleton className="h-2.5 w-24 shrink-0 @max-[700px]/page:hidden" />
          <Skeleton className="h-2.5 w-14 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** A day and its changes on their way, where they will be. */
export function DaySkeleton() {
  return (
    <div aria-busy="true" role="status" aria-label="Loading" className="flex flex-col">
      <Skeleton className="mx-1 mt-1.5 mb-5 h-3 w-56 max-w-full" />
      <LineSkeletons count={6} />
    </div>
  );
}
