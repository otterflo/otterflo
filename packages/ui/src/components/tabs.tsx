"use client"

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

/*
 * Tabs (Paper board 03). The selected tab is indigo.
 * - default (segmented, 28): switches views of one thing.
 * - line (32): sits on a panel edge, with a 2px indigo line under the open tab.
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
        default:
          "w-fit gap-0.5 rounded-md border border-border bg-muted p-px group-data-horizontal/tabs:h-7",
        line: "w-full justify-start gap-5 border-border group-data-horizontal/tabs:h-8 group-data-horizontal/tabs:border-b group-data-vertical/tabs:gap-1 group-data-vertical/tabs:border-l group-data-vertical/tabs:pl-px",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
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
        // Segmented: a white segment with an indigo label.
        "group-data-[variant=default]/tabs-list:h-6 group-data-[variant=default]/tabs-list:rounded-sm group-data-[variant=default]/tabs-list:px-2.5 group-data-[variant=default]/tabs-list:focus-visible:bg-accent group-data-[variant=default]/tabs-list:data-active:bg-background group-data-[variant=default]/tabs-list:data-active:text-link group-data-[variant=default]/tabs-list:data-active:shadow-segment group-data-[variant=default]/tabs-list:data-active:focus-visible:bg-tint",
        // Line: ink label over a 2px indigo line.
        "group-data-[variant=line]/tabs-list:h-full group-data-[variant=line]/tabs-list:border-transparent group-data-[variant=line]/tabs-list:data-active:text-foreground group-data-horizontal/tabs:group-data-[variant=line]/tabs-list:border-b-2 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:-ml-px group-data-vertical/tabs:group-data-[variant=line]/tabs-list:h-7 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:border-l-2 group-data-vertical/tabs:group-data-[variant=line]/tabs-list:px-2.5 group-data-[variant=line]/tabs-list:focus-visible:border-border-focus group-data-[variant=line]/tabs-list:data-active:border-link group-data-[variant=line]/tabs-list:data-active:focus-visible:border-primary-hover group-data-[variant=line]/tabs-list:data-active:focus-visible:text-link",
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
