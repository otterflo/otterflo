import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { OTTER_AGENT_PATH } from "@otterflo/ui/lib/agent-sparkle"

/** Larger cutouts keep the otter's mouth visible at small composer sizes. */
function OtterAgentIcon({ size = 16, className, ...props }: Omit<React.ComponentProps<"svg">, "children"> & { size?: number }) {
  return (
    <svg
      data-slot="otter-agent-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
      {...props}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        stroke="none"
        d={OTTER_AGENT_PATH}
      />
    </svg>
  )
}

/*
 * An agent's avatar (Paper "Agent color", option D): a rounded square in the primary with the white
 * otter face. `muted` for a stopped or past run. Sizes follow the radius rule:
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
      {/* The visible otter spans about 70% of the tile, independent of surrounding menu styles. */}
      <OtterAgentIcon style={{ width: "76%", height: "76%" }} />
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

export { OtterAgentIcon, AgentTile, AgentTileBadge, agentTileVariants }
