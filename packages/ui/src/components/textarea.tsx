import * as React from "react"
import { cn } from "cn"

import { growWithWords } from "@otterflo/ui/lib/grow-field"

/**
 * A multi-line field (Paper board 01, Inputs): radius 12, and as high as its words, between the `min-h-…`
 * and `max-h-…` it is given. Without a `value` its words are its own, and it grows as they are typed.
 */
function Textarea({ className, ref, onInput, ...props }: React.ComponentProps<"textarea">) {
  const { value, placeholder } = props
  const field = React.useRef<HTMLTextAreaElement>(null)
  React.useImperativeHandle(ref, () => field.current!, [])
  const [typed, type] = React.useReducer((times: number) => times + 1, 0)
  React.useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [value, placeholder, typed])

  return (
    <textarea
      ref={field}
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-[88px] w-full resize-none min-w-0 rounded-xl border border-input bg-field px-2.5 py-1.5 text-sm text-foreground transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-border-focus disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-border/50 disabled:opacity-50 aria-invalid:border-destructive",
        className
      )}
      onInput={(event) => {
        onInput?.(event)
        if (value === undefined) type()
      }}
      {...props}
    />
  )
}

export { Textarea }
