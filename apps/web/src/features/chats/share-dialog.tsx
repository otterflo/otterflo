import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Face } from "@otterflo/ui/components/face";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import {
  AlertCircleIcon,
  Cancel01Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  Link01Icon,
  LockKeyIcon,
} from "@otterflo/ui/lib/icons";
import { composing } from "@otterflo/ui/lib/composing";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { CommandHighlight } from "@otterflo/ui/components/command";
import { listWords } from "@/features/home/words";
import { PeopleError } from "@/features/people/person-row";
import type { Member } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, urlIn, type ChatRef } from "@/lib/links";
import { rankByMatch } from "@/shell/commands";
import { chatKeys, chatMembersQuery, chatQuery, chatsApi, membersQuery, type ChatAccess, type ChatMember, type ChatMembers } from "./api";
import { comboboxFieldProps, comboboxOptionId } from "./combobox";
import { firstName, plural } from "./format";
import { PeopleWithAccess } from "./people-list";
import { queryKeys } from "@/lib/api/queries";

/*
 * Share a chat (W07; contracts/chat-sharing.md). People from the workspace as chips, what they
 * may do (reply or view), and, before sharing, what will stay hidden from each: the folders the
 * chat used that they can't open. Hiding happens whenever they read, so there's nothing to choose.
 * The creator manages who's in; a member can leave. On a server without sharing (404) Share stays
 * off and says so.
 */

const ACCESS: Record<ChatAccess, string> = { reply: "Can reply", view: "Can view" };
export const SHARING_OFF = "Sharing chats isn't on this server yet";

/** Something typed that reads as an email address. */
export function looksLikeEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());
}

/**
 * What an email typed into the people field becomes (W29): the workspace member with that email,
 * or, for someone outside the workspace, an entry the dialog marks as one it can't share with.
 */
export function personForEmail<T extends { email: string }>(people: readonly T[], email: string): T | null {
  const wanted = email.trim().toLowerCase();
  return people.find((person) => person.email.toLowerCase() === wanted) ?? null;
}

/** The chat's address for people it's shared with (contracts/web-addresses.md): `/w/{ws}/chats/{title}-{id}`. */
export function chatLink(workspaceSlug: string, chat: ChatRef): string {
  return urlIn(workspaceSlug, at.chat(chat));
}

export function copyChatLink(workspaceSlug: string, chat: ChatRef): void {
  void navigator.clipboard
    .writeText(chatLink(workspaceSlug, chat))
    .then(() => toast.success("Link copied"))
    .catch(() => toast.error("Couldn't copy the link"));
}

/** What stays hidden from somebody: the folders, databases and accounts they don't have, and how much of the chat is from there. */
export function hiddenWords(name: string, hidden: ReadonlyArray<{ name: string; items: number }>): { title: string; note: string } {
  const first = firstName(name);
  const from = listWords(hidden.map((one) => one.name), 6);
  const items = hidden.reduce((sum, one) => sum + one.items, 0);
  return {
    title: `${first} can't see ${from}`,
    note: `Shared with those parts hidden: ${first} sees the answers, not the ${plural(items, "item", "items")} from ${from}`,
  };
}

