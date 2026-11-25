import * as React from "react"
import { cn } from "cn"

/*
 * The otter (Paper "Otterflo — Design", "Logo · icon only", L-IO-10, chosen 2026-11-25): the
 * reference-face head, wide and flat, ears at the top corners, and floating double whiskers tilted
 * +10° and −5°. One solid shape with the eyes, nose and mouth cut out, so it reads on any
 * background in either theme. The approved files are in brands/otterflo/mark-v2.
 *
 * - "glyph", the default: the mark in the UI's foreground color. `size` is its width; it is a
 *   little over half as tall. Small sizes use the board's cuts:
 *   - below 24 px (the title bar, 20): the whole-pixel cut, without the mouth;
 *   - 16 px and below: that cut without the whiskers too.
 * - "tile": the app icon, the mark in white on the brand blend, for where an icon needs its own
 *   background (the first run, the built-in agent beside other agents' tiles). The mark fills 70%
 *   of the tile, 80% below 48 px, and 86% without whiskers below 24 px (the favicon cut).
 */

/** The mark's own box: 29.46 × 16.2 units. */
const MARK = { width: 29.46, height: 16.2 } as const

// The mark (otterflo-mark-black.svg), filled nonzero: the cut-outs wind the other way.
const EARS_AND_HEAD =
  "M3.53 1.6L3.53 1.6A1.8 1.8 0 0 1 5.33 3.4L5.33 3.4A1.8 1.8 0 0 1 3.53 5.2L3.53 5.2A1.8 1.8 0 0 1 1.73 3.4L1.73 3.4A1.8 1.8 0 0 1 3.53 1.6ZM25.93 1.6L25.93 1.6A1.8 1.8 0 0 1 27.73 3.4L27.73 3.4A1.8 1.8 0 0 1 25.93 5.2L25.93 5.2A1.8 1.8 0 0 1 24.13 3.4L24.13 3.4A1.8 1.8 0 0 1 25.93 1.6ZM9.53 0L19.93 0A6.4 6.4 0 0 1 26.33 6.4L26.33 9.8A6.4 6.4 0 0 1 19.93 16.2L9.53 16.2A6.4 6.4 0 0 1 3.13 9.8L3.13 6.4A6.4 6.4 0 0 1 9.53 0Z"
const WHISKERS =
  "M0.576 12.373L3.038 12.807A0.45 0.45 0 0 1 3.403 13.328L3.403 13.328A0.45 0.45 0 0 1 2.882 13.693L0.42 13.259A0.45 0.45 0 0 1 0.055 12.738L0.055 12.738A0.45 0.45 0 0 1 0.576 12.373ZM0.43 15.02L2.921 14.802A0.45 0.45 0 0 1 3.408 15.211L3.408 15.211A0.45 0.45 0 0 1 2.999 15.698L0.509 15.916A0.45 0.45 0 0 1 0.021 15.507L0.021 15.507A0.45 0.45 0 0 1 0.43 15.02ZM26.422 12.807L28.884 12.373A0.45 0.45 0 0 1 29.405 12.738L29.405 12.738A0.45 0.45 0 0 1 29.04 13.259L26.578 13.693A0.45 0.45 0 0 1 26.057 13.328L26.057 13.328A0.45 0.45 0 0 1 26.422 12.807ZM26.539 14.802L29.03 15.02A0.45 0.45 0 0 1 29.439 15.507L29.439 15.507A0.45 0.45 0 0 1 28.951 15.916L26.461 15.698A0.45 0.45 0 0 1 26.052 15.211L26.052 15.211A0.45 0.45 0 0 1 26.539 14.802Z"
const EYES_AND_NOSE =
  "M8.93 4.4A0.6 0.6 0 0 0 8.33 5L8.33 6.2A0.6 0.6 0 0 0 8.93 6.8L10.13 6.8A0.6 0.6 0 0 0 10.73 6.2L10.73 5A0.6 0.6 0 0 0 10.13 4.4ZM19.33 4.4A0.6 0.6 0 0 0 18.73 5L18.73 6.2A0.6 0.6 0 0 0 19.33 6.8L20.53 6.8A0.6 0.6 0 0 0 21.13 6.2L21.13 5A0.6 0.6 0 0 0 20.53 4.4ZM12.63 8.6A1.3 1.3 0 0 0 11.33 9.9A1.3 1.3 0 0 0 12.53 11.196L12.53 11.2A1 1 0 0 0 13.53 12.2L15.93 12.2A1 1 0 0 0 16.93 11.2L16.93 11.196A1.3 1.3 0 0 0 18.13 9.9A1.3 1.3 0 0 0 16.83 8.6Z"
