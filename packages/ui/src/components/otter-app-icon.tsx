import { cn } from "cn"
import { named, OtterShapes, SmallOtterShapes, type OtterProps } from "@otterflo/ui/components/otter-face"

/*
 * Otterflo as an app among other things: the logo on a light tile, as it stands in the Dock and in a
 * browser's tab. It is the same in light and in dark: a dark tile sinks into a dark Dock. For Otterflo beside another app, a computer or a
 * person; a page's own heading has the lockup, and the agent its face.
 */

/** From this size on, the otter's smile is large enough to see: the otter is three quarters of the tile. */
const SMILE_FROM = 48

function OtterAppIcon({ size = 44, label, className, style, ...props }: OtterProps) {
  const smiles = size >= SMILE_FROM
  const tile = smiles ? { start: -17.03, side: 134.06, round: 31.5 } : { start: -12, side: 124.01, round: 29.14 }
  return (
    <svg
      viewBox={`${tile.start} ${tile.start} ${tile.side} ${tile.side}`}
      fill="none"
      {...named(label)}
      data-slot="otter-app-icon"
      className={cn("shrink-0", className)}
      style={{ width: size, height: size, ...style }}
      {...props}
    >
      <rect fill="#FFEDE2" x={tile.start} y={tile.start} width={tile.side} height={tile.side} rx={tile.round} />
      {smiles ? <OtterShapes onTile /> : <SmallOtterShapes onTile />}
    </svg>
  )
}

export { OtterAppIcon }
