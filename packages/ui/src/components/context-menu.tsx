"use client"

import * as React from "react"
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu"
import { cn } from "cn"

import { menuPopupClassName } from "@otterflo/ui/components/dropdown-menu"
import { afterMenu } from "@otterflo/ui/lib/focus-back"
import { usePortalContainer } from "@otterflo/ui/lib/portal-container"

/*
 * Context menu (Paper board 03, context menu): the dropdown menu, opened with a right click or a
 * long press where the pointer is. Items, labels, groups, separators and shortcuts are the
 * dropdown menu's parts: `DropdownMenuItem` and friends work inside it.
 */

function ContextMenu({ ...props }: ContextMenuPrimitive.Root.Props) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
}

function ContextMenuTrigger({ className, ...props }: ContextMenuPrimitive.Trigger.Props) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" className={cn(className)} {...props} />
}

function ContextMenuContent({
  className,
  align = "start",
  alignOffset = 2,
  side = "right",
  sideOffset = 0,
  finalFocus,
  ...props
}: ContextMenuPrimitive.Popup.Props &
  Pick<ContextMenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) {
  const container = usePortalContainer()
  return (
    <ContextMenuPrimitive.Portal container={container}>
      <ContextMenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <ContextMenuPrimitive.Popup data-slot="context-menu-content" className={cn(menuPopupClassName, className)} finalFocus={afterMenu(finalFocus)} {...props} />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  )
}

export { ContextMenu, ContextMenuContent, ContextMenuTrigger }
