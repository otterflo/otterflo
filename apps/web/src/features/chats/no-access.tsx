import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import {
  Clock01Icon,
  HugeiconsIcon,
  InboxIcon,
  LockKeyIcon,
  Message01Icon,
  MessageMultiple01Icon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import { initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  accessDetailsFromError,
  accessRequestsApi,
  NOTE_MAX_LENGTH,
  openRequestFromConflict,
  type AccessDetails,
  type AccessRequest,
} from "./access-requests";
import type { ChatAccess } from "./api";
import { clockTime, isToday } from "./format";
import { noAccessView } from "./no-access-view";
import { useLeadingInset, WindowControlsSlot, windowDragRegion, useLeadingPadding } from "@/shell/window-chrome";
import { FileTabs } from "@otterflo/ui/components/file-tabs";
import { LeadingPanelToggle } from "@/shell/side-panel-header";

/*
 * A chat the person can't open (W35), and asking for access to it (W46): whose chat it is, a
 * request for view or reply access with a note, then the request waiting in their Inbox until
 * they answer. Approved, the chat opens here (the page asks again every 15 seconds while one
 * waits); denied, the person hears in their Inbox.
 */

/** The header over a chat the person can't open. */
export function NoAccessHeader({ notFound, tabs }: { notFound: boolean; tabs?: ReactNode }) {
  const inset = useLeadingInset();
  const leadingPadding = useLeadingPadding(16);
  // Beside the files the open chats' tabs stay, so the others are a click away.
  if (tabs) {
    return (
      <FileTabs {...windowDragRegion()} leadingInset={inset} leading={<LeadingPanelToggle />} actions={<WindowControlsSlot />}>
        {tabs}
      </FileTabs>
    );
  }
  return (
    <header {...windowDragRegion()} className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border pr-1.5" style={{ paddingLeft: leadingPadding }}>
      <LeadingPanelToggle />
      <HugeiconsIcon icon={notFound ? MessageMultiple01Icon : LockKeyIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <h2 className="truncate text-sm font-medium text-muted-foreground">{notFound ? "A chat that isn't here" : "A chat you can't open"}</h2>
      <span className="flex-1" />
      <WindowControlsSlot />
    </header>
  );
}

/** The chat and the person who owns it, locked or waiting (72×64). */
function LockedChat({ name, waiting }: { name: string; waiting: boolean }) {
  return (
    <div className="relative h-16 w-18 shrink-0" aria-hidden>
      <span className="absolute top-1.5 left-2 flex h-13 w-14 items-center justify-center rounded-[14px] border border-border bg-muted">
        <HugeiconsIcon icon={MessageMultiple01Icon} strokeWidth={1.5} className="size-6.5 text-muted-foreground" />
      </span>
      {name ? (
        <Avatar size="sm" className="absolute top-0 left-0 border-2 border-background bg-background">
          <AvatarFallback className="bg-background text-[9px] leading-3">{initials(name)}</AvatarFallback>
        </Avatar>
      ) : null}
      <span className="absolute top-10 left-12 flex size-6 items-center justify-center rounded-full border border-border bg-background">
        <HugeiconsIcon
          icon={waiting ? Clock01Icon : LockKeyIcon}
          strokeWidth={2.25}
          className={cn("size-3", waiting ? "text-warning" : "text-foreground")}
        />
      </span>
    </div>
  );
}

/** A 18px avatar on a primary button. */
function ButtonAvatar({ name }: { name: string }) {
  return (
    <span aria-hidden className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-white/18 text-[8px] leading-2.5 font-semibold text-primary-foreground" data-icon="inline-start">
      {initials(name)}
    </span>
  );
}

export function NoAccess({ chatId, error, onNewChat }: { chatId: string; error: unknown; onNewChat: () => void }) {
  const details = accessDetailsFromError(error);
  // The request made here, which the chat's 403 may not show yet.
  const [made, setMade] = useState<{ chatId: string; request: AccessRequest | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const local = made && made.chatId === chatId ? made : null;
  const view = noAccessView(error, local ? { request: local.request } : null);

  if (view.kind === "not_found" || view.kind === "error") {
    return (
      <Centered>
        <LockedChat name="" waiting={false} />
        <Copy
          title={view.kind === "not_found" ? "This chat isn't here" : "Couldn't open this chat"}
          line={view.kind === "not_found" ? "It was deleted, or it belongs to someone else." : view.message}
        />
        <Button variant="outline" onClick={onNewChat}>
          New chat
        </Button>
      </Centered>
    );
  }

  if (view.kind === "pending") {
    return (
      <Centered>
        <LockedChat name={view.askName} waiting />
        <Copy title={`Request sent to ${view.askLabel}`} line={`It's in ${view.inboxLabel}. You'll hear back here and in yours.`} />
        <SentCard
          request={view.request}
          askName={view.askName}
          askLabel={view.askLabel}
          onWithdrawn={() => setMade({ chatId, request: null })}
        />
      </Centered>
    );
  }

  return (
    <Centered>
      <LockedChat name={view.askName} waiting={false} />
      <Copy
        title={view.title}
        line={asking ? `Ask for access and ${view.askLabel} decides. You'll still see only the parts your own access opens.` : view.line}
      />
      {view.kind === "cannot_ask" ? null : asking && details ? (
        <AskForm chatId={chatId} details={details} askName={view.askName} askLabel={view.askLabel} inboxLabel={view.inboxLabel} onSent={(request) => setMade({ chatId, request })} />
      ) : (
        <Button shortcut="enter" onClick={() => setAsking(true)} className="h-8 pl-2.5">
          {view.askName ? <ButtonAvatar name={view.askName} /> : null}
          {view.askFrom === "creator" ? `Ask ${view.askLabel} to share it` : "Ask for access"}
        </Button>
      )}
    </Centered>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center gap-4.5 px-6 pb-16 text-center">{children}</div>;
}

function Copy({ title, line }: { title: string; line: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <h2 className="text-md font-semibold text-foreground">{title}</h2>
      <p className="max-w-110 text-sm text-muted-foreground">{line}</p>
    </div>
  );
}

const CHOICES: Array<{ access: ChatAccess; label: string; line: string; icon: typeof ViewIcon }> = [
  { access: "view", label: "Can view", line: "Read along", icon: ViewIcon },
  { access: "reply", label: "Can reply", line: "Write and @ agents", icon: Message01Icon },
];

/** W46: which access, an optional note, and where it goes. ⌘↵ sends. */
function AskForm({
  chatId,
  details,
  askName,
  askLabel,
  inboxLabel,
  onSent,
}: {
  chatId: string;
  details: AccessDetails;
  askName: string;
  askLabel: string;
  inboxLabel: string;
  onSent: (request: AccessRequest) => void;
}) {
  const [access, setAccess] = useState<ChatAccess>("reply");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    try {
      onSent(await accessRequestsApi.request(chatId, { access, note }));
    } catch (error) {
      // One open already (another tab, another device): show that one.
      const open = openRequestFromConflict(error);
      if (open) onSent(open);
      else toast.error("Couldn't send the request", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      className="flex w-110 max-w-full flex-col rounded-xl border border-border bg-background text-left shadow-xs"
    >
      <div className="flex flex-col gap-2.5 p-3.5">
        <span className="text-xs font-medium text-muted-foreground">
          {details.askFrom === "creator" ? `Ask ${askLabel} for` : "Ask for"}
        </span>
        <RadioGroup value={access} onValueChange={(value) => setAccess(value as ChatAccess)} className="flex gap-2" aria-label="Access">
          {CHOICES.map((choice) => (
            <label
              key={choice.access}
              className={cn(
                "flex flex-1 cursor-default items-start gap-2 rounded-md border p-2.5",
                access === choice.access ? "border-primary bg-tint" : "border-border hover:bg-accent",
              )}
            >
              <RadioGroupItem value={choice.access} className="mt-0.5 size-3.5" />
              <span className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <HugeiconsIcon icon={choice.icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  {choice.label}
                </span>
                <span className="text-xs text-muted-foreground">{choice.line}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
        <Textarea
          aria-label={`A note for ${askLabel} (optional)`}
          placeholder={`Tell ${askLabel} why (optional)`}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          onChange={(event) => setNote(event.target.value.replace(/\r?\n/g, " "))}
          className="min-h-18 resize-none"
        />
      </div>
      <div className="flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar py-2 pr-2.5 pl-3.5">
        <HugeiconsIcon icon={InboxIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate text-xs text-muted-foreground">Goes to {inboxLabel}</span>
        <Button type="submit" shortcut="mod+enter" loading={sending} className="pl-1.5">
          {askName && details.askFrom === "creator" ? <ButtonAvatar name={askName} /> : null}
          Request access
        </Button>
      </div>
    </form>
  );
}

/** W46: the request waiting, from the person to whoever answers, with Cancel request (⌘⌫). */
function SentCard({
  request,
  askName,
  askLabel,
  onWithdrawn,
}: {
  request: AccessRequest;
  askName: string;
  askLabel: string;
  onWithdrawn: () => void;
}) {
  const queryClient = useQueryClient();
  const [withdrawing, setWithdrawing] = useState(false);
  const withdraw = async () => {
    setWithdrawing(true);
    try {
      await accessRequestsApi.withdraw(request.chatId, request.id);
      onWithdrawn();
    } catch (error) {
      // Answered or expired meanwhile: the chat says what's true now.
      if (isApiError(error, "conflict")) void queryClient.invalidateQueries({ queryKey: queryKeys.chat(request.chatId) });
      else toast.error("Couldn't cancel the request", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setWithdrawing(false);
    }
  };
  const sent = isToday(request.createdAt) ? `Sent today at ${clockTime(request.createdAt)}` : `Sent ${new Date(request.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  return (
    <div className="flex w-110 max-w-full flex-col rounded-xl border border-border bg-background text-left">
      <div className="flex items-center gap-2 border-b border-border px-3.5 py-3">
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <Avatar size="xs" aria-hidden>
            <AvatarFallback className="text-[8px] leading-2.5">{initials(request.requester.name)}</AvatarFallback>
          </Avatar>
          You
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5" aria-hidden>
          <span className="h-px flex-1 bg-border-focus" />
          <span className="flex h-5 shrink-0 items-center gap-1 rounded-lg border border-warning/30 bg-warning/10 px-1.5 text-2xs font-medium text-warning">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={2.5} className="size-[11px]" />
            Waiting
          </span>
          <span className="h-px flex-1 border-t border-dashed border-border-focus" />
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-foreground">
          {askLabel}
          {askName ? (
            <Avatar size="xs" aria-hidden>
              <AvatarFallback className="text-[8px] leading-2.5">{initials(askName)}</AvatarFallback>
            </Avatar>
          ) : null}
        </span>
      </div>
      <div className="flex flex-col gap-2 px-3.5 py-3">
        <span className="flex items-center gap-2">
          <span className="flex h-5.5 items-center gap-1.25 rounded-sm bg-tint px-1.75 text-xs font-medium text-tint-foreground">
            <HugeiconsIcon icon={request.access === "reply" ? Message01Icon : ViewIcon} strokeWidth={2} aria-hidden className="size-3" />
            {request.access === "reply" ? "Can reply" : "Can view"}
          </span>
          <span className="text-xs text-muted-foreground">{sent}</span>
        </span>
        {request.note ? (
          <span className="flex gap-2.5">
            <span className="w-0.5 shrink-0 rounded-[1px] bg-border" />
            <span className="text-sm text-foreground">{request.note}</span>
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar py-2 pr-2.5 pl-3.5">
        <span className="flex-1 truncate text-xs text-muted-foreground">{askLabel} picks view, reply, or no.</span>
        <Button variant="outline" shortcut="mod+backspace" loading={withdrawing} onClick={() => void withdraw()}>
          Cancel request
        </Button>
      </div>
    </div>
  );
}
