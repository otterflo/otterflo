"use client"

import type * as React from "react"
import { cn } from "cn"

import { hasCount, RowCount, RowFrame, type RowProps } from "@otterflo/ui/components/panel-row"

/**
 * One quiet line that opens what is out of the way: "Backlog 6", "Done 14", "Details", archived chats.
 * What it opens is the caller's to draw under it, only while `open`. For a side panel and for a page.
 * Everything else goes to the row itself, so it can also take a drop (`onDrop`, `dropTarget`).
 */
function FoldRow({
  label,
  count,
  open,
  onToggle,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children" | "onClick" | "onToggle"> &
  Pick<RowProps, "dropTarget" | "disabled"> & {
    label: string
    /** "6". Never cut. */
    count?: React.ReactNode
    open: boolean
    onToggle: () => void
  }) {
  return (
    <RowFrame
      data-slot="fold-row"
      name={label}
      labelClassName="flex-initial"
      chevron
      open={open}
      onToggle={onToggle}
      trailing={hasCount(count) ? <RowCount>{count}</RowCount> : null}
      className={cn("rounded-md pl-[7px] text-muted-foreground", className)}
      {...props}
    />
  )
}

export { FoldRow }
