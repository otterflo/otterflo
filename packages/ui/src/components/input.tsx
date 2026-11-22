import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

import { useControlSize, type ControlSize } from "@otterflo/ui/lib/control-size"

/*
 * Text fields (Paper board 01, Inputs). 28 in the app, 32 in forms. Focus darkens the
 * border; no glow, no ring. Errors turn the border red.
 */
const inputClassName =
  "w-full min-w-0 border border-input bg-field px-2.5 text-sm text-foreground transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-border-focus disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-border/50 disabled:opacity-50 aria-invalid:border-destructive"

function Input({
  className,
  type,
  size,
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & {
  /** `default` is 28px; `lg` is 32px, the form size. Inside a `Field` it defaults to `lg`. */
  size?: ControlSize
}) {
  const controlSize = useControlSize(size)
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      data-size={controlSize}
      className={cn(
        inputClassName,
        controlSize === "lg" ? "h-8 rounded-lg" : "h-7 rounded-md",
        className
      )}
      {...props}
    />
  )
}

export { Input }
