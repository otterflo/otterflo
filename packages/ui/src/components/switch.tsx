"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/*
 * Switch (Paper board 01): 32 × 18 with a 14px thumb. On is indigo; off is a grey track.
 * Keyboard focus makes the track one shade darker.
 */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer group/switch relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full bg-border-focus/40 p-0.5 transition-colors outline-none after:absolute after:-inset-x-2 after:-inset-y-2 focus-visible:bg-border-focus/60 disabled:cursor-not-allowed disabled:opacity-50 data-checked:bg-primary focus-visible:data-checked:bg-primary-hover",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-3.5 rounded-full bg-white shadow-[0_1px_2px_#0e0f1233] transition-transform data-checked:translate-x-3.5 data-checked:shadow-none dark:shadow-none"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