export function ShareDialog({
  open,
  onOpenChange,
  chatId,
  chatTitle,
  workspaceId,
  viewerId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chatId: string;
  chatTitle: string;
  workspaceId: string;
  viewerId: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The list of people hangs out of the window: what is under the field scrolls, not the window. */}
      <DialogContent className="flex flex-col overflow-visible sm:max-w-[480px]">
        <ShareForm chatId={chatId} chatTitle={chatTitle} workspaceId={workspaceId} viewerId={viewerId} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ShareForm({
  chatId,
  chatTitle,
  workspaceId,
  viewerId,
  close,
}: {
  chatId: string;
  chatTitle: string;
  workspaceId: string;
  viewerId: string;
  close: () => void;
}) {
  const queryClient = useQueryClient();
  const people = useQuery(membersQuery(workspaceId));
  const sharing = useQuery({ ...chatMembersQuery(chatId), retry: false });
  const [picked, setPicked] = useState<Member[]>([]);
  const [access, setAccess] = useState<ChatAccess>("reply");
  const [typed, setTyped] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [focused, setFocused] = useState(false);
  // Whether the list of everyone was asked for: by a click in the field, or an arrow key.
  const [browsing, setBrowsing] = useState(false);
  const [saving, setSaving] = useState(false);
  // Emails typed that belong to nobody in the workspace (W29): shown in red, and they block Share.
  const [outside, setOutside] = useState<string[]>([]);
  const { workspace } = useActiveWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const listId = `people-${useId().replace(/:/g, "")}`;
  const sharingOffId = `${listId}-off`;

  // Null: the server can't share chats yet. Undefined: still asking.
  const current: ChatMembers | null | undefined = sharing.data;
  const available = current !== null && current !== undefined;
  const creatorId = current?.creator.userId ?? viewerId;
  const isCreator = creatorId === viewerId;

  const taken = useMemo(() => {
    const ids = new Set<string>([viewerId, creatorId, ...picked.map((person) => person.userId)]);
    for (const member of current?.members ?? []) ids.add(member.userId);
    return ids;
  }, [viewerId, creatorId, picked, current]);

  const suggestions = useMemo(() => {
    const choosable = (people.data ?? []).filter((person) => !taken.has(person.userId));
    if (!typed.trim()) return choosable.slice(0, 6).map((person) => ({ person, ranges: [] as Array<[number, number]> }));
    return rankByMatch(choosable, typed, (person) => `${person.name} ${person.email}`, 6).map(({ item, match }) => ({
      person: item,
      ranges: match.ranges.filter(([, end]) => end <= item.name.length),
    }));
  }, [people.data, taken, typed]);

  const pickedIds = picked.map((person) => person.userId);
  const check = useQuery({
    queryKey: ["chats", chatId, "share-check", pickedIds],
    queryFn: () => chatsApi.shareCheck(chatId, pickedIds),
    enabled: available && isCreator && pickedIds.length > 0,
    retry: false,
  });

  const add = (person: Member) => {
    setPicked((previous) => (previous.some((item) => item.userId === person.userId) ? previous : [...previous, person]));
    setTyped("");
    setHighlight(0);
    input.current?.focus();
  };

  // In a chat only its creator reads, picking somebody is all there is to do, so the list is there at once.
  // Once others are in it, it waits: they are listed under it.
  const everyone = picked.length === 0 && (browsing || current?.members.length === 0);
  const showList = focused && (typed.trim() !== "" || everyone) && suggestions.length > 0;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composing(event.nativeEvent)) return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !showList) {
      event.preventDefault();
      setBrowsing(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((index) => Math.min(index + 1, Math.max(suggestions.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((index) => Math.max(index - 1, 0));
    } else if ((event.key === "Enter" || event.key === ",") && !event.metaKey && !event.ctrlKey && looksLikeEmail(typed)) {
      // An email: its person, or an address outside the workspace. Nobody is outside until it is known who is in.
      event.preventDefault();
      if (!people.data) return;
      const person = personForEmail(people.data, typed);
      if (person && !taken.has(person.userId)) add(person);
      else if (!person) {
        setOutside((previous) => (previous.includes(typed.trim()) ? previous : [...previous, typed.trim()]));
        setTyped("");
      } else setTyped("");
    } else if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && showList) {
      const choice = suggestions[highlight];
      if (choice) {
        event.preventDefault();
        add(choice.person);
      }
    } else if (event.key === "Backspace" && !typed && (picked.length > 0 || outside.length > 0)) {
      if (outside.length > 0) setOutside((previous) => previous.slice(0, -1));
      else setPicked((previous) => previous.slice(0, -1));
    }
  };

  const share = async () => {
    if (!available || picked.length === 0) return;
    setSaving(true);
    try {
      const updated = await chatsApi.putChatMembers(
        chatId,
        picked.map((person) => ({ userId: person.userId, access })),
      );
      queryClient.setQueryData(chatKeys.chatMembers(chatId), updated);
      // The chat's `memberCount`, in the list and on its own.
      void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
      toast.success(`Shared with ${listWords(picked.map((person) => firstName(person.name)))}`);
      close();
    } catch (error) {
      toast.error("Couldn't share the chat", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const hiddenFrom = picked.flatMap((person) => {
    const found = check.data?.people.find((one) => one.userId === person.userId);
    const hidden = found ? [...found.hidden, ...(found.dataSources ?? []), ...(found.plugins ?? [])] : [];
    return hidden.length > 0 ? [{ person, words: hiddenWords(person.name, hidden) }] : [];
  });
  const canInvite = workspace.role === "owner" || workspace.role === "admin";

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share this chat</DialogTitle>
        <DialogDescription {...CUT} onPointerEnter={showCutText} className="truncate">
          {chatTitle}
        </DialogDescription>
      </DialogHeader>

      {isCreator ? (
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <div
              className="flex min-h-9 flex-wrap items-center gap-1 rounded-[9px] border border-input bg-field p-[5px] focus-within:border-border-focus"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  event.preventDefault();
                  input.current?.focus();
                }
              }}
            >
              {picked.map((person) => (
                <span key={person.userId} className="flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-sm bg-chip pr-1 pl-0.5 text-xs text-foreground">
                  <Face name={person.name} picture={person.image} size={20} aria-hidden />
                  <span className="truncate">{person.name}</span>
                  <ChipRemove label={`Remove ${person.name}`} onClick={() => setPicked((previous) => previous.filter((item) => item.userId !== person.userId))} />
                </span>
              ))}
              {outside.map((email) => (
                <span key={email} className="flex h-6 max-w-full min-w-0 items-center gap-1 rounded-sm bg-tag-red pr-1 pl-1.5 text-xs text-tag-red-foreground">
                  <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
                  <span className="truncate">{email}</span>
                  <ChipRemove label={`Remove ${email}`} onClick={() => setOutside((previous) => previous.filter((item) => item !== email))} className="text-current" />
                </span>
              ))}
              <input
                ref={input}
                autoFocus
                value={typed}
                aria-label="People to share with"
                {...comboboxFieldProps(listId, showList, highlight, suggestions.length)}
                placeholder={picked.length || outside.length ? "" : "Add people by name or email"}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setHighlight(0);
                }}
                onKeyDown={onKeyDown}
                onMouseDown={() => setBrowsing(true)}
                onFocus={() => setFocused(true)}
                onBlur={() => {
                  setFocused(false);
                  setBrowsing(false);
                }}
                className="h-6 min-w-24 flex-1 bg-transparent px-[7px] text-sm text-ellipsis text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            {showList ? (
              <div
                id={listId}
                role="listbox"
                aria-label="People"
                className="absolute top-full right-0 left-0 z-20 mt-1 flex flex-col rounded-lg border border-line-raised bg-popover p-1 shadow-popover"
              >
                {suggestions.map(({ person, ranges }, index) => (
                  <div
                    key={person.userId}
                    id={comboboxOptionId(listId, index)}
                    role="option"
                    aria-selected={index === highlight}
                    // Focus stays in the field; the highlighted person is its active descendant.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => add(person)}
                    className={cn(
                      "flex h-[30px] cursor-default items-center gap-2 rounded-sm px-1.5 text-left text-sm",
                      index === highlight ? "bg-accent" : "hover:bg-accent",
                    )}
                  >
                    <Face name={person.name} picture={person.image} size={20} aria-hidden />
                    <span className="max-w-[60%] shrink-0 truncate">
                      <CommandHighlight text={person.name} ranges={ranges} />
                    </span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">{person.email}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <Select value={access} onValueChange={(value) => setAccess(value as ChatAccess)} items={ACCESS}>
            <SelectTrigger size="page" aria-label="What they can do" className="w-[118px] shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="reply">Can reply</SelectItem>
              <SelectItem value="view">Can view</SelectItem>
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="-mx-6 -mb-[18px] flex min-h-0 flex-col gap-3.5 overflow-y-auto overscroll-contain px-6 pb-[18px]">
        {people.isError && isCreator ? (
          <PeopleError onRetry={() => void people.refetch()} retrying={people.isFetching}>
            Can't load who is in {workspace.name}.
          </PeopleError>
        ) : null}

        {outside.map((email) => (
          <div key={email} className="flex items-start gap-2 text-xs" role="alert">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="mt-px size-4 shrink-0 text-destructive" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium wrap-anywhere text-destructive">
                {email} isn't in {workspace.name}
              </span>
              <span className="text-muted-foreground">
                Chats are shared inside the workspace only.{" "}
                {canInvite ? (
                  <Link {...at.settings("members")} className="font-medium text-link outline-none hover:underline focus-visible:underline">
                    Invite to {workspace.name}
                  </Link>
                ) : (
                  "Ask an owner or admin to invite them."
                )}
              </span>
            </span>
          </div>
        ))}

        {hiddenFrom.map(({ person, words }) => (
          <div key={person.userId} className="flex shrink-0 items-start gap-2.5 rounded-xl bg-muted px-3.5 py-3">
            <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.5} aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">{words.title}</span>
              <span className="text-xs text-muted-foreground">{words.note}</span>
            </span>
          </div>
        ))}

        {current ? <MemberList members={current} chatId={chatId} workspaceId={workspaceId} viewerId={viewerId} isCreator={isCreator} close={close} /> : null}

        {current === null ? (
          <p id={sharingOffId} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            {SHARING_OFF}. Copy link opens it for you on another device.
          </p>
        ) : sharing.isError && !current ? (
          <PeopleError onRetry={() => void sharing.refetch()} retrying={sharing.isFetching}>
            Couldn't load who's in this chat.
          </PeopleError>
        ) : null}
      </div>

      <DialogFooter className="relative bottom-0 rounded-b-[16px]">
        <Button
          variant="ghost"
          className="font-normal text-muted-foreground sm:mr-auto sm:-ml-4"
          onClick={() => copyChatLink(workspace.slug, { id: chatId, title: queryClient.getQueryData(chatQuery(chatId).queryKey)?.title })}
        >
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} data-icon="inline-start" />
          Copy link
        </Button>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        {/* Off until the API shares chats; the body says why, so there is no hidden reason to focus. */}
        <Button
          shortcut="mod+enter"
          loading={saving}
          disabled={!available || !isCreator || picked.length === 0 || outside.length > 0}
          aria-describedby={current === null ? sharingOffId : undefined}
          onClick={() => void share()}
        >
          Share
        </Button>
      </DialogFooter>
    </>
  );
}

/** The × of somebody in the field. */
function ChipRemove({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-secondary-hover hover:text-foreground focus-visible:bg-secondary-hover focus-visible:text-foreground",
        className,
      )}
    >
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
    </button>
  );
}

