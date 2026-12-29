/** What a caller passes to a row, in two: `render` and `aria-*` are for the link or button in it, everything else for the row's box. */
export function splitAria(props: object): { box: Record<string, unknown>; control: Record<string, unknown> } {
  const box: Record<string, unknown> = {}
  const control: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(props)) (key === "render" || key.startsWith("aria-") ? control : box)[key] = value
  return { box, control }
}
