/**
 * A color made for white (a person's, a category's), for a line, an icon or a word on the app's own
 * surfaces: the color itself in light, and a lighter mix of it in dark, where it would be lost. It
 * follows `color-scheme`, which the theme sets on `.light` and `.dark`.
 */
export function pageInk(color: string): string {
  return `light-dark(${color}, color-mix(in srgb, ${color} 40%, white))`;
}
