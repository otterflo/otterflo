"use client"

import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { cn } from "cn"
import { Download01Icon } from "@hugeicons/core-free-icons"

import { IconSlot } from "@otterflo/ui/components/icon-slot"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"

/** Files from the computer, and not a row of the app that is being moved. */
const hasFiles = (event: React.DragEvent) => event.dataTransfer.types.includes("Files")

/**
 * The place for the first files in an empty team folder: drop them on it, or click it to choose them.
 * It stands under the folder's head in a `TeamBox`, whose colors it takes, with its edge under the icons
 * of the rows there.
 *
 * A drop on it is its own and doesn't reach the list around it. A list that marks where a drop would
 * land takes that mark away in `onDragEnter`.
 */
function DropRow({
  label,
  onFiles,
  level = 1,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children" | "onClick"> & {
  /** "Drop files here". */
  label: string
  onFiles: (files: File[]) => void
  /** As a `TeamBoxRow`'s: 1 for what is right in the team folder. */
  level?: number
}) {
  const [over, setOver] = React.useState(false)
  const input = React.useRef<HTMLInputElement>(null)

  const give = (files: FileList | null) => {
    if (files && files.length > 0) onFiles(Array.from(files))
  }

  const own: React.ComponentProps<"button"> = {
    type: "button",
    className: cn(
      "flex min-h-[34px] min-w-0 flex-1 items-center justify-center gap-[7px] rounded-md border border-dashed border-[color-mix(in_oklab,var(--team-selected,var(--border)),var(--foreground)_22%)] px-2 text-xs text-muted-foreground outline-none hover:bg-(--row-hover,var(--sidebar-accent)) focus-visible:bg-(--row-hover,var(--sidebar-accent)) active:bg-(--row-selected,var(--selected-row)) disabled:pointer-events-none disabled:opacity-50 data-over:border-link data-over:bg-tint data-over:text-tint-foreground forced-colors:data-over:border-solid pointer-coarse:min-h-11",
      className
    ),
    onPointerEnter: showCutText,
    onClick: () => input.current?.click(),
    onDragEnter: (event) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setOver(true)
    },
    onDragOver: (event) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = "copy"
    },
    onDragLeave: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (event) => {
      setOver(false)
      if (!hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      give(event.dataTransfer.files)
    },
  }

  return (
    <div data-slot="drop-row" className="flex min-w-0 pt-[3px] pr-[5px] pb-[5px]" style={{ paddingLeft: 25 + 16 * level }}>
      <button data-over={over ? "" : undefined} {...mergeProps<"button">(own, props)}>
        <IconSlot icon={Download01Icon} size={14} />
        <span {...CUT} className="min-w-0 truncate">
          {label}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          give(event.target.files)
          // The same file can be chosen again.
          event.target.value = ""
        }}
      />
    </div>
  )
}

export { DropRow }
