import { describe, expect, it } from "vitest"
import { RULES, canPick, effectiveRule, heldWords, ruleWords, type Rule } from "../rule-words"

describe("the words for a rule", () => {
  it("are the same four everywhere, each with what it means", () => {
    expect(RULES.map((rule) => ruleWords(rule).label)).toEqual(["Always allow", "Allow in Auto", "Ask first", "Blocked"])
    expect(RULES.map((rule) => ruleWords(rule).hint)).toEqual([
      "Agents use it without asking",
      "Asks before each use, except in Auto mode",
      "Asks before each use, even in Auto mode",
      "Agents can’t use it",
    ])
    expect(new Set(RULES.map((rule) => ruleWords(rule).icon)).size).toBe(4)
  })

  it("say why a rule is held", () => {
    expect(heldWords({ kind: "lock", rule: "off" })).toBe("Locked by your workspace")
    expect(heldWords({ kind: "floor", rule: "ask" })).toBe("At least Ask first")
  })
})

describe("the rule that counts", () => {
  it("is the thing's own when nothing holds it", () => {
    for (const rule of RULES) expect(effectiveRule(rule, null)).toBe(rule)
  })

  it("is the lock's, stricter or looser", () => {
    for (const rule of RULES) expect(effectiveRule(rule, { kind: "lock", rule: "needs_approval" })).toBe("needs_approval")
  })

  it("is the stricter one of its own and the floor's", () => {
    const held = { kind: "floor", rule: "ask" } as const
    expect(RULES.map((rule) => effectiveRule(rule, held))).toEqual<Rule[]>(["ask", "ask", "ask", "off"])
  })
})

describe("what can be picked", () => {
  const picks = (held: Parameters<typeof canPick>[1]) => RULES.filter((rule) => canPick(rule, held))

  it("is everything when nothing holds it, nothing under a lock, and nothing looser than a floor", () => {
    expect(picks(null)).toEqual(RULES)
    expect(picks(undefined)).toEqual(RULES)
    expect(picks({ kind: "lock", rule: "allowed" })).toEqual([])
    expect(picks({ kind: "floor", rule: "needs_approval" })).toEqual(["needs_approval", "ask", "off"])
    expect(picks({ kind: "floor", rule: "off" })).toEqual(["off"])
  })
})
