import { cn } from "@otterflo/ui/lib/utils";

/** How much of a project is done, as a short bar. The words stand beside it. Nothing for one without tasks. */
export function ProjectBar({ done, total, inProgress = 0, className }: { done: number; total: number; inProgress?: number; className?: string }) {
  if (total <= 0) return null;
  const complete = Math.max(0, Math.min(done, total));
  const active = Math.max(0, Math.min(inProgress, total - complete));
  const said = `${complete} of ${total} done${active ? `, ${active} in progress` : ""}`;
  return (
    <span
      role="progressbar"
      aria-label="Tasks done"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={complete}
      aria-valuetext={said}
      title={said}
      className={cn("flex h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-meter-track", className)}
    >
      <span className="bg-primary" style={{ width: `${(complete / total) * 100}%` }} />
      <span className="bg-primary/35" style={{ width: `${(active / total) * 100}%` }} />
    </span>
  );
}
