"use client"

import * as React from "react"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { pointedRing } from "@otterflo/ui/components/pointed"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { ROW_CHIPS } from "@otterflo/ui/lib/row-chips"
import { splitAria } from "@otterflo/ui/lib/split-aria"
import { thingName } from "@otterflo/ui/lib/thing-name"

/**
 * One of many things to add: an app to connect, a group of lookups, a skill. Its picture, its name, a quiet
 * line about it, and at the right what is true of it (`state`) or what can be done with it right away
 * (`action`). The name is a link laid over the whole card, and screen readers hear the line and the state
 * after it. `action` lies beside that link and over it, so a click there never opens the card.
 *
 * It has no edge of its own: the ground under the pointer and the keyboard reaches 8px past it at the
 * sides and 4 above and below. `ConnectCards` puts them side by side.
 */
function ConnectCard({
  picture,
  name,
  line,
  lines = 1,
  state,
  action,
  pointed = false,
  render,
  onClick,
  className,
  onPointerEnter,
  ...props
}: Omit<React.ComponentProps<"div">, "children" | "onClick"> & {
  /** 34 square: an app's logo, a `ColorIcon`. The name says what it is, so nobody has to see it. */
  picture: PartIcon
  name: string
  /** What it is for, in a few words: "Support tickets". Without room for it, it is whole in the tooltip. */
  line?: React.ReactNode
  /** 2 where the line says in a sentence what the thing does. */
  lines?: 1 | 2
  /** A `Tag`: "Connected", "Coming soon". Never cut. */
  state?: React.ReactNode
  /** One small button: "Connect", "Add". Name it for the card too (`aria-label="Connect Slack"`). */
  action?: React.ReactNode
  /** The ring round the thing you asked about. */
  pointed?: boolean
  /** Where it leads, as an element that gets its props: `<Link to="/plugins/slack" />`. */
  render?: useRender.ComponentProps<"button">["render"]
  /** Without `render`, makes it a button. */
  onClick?: React.MouseEventHandler<HTMLElement>
}) {
  const id = React.useId()
  const { box, control } = splitAria(props)
  const leads = Boolean(render || onClick)
  const heard = [line ? `${id}-line` : "", state ? `${id}-state` : ""].filter(Boolean).join(" ")

  const title = useRender({
    defaultTagName: "span",
    render: render ?? (onClick ? <button type="button" /> : undefined),
    props: {
      "data-slot": leads ? "connect-card-control" : undefined,
      "aria-describedby": leads && heard ? heard : undefined,
      ...CUT,
      className: cn(
        "block max-w-full truncate text-left text-sm font-medium text-foreground outline-none",
        leads && "cursor-default after:absolute after:-inset-x-2 after:-inset-y-1 after:z-1 after:rounded-[10px] forced-colors:outline-none!"
      ),
      onClick,
      ...control,
      children: thingName(name),
    },
  })

  return (
    <div
      data-slot="connect-card"
      {...box}
      data-pointed={pointed ? "" : undefined}
      onPointerEnter={(event) => {
        onPointerEnter?.(event)
        showCutText(event)
      }}
      className={cn(
        "relative isolate flex min-h-11 w-full min-w-0 items-center gap-3 text-left [--connect-card:transparent]",
        "before:absolute before:-inset-x-2 before:-inset-y-1 before:-z-1 before:rounded-[10px] before:bg-(--connect-card)",
        leads && [
          "hover:[--connect-card:var(--accent)] has-[[data-slot=connect-card-control]:focus-visible]:[--connect-card:var(--accent)] has-[[data-popup-open]]:[--connect-card:var(--accent)] data-popup-open:[--connect-card:var(--accent)] has-[[data-slot=connect-card-control]:active]:[--connect-card:var(--selected-row)]",
          ROW_CHIPS,
          // High contrast mode paints over the ground: its line says where the keyboard is.
          "forced-colors:has-[[data-slot=connect-card-control]:focus-visible]:before:outline-2 forced-colors:has-[[data-slot=connect-card-control]:focus-visible]:before:outline-[Highlight]",
        ],
        className
      )}
    >
      <IconSlot aria-hidden data-slot="connect-card-picture" icon={picture} size={34} className={cn("text-muted-foreground", lines === 2 && "mt-[5px] self-start")} />
      <div className={cn("min-w-0 flex-1", lines === 2 && "py-[3px]")}>
        {title}
        {line ? (
          <div id={`${id}-line`} {...CUT} className={cn("text-left text-[12px] leading-[18px] text-muted-foreground", lines === 2 ? "line-clamp-2 wrap-anywhere" : "truncate")}>
            {line}
          </div>
        ) : null}
      </div>
      {state ? (
        <div id={`${id}-state`} data-slot="connect-card-state" className="flex shrink-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
          {state}
        </div>
      ) : null}
      {action ? (
        <div data-slot="connect-card-action" className="relative z-10 flex shrink-0 items-center">
          {action}
        </div>
      ) : null}
      {pointed ? <span aria-hidden className={cn("pointer-events-none absolute -inset-x-2 -inset-y-1 rounded-[10px]", pointedRing)} /> : null}
    </div>
  )
}

/** As many in a row as fit, and three at most. */
const THREE_AT_MOST = "grid-cols-[repeat(auto-fill,minmax(min(100%,max(var(--least),(100%-2*var(--apart))/3)),1fr))] gap-x-(--apart) gap-y-3"

/**
 * `ConnectCard`s side by side, as a list: three, two or one in a row, by the room there is and never by the
 * window's width.
 */
function ConnectCards({
  wide = false,
  least,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"ul"> & {
  /** For cards with a state, a button or a sentence. They stay 260 wide at least and stand further apart, so it is clear which card a state belongs to. */
  wide?: boolean
  /** The width a card needs in pixels, where its line may not be cut: a sentence of 85 letters beside a button is whole on two lines at 440. */
  least?: number
}) {
  return (
    <ul
      role="list"
      data-slot="connect-cards"
      className={cn("grid", wide ? "[--apart:32px] [--least:260px]" : "[--apart:18px] [--least:180px]", THREE_AT_MOST, className)}
      style={least === undefined ? style : ({ "--least": `${least}px`, ...style } as React.CSSProperties)}
      {...props}
    >
      {React.Children.map(children, (card) => (card === null || typeof card === "boolean" ? null : <li className="flex min-w-0 items-start">{card}</li>))}
    </ul>
  )
}

export { ConnectCard, ConnectCards }
