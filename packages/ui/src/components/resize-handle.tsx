"use client"

import * as React from "react"
import { cn } from "cn"

/*
 * Resize handle (W04, between the chat and the file, and at the side panel's edge): a 1px
 * hairline between two panels, grabbed anywhere in the 13px around it. On hover, keyboard focus
 * or while dragging, the line turns one shade darker and a 7×32 grip shows in the middle. Drag
 * it, or focus it and use the arrow keys (16px a step, Shift for 64px). A double-click calls
 * `onReset`, which puts the panel back to its default width.
 */
function ResizeHandle({
  className,
  onResize,
  onResizeStart,
  onResizeEnd,
  onReset,
  value,
  min,
  max,
  label = "Resize",
  ...props
}: Omit<React.ComponentProps<"div">, "onResize"> & {
  /** Called with the pointer's horizontal movement in px since the last call. */
  onResize: (deltaX: number) => void
  onResizeStart?: () => void
  onResizeEnd?: () => void
  /** Double-click: back to the default size. */
  onReset?: () => void
  /** The current size of the panel it resizes, for assistive technology. */
  value?: number
  min?: number
  max?: number
  label?: string
}) {
  const [dragging, setDragging] = React.useState(false)
  const lastX = React.useRef(0)

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-slot="resize-handle"
      data-dragging={dragging ? "" : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        lastX.current = event.clientX
        setDragging(true)
        onResizeStart?.()
      }}
      onPointerMove={(event) => {
        if (!dragging) return
        const delta = event.clientX - lastX.current
        if (delta !== 0) {
          lastX.current = event.clientX
          onResize(delta)
        }
      }}
      onPointerUp={(event) => {
        if (!dragging) return
        event.currentTarget.releasePointerCapture(event.pointerId)
        setDragging(false)
        onResizeEnd?.()
      }}
      onPointerCancel={() => {
        if (!dragging) return
        setDragging(false)
        onResizeEnd?.()
      }}
      onDoubleClick={
        onReset
          ? (event) => {
              event.preventDefault()
              onReset()
            }
          : undefined
      }
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16
        if (event.key === "ArrowLeft") onResize(-step)
        else if (event.key === "ArrowRight") onResize(step)
        else return
        event.preventDefault()
        onResizeEnd?.()
      }}
      className={cn(
        "group/resize-handle relative z-10 w-px shrink-0 cursor-col-resize bg-border outline-none transition-colors select-none hover:bg-border-focus focus-visible:bg-border-focus data-dragging:bg-border-focus",
        // A wider, invisible hit area: 6px on each side of the line.
        "before:absolute before:inset-y-0 before:-right-1.5 before:-left-1.5 before:content-['']",
        className
      )}
      {...props}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-[-3px] h-8 w-[7px] -translate-y-1/2 rounded-[4px] border border-border-focus bg-background opacity-0 transition-opacity group-hover/resize-handle:opacity-100 group-focus-visible/resize-handle:opacity-100 group-data-dragging/resize-handle:opacity-100"
      />
    </div>
  )
}

export { ResizeHandle }
