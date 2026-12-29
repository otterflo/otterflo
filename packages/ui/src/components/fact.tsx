import type * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { cn } from "cn"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"

import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"

const TONES = {
  default: "text-foreground",
  /** Nothing is set yet ("Add a date"), or it leads to the rest ("More"). */
  quiet: "text-muted-foreground",
  /** Its day has gone by. */
  late: "text-destructive",
} as const

const CHIPS = {
  gray: "bg-chip text-foreground",
  blue: "bg-tag-blue text-tag-blue-foreground",
  green: "bg-tag-green text-tag-green-foreground",
} as const

interface FactLook {
  tone?: keyof typeof TONES
  /** It stands on a soft ground of its own, with the mark of a menu: a state, the first thing to see. */
  chip?: keyof typeof CHIPS
  /** For someone who may only look: the same words, and nothing to press. */
  still?: boolean
  /** Its words go on in the next line instead of being cut: many labels. */
  wrap?: boolean
}

/** The look alone, for a fact that is a link: `<a className={factLook()}>`. */
function factLook({ tone = "default", chip, still = false, wrap = false }: FactLook = {}): string {
  return cn(
    "inline-flex min-h-6 min-w-0 rounded-[7px] text-left text-sm outline-none",
    wrap ? "items-start" : "items-center",
    chip ? cn("max-w-full gap-1.5 pr-2 pl-[7px] font-medium", CHIPS[chip]) : cn("gap-[7px]", TONES[tone]),
    !still && "cursor-default transition-colors select-none",
    // Lines of facts stand close, so a finger gets no more than what is free between them.
    !still && "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1",
    !still && chip === "gray" && "hover:bg-secondary-hover focus-visible:bg-secondary-hover aria-expanded:bg-secondary-hover",
    // A colored one keeps its color, and an edge of it says that something points at it.
    !still && chip && chip !== "gray" && "inset-ring-current/25 hover:inset-ring focus-visible:inset-ring aria-expanded:inset-ring",
    // The ground reaches past the words, so facts still line up with what is above and below them.
    !chip && (still ? "max-w-full" : "-mx-1.5 max-w-[calc(100%+12px)] px-1.5 hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent"),
    !still && !chip && tone === "quiet" && "hover:text-foreground focus-visible:text-foreground aria-expanded:text-foreground"
  )
}

/**
 * One thing that is known of what a page shows, in the line under its title: its state, who has it, when
 * it is due. It is the button that changes it, so give it to what opens:
 * `<DropdownMenuTrigger render={<Fact icon={Calendar03Icon}>Tue, Dec 29</Fact>} />`.
 * It doesn't look like a button until something points at it. Facts stand 18 apart. A longer list of
 * names and values is a `FactList`, and there it is the value.
 */
function Fact({
  icon,
  iconSize = 15,
  end,
  tone,
  chip,
  still = false,
  wrap,
  className,
  children,
  ...props
}: React.ComponentProps<"button"> &
  FactLook & {
    icon?: PartIcon
    /** 20 for a face. */
    iconSize?: number
    /** After the words, 14: where it leads ("More ›"). */
    end?: PartIcon
  }) {
  const look = cn(factLook({ tone, chip, still, wrap }), className)
  const inside = (
    <>
      {icon ? <IconSlot icon={icon} size={iconSize} className={cn(!chip && tone !== "late" && "text-muted-foreground")} /> : null}
      {/* Its line is the button's, not the icon's, so a name beside it in a `FactList` stands level with the words. */}
      <span {...CUT} className={cn("min-w-0 self-baseline py-0.5", wrap ? "wrap-anywhere" : "truncate")}>
        {children}
      </span>
      {end ? <IconSlot icon={end} size={14} /> : null}
      {chip && !still ? <IconSlot icon={ArrowDown01Icon} size={12} className="opacity-70" /> : null}
    </>
  )
  if (still) {
    const { id, title, "aria-label": label } = props
    return (
      <span data-slot="fact" id={id} title={title} role={label ? "group" : undefined} aria-label={label} className={look} onPointerEnter={title ? undefined : showCutText}>
        {inside}
      </span>
    )
  }
  return (
    // Merged, since what it opens passes handlers of its own. A tooltip of its own says more than its words, so it stays.
    <button type="button" data-slot="fact" className={look} {...mergeProps<"button">(props.title ? {} : { onPointerEnter: showCutText }, props)}>
      {inside}
    </button>
  )
}

export { Fact, factLook }
export type { FactLook }
