import { Link } from "@tanstack/react-router";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Archive02Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Delete02Icon,
  HugeiconsIcon,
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
import { at } from "@/lib/links";
import { useUpdateAccount } from "./api";
import { RULES } from "./abilities";
import { ruleHint, ruleLabel } from "./format";
import type { Ability, Account, Rule } from "./types";

/*
 * "What agents may do" (W121c, W122): one 48 row per ability, its icon on a gray tile, and its
 * rule as a chip that opens a menu: Runs (green), Needs approval and Asks first (agent blue), Off (gray). Who
 * rules the account changes it here; everyone else sees the chips without the menu.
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

function RuleMenu({ ability, onChange, disabled }: { ability: Ability; onChange: (rule: Rule) => void; disabled: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${ability.label}: ${ruleLabel(ability.rule)}`}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-60"
      >
        <RuleChip rule={ability.rule} menu />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuRadioGroup value={ability.rule} onValueChange={(value) => onChange(value as Rule)}>
          {RULES.filter((rule) => ability.takes.includes(rule)).map((rule) => (
            <DropdownMenuRadioItem key={rule} value={rule} className={RULE_ITEM}>
              <RuleOption rule={rule} isDefault={rule === ability.default} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A menu item two lines high: a rule and what it does, or an account and whose it is. */
export const RULE_ITEM = "h-auto min-h-[30px] items-start py-1.5";

/** A rule in a rule menu: its icon, its name ("Default" beside the default) and what it does, in a line under it. */
export function RuleOption({ rule, isDefault = false }: { rule: Rule; isDefault?: boolean }) {
  const style = RULE_STYLE[rule];
  return (
    <span className="flex min-w-0 flex-1 items-start gap-2">
      <HugeiconsIcon icon={style.icon} strokeWidth={2} aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", style.iconClass)} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          {ruleLabel(rule)}
          {isDefault ? <span className="ml-auto text-xs text-muted-foreground">Default</span> : null}
        </span>
        <span className="text-xs text-muted-foreground">{ruleHint(rule)}</span>
      </span>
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
      { accountId: account.id, patch: { rules: { [ability.id]: rule === ability.default ? null : rule } } },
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
          <span className="flex w-31 shrink-0 justify-end">
            {account.canManage ? (
              <RuleMenu ability={ability} disabled={update.isPending} onChange={(rule) => change(ability, rule)} />
            ) : (
              <RuleChip rule={ability.rule} />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
