"use client"

import { Switch as SwitchPrimitive } from "@base-ui/react/switch"
import { cn } from "cn"

/*
 * Switch: 38 × 22 with an 18px thumb, and `sm`, 32 × 18, in menus and in rows of 28 and less. On is
 * the main color with a mark that reads on it, white in light and navy in dark; off is a gray track.
 * Keyboard focus makes the track one shade darker.
 */
function Switch({ className, size = "default", ...props }: SwitchPrimitive.Root.Props & { size?: "default" | "sm" }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full bg-switch-off p-0.5 transition-colors outline-none after:absolute after:-inset-x-2 after:-inset-y-2 focus-visible:bg-[color-mix(in_oklab,var(--switch-off),var(--foreground)_15%)] aria-disabled:cursor-not-allowed aria-disabled:opacity-50 data-checked:bg-primary focus-visible:data-checked:bg-primary-hover data-[size=sm]:h-[18px] data-[size=sm]:w-8",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-[18px] rounded-full bg-switch-thumb transition-transform group-data-[size=sm]/switch:size-3.5 data-checked:translate-x-4 data-checked:bg-primary-foreground group-data-[size=sm]/switch:data-checked:translate-x-3.5"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
