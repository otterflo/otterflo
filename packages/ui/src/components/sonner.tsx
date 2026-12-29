"use client"

import * as React from "react"
import { useTheme } from "next-themes"
import { Toaster as Sonner, toast, type ToasterProps } from "sonner"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert02Icon,
  AlertCircleIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons"

import { buttonVariants } from "@otterflo/ui/components/button"
import { Spinner } from "@otterflo/ui/components/spinner"

/*
 * Toasts (Paper board 04): bottom right, 360 wide, radius 12. One line when it can be, one
 * action at most. Pass `icon: <AgentAvatar agent={{ id }} />` for agent news.
 */
const Toaster = ({ toastOptions, style, ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      position="bottom-right"
      gap={8}
      className="toaster group"
      icons={{
        success: (
          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.5} className="size-[18px] text-success" />
        ),
        info: (
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.5} className="size-[18px] text-muted-foreground" />
        ),
        warning: (
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.5} className="size-[18px] text-warning" />
        ),
        error: (
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.5} className="size-[18px] text-destructive" />
        ),
        loading: <Spinner variant="current" className="size-[18px] text-muted-foreground" />,
        close: <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} className="size-3.5" />,
      }}
      style={
        {
          "--width": "360px",
          ...style,
        } as React.CSSProperties
      }
      toastOptions={{
        unstyled: true,
        ...toastOptions,
        classNames: {
          // The library's own ring for the keyboard is black, also in dark, and takes the edge away: a stronger edge instead.
          toast:
            "flex w-(--width) items-center gap-2.5 rounded-xl bg-popover py-3 pr-2.5 pl-3 font-sans text-sm text-popover-foreground shadow-toast focus-visible:shadow-[0_0_0_1px_var(--border-focus),var(--toast-shadow)]!",
          content: "flex min-w-0 flex-1 flex-col",
          title: "text-sm font-medium text-foreground",
          description: "text-xs text-muted-foreground",
          icon: "flex shrink-0 items-center justify-center",
          actionButton: cn(buttonVariants({ variant: "outline", size: "default" }), "shrink-0"),
          cancelButton: cn(buttonVariants({ variant: "ghost", size: "default" }), "shrink-0"),
          closeButton: cn(
            buttonVariants({ variant: "outline", size: "icon-sm" }),
            "absolute -top-2 -left-2 size-5 rounded-full bg-popover"
          ),
          ...toastOptions?.classNames,
        },
      }}
      {...props}
    />
  )
}

export { Toaster, toast }
