"use client"

import * as React from "react"
import { cn } from "cn"
import { ArrowDown01Icon, SquareLock01Icon } from "@hugeicons/core-free-icons"

import { ChangedBar } from "@otterflo/ui/components/changed-bar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu"
import { IconSlot } from "@otterflo/ui/components/icon-slot"
import { Pointable } from "@otterflo/ui/components/pointed"
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text"
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links"
import { RULES, canPick, effectiveRule, heldWords, ruleWords, type HeldRule, type Rule } from "@otterflo/ui/lib/rule-words"
import { thingName } from "@otterflo/ui/lib/thing-name"

/** "Always allow" is green, because it is the one that lets agents go ahead. The word says it too. */
function RuleIcon({ rule }: { rule: Rule }) {
  // A menu grays the icons of its items; this one keeps its color there.
  return <IconSlot icon={ruleWords(rule).icon} className={rule === "allowed" ? "text-tag-green-foreground [&>svg]:text-inherit!" : "text-muted-foreground"} />
}

/** As wide whatever the rule is, so the rules of a list stand under each other. */
const RULE = "flex min-h-7 w-[134px] shrink-0 items-center gap-2 text-left text-sm whitespace-nowrap text-foreground"

/**
 * What agents may do with one thing, and the menu that changes it. It shows the rule that counts, which
 * under a lock or a floor of the workspace isn't always the thing's own: a small lock says why, and the
 * menu leaves out what can't be picked. With nothing to pick it is only the words.
 *
 * `value={null}` is for several things at once whose rules differ: "Set all".
 */
