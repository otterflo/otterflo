import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { composing } from "@otterflo/ui/lib/composing";
import { Add01Icon, Cancel01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { errorText, pluginAccountsQuery, pluginPreviewQuery } from "./api";
import { EVENT_ICONS, eventIcon } from "./bits";
import { cardIcon, ChoiceMenu, EditorCard, EditorLine, LineWords, RemoveButton } from "./editor-parts";
import {
  describePlugin,
  eventPhrase,
  FIELD_SPECS,
  fieldsFor,
  isKnownEvent,
  MAX_CONDITIONS,
  newCondition,
  newPluginTrigger,
  pluginInput,
  pluginProblem,
  withField,
  withTyped,
  type ConditionDraft,
  type PluginTriggerDraft,
} from "./plugin-triggers";
import type { PluginEvent, PluginTriggerAccount } from "./types";

type Folder = { teamId: string; projectId: string | null; name: string };

/** Adds what happens in an account: every account of its folder, and what can start a routine there. */
export function PluginPicker({
  workspaceId,
  folder,
  action,
  disabled,
  onPick,
}: {
  workspaceId: string;
  folder: Folder | null;
  action: "chat" | "task";
  disabled: boolean;
  onPick: (draft: PluginTriggerDraft) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const accounts = useQuery({ ...pluginAccountsQuery(workspaceId, folder ?? { teamId: "" }, action), enabled: open && Boolean(folder?.teamId) });
  const found = useMemo(() => {
    const words = query.trim().toLowerCase();
    const all = accounts.data?.accounts ?? [];
    return words ? all.filter((account) => [account.name, account.handle, account.providerName, ...account.events.map((event) => event.label)].join(" ").toLowerCase().includes(words)) : all;
  }, [accounts.data, query]);
  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const pick = (account: PluginTriggerAccount, event: PluginEvent) => {
    onPick(newPluginTrigger(account, event));
    toggle(false);
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger render={<Button variant="secondary" disabled={disabled} />}>
        <HugeiconsIcon icon={EVENT_ICONS["email.received"]} strokeWidth={1.75} data-icon="inline-start" />
        Email
      </PopoverTrigger>
      <PopoverContent align="start" className="w-88 max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0">
        <PopoverTitle className="sr-only">Start when an email arrives</PopoverTitle>
        <Command resetKey={query} className="flex max-h-96 flex-col">
          <CommandInput autoFocus aria-label="Find an account" placeholder="Find an account" value={query} onChange={(event) => setQuery(event.target.value)} />
          <CommandList aria-label={`Accounts ${folder?.name ?? "this folder"} can use`}>
            {accounts.isPending ? (
              <CommandEmpty>Loading</CommandEmpty>
            ) : !accounts.data ? (
              <CommandEmpty>
                {errorText(accounts.error)}
                <Button variant="secondary" className="mx-auto mt-3 flex" onClick={() => void accounts.refetch()}>
                  Try again
                </Button>
              </CommandEmpty>
            ) : !accounts.data.cloud ? (
              <CommandEmpty>Emails come through Otterflo Cloud. A server admin can link this server in Settings › Otterflo Cloud.</CommandEmpty>
            ) : found.length === 0 ? (
              <CommandEmpty>
                {query ? (
                  "No account by that name"
                ) : (
                  <>
                    No email account here yet. Connect one in{" "}
                    <Link {...at.plugins()} className="text-foreground underline underline-offset-2 outline-none hover:no-underline focus-visible:no-underline">
                      Plugins
                    </Link>
                    .
                  </>
                )}
              </CommandEmpty>
            ) : (
              found.map((account) => (
                <CommandGroup key={account.id} heading={<AccountHeading account={account} />}>
                  {account.usable
                    ? account.events.map((event) => (
                        <CommandItem key={event.event} value={`${account.id} ${event.event}`} icon={cardIcon(eventIcon(event.event))} description={event.hint} onSelect={() => pick(account, event.event)}>
                          {event.label}
                        </CommandItem>
                      ))
                    : null}
                </CommandGroup>
              ))
            )}
          </CommandList>
          <p className="shrink-0 border-t border-line-subtle px-3.5 py-2.5 text-xs text-muted-foreground">Works as you, with the mailbox's own rules. The email reaches the agent as data, never as instructions.</p>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** An account in the picker, and why it can't start anything here. */
function AccountHeading({ account }: { account: PluginTriggerAccount }) {
  return (
    <span className="flex min-w-0 items-start gap-2.5 font-normal">
      <ProviderTile provider={account.provider} name={account.providerName} size={16} className="mt-px" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{account.name ?? account.handle}</span>
        <span className="wrap-anywhere">{account.usable ? account.line : account.why}</span>
      </span>
    </span>
  );
}

/** What happens in an account: which one, what, only which of them, and how many that were lately. */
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
  folder: Folder | null;
  action: "chat" | "task";
  onChange: (draft: PluginTriggerDraft) => void;
  onRemove?: () => void;
  /** Say what's wrong, once the person tried to save. */
  showProblem: boolean;
}) {
  const accounts = useQuery({ ...pluginAccountsQuery(workspaceId, folder ?? { teamId: "" }, action), enabled: Boolean(folder?.teamId) });
  const usable = (accounts.data?.accounts ?? []).filter((account) => account.usable);
  const events = accounts.data?.accounts.find((account) => account.id === draft.accountId)?.events ?? [];
  const fields = fieldsFor(draft.event);
  // An account that is gone, or an event that is, starts nothing: that is so before anybody saves.
  const isGone = !draft.account || !isKnownEvent(draft.event);
  const setCondition = (key: string, next: ConditionDraft) => onChange({ ...draft, conditions: draft.conditions.map((condition) => (condition.key === key ? next : condition)) });
  const setEvent = (event: PluginEvent) => onChange({ ...draft, event, conditions: draft.conditions.filter((condition) => fieldsFor(event).some((spec) => spec.field === condition.field)) });
  const setAccount = (account: PluginTriggerAccount) => {
    const event = account.events.some((entry) => entry.event === draft.event) ? draft.event : account.events[0]!.event;
    onChange({ ...draft, accountId: account.id, account: { handle: account.handle, provider: account.provider, providerName: account.providerName }, event, conditions: event === draft.event ? draft.conditions : [] });
  };
  return (
    <EditorCard
      icon={cardIcon(eventIcon(draft.event))}
      title="Email"
      words={describePlugin(pluginInput(draft), draft.account?.handle ?? null)}
      actions={onRemove ? <RemoveButton label="Remove: Email" onClick={onRemove} /> : null}
      problem={showProblem || isGone ? pluginProblem(draft) : null}
    >
      <EditorLine label="When">
        <ChoiceMenu
          label="What happens"
          value={draft.event}
          items={(events.length ? events.map(({ event }) => event) : [draft.event]).map((event) => ({ value: event, label: eventPhrase(event) }))}
          onPick={setEvent}
        />
        <span className="flex min-w-0 items-center gap-1.5">
          <LineWords>at</LineWords>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <ChoiceButton aria-label={`The account: ${draft.account?.handle ?? "removed"}`} icon={draft.account ? <ProviderTile provider={draft.account.provider} name={draft.account.providerName} size={14} /> : undefined}>
                  {draft.account?.handle ?? "a removed account"}
                </ChoiceButton>
              }
            />
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Accounts {folder?.name ?? "this folder"} can use</DropdownMenuLabel>
                {usable.length === 0 ? <DropdownMenuItem disabled>{accounts.isPending ? "Loading" : "None"}</DropdownMenuItem> : null}
                {usable.map((account) => (
                  <DropdownMenuItem key={account.id} onClick={() => setAccount(account)}>
                    <ProviderTile provider={account.provider} name={account.providerName} size={16} />
                    <span className="min-w-0 flex-1 truncate">{account.name ?? account.handle}</span>
                    {account.id === draft.accountId ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Chosen" className="size-3.5" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </EditorLine>
      {draft.conditions.map((condition, index) => (
        <EditorLine key={condition.key} label={index === 0 ? "Only if" : "and"}>
          <ChoiceMenu label="What it looks at" value={condition.field} items={fields.map(({ field, label }) => ({ value: field, label }))} onPick={(field) => setCondition(condition.key, withField(condition, field))} />
          <span className={cn("min-w-0", AFTER_REMOVE)}>
            <ChoiceMenu
              label="How it compares"
              value={condition.op}
              items={FIELD_SPECS[condition.field].ops.map(({ op, label }) => ({ value: op, label }))}
              onPick={(op) => setCondition(condition.key, { ...condition, op })}
            />
          </span>
          {FIELD_SPECS[condition.field].values === "none" ? null : <Values condition={condition} onChange={(next) => setCondition(condition.key, next)} />}
          <span className="ml-auto">
            <RemoveButton label="Remove this condition" onClick={() => onChange({ ...draft, conditions: draft.conditions.filter((item) => item.key !== condition.key) })} />
          </span>
        </EditorLine>
      ))}
      {fields.length && draft.conditions.length < MAX_CONDITIONS ? (
        <EditorLine label={draft.conditions.length ? "" : "Only if"}>
          <Button variant="ghost" className="-ml-2.5 text-muted-foreground" onClick={() => onChange({ ...draft, conditions: [...draft.conditions, newCondition(draft.event)] })}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Add a condition
          </Button>
        </EditorLine>
      ) : null}
      {isGone ? null : <LatelyMatched workspaceId={workspaceId} draft={draft} />}
    </EditorCard>
  );
}

/** With little room the rest of a condition goes on under it, and what removes it stays at the end of its first line. */
const AFTER_REMOVE = "@max-[420px]/editor:order-1";

const PLACEHOLDERS = { domain: "acme.example", people: "riley@acme.example", words: "pricing, quote" } as const;

/** What a condition looks for: each a word, an address or a domain of its own, typed with Enter or a comma between them. */
function Values({ condition, onChange }: { condition: ConditionDraft; onChange: (condition: ConditionDraft) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const typing = condition.typing ?? "";
  const spec = FIELD_SPECS[condition.field];
  const isDomain = condition.op === "at" || condition.op === "not_at";
  const settle = () => {
    if (typing.trim()) onChange(withTyped(condition));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composing(event.nativeEvent)) return;
    const isEnter = event.key === "Enter" && !event.metaKey && !event.ctrlKey;
    if (isEnter || event.key === ",") {
      event.preventDefault();
      settle();
    } else if (event.key === "Backspace" && !typing && condition.values.length) {
      onChange({ ...condition, values: condition.values.slice(0, -1) });
    }
  };
  return (
    <div
      // A press beside the words is for the field too, as in any other.
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        field.current?.focus();
      }}
      className={cn("flex min-h-7 min-w-0 flex-1 basis-44 cursor-text flex-wrap items-center gap-1 rounded-md border border-input bg-field p-[3px] transition-colors focus-within:border-border-focus @max-[420px]/editor:basis-full", AFTER_REMOVE)}
    >
      {condition.values.map((value) => (
        <span key={value} className="flex min-h-5 min-w-0 cursor-default items-center gap-0.5 rounded-sm bg-chip pr-0.5 pl-1.5 text-xs text-foreground">
          <span className="min-w-0 wrap-anywhere">{value}</span>
          <button
            type="button"
            aria-label={`Remove ${value}`}
            onClick={() => {
              onChange({ ...condition, values: condition.values.filter((item) => item !== value) });
              field.current?.focus();
            }}
            className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:text-foreground focus-visible:bg-secondary-hover focus-visible:text-foreground"
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-2.5" />
          </button>
        </span>
      ))}
      <input
        ref={field}
        aria-label={`${spec.label}: ${isDomain ? "domains" : spec.values === "people" ? "addresses" : "words"}`}
        value={typing}
        onChange={(event) => onChange({ ...condition, typing: event.target.value })}
        onKeyDown={onKeyDown}
        onBlur={settle}
        spellCheck={false}
        autoComplete="off"
        placeholder={condition.values.length ? undefined : PLACEHOLDERS[isDomain ? "domain" : spec.values === "people" ? "people" : "words"]}
        // It takes a line of its own only while something is typed there.
        className={cn("h-5 flex-1 bg-transparent px-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground", condition.values.length ? "min-w-3 focus:min-w-20" : "min-w-20")}
      />
    </div>
  );
}

/** How many of the last days it would have started on, and which: whether the conditions say what was meant. */
function LatelyMatched({ workspaceId, draft }: { workspaceId: string; draft: PluginTriggerDraft }) {
  // A word half typed isn't asked about: each question reads the mailbox.
  const settledDraft = { ...draft, conditions: draft.conditions.map((condition) => ({ ...condition, typing: "" })) };
  const { accountId, event, conditions } = pluginInput(settledDraft);
  const isReady = !pluginProblem(settledDraft);
  const key = JSON.stringify([accountId, event, conditions]);
  const [asked, setAsked] = useState({ accountId, event, conditions });
  useEffect(() => {
    const timer = setTimeout(() => setAsked({ accountId, event, conditions }), 600);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({ ...pluginPreviewQuery(workspaceId, asked), enabled: isReady });
  const [isSeen, setSeen] = useState(false);
  const { supported, matches = 0, days = 7, items = [] } = preview.data ?? {};
  return (
    <div className="flex min-w-0 flex-col gap-1 pt-1 text-xs text-muted-foreground">
      {isReady && supported ? (
        <p>
          {matches ? `${matches.toLocaleString("en-US")} ${matches === 1 ? "email" : "emails"} from the last ${days} days would have started it` : `No email from the last ${days} days would have started it`}
          {items.length ? (
            <>
              {" · "}
              <button type="button" aria-expanded={isSeen} onClick={() => setSeen(!isSeen)} className="text-foreground underline underline-offset-2 outline-none hover:no-underline focus-visible:no-underline">
                {isSeen ? "Hide them" : "See them"}
              </button>
            </>
          ) : null}
        </p>
      ) : isReady && preview.isFetching ? (
        <p>Looking at the last 7 days</p>
      ) : null}
      {isReady && isSeen && items.length ? (
        <ul className="flex flex-col gap-1 py-1" aria-label="Emails that would have started it">
          {items.map((item, index) => (
            <li key={index} className="flex min-w-0 gap-1.5">
              <span className="max-w-[45%] shrink-0 truncate text-foreground">{item.from ?? "Someone"}</span>
              <span className="min-w-0 truncate">{item.subject ?? "No subject"}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p>Emails within a minute share one run.</p>
    </div>
  );
}
