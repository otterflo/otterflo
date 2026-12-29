import { useId, useState } from "react";
import { Card } from "@otterflo/ui/components/card";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { RulePicker, RuleRow } from "@otterflo/ui/components/rule-picker";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { SquareLock01Icon } from "@otterflo/ui/lib/icons";
import { RULES, type Rule } from "@otterflo/ui/lib/rule-words";
import { failureText } from "@/lib/http/failure-text";
import { useSetPolicyApp } from "../api";
import { allowedLine, choiceOf, countingPolicy, type GroupChoice, groupChoice, groupLine, TOOL_CHOICES, type ToolChoice, toolsPatch } from "../policy";
import type { AppApi, AppApiGroup, AppPolicy, ToolPolicy } from "../types";

/*
 * What the workspace decides about one app, for owners and admins: whether teams can use it, and
 * which of its tools' rules the workspace sets, for all reads, all changes or one tool. Every change
 * saves at once.
 */

type ToolsInput = Record<string, ToolPolicy | null>;

const takesOf = (api: AppApi): readonly Rule[] => api.takes ?? RULES;
/** At least "Always allow" would hold nothing back. */
const choiceTakes = (takes: readonly Rule[], choice: GroupChoice): readonly Rule[] => (choice === "floor" ? takes.filter((rule) => rule !== "allowed") : takes);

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
  const allowed = useId();
  const save = useSetPolicyApp(workspaceId);
  const send = (input: { allowed?: boolean; tools?: ToolsInput }, done?: string) =>
    save.mutate(
      { key: appKey, input },
      {
        onSuccess: () => (done ? toast.success(done) : undefined),
        onError: (error) => toast.error("Couldn’t change it", { description: failureText(error, "Try again in a moment.") }),
      },
    );
  const group = (title: string, items: AppApi[]) =>
    items.length ? <GroupRules title={title} items={items} tools={policy.tools} busy={save.isPending} onSend={(tools) => send({ tools })} /> : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 items-center gap-5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 id={allowed} className="text-sm font-medium text-foreground">
            Teams can use {appName}
          </h3>
          <p className="text-xs text-muted-foreground">{allowedLine({ mode: policy.mode, allowed: policy.allowed, accounts: policy.accounts, app: appName, workspace: workspaceName })}</p>
        </div>
        <Switch
          aria-labelledby={allowed}
          checked={policy.allowed}
          disabled={save.isPending}
          onCheckedChange={(next) => send({ allowed: next }, next ? `${appName} is allowed` : `${appName} is turned off`)}
        />
      </div>
      {group("Reads", apis.reads.items)}
      {group("Changes", apis.changes.items)}
    </div>
  );
}

const GROUP_CHOICES = [...TOOL_CHOICES, { value: "per_tool" as const, label: "Per tool", hint: "Each tool has a choice of its own" }];

/** Reads or Changes: one choice for every tool of it, or each tool its own. */
function GroupRules({ title, items, tools, busy, onSend }: { title: string; items: AppApi[]; tools: Record<string, ToolPolicy>; busy: boolean; onSend: (tools: ToolsInput) => void }) {
  const counting = Object.fromEntries(items.flatMap((item) => (tools[item.api] ? [[item.api, countingPolicy(tools[item.api], takesOf(item))!]] : [])));
  const current = groupChoice(
    items.map((item) => item.api),
    counting,
  );
  const [perTool, setPerTool] = useState(current.choice === "per_tool");
  const choice: GroupChoice = perTool ? "per_tool" : current.choice;
  const set = Object.keys(counting).length;
  const takes = RULES.filter((rule) => items.some((item) => takesOf(item).includes(rule)));
  const patchAll = (to: ToolChoice, rule: Rule | null) => onSend(toolsPatch(items.map((item) => ({ api: item.api, takes: takesOf(item) })), to, rule));
  return (
    <Card className="bg-transparent">
      <RuleRow label={title} note={groupLine(items.length, set)}>
        <WhoDecides
          label={`${title}: who decides`}
          value={choice}
          options={GROUP_CHOICES}
          disabled={busy}
          onChange={(value) => {
            setPerTool(value === "per_tool");
            if (value !== "per_tool") patchAll(value, current.rule);
          }}
        />
        {choice === "floor" || choice === "lock" ? <RulePicker label={`All ${title.toLowerCase()}`} value={current.rule} takes={choiceTakes(takes, choice)} disabled={busy} onPick={(rule) => patchAll(choice, rule)} /> : null}
      </RuleRow>
      {choice === "per_tool" ? items.map((item) => <ToolRow key={item.api} item={item} policy={counting[item.api] ?? null} busy={busy} onSend={onSend} />) : null}
    </Card>
  );
}

function ToolRow({ item, policy, busy, onSend }: { item: AppApi; policy: ToolPolicy | null; busy: boolean; onSend: (tools: ToolsInput) => void }) {
  const choice = choiceOf(policy);
  const takes = takesOf(item);
  return (
    <RuleRow label={item.title} data-rule={item.api}>
      <WhoDecides label={`${item.title}: who decides`} value={choice} options={TOOL_CHOICES} disabled={busy} onChange={(value) => onSend(toolsPatch([{ api: item.api, takes }], value, policy?.rule ?? null))} />
      {policy ? <RulePicker label={item.title} value={policy.rule} takes={choiceTakes(takes, choice)} disabled={busy} onPick={(rule) => onSend(toolsPatch([{ api: item.api, takes }], choice, rule))} /> : null}
    </RuleRow>
  );
}

function WhoDecides<T extends GroupChoice>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; hint: string }>;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  const now = options.find((option) => option.value === value)?.label ?? "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <ChoiceButton icon={value === "lock" ? SquareLock01Icon : undefined} aria-label={`${label}: ${now}`} className="shrink-0">
            {now}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuRadioGroup aria-label={label} value={value} onValueChange={(next: T) => next !== value && onChange(next)}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value} label={option.label} closeOnClick className="items-start py-1.5">
              <span className="min-w-0">
                <span className="block">{option.label}</span>
                <span className="block text-[12px] leading-4 text-muted-foreground">{option.hint}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
