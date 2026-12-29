"use client"

import * as React from "react"
import { Avatar as AvatarPrimitive } from "@base-ui/react/avatar"
import { cn } from "cn"

/*
 * Avatars. People are semibold initials on gray, or their photo with a 1px line round it, at 40, 32,
 * 24, 20 and 16. `Face` puts one together. An agent has its own face or logo, so the two never get
 * confused.
 */

function Avatar({
  className,
  size = "default",
  ...props
}: AvatarPrimitive.Root.Props & {
  /** `lg` 40, `default` 32, `sm` 24, `xs` 20, `2xs` 16 (inside pills and chips). */
  size?: "lg" | "default" | "sm" | "xs" | "2xs"
}) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={size}
      className={cn(
        "group/avatar relative flex size-8 shrink-0 rounded-full select-none after:pointer-events-none after:absolute after:inset-0 after:rounded-full after:border-foreground/10 has-[[data-slot=avatar-image]]:after:border data-[size=lg]:size-10 data-[size=sm]:size-6 data-[size=xs]:size-5 data-[size=2xs]:size-4",
        className
      )}
      {...props}
    />
  )
}

function AvatarImage({ className, ...props }: AvatarPrimitive.Image.Props) {
  return (
    <AvatarPrimitive.Image
      data-slot="avatar-image"
      className={cn(
        "aspect-square size-full rounded-full object-cover",
        className
      )}
      {...props}
    />
  )
}

function AvatarFallback({
  className,
  ...props
}: AvatarPrimitive.Fallback.Props) {
  return (
    <AvatarPrimitive.Fallback
      data-slot="avatar-fallback"
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-face text-xs leading-4 font-semibold text-face-foreground group-data-[size=lg]/avatar:text-md group-data-[size=lg]/avatar:leading-5 group-data-[size=sm]/avatar:text-[9px] group-data-[size=sm]/avatar:leading-3 group-data-[size=xs]/avatar:text-[9px] group-data-[size=xs]/avatar:leading-3 group-data-[size=2xs]/avatar:text-[8px] group-data-[size=2xs]/avatar:leading-[10px]",
        className
      )}
      {...props}
    />
  )
}

/** A presence dot at the bottom right: green when online, the main color for an agent at work. */
function AvatarBadge({
  className,
  variant = "online",
  ...props
}: React.ComponentProps<"span"> & { variant?: "online" | "agent" }) {
  return (
    <span
      data-slot="avatar-badge"
      data-variant={variant}
      className={cn(
        "absolute -right-px -bottom-px z-10 inline-flex size-2.5 items-center justify-center rounded-full border-2 border-background select-none data-[variant=agent]:bg-agent data-[variant=online]:bg-success",
        "group-data-[size=sm]/avatar:size-2 group-data-[size=xs]/avatar:size-2 group-data-[size=lg]/avatar:size-3",
        className
      )}
      {...props}
    />
  )
}

/** Overlapping avatars for presence: 24px each with a 2px edge in the page color, 6px overlap. */
function AvatarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="avatar-group"
      className={cn(
        "group/avatar-group flex items-center -space-x-1.5 *:data-[slot=avatar]:border-2 *:data-[slot=avatar]:border-background",
        className
      )}
      {...props}
    />
  )
}

function AvatarGroupCount({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="avatar-group-count"
      className={cn(
        "relative flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-background bg-background text-[10px] leading-3 font-semibold text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
        className
      )}
      {...props}
    />
  )
}

export {
  Avatar,
  AvatarImage,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarBadge,
}
