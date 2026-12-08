import * as React from "react"
import { cn } from "cn"

/*
 * An icon with a small badge on its bottom-right corner (2026-12-08: a pinned chat's pin): the
 * badge overlaps the icon a little and sits in a 1.5px ring of the row's own background, so it
 * reads cleanly over the icon. The ring's color is `--icon-badge-ring` (the sidebar's color by
 * default); a row sets it for its hover and selected states. Purely visual: `label` names it.
 */

function IconBadge({
  children,
  badge,
  label,
  className,
}: {
  /** The icon, 16px. */
  children: React.ReactNode
  /** The badge's glyph, 8px (`PinBadgeGlyph`), in an 11px circle: a 1.5px ring around it. */
  badge: React.ReactNode
  /** What the badge says, for screen readers: "Pinned". */
  label: string
  className?: string
}) {
  return (
    <span data-slot="icon-badge" className={cn("relative inline-flex shrink-0", className)}>
      {children}
      <span
        role="img"
        aria-label={label}
        data-slot="icon-badge-mark"
        className="absolute -right-[3px] -bottom-[3px] flex size-[11px] items-center justify-center rounded-full bg-(--icon-badge-ring,var(--sidebar))"
      >
        {badge}
      </span>
    </span>
  )
}

/**
 * A pushpin stuck in at 45°, filled, in the current color: the badge of a pinned chat. Drawn at
 * the angle (not rotated in CSS), so it stays crisp at 8px on 1x and 2x screens.
 */
function PinBadgeGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 10 10" aria-hidden className={cn("size-2", className)} fill="currentColor">
      <path d="M5.6 0.6 9.4 4.4 8.3 5.5 7.3 5 5.6 6.7 5.7 8 4.9 8.8 1.2 5.1 2 4.3 3.3 4.4 5 2.7 4.5 1.7Z" />
      <path d="M3 7 0.6 9.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" fill="none" />
    </svg>
  )
}

export { IconBadge, PinBadgeGlyph }
