import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, HugeiconsIcon, LockIcon, PencilEdit02Icon, Shield01Icon, ViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { Segmented } from "@/features/settings/segmented";
import { useSetPolicyApp } from "../api";
import { RULES } from "../abilities";
import { allowedLine, CHOICE_HINT, choiceOf, type GroupChoice, groupChoice, groupLine, TOOL_CHOICES, type ToolChoice, toolsPatch } from "../policy";
import { RuleToggle } from "../rules";
import type { AppApi, AppApiGroup, AppPolicy, Rule, ToolPolicy } from "../types";
import { discoverAt } from "./routes";

/*
 * P18's "Workspace policy" panel at the top of an app's page, for owners and admins: whether teams
 * can use the app (Allowed / Not allowed), and its tool rules: each account decides ("Teams
 * decide"), or the workspace sets some, per group (Reads, Changes) or per tool, as a floor ("At
 * least") or a lock ("Locked"). Every change saves at once (`PUT …/plugin-policy/apps/:key`).
 */

type ToolsInput = Record<string, ToolPolicy | null>;

const takesOf = (api: AppApi): readonly Rule[] => api.takes ?? RULES;
/** A floor at Runs holds nothing back: floors start at Needs approval. */
const choiceTakes = (takes: readonly Rule[], choice: ToolChoice): Rule[] => (choice === "floor" ? takes.filter((rule) => rule !== "allowed") : [...takes]);

export function WorkspacePolicyPanel({
  workspaceId,
  workspaceName,
  appKey,
  appName,
  policy,
  apis,
}: {
  workspaceId: string;
  workspaceName: string;
  appKey: string;
  appName: string;
  policy: AppPolicy;
  apis: { reads: AppApiGroup; changes: AppApiGroup };
}) {
  const save = useSetPolicyApp(workspaceId);
  const held = policy.locked + policy.floors;
  const [setSome, setSetSome] = useState(held > 0);
  const send = (input: { allowed?: boolean; tools?: ToolsInput }, done?: string) =>
    save.mutate(
      { key: appKey, input },
      {
        onSuccess: () => (done ? toast.success(done) : undefined),
        onError: (error) => toast.error("Couldn't change the policy", { description: error instanceof Error ? error.message : undefined }),
      },
    );
  const all = [...apis.reads.items, ...apis.changes.items];
  const showRules = setSome || held > 0;

  return (
    <section aria-label="Workspace policy" className="flex flex-col overflow-hidden rounded-[10px] border border-border bg-background">
      <header className="flex min-h-11 items-center gap-2 border-b border-border bg-sidebar px-4">
        <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-foreground" />
        <h2 className="text-sm font-semibold text-foreground">Workspace policy</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">Only owners and admins see this</span>
        <Link {...discoverAt.policy()} search={{}} className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          All plugin policies
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
        </Link>
      </header>
      <PanelRow
        title={`Teams can use ${appName}`}
        line={allowedLine({ mode: policy.mode, allowed: policy.allowed, accounts: policy.accounts, app: appName, workspace: workspaceName })}
      >
        <Segmented
          label={`Teams can use ${appName}`}
          value={policy.allowed ? "allowed" : "off"}
          options={[
            { value: "allowed", label: "Allowed" },
            { value: "off", label: "Not allowed" },
          ]}
          disabled={save.isPending}
          onChange={(value) => send({ allowed: value === "allowed" }, value === "allowed" ? `${appName} is allowed` : `${appName} is turned off`)}
        />
      </PanelRow>
      <PanelRow title="Tool rules" line="Lock a rule for every account, set the least it may be, or leave it to whoever manages each account." last={!showRules}>
        <Segmented
          label="Tool rules"
          value={showRules ? "some" : "teams"}
          options={[
            { value: "teams", label: "Teams decide" },
            { value: "some", label: "Set some" },
          ]}
          disabled={save.isPending}
          onChange={(value) => {
            if (value === "some") return setSetSome(true);
            setSetSome(false);
            if (held > 0) send({ tools: toolsPatch(all.map((api) => ({ api: api.api, takes: takesOf(api) })), "teams", null) });
          }}
        />
      </PanelRow>
      {showRules ? (
        <div className="flex flex-col gap-3 px-4 pb-4">
          <GroupRules title="Reads" icon={ViewIcon} group={apis.reads} tools={policy.tools} busy={save.isPending} onSend={(tools) => send({ tools })} />
          <GroupRules title="Changes" icon={PencilEdit02Icon} group={apis.changes} tools={policy.tools} busy={save.isPending} onSend={(tools) => send({ tools })} />
        </div>
      ) : null}
    </section>
  );
}

