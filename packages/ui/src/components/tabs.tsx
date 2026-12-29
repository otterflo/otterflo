"use client"

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * Tabs, for parts of a page with content of their own.
 * - default (segmented, 28): switches views of one thing. The open tab is raised on the gray track, as
 *   in `Segmented`. `size="sm"` is 24, for a bar of 28px buttons (the view switch over a file).
 * - line (32): sits on a panel edge, with a 2px line in the main color under the open tab.
 * Keyboard focus looks like hover: ink text, and a darker line or fill. The open tab has its own
 * focus shade (`data-active:focus-visible:`): its active look would otherwise win over focus.
 */
function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex items-center text-muted-foreground group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col group-data-vertical/tabs:items-stretch",
  {
    variants: {
      variant: {
        // The segments' height, padding and radius are the list's to set (--tab-*), so a size never
        // competes with the default's rules on the trigger: 28 tall, 24px segments.
        default:
          "w-fit gap-0.5 rounded-md bg-subtle p-0.5 group-data-horizontal/tabs:h-7 [--tab-h:--spacing(6)] [--tab-px:--spacing(2.5)] [--tab-radius:var(--radius-sm)]",
        line: "w-full justify-start gap-5 border-border group-data-horizontal/tabs:h-8 group-data-horizontal/tabs:border-b group-data-vertical/tabs:gap-1 group-data-vertical/tabs:border-l group-data-vertical/tabs:pl-px",
      },
      size: {
        default: "",
        sm: "",
      },
    },
    compoundVariants: [
      // 24 high, radius 6, with 20px segments at radius 4 (concentric inside the 2px track).
      {
        variant: "default",
        size: "sm",
        className: "rounded-sm group-data-horizontal/tabs:h-6 [--tab-h:--spacing(5)] [--tab-px:--spacing(2)] [--tab-radius:4px]",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  size = "default",
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      data-size={size}
      className={cn(tabsListVariants({ variant, size }), className)}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        // Segmented: a white segment, in dark one a step lighter than the track. 13px labels, 14px icons.
        "group-data-[variant=default]/tabs-list:h-(--tab-h) group-data-[variant=default]/tabs-list:rounded-(--tab-radius) group-data-[variant=default]/tabs-list:px-(--tab-px) group-data-[variant=default]/tabs-list:text-xs group-data-[variant=default]/tabs-list:font-normal group-data-[variant=default]/tabs-list:focus-visible:bg-selected-hover group-data-[variant=default]/tabs-list:data-active:bg-segment group-data-[variant=default]/tabs-list:data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-segment group-data-[variant=default]/tabs-list:data-active:focus-visible:bg-segment-hover group-data-[variant=default]/tabs-list:[&_svg:not([class*='size-'])]:size-3.5",
        // Segmented at 24: 20px segments.
        "group-data-[size=sm]/tabs-list:gap-1",
        // Line: ink label over a 2px line in the main color.
        "group-data-[variant=line]/tabs-list:h-full group-data-[variant=line]/tabs-list:border-transparent group-data-[variant=line]/tabs-list:data-active:text-foreground group-data-horizontal/tabs:group-data-[variant=line]/tabs-list:border-b-2 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:-ml-px group-data-vertical/tabs:group-data-[variant=line]/tabs-list:h-7 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:border-l-2 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:px-2.5 group-data-[variant=line]/tabs-list:focus-visible:border-border-focus group-data-[variant=line]/tabs-list:data-active:border-primary group-data-[variant=line]/tabs-list:data-active:focus-visible:border-primary-hover",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
