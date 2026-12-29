import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert02Icon } from "@hugeicons/core-free-icons"

/*
 * Badges: 18 high, radius 6, 11px medium text, in the colors of `Tag`, which is what a page says a
 * status with. Status badges are for exceptions, not every row. Success and agent badges lead with a
 * 6px dot; warnings lead with a warning triangle, so they never read as an agent mark. The heights
 * are the least a badge has: larger text makes it taller instead of being cut.
 */
const badgeVariants = cva(
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-[5px] overflow-hidden border border-transparent font-medium whitespace-nowrap transition-colors [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary-hover",
        secondary: "bg-chip text-chip-foreground [a]:hover:bg-secondary-hover",
        outline: "border-border text-foreground [a]:hover:bg-accent",
        tint: "bg-tag-blue text-tag-blue-foreground",
        destructive: "bg-tag-red text-tag-red-foreground",
        success: "bg-tag-green text-tag-green-foreground",
        warning: "bg-tag-amber text-tag-amber-foreground",
        agent: "bg-agent-tint text-agent-foreground",
      },
      size: {
        default: "min-h-[18px] rounded-sm px-1.5 text-2xs has-data-[slot=badge-indicator]:pl-[5px]",
        /** A count: 16 high, at least square, semibold. */
        count: "min-h-4 min-w-4 rounded-sm px-[5px] text-2xs font-semibold tabular-nums",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>

function BadgeIndicator({ variant }: { variant: BadgeVariant }) {
  if (variant === "warning") {
    return (
      <HugeiconsIcon
        icon={Alert02Icon}
        strokeWidth={2}
        aria-hidden
        data-slot="badge-indicator"
        className="size-3 shrink-0"
      />
    )
  }
  if (variant === "success" || variant === "agent") {
    return (
      <span
        aria-hidden
        data-slot="badge-indicator"
        className={cn("size-1.5 shrink-0 rounded-full", variant === "success" ? "bg-success" : "bg-agent")}
      />
    )
  }
  return null
}

function Badge({
  className,
  variant = "default",
  size = "default",
  indicator = true,
  render,
  children,
  ...props
}: useRender.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    /** Success and agent badges show a dot, warnings a triangle. Pass false to hide it. */
    indicator?: boolean
  }) {
  const resolved = variant ?? "default"
  const showIndicator = indicator && size !== "count"
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant, size }), className),
        children: (
          <>
            {showIndicator ? <BadgeIndicator variant={resolved} /> : null}
            {children}
          </>
        ),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
