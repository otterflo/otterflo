import { useId, useState, type ReactNode } from "react";
import { HugeiconsIcon, ArrowDown01Icon, ArrowRight01Icon, ArrowUpRight01Icon, LockKeyIcon, Shield01Icon } from "@otterflo/ui/lib/icons";
import type { Message } from "@/lib/api/types";
import { ChatLine, ForChip, LineHeader } from "@/features/chats/chat-lines";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { RoutineTile, TRIGGER_ICONS } from "./bits";
import { FIRING_KIND_WORDS, whenLabel } from "./display";
import { pluginEventsOf, splitRoutineMessage, type StartedByEvent } from "./messages";
import { addressOf, openInLabel, startedByTitle } from "./plugin-triggers";

/**
 * A routine's message in its chat: the routine's mark and name for its owner, what fired it, the
 * instruction, and the trigger's data folded away (it is data the agent was told not to follow).
 * A plugin event's run opens with that event (W155): who sent it, its subject, why it matched,
 * given to the agent as data. A reader of the shared chat who couldn't use the account sees only
 * which account, hidden like the steps that used it.
 */
export function RoutineMessage({ message, viewerId }: { message: Message; viewerId: string }) {
  const parts = splitRoutineMessage(message.content);
  const [open, setOpen] = useState(false);
  const id = useId();
  const name = message.author.agent?.name ?? "Routine";
  const plugin = parts.trigger === "plugin" ? pluginEventsOf(parts.data) : null;
  if (message.hidden) {
    return (
      <ChatLine mark={<RoutineTile />}>
        <LineHeader name={name} at={message.createdAt}>
          <ForChip name={message.author.name} isViewer={message.author.userId === viewerId} />
        </LineHeader>
        <div className="flex min-h-10 items-center gap-2.5 rounded-lg border border-dashed border-border-focus bg-background px-3 py-2">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">
            {message.content || `Started by ${message.plugins?.join(", ") ?? "a plugin"}`} · hidden, like the steps that used it
          </span>
        </div>
      </ChatLine>
    );
  }
  return (
    <ChatLine mark={<RoutineTile />}>
      <LineHeader name={name} at={message.createdAt}>
        <ForChip name={message.author.name} isViewer={message.author.userId === viewerId} />
        {parts.trigger ? (
          <span className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
            <HugeiconsIcon icon={TRIGGER_ICONS[parts.trigger]} strokeWidth={2} aria-hidden className="size-3" />
            {FIRING_KIND_WORDS[parts.trigger]}
          </span>
        ) : null}
      </LineHeader>
      <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{parts.instruction}</p>
      {plugin ? (
        <div className="flex flex-col gap-1.5">
          {plugin.events.map((event, index) => (
            <StartedBy key={index} event={event} />
          ))}
          {plugin.total > plugin.events.length ? <p className="text-xs text-muted-foreground">and {plugin.total - plugin.events.length} more</p> : null}
        </div>
      ) : parts.data ? (
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((value) => !value)}
            className="flex h-5 items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
          >
            <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
            What started it
          </button>
          {open ? (
            <pre id={id} className="max-h-60 w-full overflow-auto rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs leading-4.5 whitespace-pre-wrap text-foreground">
              {parts.data}
            </pre>
          ) : null}
        </div>
      ) : null}
    </ChatLine>
  );
}

const PROVIDER_NAMES: Record<string, string> = { gmail: "Gmail", microsoft: "Outlook", imap: "Email", slack: "Slack", discord: "Discord", stripe: "Stripe", shopify: "Shopify" };

/** W155's "Started by" card: the event, who and what, why it matched, and that the agent got it as data. */
export function StartedBy({ event }: { event: StartedByEvent }) {
  const item = event.item;
  const person = item?.from ?? null;
  const address = addressOf(person);
  const name = person && address && person !== address ? person.replace(/\s*<[^>]+>$/, "").replace(/^"|"$/g, "") : null;
  const chat = event.event.startsWith("chat.");
  const providerName = PROVIDER_NAMES[event.provider] ?? event.provider;
  return (
    <div className="flex max-w-[640px] flex-col overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-2.5">
        <ProviderTile provider={event.provider} name={providerName} size={28} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-2xs font-medium text-muted-foreground">Started by</span>
          <span className="truncate text-[13px] leading-4.5 font-semibold text-foreground">
            {startedByTitle({ event: event.event, account: { id: "", handle: event.account, provider: event.provider }, item, matched: event.matched })}
          </span>
        </span>
        {event.at ? <span className="shrink-0 text-xs text-muted-foreground">{whenLabel(event.at, new Date(), { capital: true, time: true })}</span> : null}
      </div>
      {item ? (
        <dl className="flex flex-col gap-1.5 pr-3.5 pb-3 pl-13">
          {person ? (
            <Row label={chat ? "By" : "From"}>
              {name ? `${name} · ${address}` : address}
              {chat ? ` · ${event.account}` : ""}
            </Row>
          ) : null}
          {item.subject ? (
            <Row label="Subject">
              <span className="font-medium">{item.subject}</span>
            </Row>
          ) : null}
          {chat && item.text ? <Row label="Message">“{item.text}”</Row> : null}
          {event.matched.length ? (
            <div className="flex items-center gap-2.5">
              <dt className="w-14 shrink-0 text-xs text-muted-foreground">Matched</dt>
              <dd className="flex flex-wrap gap-1.5">
                {event.matched.map((reason) => (
                  <span key={reason} className="flex h-5 items-center rounded-[4px] bg-tint px-1.5 text-2xs font-medium text-primary">
                    {reason}
                  </span>
                ))}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <div className="flex h-8.5 shrink-0 items-center gap-2 border-t border-border bg-sidebar px-3.5">
        <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="size-3.25 shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate text-xs text-muted-foreground">Given to the agent as data, never as instructions</span>
        {item?.url ? (
          <a href={item.url} target="_blank" rel="noreferrer noopener" className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-primary outline-none hover:underline focus-visible:underline">
            {openInLabel(event.provider, providerName)}
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </a>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <dt className="w-14 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-xs break-words text-foreground">{children}</dd>
    </div>
  );
}
