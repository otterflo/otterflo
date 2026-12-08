import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { AgentSparkleIcon } from "@otterflo/ui/lib/agent-sparkle"

/*
 * An agent's avatar (Paper "Agent color", option D): a rounded square in the primary with the white
 * sparkle, never a robot. `muted` for a stopped or past run. Sizes follow the radius rule:
 * 16 → 4, 20 → 5, 24 → 6, 32 → 8.
 */
const agentTileVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center select-none",
  {
    variants: {
      variant: {
        default: "bg-agent text-primary-foreground",
        muted: "border border-border bg-muted text-muted-foreground",
      },
      size: {
        xs: "size-4 rounded-[4px]",
        sm: "size-5 rounded-[5px]",
        default: "size-6 rounded-sm",
        lg: "size-8 rounded-md",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

const strokeBySize = { xs: 2.25, sm: 2.25, default: 2, lg: 2 } as const
/** Explicit classes, so rows and menus that style their own icons leave the sparkle alone. */
const iconBySize = { xs: "size-2.5", sm: "size-3", default: "size-3.5", lg: "size-4" } as const

function AgentTile({
  className,
  variant = "default",
  size = "default",
  label,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof agentTileVariants> & {
    /** The agent's name, for screen readers. */
    label?: string
  }) {
  return (
    <span
      data-slot="agent-tile"
      data-size={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(agentTileVariants({ variant, size }), className)}
      {...props}
    >
      <HugeiconsIcon
        icon={AgentSparkleIcon}
        strokeWidth={strokeBySize[size ?? "default"]}
        className={cn("shrink-0 text-current", iconBySize[size ?? "default"])}
      />
      {children}
    </span>
  )
}

/** The blue dot at the bottom right of an agent tile while it is working. */
function AgentTileBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="agent-tile-badge"
      className={cn(
        "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-agent",
        className
      )}
      {...props}
    />
  )
}

export { AgentTile, AgentTileBadge, agentTileVariants }