function RulePicker({
  value,
  takes = RULES,
  held,
  onPick,
  label,
  disabled = false,
  readOnly = false,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  value: Rule | null
  /** The rules it can have. GitHub's tools have no "Allow in Auto". */
  takes?: readonly Rule[]
  /** The workspace's lock or floor on it. */
  held?: HeldRule | null
  onPick?: (rule: Rule) => void
  /** What the rule is for: "Post and reply". Heard before the rule itself. */
  label: string
  /** For a moment, while it saves. */
  disabled?: boolean
  /** For someone who may not change it. */
  readOnly?: boolean
}) {
  const why = React.useId()
  const shown = value === null ? null : effectiveRule(value, held)
  const choices = RULES.filter((rule) => takes.includes(rule) && canPick(rule, held))
  const picks = Boolean(onPick) && !readOnly && choices.some((rule) => rule !== shown)
  const words = (
    <>
      {shown ? <RuleIcon rule={shown} /> : null}
      <span className={cn("flex-1", !shown && "text-right text-muted-foreground")}>{shown ? ruleWords(shown).label : picks ? "Set all" : "Different rules"}</span>
    </>
  )
  return (
    // In a narrow `RuleRow` the reason stands under the rule, and both end where the rules above end.
    <div data-slot="rule-picker" className={cn("flex shrink-0 items-center gap-x-[18px] @max-[520px]/rule:flex-col-reverse @max-[520px]/rule:items-end @max-[300px]/rule:items-start", className)} {...props}>
      {held ? (
        <span id={why} className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground @max-[520px]/rule:text-[12px] @max-[520px]/rule:leading-4">
          <IconSlot icon={SquareLock01Icon} size={12} />
          {heldWords(held)}
        </span>
      ) : null}
      {picks ? (
        <DropdownMenu disabled={disabled}>
          <DropdownMenuTrigger
            render={(trigger) => (
              <button
                {...trigger}
                type="button"
                // Off without `disabled`, which would throw the keyboard off it while the pick is saved.
                disabled={false}
                aria-disabled={disabled || undefined}
                aria-label={`${thingName(label)}: ${shown ? ruleWords(shown).label : "Set all"}`}
                aria-describedby={held ? why : undefined}
                className={cn(
                  RULE,
                  // Its ground reaches past the words on both sides, so they stand under a rule without a menu.
                  "relative -mx-2 box-content cursor-default rounded-[7px] px-2 outline-none select-none focus-visible:bg-accent aria-disabled:opacity-50 aria-expanded:bg-accent not-aria-disabled:hover:bg-accent pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2"
                )}
              >
                {words}
                <IconSlot icon={ArrowDown01Icon} size={12} className="text-muted-foreground" />
              </button>
            )}
          />
          <DropdownMenuContent align="end" className="w-80 max-w-(--available-width)">
            <DropdownMenuGroup>
              {held ? <DropdownMenuLabel>{heldWords(held)}</DropdownMenuLabel> : null}
              <DropdownMenuRadioGroup aria-label={label} value={shown} onValueChange={(rule: Rule) => (rule === value ? undefined : onPick?.(rule))}>
                {choices.map((rule) => (
                  <DropdownMenuRadioItem key={rule} value={rule} closeOnClick className="items-start py-1.5">
                    <span className="flex h-5 shrink-0 items-center">
                      <RuleIcon rule={rule} />
                    </span>
                    <span className="min-w-0">
                      <span className="block">{ruleWords(rule).label}</span>
                      <span className="block text-[12px] leading-4 text-muted-foreground">{ruleWords(rule).hint}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className={RULE}>{words}</span>
      )}
    </div>
  )
}

/**
 * One thing agents can do and its rule, in a `Card` of such rows. 44 high, with a line above every row
 * but the first. With `onPoint` a click on the row points at it, and the rule's own menu keeps its click.
 *
 * `<Card className="bg-transparent"><RuleRow label="Post and reply"><RulePicker label="Post and reply" value="ask" onPick={save} /></RuleRow>…</Card>`
 *
 * The rule is never cut, the name is. Under 480 wide the quiet words stand under the name, and under 300
 * the rule does.
 */
function RuleRow({
  label,
  note,
  was,
  changed,
  pointed = false,
  onPoint,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  label: string
  /** Quiet, before the rule: "1 tool differs". */
  note?: React.ReactNode
  /** The rule it had before its last change. */
  was?: Rule
  /** Who changed it last and when, for the bar beside it: "Changed by Riley Moore, 9:24 AM". */
  changed?: string
  pointed?: boolean
  onPoint?: () => void
  /** Its `RulePicker`. */
  children: React.ReactNode
}) {
  const name = thingName(label)
  const quiet = cn("text-xs whitespace-nowrap text-muted-foreground @max-[480px]/rule:text-[12px] @max-[480px]/rule:leading-4", QUIET_LINKS)
  const content = (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-x-[18px] @max-[480px]/rule:flex-col @max-[480px]/rule:items-start @max-[300px]/rule:w-full @max-[300px]/rule:flex-none">
        <span {...CUT} className="min-w-0 flex-1 truncate text-left text-[15px] leading-6 text-foreground @max-[480px]/rule:max-w-full @max-[480px]/rule:flex-none">
          {name}
        </span>
        {note ? <span className={quiet}>{note}</span> : null}
        {was ? <span className={quiet}>was {ruleWords(was).label}</span> : null}
      </div>
      {children}
    </>
  )
  const line =
    "flex min-h-[35px] items-center gap-x-[18px] rounded-md pr-2.5 pl-3.5 @max-[480px]/rule:gap-x-3 @max-[300px]/rule:flex-col @max-[300px]/rule:items-start"
  return (
    <div data-slot="rule-row" onPointerEnter={showCutText} className={cn("@container/rule relative min-h-11 border-t border-line-subtle px-1.5 py-1 first:border-t-0", className)} {...props}>
      {changed ? <ChangedBar label={changed} className="absolute inset-y-0 left-[7px] my-auto h-5" /> : null}
      {onPoint ? (
        // It takes clicks up to the edges of the row, so there is no gap between two of them.
        <Pointable
          pointed={pointed}
          label={name}
          onPoint={onPoint}
          className={cn(
            line,
            "isolate before:absolute before:-inset-x-1.5 before:-inset-y-1 before:-z-1",
            // On the rule itself a click opens its menu, so nothing there says that it would point.
            !pointed && "has-[[data-slot=rule-picker]_button:hover]:outline-none!"
          )}
        >
          {content}
        </Pointable>
      ) : (
        <div className={line}>{content}</div>
      )}
    </div>
  )
}

export { RulePicker, RuleRow }