function PanelRow({ title, line, last = false, children }: { title: string; line: string; last?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-4 px-4 py-3", !last && "border-b border-border")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{line}</p>
      </div>
      {children}
    </div>
  );
}

const GROUP_CHOICES: ReadonlyArray<{ value: GroupChoice; label: string }> = [...TOOL_CHOICES, { value: "per_tool", label: "Per tool" }];

/** Reads or Changes: one choice for every tool of it, or each tool its own ("Per tool"). */
function GroupRules({
  title,
  icon,
  group,
  tools,
  busy,
  onSend,
}: {
  title: string;
  icon: typeof ViewIcon;
  group: AppApiGroup;
  tools: Record<string, ToolPolicy>;
  busy: boolean;
  onSend: (tools: ToolsInput) => void;
}) {
  const items = group.items;
  const current = groupChoice(
    items.map((item) => item.api),
    tools,
  );
  const [perTool, setPerTool] = useState(current.choice === "per_tool");
  if (!items.length) return null;
  const choice: GroupChoice = perTool ? "per_tool" : current.choice;
  const set = items.filter((item) => tools[item.api]).length;
  const takes = RULES.filter((rule) => items.some((item) => takesOf(item).includes(rule)));
  const patchAll = (to: ToolChoice, rule: Rule | null) => onSend(toolsPatch(items.map((item) => ({ api: item.api, takes: takesOf(item) })), to, rule));
  return (
    <div className="flex flex-col overflow-hidden rounded-[10px] border border-border">
      <div className="flex min-h-12 items-center gap-2 px-3">
        <HugeiconsIcon icon={icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-foreground" />
        <h4 className="text-xs font-semibold text-foreground">{title}</h4>
        <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-muted-foreground">{groupLine(items.length, set)}</span>
        <ChoiceSelect
          label={`${title}: who sets the rule`}
          value={choice}
          options={GROUP_CHOICES}
          disabled={busy}
          onChange={(value) => {
            if (value === "per_tool") return setPerTool(true);
            setPerTool(false);
            patchAll(value, current.rule);
          }}
        />
        <span className="flex w-[116px] shrink-0 justify-end">
          {choice === "floor" || choice === "lock" ? (
            <RuleToggle value={current.rule} takes={choiceTakes(takes, choice)} label={`Every ${title.toLowerCase().replace(/s$/, "")}`} disabled={busy} onPick={(rule) => patchAll(choice, rule)} />
          ) : (
            <span aria-hidden className="pr-2 text-muted-foreground">
              —
            </span>
          )}
        </span>
      </div>
      {choice === "per_tool" ? (
        <ul className="flex flex-col border-t border-border">
          {items.map((item) => (
            <ToolRow key={item.api} item={item} policy={tools[item.api] ?? null} busy={busy} onSend={onSend} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ToolRow({ item, policy, busy, onSend }: { item: AppApi; policy: ToolPolicy | null; busy: boolean; onSend: (tools: ToolsInput) => void }) {
  const choice = choiceOf(policy);
  const takes = takesOf(item);
  return (
    <li className="flex min-h-12 items-center gap-3 border-b border-border px-3 last:border-b-0">
      <span title={item.api} className="min-w-0 flex-1 truncate text-xs text-foreground">
        {item.title}
      </span>
      <span className="hidden shrink-0 text-[12px] leading-4 text-muted-foreground @3xl:inline">{CHOICE_HINT[choice]}</span>
      <ChoiceSelect
        label={`${item.title}: who sets the rule`}
        value={choice}
        options={TOOL_CHOICES}
        disabled={busy}
        onChange={(value) => onSend(toolsPatch([{ api: item.api, takes }], value, policy?.rule ?? null))}
      />
      <span className="flex w-[116px] shrink-0 justify-end">
        <RuleToggle
          value={policy?.rule ?? null}
          takes={choiceTakes(takes, choice === "teams" ? "lock" : choice)}
          label={item.title}
          disabled={busy || choice === "teams"}
          onPick={(rule) => (choice === "teams" ? undefined : onSend(toolsPatch([{ api: item.api, takes }], choice, rule)))}
        />
      </span>
    </li>
  );
}

function ChoiceSelect<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => next && onChange(next as T)} items={Object.fromEntries(options.map((option) => [option.value, option.label]))}>
      <SelectTrigger size="sm" aria-label={label} className="w-[120px] shrink-0">
        <SelectValue>
          {(current: string) => (
            <span className="flex items-center gap-1.5">
              {current === "lock" ? <HugeiconsIcon icon={LockIcon} strokeWidth={2} aria-hidden className="size-3" /> : null}
              {options.find((option) => option.value === current)?.label ?? ""}
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
