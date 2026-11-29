import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  Delete02Icon,
  HugeiconsIcon,
  LockKeyIcon,
  Search01Icon,
  Shield01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { pluginAccountsQuery, pluginPreviewQuery } from "./api";
import { EVENT_ICONS, PLUGIN_ICON } from "./bits";
import {
  addValues,
  describePlugin,
  EVENT_PHRASES,
  FIELD_SPECS,
  fieldsFor,
  MAX_CONDITIONS,
  newCondition,
  newPluginTrigger,
  pluginInput,
  pluginProblem,
  withField,
  type ConditionDraft,
  type PluginTriggerDraft,
} from "./plugin-triggers";
import type { ConditionField, PluginEvent, PluginTriggerAccount } from "./types";

/*
 * Plugin triggers in the routine's form: W152's picker (accounts the routine's runs could use,
 * then what happens in one) and W153's card (the account and event, the "Only if" conditions on
 * what the item holds, the preview of the last 7 days, the batch note). Accounts the routine
 * couldn't use are shown locked, with why.
 */

const GROUP_LABELS: Record<string, string> = {
  email: "Email",
  dev_and_chat: "Dev and chat",
  social: "Social",
  ads: "Ads",
  analytics: "Analytics",
  commerce: "Commerce",
  more: "More",
};

