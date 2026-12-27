import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowRight01Icon,
  HugeiconsIcon,
  Key01Icon,
  LockKeyIcon,
  Message01Icon,
  Tick02Icon,
  UnavailableIcon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { accessRequestsApi, NOTE_MAX_LENGTH } from "@/features/chats/access-requests";
import { chatKeys, chatMembersQuery, chatsApi, type ChatAccess } from "@/features/chats/api";
import { clockTime, firstName, isToday, timeAgo } from "@/features/chats/format";
import { PlaceList } from "@/features/chats/hidden-line";
import { hiddenPlaces } from "@/features/chats/hidden-text";
import { accessInboxApi, accessOutcome, accessTitle, type InboxAccessEntry } from "./access";
import type { InboxItem } from "./use-inbox";

/*
 * Requests for access in the Inbox (W46): someone asks to view or reply in a chat the person
 * answers for. The selected one opens with the asker's note and what their own access would
 * show; Approve reply (⌘↵), Approve view (⌥⌘↵ when they asked to reply) and Deny (⌘⌫, with an
 * optional note back). A denial of the person's own request waits until they mark it done.
 */

export type AccessItem = Extract<InboxItem, { kind: "access_request" | "access_denied" }>;

export function isAccessItem(item: InboxItem): item is AccessItem {
  return item.kind === "access_request" || item.kind === "access_denied";
}

export const ACCESS_SHORTCUTS = { approve: "mod+enter", approveView: "alt+mod+enter", deny: "mod+backspace" } as const;

/** The asker (or, for a denial, who said no) with a small key or lock on their avatar. */
function AccessMark({ entry, dim }: { entry: InboxAccessEntry; dim?: boolean }) {
  const name = entry.kind === "access_request" ? entry.request.requester.name : (entry.request.answeredBy?.name ?? entry.chat.creator.name);
  return (
    <span className={cn("relative size-7 shrink-0", dim && "opacity-60")} aria-hidden>
      <Avatar className="size-7">
        <AvatarFallback className="bg-background text-[10px] leading-3">{initials(name)}</AvatarFallback>
      </Avatar>
      <span
        className={cn(
          "absolute top-4 left-4 flex size-4 items-center justify-center rounded-[5px] border-2 border-muted",
          entry.kind === "access_request" ? "bg-primary text-primary-foreground" : "bg-foreground text-background",
        )}
      >
        <HugeiconsIcon icon={entry.kind === "access_request" ? Key01Icon : LockKeyIcon} strokeWidth={3} className="size-2" />
      </span>
    </span>
  );
}

/** "Access request › [chat] Accounts likely to churn · your chat". */
function AccessCrumbs({ entry, people }: { entry: InboxAccessEntry; people?: number | null }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">{entry.kind === "access_request" ? "Access request" : "Your request"}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      <HugeiconsIcon icon={Message01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      {entry.chat.title ? (
        <span className="truncate font-medium text-foreground">{entry.chat.title}</span>
      ) : (
        <span className="truncate">{firstName(entry.chat.creator.name) || "Someone"}'s chat</span>
      )}
      {entry.kind === "access_request" && entry.chat.title ? (
        <span className="shrink-0">· your chat{people ? ` · ${people} people` : ""}</span>
      ) : null}
    </span>
  );
}

