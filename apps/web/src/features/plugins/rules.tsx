import { Link } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Archive02Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Delete02Icon,
  HugeiconsIcon,
  LockIcon,
  Message01Icon,
  MoneyReceive01Icon,
  PencilEdit02Icon,
  PlayIcon,
  SentIcon,
  Settings02Icon,
  Shield01Icon,
  UnavailableIcon,
  UserCheck01Icon,
  ViewIcon,
  Wallet01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useId } from "react";
import { at } from "@/lib/links";
import { useUpdateAccount } from "./api";
import { accountPatch, RULES } from "./abilities";
import { ruleLabel } from "./format";
import { canPick, effectiveRule, policyNote } from "./policy";
import type { Ability, Account, Rule, ToolPolicy } from "./types";

/*
 * "What agents may do" (W121c, W122): one 48 row per ability, its icon on a gray tile, and its
 * rule as four icon segments (RuleToggle): Runs (green), Needs approval and Asks first (agent blue),
 * Off (gray). Who rules the account changes it here; everyone else sees the rule as a chip.
 */

export const ABILITY_ICONS: Record<string, IconSvgElement> = {
  read: ViewIcon,
  draft: PencilEdit02Icon,
  send: SentIcon,
  post: PencilEdit02Icon,
  message: Message01Icon,
  organize: Archive02Icon,
  delete: Delete02Icon,
  refund: MoneyReceive01Icon,
  spend: Wallet01Icon,
  change: Settings02Icon,
};

const RULE_STYLE: Record<Rule, { chip: string; icon: IconSvgElement; iconClass: string }> = {
  allowed: { chip: "bg-success/8 text-success", icon: PlayIcon, iconClass: "fill-current" },
  needs_approval: { chip: "bg-agent-tint text-agent-foreground", icon: UserCheck01Icon, iconClass: "" },
  ask: { chip: "bg-agent-tint text-agent-foreground", icon: Shield01Icon, iconClass: "" },
  off: { chip: "bg-muted text-muted-foreground", icon: UnavailableIcon, iconClass: "" },
};

/** The chip: 26 high, a 12px icon, the rule, and a chevron when it opens a menu. */
export function RuleChip({ rule, menu = false, className }: { rule: Rule; menu?: boolean; className?: string }) {
  const style = RULE_STYLE[rule];
  return (
    <span className={cn("flex h-6.5 items-center gap-1.5 rounded-sm px-2 text-xs font-medium whitespace-nowrap", style.chip, className)}>
      <HugeiconsIcon icon={style.icon} strokeWidth={2.25} aria-hidden className={cn("size-3 shrink-0", style.iconClass)} />
      {ruleLabel(rule)}
      {menu ? <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2.4} aria-hidden className="size-2.5 shrink-0" /> : null}
    </span>
  );
}

/** A segment's tooltip after its rule's name: short enough for one line. */
const RULE_TIP: Record<Rule, string> = {
  allowed: "never asks",
  needs_approval: "asks, except in Auto",
  ask: "asks, even in Auto",
  off: "agents can’t use it",
};

/** A chosen segment's tint, by rule: green runs, agent blue asks, gray off. */
const RULE_SEGMENT: Record<Rule, string> = {
  allowed: "bg-success/12 text-success",
  needs_approval: "bg-agent-tint text-agent-foreground",
  ask: "bg-agent-tint text-agent-foreground",
  off: "bg-background text-foreground dark:bg-accent",
};

/**
 * The four rules as one row of icon segments (P13, W142b; the segmented choice of Settings › Agent
 * rules, W23): one click picks a rule, each segment names its rule in a tooltip. Native radios, so
 * arrow keys move between them. `value` null: a section whose items differ, nothing chosen.
 * A rule none of the items take is left out; one only some take stays (they keep theirs).
 * `policy`: the workspace's lock or floor (P18): the rule shown is the one calls get, and the
 * segments it rules out are dimmed and can't be picked.
 */
