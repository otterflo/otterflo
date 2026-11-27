import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert02Icon } from "@hugeicons/core-free-icons"

/*
 * Alert. Not on the Paper boards yet; built from docs/design.md: a gray surface always has a
 * 1px line a step darker than its fill, errors are red, warnings are yellow with a triangle.
 */
const alertVariants = cva(
  "group/alert relative grid w-full gap-0.5 rounded-lg border px-3 py-2.5 text-left text-sm has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:mt-px *:[svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "border-border bg-muted text-foreground *:[svg]:text-muted-foreground",
        destructive:
          "border-destructive/20 bg-destructive/6 text-destructive *:data-[slot=alert-description]:text-destructive dark:bg-destructive/10",
        warning:
          "border-warning/25 bg-warning/6 text-warning *:data-[slot=alert-description]:text-warning dark:bg-warning/10",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Alert({
  className,
  variant = "default",
  icon,
  children,
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof alertVariants> & {
    /** A leading icon. Warnings always show the warning triangle. */
    icon?: React.ReactNode
  }) {
  const leading =
    variant === "warning" ? (
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.5} aria-hidden />
    ) : (
      icon
    )
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    >
      {leading}
      {children}
    </div>
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-4",
        className
      )}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "text-xs text-muted-foreground group-has-[>svg]/alert:col-start-2 [&_a]:text-link [&_a]:underline-offset-4 [&_a:hover]:underline [&_p:not(:last-child)]:mb-2",
        className
      )}
      {...props}
    />
  )
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-action"
      className={cn("absolute top-1.5 right-1.5", className)}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, AlertAction }