const MOUTH =
  "M13.43 13.4A0.5 0.5 0 0 0 12.93 13.9L12.93 13.9A0.5 0.5 0 0 0 13.43 14.4L16.03 14.4A0.5 0.5 0 0 0 16.53 13.9L16.53 13.9A0.5 0.5 0 0 0 16.03 13.4Z"

/** The whole mark. */
export const OTTER_MARK_PATH = EARS_AND_HEAD + WHISKERS + EYES_AND_NOSE + MOUTH
/** The favicon cut: no whiskers, for tiles below 24 px. */
const NO_WHISKERS_PATH = EARS_AND_HEAD + EYES_AND_NOSE + MOUTH

/**
 * Which drawing a size uses (L-IO-10): the whole mark, the 20 px title-bar cut (no mouth), or
 * the 16 px cut (no mouth, no whiskers). Tiles: 70%, 80% below 48 px, the favicon cut below 24.
 */
export type OtterCut = "full" | "title-bar" | "small" | "tile-70" | "tile-80" | "tile-favicon"

export function otterCut(variant: "glyph" | "tile", size: number): OtterCut {
  if (variant === "tile") return size < 24 ? "tile-favicon" : size < 48 ? "tile-80" : "tile-70"
  return size <= 16 ? "small" : size < 24 ? "title-bar" : "full"
}

/** The mark's scale on a 32-unit tile, centered at (16, 15.8): 70%, 80% or 86% of the tile. */
const TILE_SCALE: Record<"tile-70" | "tile-80" | "tile-favicon", number> = {
  "tile-70": 0.76,
  "tile-80": 0.8686,
  // Ears to ears (26 units) at 86% of the tile.
  "tile-favicon": 1.0585,
}

/**
 * The title-bar cut on its own 20 × 11 grid (L-IO-10, "In the app"): eyes 2 px and the nose on
 * whole pixels, whiskers 1 px; the mouth left out. The 16 px cut leaves out the whiskers too.
 */
function TitleBarCut({ maskId, whiskers }: { maskId: string; whiskers: boolean }) {
  return (
    <>
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="20" height="11">
          <rect x="1.2" y="1.1" width="2.4" height="2.4" rx="1.2" fill="#FFFFFF" />
          <rect x="16.4" y="1.1" width="2.4" height="2.4" rx="1.2" fill="#FFFFFF" />
          <rect x="2" y="0" width="16" height="11" rx="4" fill="#FFFFFF" />
          {whiskers ? (
            <>
              <rect x="0" y="8.5" width="2" height="1" rx="0.5" transform="rotate(10 1.5 9)" fill="#FFFFFF" />
              <rect x="0" y="10" width="2" height="1" rx="0.5" transform="rotate(-5 1.5 10.5)" fill="#FFFFFF" />
              <rect x="18" y="8.5" width="2" height="1" rx="0.5" transform="rotate(-10 18.5 9)" fill="#FFFFFF" />
              <rect x="18" y="10" width="2" height="1" rx="0.5" transform="rotate(5 18.5 10.5)" fill="#FFFFFF" />
            </>
          ) : null}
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
    // The small cuts are drawn on the 20 × 11 grid; the 16 px one is cropped to the ears.
    const box =
      cut === "full"
        ? { viewBox: `0 0 ${MARK.width} ${MARK.height}`, ratio: MARK.height / MARK.width }
        : cut === "title-bar"
          ? { viewBox: "0 0 20 11", ratio: 11 / 20 }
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
        {...props}
      >
        {cut === "full" ? (
          <path d={OTTER_MARK_PATH} fill="currentColor" fillRule="nonzero" />
        ) : (
          <TitleBarCut maskId={`otter-cut-${id}`} whiskers={cut === "title-bar"} />
        )}
      </svg>
    )
  }

  const gradientId = `otter-blend-${id}`
  const scale = TILE_SCALE[cut as keyof typeof TILE_SCALE]
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      {...a11y}
      data-slot="otter-mark"
      data-variant="tile"
      data-cut={cut}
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
      <rect width="32" height="32" rx="7.36" fill={`url(#${gradientId})`} />
      {/* The mark's center (14.73, 8.1) on the tile's (16, 15.8); the cut-outs show the blend. */}
      <path
        d={cut === "tile-favicon" ? NO_WHISKERS_PATH : OTTER_MARK_PATH}
        fill="#FFFFFF"
        fillRule="nonzero"
        transform={`translate(16 15.8) scale(${scale}) translate(-14.73 -8.1)`}
      />
    </svg>
  )
}

export { OtterMark }
