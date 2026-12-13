import * as React from "react"
import { cn } from "cn"

// The face runs from x=1.73 to x=27.73, centered on (14.73, 8.1).
const MARK = { left: 1.73, width: 26, height: 16.2 } as const

// The eyes, nose and mouth wind the opposite way so the background shows through.
const EARS_AND_HEAD =
  "M3.53 1.6L3.53 1.6A1.8 1.8 0 0 1 5.33 3.4L5.33 3.4A1.8 1.8 0 0 1 3.53 5.2L3.53 5.2A1.8 1.8 0 0 1 1.73 3.4L1.73 3.4A1.8 1.8 0 0 1 3.53 1.6ZM25.93 1.6L25.93 1.6A1.8 1.8 0 0 1 27.73 3.4L27.73 3.4A1.8 1.8 0 0 1 25.93 5.2L25.93 5.2A1.8 1.8 0 0 1 24.13 3.4L24.13 3.4A1.8 1.8 0 0 1 25.93 1.6ZM9.53 0L19.93 0A6.4 6.4 0 0 1 26.33 6.4L26.33 9.8A6.4 6.4 0 0 1 19.93 16.2L9.53 16.2A6.4 6.4 0 0 1 3.13 9.8L3.13 6.4A6.4 6.4 0 0 1 9.53 0Z"
const EYES_AND_NOSE =
  "M8.93 4.4A0.6 0.6 0 0 0 8.33 5L8.33 6.2A0.6 0.6 0 0 0 8.93 6.8L10.13 6.8A0.6 0.6 0 0 0 10.73 6.2L10.73 5A0.6 0.6 0 0 0 10.13 4.4ZM19.33 4.4A0.6 0.6 0 0 0 18.73 5L18.73 6.2A0.6 0.6 0 0 0 19.33 6.8L20.53 6.8A0.6 0.6 0 0 0 21.13 6.2L21.13 5A0.6 0.6 0 0 0 20.53 4.4ZM12.63 8.6A1.3 1.3 0 0 0 11.33 9.9A1.3 1.3 0 0 0 12.53 11.196L12.53 11.2A1 1 0 0 0 13.53 12.2L15.93 12.2A1 1 0 0 0 16.93 11.2L16.93 11.196A1.3 1.3 0 0 0 18.13 9.9A1.3 1.3 0 0 0 16.83 8.6Z"
const MOUTH =
  "M13.43 13.4A0.5 0.5 0 0 0 12.93 13.9L12.93 13.9A0.5 0.5 0 0 0 13.43 14.4L16.03 14.4A0.5 0.5 0 0 0 16.53 13.9L16.53 13.9A0.5 0.5 0 0 0 16.03 13.4Z"

const FACE = EARS_AND_HEAD + EYES_AND_NOSE
export const OTTER_MARK_PATH = FACE + MOUTH

/** Compact glyphs share the same simplified face. Tiles keep their size-specific padding. */
export type OtterCut = "full" | "title-bar" | "small" | "tile-60" | "tile-65" | "tile-favicon"

export function otterCut(variant: "glyph" | "tile", size: number): OtterCut {
  if (variant === "tile") return size < 24 ? "tile-favicon" : size < 48 ? "tile-65" : "tile-60"
  return size <= 16 ? "small" : size < 24 ? "title-bar" : "full"
}

// Fraction of a 32-unit tile covered by the face, measured from ear to ear.
const TILE_FILL = {
  "tile-60": 0.6,
  "tile-65": 0.65,
  "tile-favicon": 0.7,
} as const

/** Tiles at this size and below get no grain. */
const GRAIN_ABOVE = 32

/** Below 24 px, keep the eyes and nose on a simple grid and omit the mouth. */
function CompactFace({ maskId }: { maskId: string }) {
  return (
    <>
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="20" height="11">
          <rect x="1.2" y="1.1" width="2.4" height="2.4" rx="1.2" fill="#FFFFFF" />
          <rect x="16.4" y="1.1" width="2.4" height="2.4" rx="1.2" fill="#FFFFFF" />
          <rect x="2" y="0" width="16" height="11" rx="4" fill="#FFFFFF" />
          <rect x="6" y="3" width="2" height="2" rx="0.5" fill="#000000" />
          <rect x="12" y="3" width="2" height="2" rx="0.5" fill="#000000" />
          <rect x="8" y="6" width="4" height="2" rx="1" fill="#000000" />
          <rect x="9" y="7" width="2" height="2" rx="1" fill="#000000" />
        </mask>
      </defs>
      <rect width="20" height="11" fill="currentColor" mask={`url(#${maskId})`} />
    </>
  )
}

function OtterMark({
  size = 20,
  variant = "glyph",
  className,
  style,
  title,
  ...props
}: Omit<React.ComponentProps<"svg">, "children"> & {
  /** The glyph's width, or the tile's side. */
  size?: number
  variant?: "glyph" | "tile"
  /** For screen readers; decorative when left out. */
  title?: string
}) {
  // React ids contain characters that url(#…) would need escaped.
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const cut = otterCut(variant, size)
  const a11y = {
    role: title ? "img" : undefined,
    "aria-label": title,
    "aria-hidden": title ? undefined : true,
  } as const

  if (variant === "glyph") {
    const box =
      cut === "full"
        ? { viewBox: `${MARK.left} 0 ${MARK.width} ${MARK.height}`, ratio: MARK.height / MARK.width }
        : { viewBox: "1.2 0 17.6 11", ratio: 11 / 17.6 }
    return (
      <svg
        viewBox={box.viewBox}
        width={size}
        height={Math.round(size * box.ratio * 100) / 100}
        {...a11y}
        data-slot="otter-mark"
        data-variant="glyph"
        data-cut={cut}
        className={cn("shrink-0 text-foreground", className)}
        style={style}
        {...props}
      >
        {cut === "full" ? (
          <path d={OTTER_MARK_PATH} fill="currentColor" fillRule="nonzero" />
        ) : (
          <CompactFace maskId={`otter-cut-${id}`} />
        )}
      </svg>
    )
  }

  const scale = (32 * TILE_FILL[cut as keyof typeof TILE_FILL]) / MARK.width
  const grain = size > GRAIN_ABOVE
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      {...a11y}
      data-slot="otter-mark"
      data-variant="tile"
      data-cut={cut}
      data-grain={grain ? "" : undefined}
      // The blend is the CSS token, drawn as the tile's background; the corner is 7.36 of 32.
      className={cn("shrink-0", grain ? "otterflo-blend-grain" : "otterflo-blend", className)}
      style={{ borderRadius: "23%", ...style }}
      {...props}
    >
      {/* The mark's center (14.73, 8.1) on the tile's (16, 15.8); the cut-outs show the blend. */}
      <path
        d={cut === "tile-favicon" ? FACE : OTTER_MARK_PATH}
        fill="#FFFFFF"
        fillRule="nonzero"
        transform={`translate(16 15.8) scale(${scale}) translate(-14.73 -8.1)`}
      />
    </svg>
  )
}

export { OtterMark }
