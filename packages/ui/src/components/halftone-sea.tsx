"use client"

import * as React from "react"
import { cn } from "cn"

import {
  attachSea,
  prefersReducedMotion,
  SEA_SIZES,
  seaDots,
  seaPixelRatio,
  wakeSeaLoop,
  type SeaSize,
} from "@otterflo/ui/lib/halftone-sea"

/*
 * The halftone sea: the mark that an agent is working, here, now. Dots under a moving surface,
 * in the main color while the agent works; flat, still and gray when it is done. Small and contained (an
 * icon, a row, a header, a canvas frame), never a texture or a background. `progress` raises the
 * water with real progress only. Under reduced motion it is one still frame, and the words beside
 * it carry the state. Every sea on the page moves on one shared animation frame; seas off screen
 * or on a hidden page aren't drawn. The dots are drawn in the element's `currentColor`: `--sea`,
 * the main color, like every agent mark.
 */
function HalftoneSea({
  state,
  size = "row",
  progress,
  label,
  className,
  style,
  ...props
}: Omit<React.ComponentProps<"canvas">, "children"> & {
  /** `working`: the main color, moving. `done`: gray, flat, still. */
  state: "working" | "done"
  size?: SeaSize
  /** 0 to 1, when the steps are known: the water rises with it. */
  progress?: number | null
  /** The accessible name; without one the sea is decoration (`aria-hidden`). */
  label?: string
}) {
  const ref = React.useRef<HTMLCanvasElement | null>(null)
  const { width, height, pitch, air } = SEA_SIZES[size]

  React.useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext?.("2d")
    if (!canvas || !context) return
    const flat = state === "done"
    const still = flat || prefersReducedMotion()
    // Each sea starts at its own point in the wave, so a list of them doesn't move in step.
    const start = (typeof performance !== "undefined" ? performance.now() : Date.now()) - Math.random() * 4000
    let shown = start
    const instance = {
      visible: true,
      draw: (now: number) => {
        shown = now
        const box = canvas.getBoundingClientRect()
        const ratio = seaPixelRatio(typeof window !== "undefined" ? window.devicePixelRatio : 1)
        const w = Math.round(box.width * ratio)
        const h = Math.round(box.height * ratio)
        if (!w || !h) return
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w
          canvas.height = h
        }
        context.clearRect(0, 0, w, h)
        context.fillStyle = getComputedStyle(canvas).color
        for (const dot of seaDots(w, h, pitch * ratio, (now - start) / 1000, { progress, flat, air })) {
          context.beginPath()
          context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2)
          context.fill()
        }
      },
    }
    const detach = attachSea(instance, { animate: !still })
    const observer =
      !flat && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            instance.visible = entries.some((entry) => entry.isIntersecting)
            if (instance.visible) wakeSeaLoop()
          })
        : null
    observer?.observe(canvas)
    // A still sea has no next frame to take another theme's color with: the same moment is drawn again.
    const themes = still && typeof MutationObserver !== "undefined" ? new MutationObserver(() => instance.draw(shown)) : null
    themes?.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    return () => {
      themes?.disconnect()
      observer?.disconnect()
      detach()
    }
  }, [state, pitch, air, progress])

  return (
    <canvas
      ref={ref}
      data-slot="halftone-sea"
      data-state={state}
      data-size={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "block shrink-0",
        state === "done" ? "text-muted-foreground" : "text-sea",
        className
      )}
      style={{ width, height, ...style }}
      {...props}
    />
  )
}

export { HalftoneSea }
