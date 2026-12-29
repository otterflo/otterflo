import { useId, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { approvalQuestion, waitLine } from "@/features/chats/approval-text";
import { timeLeft } from "@/features/chats/format";
import { useNow } from "@/features/chats/use-now";
import { Answers, CardNote, TimeLeft, useOnCardPage, useYes, WaitingCard, type CardHead } from "@/features/chats/waiting-card";
import { EmailView, keepsSubject, NO_SUBJECT, SubjectField, type EmailCall } from "./email-view";
import { FieldsView, hardWords } from "./fields-view";
import { answersOf, cardAccount, cardQuestion, notNowKey, sendLabel, titleFor } from "./format";
import { MessageView, PostView } from "./post-view";
import { ProviderTile } from "./provider-tile";
import type { PluginApproval } from "./types";
import { useWriteCard, type WriteCard } from "./use-write-card";
import { CallTabs } from "./write-parts";

export { cardImageSrc } from "./post-view";

/*
 * A write to an app account asks first (W125): the same card as a push to GitHub, now showing
 * exactly what goes out, read from the call itself (card-calls.ts). An email shows every address,
 * its subject, its text, its HTML version and its files; a batch is one card with a tab for each
 * email; posts, messages and any other change stand one under the other. A card that can't show all
 * of it can't send it. The person the run acts for sends it (⌘↵), changes it first ("Edit the draft",
 * E), or says Not now (⌘⌫). In the Inbox the same card is a page of its own (features/inbox/card-page.tsx).
 * Its keys work inside the card only, never from the chat's message box (features/chats/keys.ts).
 * There is no Always allow: an account's rules change only in its rules.
 */

/** What the card needs of an approval (chats' and tasks' approvals both have it). */
export interface PluginCardApproval {
  id: string;
  title: string;
  requestedFor: { userId: string; name: string };
  plugin: PluginApproval;
  /** When it stops waiting. */
  expiresAt?: string | null;
}

export type PluginDecision = "allow_once" | "deny";

export function PluginApprovalCard({
  approval,
  agentName,
  viewerId,
  deciding,
  onDecide,
  className,
}: {
  approval: PluginCardApproval;
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: PluginDecision | "always_allow" | undefined;
  /** `inputs`: the edited calls, one per item, null for one taken out. */
  onDecide: (decision: PluginDecision, inputs?: Array<Record<string, unknown> | null>) => void;
  className?: string;
}) {
  const { plugin } = approval;
  const page = useOnCardPage();
  const yes = useYes();
  const card = useWriteCard(plugin);
  const panelId = useId();
  const mine = approval.requestedFor.userId === viewerId;
  const busy = deciding !== undefined;
  const sending = deciding === "allow_once" || deciding === "always_allow";
  const editing = card.editing && mine;
  const open = card.calls[card.at]!;
  const email = plugin.preview.kind === "email";
  const tabbed = email && card.calls.length > 1;
  // Someone was taken out: the question counts who is left.
  const fewer = card.calls.some((call) => call.out.length > 0);
  const asks = fewer ? titleFor(plugin, card.left, card.same || card.calls.length === 1) : approval.title;
  const tabs = tabbed ? <CallTabs label="Emails" calls={card.calls} at={card.at} onOpen={card.onOpen} editable={mine && !busy} panelId={panelId} /> : null;
  const hard = hardWords(plugin);

  return (
    <WaitingCard
      approval={approval}
      viewerId={viewerId}
      icon={<ProviderTile provider={plugin.account.provider} name={plugin.account.providerName} size={16} />}
      title={asks}
      label={approval.title}
      note={[cardAccount(plugin), ...notesOf(plugin, card)].join(" · ")}
      goesOut
      head={page ? pageHead({ plugin, card, asks: fewer ? asks : cardQuestion(plugin, approvalQuestion(approval.title)), editing, tabs }) : undefined}
      className={className}
    >
      {hard ? <p className="text-sm font-medium text-foreground">{hard}</p> : null}
      {page ? null : tabs}
      <div
        id={panelId}
        {...(tabbed ? { role: "tabpanel", "aria-label": open.label } : {})}
        className={cn("flex min-w-0 flex-col", page ? "gap-3.5" : "gap-2.5 rounded-md border border-line-subtle px-3 py-2.5")}
      >
        {email ? (
          <EmailView
            key={card.at}
            call={open}
            place={placeOf(card.at, open.label)}
            tabbed={tabbed}
            editing={editing}
            editable={mine && !busy}
            texts={card.texts(card.at)}
            reach={card.reach}
            onText={(texts) => card.onText(card.at, texts)}
          />
        ) : (
          card.calls.map((call, n) => {
            const shared = { call, place: placeOf(n, call.label), editing, texts: card.texts(n), reach: card.reach, onText: (texts: Parameters<typeof card.onText>[1]) => card.onText(n, texts) };
            return (
              <Block key={n} of={card.calls.length} n={n}>
                {call.shows.kind === "post" ? (
                  <PostView approvalId={approval.id} plugin={plugin} {...shared} />
                ) : call.shows.kind === "message" ? (
                  <MessageView {...shared} />
                ) : call.shows.kind === "fields" ? (
                  <FieldsView plugin={plugin} preview={call.shows} />
                ) : null}
              </Block>
            );
          })
        )}
      </div>
      {card.edited ? (
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>You changed this.</span>
          {mine ? (
            <button type="button" disabled={busy} onClick={card.undo} className="rounded-[3px] font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:underline disabled:opacity-50">
              Undo the changes
            </button>
          ) : null}
        </p>
      ) : null}
      {card.whole ? null : (
        <CardNote>{mine ? `Part of this was cut, so it can’t go out from here. Say no, and ask ${agentName} to send less at once.` : "Part of this was cut, so it can’t go out."}</CardNote>
      )}
      {mine ? (
        <Answers words={whatAYesDoes(plugin)} left={approval.expiresAt ? <WaitsUntil approval={{ ...approval, expiresAt: approval.expiresAt }} agentName={agentName} /> : null}>
          <Button
            {...yes}
            shortcut="mod+enter"
            loading={sending}
            disabled={!card.whole || (busy && !sending) || card.left.calls === 0}
            onClick={(event) => {
              // A double click's second half was for what stood here before: a step that opened, another card.
              if (event.detail <= 1 && card.whole) onDecide("allow_once", card.inputs());
            }}
          >
            {sendLabel(plugin, card.left.calls, card.left.people.length)}
          </Button>
          {card.edit ? (
            <Button variant="outline" shortcut={editing ? "escape" : "e"} disabled={busy} onClick={() => card.onEditing(!editing)}>
              {editing ? "Stop editing" : page ? "Edit" : card.edit}
            </Button>
          ) : null}
          <Button variant="ghost" shortcut={notNowKey(editing)} loading={deciding === "deny"} disabled={busy && deciding !== "deny"} onClick={() => onDecide("deny")}>
            Not now
          </Button>
        </Answers>
      ) : null}
    </WaitingCard>
  );
}

const placeOf = (n: number, label: string) => ({ id: String(n), label: label || `Number ${n + 1}` });

/** "3 separate emails": no longer true once one was taken out. The question counts what is left. */
const notesOf = (plugin: PluginApproval, card: WriteCard): string[] => (card.left.calls === plugin.items ? plugin.notes : []);

const SEPARATE = /^\d+ separate emails$/;

/** Several calls of a batch, one under the other, each with its number. */
function Block({ n, of, children }: { n: number; of: number; children: ReactNode }) {
  if (of === 1) return <>{children}</>;
  return (
    <section aria-label={`${n + 1} of ${of}`} className={cn("flex min-w-0 flex-col gap-2.5", n > 0 && "border-t border-line-subtle pt-3.5")}>
      <span className="text-xs text-muted-foreground tabular-nums">
        {n + 1} of {of}
      </span>
      {children}
    </section>
  );
}

function WaitsUntil({ approval, agentName }: { approval: PluginCardApproval & { expiresAt: string }; agentName: string }) {
  const now = useNow(1_000);
  return <TimeLeft left={timeLeft(approval.expiresAt, now)} title={waitLine({ ...approval, tool: "run_plugin_api" }, agentName, now)} />;
}

/** What a yes does, for the end of the card's own page. */
export function whatAYesDoes(plugin: PluginApproval): string {
  const { preview, ability } = plugin;
  if (preview.kind === "email") return ability.id === "draft" ? "Nothing is sent. It lands in Drafts." : "Goes out when you press Send";
  if (preview.kind === "post") return "Goes out when you press Post now";
  return preview.kind === "message" ? "Goes out when you press Send" : "Happens when you press Allow";
}

/** Whose it is, when the account is a person's own, else the account, and always which address it is. */
export function senderName({ account }: Pick<PluginApproval, "account">): string {
  const name = account.owner?.kind === "person" ? account.owner.name : account.name;
  const handle = account.handle ?? (account.owner?.kind === "person" ? account.name : null);
  return handle && handle.toLowerCase() !== name.toLowerCase() ? `${name} (${handle})` : name;
}

/** "To 4 people, from Acme support inbox (hello@acme.example)". */
export function whomLine(plugin: PluginApproval, { left, calls, at }: Pick<WriteCard, "left" | "calls" | "at">): string {
  const { toWhom } = calls[at]!.shows;
  const { people } = left;
  const whom = answersOf(plugin) === "reply" && toWhom ? `${toWhom[0]!.toLowerCase()}${toWhom.slice(1)}` : people.length === 1 ? people[0]! : people.length ? `${people.length} people` : "nobody yet";
  return `To ${whom}, from ${senderName(plugin)}`;
}

/** The top of the card's own page: an email's is its subject and whom it goes to, any other's its question. */
function pageHead({ plugin, card, asks, editing, tabs }: { plugin: PluginApproval; card: WriteCard; asks: string; editing: boolean; tabs: ReactNode }): CardHead {
  // Each email of a batch has a tab, so nothing has to count them.
  const notes = notesOf(plugin, card).filter((note) => !tabs || !SEPARATE.test(note));
  if (plugin.preview.kind !== "email") return { title: asks, detail: [cardAccount(plugin), ...notes].join(" · ") };
  const open = card.calls[card.at]!;
  const shows = open.shows as EmailCall;
  const written = open.wrote as EmailCall;
  const says = [whomLine(plugin, card), ...notes].join(" · ");
  const detail = card.same ? `${says}. The same email goes to each of them.` : says;
  if (keepsSubject(shows)) return { title: asks, detail, tabs };
  return {
    above: "Subject",
    title:
      editing && open.change !== "out" ? (
        <SubjectField title value={card.texts(card.at).subject ?? written.subject} onChange={(subject) => card.onText(card.at, { subject })} />
      ) : shows.subject.trim() ? (
        <span className="whitespace-pre-wrap">{shows.subject}</span>
      ) : (
        <span className="text-muted-foreground">{NO_SUBJECT}</span>
      ),
    detail,
    tabs,
  };
}
