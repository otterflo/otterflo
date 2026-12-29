import { FlashIcon, SecurityWarningIcon, Tick02Icon, UnavailableIcon } from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

/*
 * What agents may do with a thing, in the same four words wherever a rule is shown or picked. The stored
 * values stay as they are; only this file says them.
 */

type Rule = "allowed" | "needs_approval" | "ask" | "off"

/** Every rule, the loosest first. */
const RULES: readonly Rule[] = ["allowed", "needs_approval", "ask", "off"]

/** What the workspace decides for everyone: a `lock` is the rule, a `floor` leaves only what is as strict or stricter. */
type HeldRule = { kind: "lock" | "floor"; rule: Rule }

type RuleWords = {
  /** "Ask first" */
  label: string
  /** What it means, for the line under it in a menu. */
  hint: string
  icon: IconSvgElement
}

const WORDS: Record<Rule, RuleWords> = {
  allowed: { label: "Always allow", hint: "Agents use it without asking", icon: Tick02Icon },
  needs_approval: { label: "Allow in Auto", hint: "Asks before each use, except in Auto mode", icon: FlashIcon },
  ask: { label: "Ask first", hint: "Asks before each use, even in Auto mode", icon: SecurityWarningIcon },
  off: { label: "Blocked", hint: "Agents can’t use it", icon: UnavailableIcon },
}

const ruleWords = (rule: Rule): RuleWords => WORDS[rule]

/** Why a rule can't be changed freely: "Locked by your workspace", "At least Ask first". */
const heldWords = (held: HeldRule): string => (held.kind === "lock" ? "Locked by your workspace" : `At least ${ruleWords(held.rule).label}`)

const isAsStrict = (rule: Rule, as: Rule) => RULES.indexOf(rule) >= RULES.indexOf(as)

/** The rule that counts: the lock's, else the stricter one of the thing's own and the floor's. */
function effectiveRule(rule: Rule, held: HeldRule | null | undefined): Rule {
  if (!held) return rule
  return held.kind === "lock" || !isAsStrict(rule, held.rule) ? held.rule : rule
}

/** Whether someone may pick this rule: none under a lock, none looser than a floor. */
const canPick = (rule: Rule, held: HeldRule | null | undefined): boolean => !held || (held.kind === "floor" && isAsStrict(rule, held.rule))

export { RULES, canPick, effectiveRule, heldWords, ruleWords }
export type { HeldRule, Rule, RuleWords }
