import { cn } from "@otterflo/ui/lib/utils";

/*
 * Small drawings the workspace folder screens share (D18a–D28): a folder as Finder draws it, the
 * green "done" disc and the dashed ring of something git keeps.
 */

/** A folder as Finder draws it: the workspace folder itself. */
export function FinderFolder({ size, className }: { size: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", className)}>
      <path
        d="M3 7.5C3 6.12 4.12 5 5.5 5H9.17C9.7 5 10.21 5.21 10.59 5.59L11.91 6.91C12.29 7.29 12.8 7.5 13.33 7.5H18.5C19.88 7.5 21 8.62 21 10V16.5C21 17.88 19.88 19 18.5 19H5.5C4.12 19 3 17.88 3 16.5V7.5Z"
        fill="#7CB5F8"
        stroke="#3D8AE6"
        strokeWidth={size >= 40 ? 0.8 : size > 20 ? 1 : 1.2}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A green disc with a check: up to date, stays, nothing changes. */
export function Done({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0 text-success", className)}>
      <circle cx="12" cy="12" r="9" fill="currentColor" />
      <path d="M8 12.5L10.75 15L16 9.5" fill="none" stroke="var(--background)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A dashed ring: not synced, git keeps it (D24b). */
export function DashedRing({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)}>
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth={1.75} strokeDasharray="3 3" />
    </svg>
  );
}
