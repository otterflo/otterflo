import * as React from "react"
import { cn } from "cn"

/*
 * The otter (Paper "Otterflo — Design", Brand kit; options on "Logo · icon only", 2026-11-24).
 *
 * - "glyph", the default: the logo's icon. The otter alone in the UI's foreground colour, with its
 *   eyes, nose and mouth cut out, so it reads on any background in either theme. The title bar
 *   (20), sign-in and invites (40), sign-up (36) and onboarding (20). The geometry puts the eyes
 *   (2 px) and whiskers (1 px) on whole pixels at 20 px.
 * - "tile": the app icon, the otter on the brand blend. Only where an icon needs its own
 *   background: the favicon (public/favicon.svg) and the built-in agent beside other agents' tiles.
 */
function OtterMark({
  size = 20,
  variant = "glyph",
  className,
  title,
  ...props
}: Omit<React.ComponentProps<"svg">, "children"> & {
  size?: number
  variant?: "glyph" | "tile"
  /** For screen readers; decorative when left out. */
  title?: string
}) {
  // React ids contain characters that url(#…) would need escaped.
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const a11y = {
    role: title ? "img" : undefined,
    "aria-label": title,
    "aria-hidden": title ? undefined : true,
  } as const

  if (variant === "glyph") {
    const maskId = `otter-glyph-${id}`
    return (
      <svg
        viewBox="3.2 3.18 25.6 25.6"
        width={size}
        height={size}
        {...a11y}
        data-slot="otter-mark"
        data-variant="glyph"
        className={cn("shrink-0 text-foreground", className)}
        {...props}
      >
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
            <rect x="6.2" y="8.3" width="2.6" height="2.6" rx="0.8" fill="#FFFFFF" />
            <rect x="23.2" y="8.3" width="2.6" height="2.6" rx="0.8" fill="#FFFFFF" />
            <rect x="6.5" y="8.7" width="19" height="12.6" rx="6" fill="#FFFFFF" />
            <rect x="9.2" y="15.9" width="6.8" height="7.8" rx="3" fill="#FFFFFF" />
            <rect x="16" y="15.9" width="6.8" height="7.8" rx="3" fill="#FFFFFF" />
            <rect x="3.2" y="17.26" width="3.4" height="1.28" rx="0.64" fill="#FFFFFF" />
            <rect x="3.2" y="19.82" width="3.4" height="1.28" rx="0.64" fill="#FFFFFF" />
            <rect x="25.4" y="17.26" width="3.4" height="1.28" rx="0.64" fill="#FFFFFF" />
            <rect x="25.4" y="19.82" width="3.4" height="1.28" rx="0.64" fill="#FFFFFF" />
            <rect x="10.88" y="10.86" width="2.56" height="2.56" rx="0.64" fill="#000000" />
            <rect x="18.56" y="10.86" width="2.56" height="2.56" rx="0.64" fill="#000000" />
            <rect x="13.6" y="14.9" width="4.8" height="2.8" rx="1.3" fill="#000000" />
            <rect x="15.4" y="17.1" width="1.2" height="6.6" fill="#000000" />
          </mask>
        </defs>
        <rect width="32" height="32" fill="currentColor" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  const gradientId = `otter-blend-${id}`
  const fill = `url(#${gradientId})`
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      {...a11y}
      data-slot="otter-mark"
      data-variant="tile"
      className={cn("shrink-0", className)}
      {...props}
    >
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="1.6" y1="30.4" x2="30.4" y2="1.6">
          <stop offset="0.05" stopColor="#4A12E0" />
          <stop offset="0.43" stopColor="#FF2E8A" />
          <stop offset="0.56" stopColor="#FF4A2A" />
          <stop offset="0.84" stopColor="#FFD24D" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="7.36" fill={fill} />
      <rect x="6.2" y="8.3" width="2.6" height="2.6" rx="0.8" fill="#FFFFFF" />
      <rect x="23.2" y="8.3" width="2.6" height="2.6" rx="0.8" fill="#FFFFFF" />
      <rect x="6.5" y="8.7" width="19" height="12.6" rx="6" fill="#FFFFFF" />
      <rect x="9.2" y="15.9" width="6.8" height="7.8" rx="3" fill="#FFFFFF" />
      <rect x="16" y="15.9" width="6.8" height="7.8" rx="3" fill="#FFFFFF" />
      <rect x="10.6" y="11.7" width="2.2" height="2.2" rx="0.55" fill={fill} />
      <rect x="19.2" y="11.7" width="2.2" height="2.2" rx="0.55" fill={fill} />
      <rect x="15.4" y="17.1" width="1.2" height="7" fill={fill} />
      <rect x="13.6" y="14.9" width="4.8" height="2.8" rx="1.3" fill={fill} />
      <rect x="3.2" y="17.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
      <rect x="3.2" y="19.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
      <rect x="25.4" y="17.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
      <rect x="25.4" y="19.9" width="3.4" height="0.9" rx="0.45" fill="#FFFFFF" />
    </svg>
  )
}

export { OtterMark }
