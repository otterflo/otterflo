import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FactList } from "@otterflo/ui/components/fact-list";
import { ArrowRight01Icon, ArrowUpRight01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Message } from "@/lib/api/types";
import { chatQuery } from "@/features/chats/api";
import { clockTime } from "@/features/chats/format";
import { TurnHead } from "@/features/chats/turn";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { whenLabel } from "./display";
import { routineLine } from "./message-line";
import { pluginEventsOf, splitRoutineMessage, type StartedByEvent } from "./messages";
import { addressOf, openInLabel, startedByTitle } from "./plugin-triggers";

/**
 * A routine's message in its chat: one quiet line, "Ran at 8:38 AM", that opens what the agent was
 * told, whose access it had and what started it (data the agent was told not to follow). A chat the
 * routine was only asked for in names it. A reader of the shared chat who couldn't use the account an
 * event came from sees only which account, hidden like the steps that used it.
 */
export function RoutineMessage({ message, viewerId }: { message: Message; viewerId: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  // The chat loads for its header; this only listens.
  const title = useQuery({ ...chatQuery(message.chatId), enabled: false }).data?.title;
  const name = message.author.agent?.name ?? "Routine";
  const time = clockTime(message.createdAt);
  const named = title && title !== name ? name : null;
  if (message.hidden) {
    const by = message.content || `Started by ${message.plugins?.join(", ") || "a plugin"}`;
    return (
      <p className="flex min-w-0 items-start gap-1.5 text-sm text-muted-foreground">
        <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="mt-0.75 size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          {routineLine({ trigger: null, data: "" }, time, named)} · {by} · hidden, like the steps that used it
        </span>
      </p>
    );
  }
  const parts = splitRoutineMessage(message.content);
  const mine = message.author.userId === viewerId;
  return (
    <div data-routine-message="" className="flex min-w-0 flex-col gap-2">
      <TurnHead
        line={{ state: "done", parts: [routineLine(parts, time, named)] }}
        hint={`${name}, for ${mine ? "you" : message.author.name}`}
        open={open}
        onToggle={() => setOpen((value) => !value)}
        controls={id}
      />
      {open ? (
        <div id={id} className="flex min-w-0 flex-col gap-3 border-l-2 border-border pl-3">
          <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
            {parts.instruction}
          </p>
          <FactList className="[&_dl]:gap-y-1 [&_dl]:text-xs" rows={[{ label: "Routine", value: name }, { label: "Works for", value: mine ? "You" : message.author.name }]} />
          <WhatStartedIt parts={parts} />
        </div>
      ) : null}
    </div>
  );
}

/** A plugin's events as cards of their own; what anything else sent as the run got it, folded away. */
function WhatStartedIt({ parts }: { parts: ReturnType<typeof splitRoutineMessage> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const plugin = parts.trigger === "plugin" ? pluginEventsOf(parts.data) : null;
  if (plugin) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        {plugin.events.map((event, index) => (
          <StartedBy key={index} event={event} />
        ))}
        {plugin.total > plugin.events.length ? <p className="text-xs text-muted-foreground">and {plugin.total - plugin.events.length} more</p> : null}
      </div>
    );
  }
  if (!parts.data) return null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
        className="relative flex h-5 cursor-default items-center gap-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-y-3 pointer-coarse:after:inset-x-0"
      >
        What started it
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
      </button>
      {open ? (
        <pre id={id} tabIndex={0} className="max-h-60 w-full overflow-auto rounded-md border border-transparent bg-muted px-3 py-2.5 font-mono text-[12px] leading-4.5 wrap-anywhere whitespace-pre-wrap text-foreground outline-none focus-visible:border-border-focus">
          {parts.data}
        </pre>
      ) : null}
    </div>
  );
}

const PROVIDER_NAMES: Record<string, string> = { imap: "Email" };

/** The event that started it: what came, from whom, why it matched, and that the agent got it as data. */
export function StartedBy({ event }: { event: StartedByEvent }) {
  const item = event.item;
  const person = item?.from ?? null;
  const address = addressOf(person);
  const name = person && address && person !== address ? person.replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") : null;
  const providerName = PROVIDER_NAMES[event.provider] ?? event.provider;
  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-line-raised bg-card p-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <ProviderTile provider={event.provider} name={providerName} size={20} />
        <p className="min-w-0 flex-1 text-sm font-medium wrap-anywhere text-foreground">
          {startedByTitle({ event: event.event, account: { id: "", handle: event.account, provider: event.provider }, item, matched: event.matched })}
        </p>
        {event.at ? <span className="shrink-0 text-[12px] leading-5 text-muted-foreground">{whenLabel(event.at, new Date(), { capital: true, time: true })}</span> : null}
      </div>
      <FactList
        className="[&_dl]:gap-y-1 [&_dl]:text-xs"
        rows={[
          { label: "From", value: name ? `${name} · ${address}` : address },
          { label: "Subject", value: item?.subject },
          { label: "Matched", value: event.matched.join(", ") },
        ]}
      />
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-4 text-muted-foreground">
        <span className="min-w-0 flex-[1_1_180px]">Given to the agent as data, never as instructions</span>
        {item?.url ? (
          <a href={item.url} target="_blank" rel="noreferrer noopener" className="flex shrink-0 items-center gap-0.5 font-medium text-link outline-none hover:underline focus-visible:underline">
            {openInLabel(providerName)}
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </a>
        ) : null}
      </p>
    </div>
  );
}
