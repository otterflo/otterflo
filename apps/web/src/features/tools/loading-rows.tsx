import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";

/** `ListRow`s that are still read: as high as the real ones, so nothing moves when they come. */
export function LoadingRows({ label, count = 4, className }: { label: string; count?: number; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("flex flex-col", className)}>
      {[52, 40, 60, 46].slice(0, count).map((width) => (
        <div key={width} className="flex h-[54px] items-center gap-3">
          <Skeleton className="size-7 rounded-[7px]" />
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-2.5" style={{ width: `${width}%` }} />
            <Skeleton className="h-2 w-1/4" />
          </span>
        </div>
      ))}
    </div>
  );
}