export function RuleToggle({
  value,
  takes,
  label,
  onPick,
  disabled = false,
  policy = null,
  className,
}: {
  value: Rule | null;
  takes: readonly Rule[];
  /** Names the group for screen readers: "Create a contact", "Every change". */
  label: string;
  onPick: (rule: Rule) => void;
  disabled?: boolean;
  /** The workspace's lock or floor on what this toggle sets. */
  policy?: ToolPolicy | null;
  className?: string;
}) {
  const name = useId();
  const shown = value === null ? null : effectiveRule(value, policy);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn("inline-flex h-6.5 w-fit shrink-0 items-center gap-px rounded-md border border-border bg-muted p-0.5", disabled && "opacity-60", className)}
    >
      {RULES.filter((rule) => takes.includes(rule)).map((rule) => {
        const checked = rule === shown;
        // Held by the workspace: dimmed, never picked (a lock keeps its own rule shown).
        const held = !canPick(rule, policy);
        const off = disabled || held;
        return (
          <Tooltip key={rule}>
            <TooltipTrigger
              delay={250}
              render={
                <label
                  data-held={held || undefined}
                  className={cn(
                    "flex h-full w-6 cursor-default items-center justify-center rounded-[5px] text-muted-foreground transition-colors",
                    !off && "hover:text-foreground has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-border-focus",
                    checked && RULE_SEGMENT[rule],
                    held && !checked && "opacity-35",
                  )}
                />
              }
            >
              <input type="radio" name={name} value={rule} checked={checked} disabled={off} onChange={() => onPick(rule)} className="sr-only" aria-label={ruleLabel(rule)} />
              <HugeiconsIcon icon={RULE_STYLE[rule].icon} strokeWidth={2} aria-hidden className={cn("size-3.5", checked && RULE_STYLE[rule].iconClass)} />
            </TooltipTrigger>
            <TooltipContent>
              {ruleLabel(rule)} · {held && policy ? (policy.kind === "lock" ? "locked by your workspace" : `your workspace keeps it at least ${ruleLabel(policy.rule)}`) : RULE_TIP[rule]}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** "Locked · your workspace" or "At least Asks first · your workspace", beside a rule the workspace holds (P18). */
export function PolicyNote({ policy, className }: { policy: ToolPolicy; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1 text-[12px] leading-4 text-muted-foreground", className)}>
      <HugeiconsIcon icon={policy.kind === "lock" ? LockIcon : Shield01Icon} strokeWidth={1.8} aria-hidden className="size-3 shrink-0" />
      {policyNote(policy)}
    </span>
  );
}

/** "What agents may do" with "Agent rules ›" at its right. */
export function AbilitiesHeading({ className, strong = false }: { className?: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between", className)}>
      <h2 className={cn("text-sm text-foreground", strong ? "font-semibold" : "font-medium")}>What agents may do</h2>
      <Link {...at.settings("agent-rules")} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
        Agent rules
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
      </Link>
    </div>
  );
}

/**
 * The ability rows of an account. A rule saves at once (`PATCH { rules }`); the API answers the
 * account with its rules as they are now.
 */
export function AbilityRows({ account, workspaceId }: { account: Account; workspaceId: string }) {
  const update = useUpdateAccount(workspaceId);
  const change = (ability: Ability, rule: Rule) => {
    if (rule === ability.rule) return;
    update.mutate(
      { accountId: account.id, patch: accountPatch([{ id: ability.id, rule }], account) },
      { onError: (error) => toast.error("Couldn't change the rule", { description: error instanceof Error ? error.message : undefined }) },
    );
  };
  return (
    <ul aria-label="What agents may do" className="flex flex-col rounded-lg border border-border">
      {account.abilities.map((ability) => (
        <li key={ability.id} className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-3 last:border-b-0">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-muted">
            <HugeiconsIcon icon={ABILITY_ICONS[ability.id] ?? Settings02Icon} strokeWidth={1.6} aria-hidden className="size-4 text-foreground" />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">{ability.label}</span>
          <span className="flex shrink-0 justify-end">
            {account.canManage ? (
              <RuleToggle value={ability.rule} takes={ability.takes} label={ability.label} disabled={update.isPending} policy={ability.policy} onPick={(rule) => change(ability, rule)} />
            ) : (
              <RuleChip rule={effectiveRule(ability.rule, ability.policy)} />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
