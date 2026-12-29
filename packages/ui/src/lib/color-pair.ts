import type { CSSProperties } from "react"

/** A color in light and in dark. */
export type ColorPair = readonly [light: string, dark: string]

/** The pair as one CSS color. It follows `color-scheme`, which the theme sets on `.light` and `.dark`. */
export function lightDark([light, dark]: ColorPair): string {
  return light === dark ? light : `light-dark(${light}, ${dark})`
}

/**
 * A shape's fill and stroke in both modes, to spread on an SVG element. The light color is the
 * plain attribute and the pair is the style over it: a browser that doesn't know `light-dark()`
 * drops the style and draws the light icon.
 */
export function paint({ fill, stroke }: { fill?: ColorPair; stroke?: ColorPair }): { fill?: string; stroke?: string; style?: CSSProperties } {
  const style: CSSProperties = {}
  if (fill && fill[0] !== fill[1]) style.fill = lightDark(fill)
  if (stroke && stroke[0] !== stroke[1]) style.stroke = lightDark(stroke)
  return {
    ...(fill && { fill: fill[0] }),
    ...(stroke && { stroke: stroke[0] }),
    ...((style.fill || style.stroke) && { style }),
  }
}
