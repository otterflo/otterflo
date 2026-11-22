import * as React from "react"
import { cn } from "cn"

/*
 * The app icon (Paper Brand kit): the otter on the brand blend. A brand moment, so it is the only
 * place the four Spectrum colours meet in the product UI: the title bar (20), sign-in (40) and
 * onboarding (36).
 */
function OtterMark({
  size = 20,
  className,
  title,
  ...props
}: Omit<React.ComponentProps<"svg">, "children"> & {
  size?: number
  /** For screen readers; decorative when left out. */
  title?: string
}) {
  // React ids contain characters that url(#…) would need escaped.
  const gradientId = `otter-blend-${React.useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  const fill = `url(#${gradientId})`
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-slot="otter-mark"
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