/** A collapsed access row: waiting (a badge) or handled (how it ended). */
export function AccessRow({
  item,
  selected,
  handled,
  viewerId,
  onSelect,
  onOpen,
}: {
  item: AccessItem;
  selected: boolean;
  handled: boolean;
  viewerId: string;
  onSelect: () => void;
  onOpen: () => void;
}) {
  const outcome = accessOutcome(item.entry, viewerId);
  return (
    <div
      role="listitem"
      data-inbox-key={item.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      <AccessMark entry={item.entry} dim={handled} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>
          {accessTitle(item.entry, handled)}
        </span>
        <AccessCrumbs entry={item.entry} />
      </div>
      <span className="flex w-35 shrink-0 items-center gap-1.25">
        {handled ? (
          <>
            <HugeiconsIcon
              icon={outcome.tone === "approved" ? Tick02Icon : outcome.tone === "denied" ? UnavailableIcon : Tick02Icon}
              strokeWidth={2}
              aria-hidden
              className={cn("size-3.5 shrink-0", outcome.tone === "approved" ? "text-success" : "text-muted-foreground")}
            />
            <span className="truncate text-xs text-foreground">{outcome.text}</span>
          </>
        ) : (
          <span className="flex h-4.5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">
            {item.kind === "access_request" ? "Access" : "Denied"}
          </span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

function Quote({ children }: { children: ReactNode }) {
  return (
    <span className="flex gap-2.5">
      <span className="w-0.5 shrink-0 rounded-[1px] bg-border" />
      <span className="text-sm text-foreground">{children}</span>
    </span>
  );
}

/** "With their own access Blake would see": everything, or which parts stay hidden. */
function WouldSee({ entry }: { entry: InboxAccessEntry }) {
  const requester = entry.request.requester;
  // The share check is the creator's: an owner or admin answering for a creator who left can't run it.
  const check = useQuery({
    queryKey: ["chats", entry.chat.id, "share-check", [requester.userId]],
    queryFn: () => chatsApi.shareCheck(entry.chat.id, [requester.userId]),
    enabled: Boolean(entry.chat.title && requester.userId),
    retry: false,
    staleTime: 30_000,
  });
  if (!check.data) return null;
  const person = check.data.people.find((item) => item.userId === requester.userId);
  const places = hiddenPlaces(
    person?.hidden.map((folder) => folder.name),
    person?.dataSources?.map((source) => source.name),
    person?.plugins?.map((account) => account.name),
  );
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-border px-3 py-2 text-xs">
      <span className="text-muted-foreground">With their own access {firstName(requester.name)} would see</span>
      {places.length === 0 ? (
        <span className="flex items-center gap-1.25 text-foreground">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-hidden className="size-3.5 text-success" />
          Everything in it
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-1.25">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
          <span className="text-muted-foreground">Parts that used</span>
          <PlaceList places={places} />
          <span className="text-muted-foreground">stay hidden</span>
        </span>
      )}
    </div>
  );
}

/** The selected request: the note, what they'd see, and the answers (W46). */
export function ExpandedAccessRequest({
  item,
  onAnswered,
  onOpen,
}: {
  item: AccessItem;
  /** After an answer: the next item takes the selection. */
  onAnswered: () => void;
  onOpen: () => void;
}) {
  const { entry } = item;
  const request = entry.request;
  const queryClient = useQueryClient();
  const platform = useKbdPlatform();
  const [busy, setBusy] = useState<"reply" | "view" | "deny" | null>(null);
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState("");
  const members = useQuery({ ...chatMembersQuery(entry.chat.id), enabled: Boolean(entry.chat.title), retry: false });
  const people = members.data ? members.data.members.length + 1 : null;
  const requester = firstName(request.requester.name) || "them";

  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: ["workspaces"] as const, predicate: (query) => query.queryKey.includes("access-requests") });
    void queryClient.invalidateQueries({ queryKey: chatKeys.chatMembers(entry.chat.id) });
  };
  const run = async (what: "reply" | "view" | "deny", work: () => Promise<unknown>, done: string) => {
    setBusy(what);
    try {
      await work();
      toast.success(done);
      onAnswered();
    } catch (error) {
      // Withdrawn, answered elsewhere or expired: the list catches up.
      toast.error(isApiError(error, "conflict") ? "This request isn't open any more" : "Couldn't answer the request", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusy(null);
      settle();
    }
  };
  const approve = (grant: ChatAccess) =>
    void run(grant, () => accessRequestsApi.approve(request.chatId, request.id, grant), `${requester} can ${grant} now`);
  const deny = (event?: FormEvent) => {
    event?.preventDefault();
    void run("deny", () => accessRequestsApi.deny(request.chatId, request.id, note), `You said no to ${requester}`);
  };

  return (
    <div role="listitem" data-inbox-key={item.key} aria-selected className="flex items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <AccessMark entry={entry} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <button type="button" onClick={onOpen} className="truncate text-left text-sm font-semibold text-foreground outline-none hover:underline focus-visible:underline">
              {accessTitle(entry, false)}
            </button>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(request.createdAt)}</span>
          </div>
          <AccessCrumbs entry={entry} people={people} />
        </div>
        <div className="flex flex-col rounded-md border border-border bg-background">
          <div className="px-3 py-2.5">
            {request.note ? <Quote>{request.note}</Quote> : <span className="text-sm text-muted-foreground">No note.</span>}
          </div>
          <WouldSee entry={entry} />
        </div>
        {denying ? (
          <form onSubmit={deny} className="flex items-center gap-2">
            <Input
              autoFocus
              aria-label={`A note for ${requester}, optional`}
              placeholder={`Tell ${requester} why (optional)`}
              value={note}
              maxLength={NOTE_MAX_LENGTH}
              disabled={busy !== null}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                // Held down, the ⌘⌫ that opened this field would deny before a word is typed.
                if (!note && !event.repeat && matchesShortcut(event.nativeEvent, ACCESS_SHORTCUTS.deny, platform)) {
                  event.preventDefault();
                  deny();
                }
              }}
              className="h-7 min-w-0 flex-1 bg-background"
            />
            <Button type="button" variant="ghost" shortcut="escape" disabled={busy !== null} onClick={() => setDenying(false)}>
              Cancel
            </Button>
            <KeyTooltip keys="enter">
              <Button type="submit" variant="destructive" loading={busy === "deny"}>
                Deny
              </Button>
            </KeyTooltip>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <span className="truncate text-xs text-muted-foreground">You can change it later in Share.</span>
            <span className="flex-1" />
            <Button variant="ghost" shortcut={ACCESS_SHORTCUTS.deny} disabled={busy !== null} onClick={() => setDenying(true)}>
              Deny
            </Button>
            {request.access === "reply" ? (
              <>
                <Button variant="outline" shortcut={ACCESS_SHORTCUTS.approveView} loading={busy === "view"} disabled={busy !== null && busy !== "view"} onClick={() => approve("view")}>
                  <HugeiconsIcon icon={ViewIcon} strokeWidth={1.75} data-icon="inline-start" />
                  Approve view
                </Button>
                <Button shortcut={ACCESS_SHORTCUTS.approve} loading={busy === "reply"} disabled={busy !== null && busy !== "reply"} onClick={() => approve("reply")}>
                  <HugeiconsIcon icon={Message01Icon} strokeWidth={1.75} data-icon="inline-start" />
                  Approve reply
                </Button>
              </>
            ) : (
              <Button shortcut={ACCESS_SHORTCUTS.approve} loading={busy === "view"} disabled={busy !== null && busy !== "view"} onClick={() => approve("view")}>
                <HugeiconsIcon icon={ViewIcon} strokeWidth={1.75} data-icon="inline-start" />
                Approve view
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The selected denial of the person's own request: who said no, their note, and Mark done (⌘↵). */
export function ExpandedAccessDenied({
  item,
  workspaceId,
  onDone,
  onOpen,
}: {
  item: AccessItem;
  workspaceId: string;
  onDone: () => void;
  onOpen: () => void;
}) {
  const { entry } = item;
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const markDone = async () => {
    setBusy(true);
    try {
      await accessInboxApi.markDone(workspaceId, { requestIds: [entry.request.id] });
      onDone();
    } catch (error) {
      toast.error("Couldn't mark it done", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: ["workspaces"] as const, predicate: (query) => query.queryKey.includes("access-requests") });
    }
  };
  return (
    <div role="listitem" data-inbox-key={item.key} aria-selected className="flex items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <AccessMark entry={entry} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{accessTitle(entry, false)}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(item.at)}</span>
          </div>
          <AccessCrumbs entry={entry} />
        </div>
        {entry.request.answerNote ? (
          <div className="rounded-md border border-border bg-background px-3 py-2.5">
            <Quote>{entry.request.answerNote}</Quote>
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <span className="truncate text-xs text-muted-foreground">You can ask again from the chat.</span>
          <span className="flex-1" />
          <Button variant="ghost" onClick={onOpen}>
            Open chat
          </Button>
          <Button shortcut="mod+enter" loading={busy} onClick={() => void markDone()}>
            Mark done
          </Button>
        </div>
      </div>
    </div>
  );
}

/** An access item in the list: the selected waiting one opens up; the rest are rows. */
export function AccessListItem({
  item,
  selected,
  handled,
  viewerId,
  workspaceId,
  onSelect,
  onOpen,
  onAnswered,
}: {
  item: AccessItem;
  selected: boolean;
  handled: boolean;
  viewerId: string;
  workspaceId: string;
  onSelect: () => void;
  onOpen: () => void;
  /** It left Needs you: the next item takes the selection. */
  onAnswered: () => void;
}) {
  if (selected && !handled && item.kind === "access_request") return <ExpandedAccessRequest item={item} onAnswered={onAnswered} onOpen={onOpen} />;
  if (selected && !handled && item.kind === "access_denied") {
    return <ExpandedAccessDenied item={item} workspaceId={workspaceId} onDone={onAnswered} onOpen={onOpen} />;
  }
  return <AccessRow item={item} selected={selected} handled={handled} viewerId={viewerId} onSelect={onSelect} onOpen={onOpen} />;
}
