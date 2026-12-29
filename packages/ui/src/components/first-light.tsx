"use client"

import type * as React from "react"
import { Toolbar } from "@base-ui/react/toolbar"
import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import { buttonVariants, type ButtonProps } from "@otterflo/ui/components/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@otterflo/ui/components/collapsible"

/** A chat's messages, 16 apart: what people and agents wrote, and what stands between. */
function ChatThread({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="chat-thread"
      className={cn("mx-auto flex w-full max-w-[720px] flex-col gap-4 text-[15px] leading-6 text-foreground wrap-anywhere", className)}
      {...props}
    />
  )
}

/** What the person wrote, on gray at the right. Each line of it goes in its own direction. */
function UserMessage({ className, ...props }: React.ComponentProps<"article">) {
  return (
    <article
      data-slot="user-message"
      aria-label="Your message"
      className={cn("max-w-[min(498px,85%)] self-end rounded-[14px] bg-subtle px-3.5 py-[9px] whitespace-pre-wrap [unicode-bidi:plaintext]", className)}
      {...props}
    />
  )
}

function DisclosureArrow() {
  return (
    <HugeiconsIcon
      aria-hidden
      icon={ArrowRight01Icon}
      strokeWidth={1.75}
      className="size-3.5 shrink-0 group-aria-expanded:rotate-90 motion-safe:transition-transform"
    />
  )
}

/** Only work history folds away. Decisions and review actions stay below the answer. */
function AgentReply({
  summary,
  steps,
  review,
  children,
  className,
  ...props
}: React.ComponentProps<"article"> & {
  summary?: React.ReactNode
  steps?: React.ReactNode
  review?: React.ReactNode
}) {
  return (
    <article
      data-slot="agent-reply"
      aria-label="Agent reply"
      className={cn("flex min-w-0 flex-col gap-4", className)}
      {...props}
    >
      {steps ? (
        <Collapsible className="text-xs text-muted-foreground">
          <CollapsibleTrigger className="group -ml-1 flex min-h-6 items-center gap-1 rounded-sm px-1 text-left outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground">
            {summary ?? "Work details"}
            <DisclosureArrow />
          </CollapsibleTrigger>
          <CollapsibleContent className="motion-reduce:transition-none">
            <div className="pt-2 leading-5">{steps}</div>
          </CollapsibleContent>
        </Collapsible>
      ) : summary ? (
        <div className="text-xs text-muted-foreground">{summary}</div>
      ) : null}
      {children}
      {review ? <div data-slot="agent-review" className="text-sm">{review}</div> : null}
    </article>
  )
}

function TaskGroup({
  label,
  count,
  children,
  className,
  defaultOpen = true,
}: {
  label: string
  count: number
  children: React.ReactNode
  className?: string
  defaultOpen?: boolean
}) {
  return (
    <Collapsible data-slot="task-group" defaultOpen={defaultOpen} className={cn("@container/tasks", className)}>
      <CollapsibleTrigger className="group flex h-9 w-full items-center gap-2 rounded-md bg-muted px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:bg-accent">
        <DisclosureArrow />
        {label}
        <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="motion-reduce:transition-none">
        <div role="list" aria-label={label}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The title opens the item independently of the status, owner and other controls. */
function ItemTitle({ title, onOpen }: { title: string; onOpen?: () => void }) {
  return onOpen ? (
    <button
      type="button"
      title={title}
      onClick={onOpen}
      className="block max-w-full truncate rounded-sm text-left font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:text-link focus-visible:underline"
    >
      {title}
    </button>
  ) : (
    <span title={title} className="block truncate font-medium text-foreground">{title}</span>
  )
}

/** Keep the property columns aligned, moving them below the title in a narrow pane. */
function TaskRow({
  status,
  identifier,
  title,
  priority,
  due,
  owner,
  onOpen,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  status: React.ReactNode
  identifier: string
  title: string
  priority?: React.ReactNode
  due?: React.ReactNode
  owner?: React.ReactNode
  onOpen?: () => void
}) {
  return (
    <div
      role="listitem"
      data-slot="task-row"
      className={cn(
        "grid min-h-12 grid-cols-[28px_64px_minmax(0,1fr)_28px_76px_28px] items-center gap-x-2 border-b border-border px-2 text-xs text-muted-foreground last:border-b-0 hover:bg-accent focus-within:bg-accent",
        "@max-lg/tasks:grid-cols-[28px_minmax(0,1fr)_28px_76px_28px] @max-lg/tasks:gap-y-1 @max-lg/tasks:py-2",
        className
      )}
      {...props}
    >
      <div className="flex justify-center @max-lg/tasks:col-start-1 @max-lg/tasks:row-span-2 @max-lg/tasks:row-start-1">{status}</div>
      <div className="truncate tabular-nums @max-lg/tasks:col-start-2 @max-lg/tasks:row-start-2">{identifier}</div>
      <div className="min-w-0 text-sm @max-lg/tasks:col-span-4 @max-lg/tasks:col-start-2 @max-lg/tasks:row-start-1">
        <ItemTitle title={title} onOpen={onOpen} />
      </div>
      <div className="flex justify-center">{priority}</div>
      <div className="text-right tabular-nums">{due}</div>
      <div className="flex justify-center">{owner}</div>
    </div>
  )
}

/** A single catalog entry. The surrounding list chooses one or two columns. */
function PluginItem({
  logo,
  name,
  description,
  metadata,
  action,
  onOpen,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  logo: React.ReactNode
  name: string
  description: string
  metadata?: React.ReactNode
  action: React.ReactNode
  onOpen?: () => void
}) {
  return (
    <div
      data-slot="plugin-item"
      className={cn("flex min-w-0 items-center gap-3 py-4 text-sm", className)}
      {...props}
    >
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center">{logo}</span>
      <div className="min-w-0 flex-1">
        <ItemTitle title={name} onOpen={onOpen} />
        <p title={description} className="mt-0.5 truncate text-xs text-muted-foreground">{description}</p>
        {metadata ? <div className="mt-1.5 text-xs text-muted-foreground">{metadata}</div> : null}
      </div>
      <div className="flex shrink-0 items-center">{action}</div>
    </div>
  )
}

/** Pass DesignToolButton controls to get left/right arrow navigation within the selection. */
function DesignToolbar({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <Toolbar.Root
      data-slot="design-toolbar"
      aria-label={label}
      className={cn("flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl bg-popover p-1 text-popover-foreground shadow-floating", className)}
    >
      <span className="mr-1 truncate border-r border-border px-2 text-xs font-medium">{label}</span>
      {children}
    </Toolbar.Root>
  )
}

function DesignToolButton({
  variant = "ghost",
  size = "default",
  className,
  ...props
}: Omit<React.ComponentProps<typeof Toolbar.Button>, "className"> &
  Pick<ButtonProps, "variant" | "size"> & { className?: string }) {
  return (
    <Toolbar.Button
      data-slot="design-tool-button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

export { ChatThread, UserMessage, AgentReply, TaskGroup, TaskRow, PluginItem, DesignToolbar, DesignToolButton }