/** The "Add · Plugin" chip and W152's picker under it. */
export function PluginPicker({
  workspaceId,
  folder,
  action,
  disabled,
  isNew,
  onPick,
}: {
  workspaceId: string;
  folder: { teamId: string; projectId: string | null; name: string } | null;
  action: "chat" | "task";
  disabled: boolean;
  /** No plugin trigger yet: the chip says New. */
  isNew: boolean;
  onPick: (draft: PluginTriggerDraft) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const accounts = useQuery({ ...pluginAccountsQuery(workspaceId, folder ?? { teamId: "" }, action), enabled: open && Boolean(folder?.teamId) });
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = accounts.data?.accounts ?? [];
    return q ? all.filter((account) => `${account.handle} ${account.providerName} ${account.events.map((event) => event.label).join(" ")}`.toLowerCase().includes(q)) : all;
  }, [accounts.data, query]);
  const current = list.find((account) => account.id === selected && account.usable) ?? list.find((account) => account.usable) ?? null;
  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelected(null);
    }
  }, [open]);
  const groups = useMemo(() => {
    const out = new Map<string, PluginTriggerAccount[]>();
    for (const account of list) out.set(account.group, [...(out.get(account.group) ?? []), account]);
    return [...out];
  }, [list]);
  const pick = (account: PluginTriggerAccount, event: PluginEvent) => {
    onPick(newPluginTrigger(account, event));
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className={cn(open ? "border-primary bg-tint text-primary hover:bg-tint" : "border-dashed")}
          />
        }
      >
        <HugeiconsIcon icon={PLUGIN_ICON} strokeWidth={1.75} data-icon="inline-start" />
        Plugin
        {isNew ? <span className="flex h-4 items-center rounded-[4px] bg-primary px-1.25 text-[10px] leading-3 font-semibold text-primary-foreground">New</span> : null}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-145 gap-0 overflow-hidden p-0">
        <PopoverTitle className="sr-only">Start when something happens in a plugin</PopoverTitle>
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3.5">
          <HugeiconsIcon icon={Search01Icon} strokeWidth={2} aria-hidden className="size-3.75 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            aria-label="Find a plugin account or event"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Start when something happens in…"
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] leading-4.5 text-foreground outline-none placeholder:text-muted-foreground"
          />
          <span className="shrink-0 text-2xs text-muted-foreground">Plugins {folder?.name ?? "this folder"} can use</span>
        </div>
        {accounts.isPending ? (
          <p className="px-4 py-6 text-xs text-muted-foreground">Loading plugins</p>
        ) : accounts.data && !accounts.data.cloud ? (
          <p className="px-4 py-6 text-xs text-muted-foreground">Plugin events come through Otterflo Cloud. A server admin can link this server in Settings › Otterflo Cloud.</p>
        ) : list.length === 0 ? (
          <p className="px-4 py-6 text-xs text-muted-foreground">
            {query ? "No plugin by that name." : "No plugin here sends events yet. Connect an email, Slack or Stripe account in Settings › Plugins."}
          </p>
        ) : (
          <div className="flex min-h-0">
            <div className="flex max-h-90 w-67.5 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-2" role="listbox" aria-label="Accounts">
              {groups.map(([group, members], index) => (
                <div key={group} className="flex flex-col gap-0.5">
                  <div className={cn("px-2 pb-1 text-2xs font-medium text-muted-foreground", index === 0 ? "pt-1.5" : "pt-2.5")}>{GROUP_LABELS[group] ?? group}</div>
                  {members.map((account) => {
                    const on = current?.id === account.id;
                    const row = (
                      <button
                        key={account.id}
                        type="button"
                        role="option"
                        aria-selected={on}
                        aria-disabled={!account.usable}
                        onMouseEnter={() => account.usable && setSelected(account.id)}
                        onFocus={() => account.usable && setSelected(account.id)}
                        onClick={() => account.usable && setSelected(account.id)}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none",
                          on ? "bg-tint" : "hover:bg-accent focus-visible:bg-accent",
                          !account.usable && "cursor-not-allowed opacity-55 hover:bg-transparent",
                        )}
                      >
                        <ProviderTile provider={account.provider} name={account.providerName} size={28} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className={cn("truncate text-[13px] leading-4.5 text-foreground", on && "font-medium")}>{account.handle}</span>
                          <span className="truncate text-2xs text-muted-foreground">{account.usable ? account.line : account.why}</span>
                        </span>
                        {on ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2.25} aria-hidden className="size-3 shrink-0 text-primary" /> : null}
                        {!account.usable ? <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-label="Locked" className="size-3.25 shrink-0 text-muted-foreground" /> : null}
                      </button>
                    );
                    return account.usable ? (
                      row
                    ) : (
                      <Tooltip key={account.id}>
                        <TooltipTrigger render={row} />
                        <TooltipContent>{account.why}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 p-2" role="listbox" aria-label="Events">
              {current ? (
                <>
                  <div className="truncate px-2 pt-1.5 pb-1 text-2xs font-medium text-muted-foreground">When, in {current.handle}</div>
                  {current.events.map((event) => (
                    <button
                      key={event.event}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => pick(current, event.event)}
                      className="group flex w-full items-center gap-2.5 rounded-md p-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-background">
                        <HugeiconsIcon icon={EVENT_ICONS[event.event]} strokeWidth={1.75} aria-hidden className="size-3.75 text-foreground" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[13px] leading-4.5 text-foreground group-hover:font-medium group-focus-visible:font-medium">{event.label}</span>
                        <span className="truncate text-2xs text-muted-foreground">{event.hint}</span>
                      </span>
                      <span className="hidden h-4.5 items-center rounded-[4px] bg-muted px-1 text-2xs font-medium text-muted-foreground group-hover:flex group-focus-visible:flex">↵</span>
                    </button>
                  ))}
                </>
              ) : (
                <p className="px-2 py-3 text-xs text-muted-foreground">Nothing here {folder?.name ?? "this folder"} can use.</p>
              )}
              <span className="min-h-4 flex-1" />
              <div className="flex items-start gap-2 border-t border-border px-2 pt-2.5 pb-1">
                <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />
                <p className="text-2xs leading-3.75 text-muted-foreground">
                  {current && current.group === "email"
                    ? "Runs as you, with the mailbox’s own rules. The email reaches the agent as data, never as instructions."
                    : "Runs as you, with the account’s own rules. What happened reaches the agent as data, never as instructions."}
                </p>
              </div>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const PILL = "flex h-7 items-center gap-1.5 rounded-md border border-border bg-background text-[13px] leading-4.5 text-foreground outline-none hover:bg-accent focus-visible:border-border-focus aria-expanded:border-border-focus";

/** W153's card: a plugin trigger with its account and event, its conditions, the preview and the batch note. */
export function PluginTriggerCard({
  workspaceId,
  draft,
  folder,
  action,
  onChange,
  onRemove,
  showProblem,
}: {
  workspaceId: string;
  draft: PluginTriggerDraft;
  folder: { teamId: string; projectId: string | null } | null;
  action: "chat" | "task";
  onChange: (draft: PluginTriggerDraft) => void;
  onRemove?: () => void;
  showProblem: boolean;
}) {
  const problem = showProblem ? pluginProblem(draft) : null;
  const accounts = useQuery({ ...pluginAccountsQuery(workspaceId, folder ?? { teamId: "" }, action), enabled: draft.open && Boolean(folder?.teamId) });
  const usable = (accounts.data?.accounts ?? []).filter((account) => account.usable);
  const fields = fieldsFor(draft.event);
  const setCondition = (key: string, next: ConditionDraft) => onChange({ ...draft, conditions: draft.conditions.map((condition) => (condition.key === key ? next : condition)) });
  const summary = describePlugin(draft, draft.account?.handle ?? null);
  return (
    <div className={cn("flex flex-col rounded-lg border bg-background", problem ? "border-destructive/50" : "border-border")}>
      <div className={cn("flex h-10 shrink-0 items-center gap-2.5 pr-2 pl-2.5", draft.open && "border-b border-border")}>
        <span className="flex size-5.5 shrink-0 items-center justify-center rounded-sm border border-border bg-muted">
          <HugeiconsIcon icon={PLUGIN_ICON} strokeWidth={2} aria-hidden className="size-3.25 text-foreground" />
        </span>
        <span className="text-[13px] leading-4.5 font-medium text-foreground">Plugin</span>
        <button
          type="button"
          onClick={() => onChange({ ...draft, open: !draft.open })}
          aria-expanded={draft.open}
          className="flex h-5.5 min-w-0 items-center gap-1.5 rounded-sm bg-tint px-2 text-xs font-medium text-primary outline-none hover:bg-tint-hover focus-visible:bg-tint-hover"
        >
          {!draft.open && draft.account ? <ProviderTile provider={draft.account.provider} name={draft.account.providerName} size={14} /> : null}
          <span className="truncate">{summary}</span>
        </button>
        <span className="flex-1" />
        {!draft.open ? (
          <button type="button" aria-label="Open this trigger" onClick={() => onChange({ ...draft, open: true })} className="flex size-6 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent">
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3.5" />
          </button>
        ) : null}
        {onRemove ? (
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Remove this plugin trigger" onClick={onRemove} />}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Remove</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      {draft.open ? (
        <>
          <div className="flex flex-col gap-2.5 p-3">
            <Line label="When">
              <DropdownMenu>
                <DropdownMenuTrigger render={<button type="button" aria-label="The account" className={cn(PILL, "px-1.5")} />}>
                  {draft.account ? <ProviderTile provider={draft.account.provider} name={draft.account.providerName} size={16} /> : null}
                  <span className="truncate">{draft.account?.handle ?? "A removed account"}</span>
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Accounts this routine can start on</DropdownMenuLabel>
                    {usable.length === 0 ? <DropdownMenuItem disabled>{accounts.isPending ? "Loading" : "None"}</DropdownMenuItem> : null}
                    {usable.map((account) => (
                      <DropdownMenuItem
                        key={account.id}
                        onClick={() => {
                          const event = account.events.some((entry) => entry.event === draft.event) ? draft.event : account.events[0]!.event;
                          onChange({ ...draft, accountId: account.id, account: { handle: account.handle, provider: account.provider, providerName: account.providerName }, event, conditions: event === draft.event ? draft.conditions : [] });
                        }}
                      >
                        <ProviderTile provider={account.provider} name={account.providerName} size={16} />
                        <span className="truncate">{account.handle}</span>
                        {account.id === draft.accountId ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="ml-auto size-3.5" /> : null}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger render={<button type="button" aria-label="What happens" className={cn(PILL, "pr-1.5 pl-2 font-medium text-primary")} />}>
                  <HugeiconsIcon icon={EVENT_ICONS[draft.event]} strokeWidth={2} aria-hidden className="size-3.25 text-primary" />
                  {EVENT_PHRASES[draft.event]}
                  <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuRadioGroup value={draft.event} onValueChange={(value) => onChange({ ...draft, event: value as PluginEvent, conditions: draft.conditions.filter((condition) => fieldsFor(value as PluginEvent).some((spec) => spec.field === condition.field)) })}>
                    {(accounts.data?.accounts.find((account) => account.id === draft.accountId)?.events ?? [{ event: draft.event, label: EVENT_PHRASES[draft.event], hint: "" }]).map((event) => (
                      <DropdownMenuRadioItem key={event.event} value={event.event} closeOnClick>
                        {event.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </Line>
            {draft.conditions.map((condition, index) => (
              <ConditionLine
                key={condition.key}
                label={index === 0 ? "Only if" : "and"}
                condition={condition}
                fields={fields.map((spec) => spec.field)}
                onChange={(next) => setCondition(condition.key, next)}
                onRemove={() => onChange({ ...draft, conditions: draft.conditions.filter((item) => item.key !== condition.key) })}
              />
            ))}
            {draft.conditions.length < MAX_CONDITIONS ? (
              <div className="flex items-center gap-1.5 pl-16">
                <button
                  type="button"
                  onClick={() => onChange({ ...draft, conditions: [...draft.conditions, newCondition(draft.event)] })}
                  className="flex items-center gap-1.5 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:underline"
                >
                  <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3" />
                  Add a condition
                </button>
                <span className="truncate text-xs text-muted-foreground">· {fields.map((spec) => spec.label).join(" · ")}</span>
              </div>
            ) : null}
          </div>
          <PreviewLine workspaceId={workspaceId} draft={draft} />
        </>
      ) : null}
      {problem ? <p className="border-t border-destructive/20 bg-destructive/6 px-3 py-1.5 text-xs text-destructive">{problem}</p> : null}
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-14 shrink-0 text-[13px] leading-4.5 text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function ConditionLine({
  label,
  condition,
  fields,
  onChange,
  onRemove,
}: {
  label: string;
  condition: ConditionDraft;
  fields: ConditionField[];
  onChange: (condition: ConditionDraft) => void;
  onRemove: () => void;
}) {
  const spec = FIELD_SPECS[condition.field];
  const op = spec.ops.find((entry) => entry.op === condition.op) ?? spec.ops[0]!;
  const [typing, setTyping] = useState("");
  const commit = () => {
    if (!typing.trim()) return;
    onChange(addValues(condition, typing));
    setTyping("");
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !typing && condition.values.length) {
      onChange({ ...condition, values: condition.values.slice(0, -1) });
    }
  };
  const domain = condition.op === "at" || condition.op === "not_at";
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[13px] leading-4.5 text-muted-foreground">{label}</span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label="Field" className="flex h-7 items-center gap-1 rounded-md border border-border bg-muted px-2 text-[13px] leading-4.5 font-medium text-foreground outline-none hover:bg-accent focus-visible:border-border-focus" />}>
          {spec.label}
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40">
          <DropdownMenuRadioGroup value={condition.field} onValueChange={(value) => onChange(withField(condition, value as ConditionField))}>
            {fields.map((field) => (
              <DropdownMenuRadioItem key={field} value={field} closeOnClick>
                {FIELD_SPECS[field].label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<button type="button" aria-label="How it compares" className={cn(PILL, "gap-1 px-2")} />}>
          {op.label}
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-36">
          <DropdownMenuRadioGroup value={condition.op} onValueChange={(value) => onChange({ ...condition, op: value as ConditionDraft["op"] })}>
            {spec.ops.map((entry) => (
              <DropdownMenuRadioItem key={entry.op} value={entry.op} closeOnClick>
                {entry.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {spec.values !== "none" ? (
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1 overflow-hidden rounded-md border border-border bg-background px-1 focus-within:border-border-focus">
          {condition.values.map((value) =>
            domain ? (
              <span key={value} className="flex h-5 shrink-0 items-center gap-1 px-1 font-mono text-xs text-foreground">
                {value}
                <button type="button" aria-label={`Remove ${value}`} onClick={() => onChange({ ...condition, values: condition.values.filter((item) => item !== value) })} className="text-muted-foreground hover:text-foreground">
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-2.5" />
                </button>
              </span>
            ) : (
              <span key={value} className="flex h-5 shrink-0 items-center gap-1 rounded-[4px] bg-muted px-1.5 text-xs text-foreground">
                {spec.values === "channels" ? `#${value}` : value}
                <button type="button" aria-label={`Remove ${value}`} onClick={() => onChange({ ...condition, values: condition.values.filter((item) => item !== value) })} className="text-muted-foreground hover:text-foreground">
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-2.5" />
                </button>
              </span>
            ),
          )}
          <input
            aria-label={`${spec.label} values`}
            value={typing}
            onChange={(event) => setTyping(event.target.value)}
            onKeyDown={onKey}
            onBlur={commit}
            spellCheck={false}
            placeholder={condition.values.length ? "" : domain ? "acme.example" : spec.values === "people" ? "riley@northwind.example" : spec.values === "channels" ? "#sales" : "pricing, quote"}
            className={cn("h-5 min-w-16 flex-1 bg-transparent px-1 text-xs text-foreground outline-none placeholder:text-muted-foreground/70", domain && "font-mono")}
          />
        </div>
      ) : (
        <span className="flex-1" />
      )}
      <button type="button" aria-label="Remove this condition" onClick={onRemove} className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent">
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" />
      </button>
    </div>
  );
}

/** W153's footer: how much of the last 7 days the trigger would have matched, and the batch note. */
function PreviewLine({ workspaceId, draft }: { workspaceId: string; draft: PluginTriggerDraft }) {
  const input = pluginInput(draft);
  const ready = Boolean(draft.account) && !pluginProblem(draft);
  // Typing settles for a moment before it reads the mailbox (the API keeps each count 5 minutes too).
  const [settled, setSettled] = useState(input);
  const key = JSON.stringify([input.accountId, input.event, input.conditions]);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(input), 600);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({ ...pluginPreviewQuery(workspaceId, { accountId: settled.accountId, event: settled.event, conditions: settled.conditions }), enabled: ready });
  const [seeing, setSeeing] = useState(false);
  const family = draft.event.split(".")[0];
  const noun = family === "email" ? "Emails" : family === "chat" ? "Messages" : "Events";
  const items = preview.data?.items ?? [];
  return (
    <div className="flex flex-col rounded-b-lg border-t border-border bg-sidebar">
      <div className="flex h-9 shrink-0 items-center gap-2.5 px-3">
        {preview.data?.supported ? (
          <>
            <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-hidden className={cn("size-3.25 shrink-0", preview.data.matches ? "text-success" : "text-muted-foreground")} />
            <span className="text-xs text-muted-foreground">
              {preview.data.matches === 0 ? `No emails from the last ${preview.data.days} days match` : `${preview.data.matches} ${preview.data.matches === 1 ? "email" : "emails"} from the last ${preview.data.days} days match`}
            </span>
            <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
          </>
        ) : ready && preview.isFetching ? (
          <>
            <span className="text-xs text-muted-foreground">Checking the last 7 days</span>
            <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
          </>
        ) : null}
        <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0 text-muted-foreground" />
        <span className="truncate text-xs text-muted-foreground">{noun} within a minute share one run</span>
        <span className="flex-1" />
        {preview.data?.supported && items.length ? (
          <button type="button" aria-expanded={seeing} onClick={() => setSeeing((value) => !value)} className="shrink-0 text-xs font-medium text-primary outline-none hover:underline focus-visible:underline">
            {seeing ? "Hide them" : "See them"}
          </button>
        ) : null}
      </div>
      {seeing && items.length ? (
        <ul className="flex flex-col border-t border-border px-3 py-1.5" aria-label="Emails that match">
          {items.map((item, index) => (
            <li key={index} className="flex h-6 items-center gap-2 text-xs">
              <span className="min-w-0 truncate text-foreground">{item.from ?? "Someone"}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">· “{item.subject ?? "No subject"}”</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
