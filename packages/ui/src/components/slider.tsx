"use client"

import { Slider as SliderPrimitive } from "@base-ui/react/slider"
import { cn } from "cn"

/*
 * Slider (shadcn's, on Base UI): a 6px track, the filled part in the primary color, and a 16px
 * round thumb. ← → (and ↑ ↓) move one step, Page Up and Page Down a larger one, Home and End to
 * the ends. Keyboard focus rings the thumb. `ticks` marks each step on the track, for a slider of
 * a few named steps (Effort's six).
 */
function Slider({
  className,
  ticks,
  min = 0,
  max = 100,
  step = 1,
  getAriaLabel,
  getAriaValueText,
  ...props
}: SliderPrimitive.Root.Props<number> & {
  /** Marks every step on the track. */
  ticks?: boolean
  getAriaLabel?: SliderPrimitive.Thumb.Props["getAriaLabel"]
  getAriaValueText?: SliderPrimitive.Thumb.Props["getAriaValueText"]
}) {
  const steps = ticks && step > 0 ? Math.floor((max - min) / step) : 0
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      min={min}
      max={max}
      step={step}
      thumbAlignment="edge"
      className={cn("relative flex w-full touch-none items-center select-none data-disabled:opacity-50", className)}
      {...props}
    >
      <SliderPrimitive.Control data-slot="slider-control" className="relative flex h-5 w-full grow items-center">
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted"
        >
          <SliderPrimitive.Indicator data-slot="slider-indicator" className="rounded-full bg-primary" />
          {steps > 0
            ? Array.from({ length: steps - 1 }, (_, index) => (
                <span
                  key={index}
                  aria-hidden
                  data-slot="slider-tick"
                  className="absolute top-1/2 size-0.5 -translate-1/2 rounded-full bg-foreground/30"
                  style={{ left: `${((index + 1) / steps) * 100}%` }}
                />
              ))
            : null}
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          getAriaLabel={getAriaLabel}
          getAriaValueText={getAriaValueText}
          className="block size-4 shrink-0 rounded-full border border-foreground/15 bg-white shadow-[0_1px_2px_#0e0f1233] transition-[box-shadow] outline-none has-focus-visible:ring-3 has-focus-visible:ring-ring/50 data-dragging:ring-3 data-dragging:ring-ring/30 dark:shadow-none"
        />
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
