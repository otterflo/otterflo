import type * as React from "react"

import { HalftoneSea } from "@otterflo/ui/components/halftone-sea"

/**
 * An agent is working on this, here, now: the halftone sea, as small as a row's icon. It means
 * nothing else, so loading, saving and uploads have `Spinner variant="current"`. Still under
 * reduced motion. Pass `label=""` where the words beside it already say it.
 */
function WorkingDots({
  size = 14,
  label = "An agent is working",
  ...props
}: Omit<React.ComponentProps<typeof HalftoneSea>, "state" | "size" | "progress" | "label"> & {
  /** The width: 14 at the end of a row, 20 beside a title. */
  size?: 14 | 20
  label?: string
}) {
  return <HalftoneSea state="working" size={size === 20 ? "dots-lg" : "dots"} label={label || undefined} {...props} />
}

export { WorkingDots }
