import * as React from "react"
import { cn } from "cn"

type SpinnerProps = Omit<React.ComponentProps<"svg">, "children"> & {
  /**
   * `agent` (the default) is the blue arc that marks agent activity (the primary), in both themes.
   * `current` is the busy spinner inside buttons, in the text color.
   */
  variant?: "agent" | "current"
}

/**
 * A spinner. An agent working now is the halftone sea (`HalftoneSea`), not a spinner; loading,
 * saving and uploads take `variant="current"` (docs/design.md, "The halftone sea").
 */
function Spinner({ className, variant = "agent", strokeWidth, ...props }: SpinnerProps) {
  if (variant === "current") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth ?? 1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        role="status"
        aria-label="Loading"
        data-slot="spinner"
        className={cn("size-4 shrink-0 animate-spin motion-reduce:animate-none", className)}
        {...props}
      >
        <path d="M12 3V6" />
        <path d="M12 18V21" opacity={0.5} />
        <path d="M21 12L18 12" opacity={0.75} />
        <path d="M6 12L3 12" opacity={0.35} />
        <path d="M18.36 5.64L16.24 7.76" opacity={0.9} />
        <path d="M7.76 16.24L5.64 18.36" opacity={0.4} />
        <path d="M18.36 18.36L16.24 16.24" opacity={0.6} />
        <path d="M7.76 7.76L5.64 5.64" opacity={0.3} />
      </svg>
    )
  }
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? 2}
      role="status"
      aria-label="Working"
      data-slot="spinner"
      data-variant="agent"
      className={cn("size-3.5 shrink-0 animate-spin text-agent motion-reduce:animate-none", className)}
      {...props}
    >
      <circle cx="8" cy="8" r="6" strokeOpacity={0.25} />
      <path d="M8 2A6 6 0 0 1 14 8" strokeLinecap="round" />
    </svg>
  )
}

export { Spinner }