function MemberList({
  members,
  chatId,
  workspaceId,
  viewerId,
  isCreator,
  close,
}: {
  members: ChatMembers;
  chatId: string;
  workspaceId: string;
  viewerId: string;
  isCreator: boolean;
  close: () => void;
}) {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: chatKeys.chatMembers(chatId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
    // After leaving, the chat answers 403 and shows whom to ask.
    void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
  };
  const change = async (member: ChatMember, access: ChatAccess) => {
    if (member.access === access) return;
    try {
      queryClient.setQueryData(chatKeys.chatMembers(chatId), await chatsApi.putChatMembers(chatId, [{ userId: member.userId, access }]));
    } catch (error) {
      toast.error("Couldn't change their access", { description: error instanceof Error ? error.message : undefined });
    }
  };
  const remove = async (member: ChatMember) => {
    try {
      await chatsApi.removeChatMember(chatId, member.userId);
      refresh();
      if (member.userId === viewerId) close();
    } catch (error) {
      toast.error(member.userId === viewerId ? "Couldn't leave the chat" : "Couldn't remove them", {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  };
  return (
    <PeopleWithAccess
      members={members}
      viewerId={viewerId}
      onChange={isCreator ? (member, access) => void change(member, access) : undefined}
      onRemove={isCreator ? (member) => void remove(member) : undefined}
    />
  );
}
