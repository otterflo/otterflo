import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import {
  AlertCircleIcon,
  Cancel01Icon,
  Folder01Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  Link01Icon,
  LockKeyIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { CommandHighlight } from "@otterflo/ui/components/command";
import type { Member } from "@/lib/api/types";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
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

function PersonAvatar({ name, image, size = "2xs" }: { name: string; image?: string | null; size?: "2xs" | "xs" | "sm" }) {
  return (
    <Avatar size={size} aria-hidden>
      {image ? <AvatarImage src={image} alt="" /> : null}
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </Avatar>
  );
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
      <DialogContent className="gap-0 p-0">
        {open ? (
          <ShareForm chatId={chatId} chatTitle={chatTitle} workspaceId={workspaceId} viewerId={viewerId} close={() => onOpenChange(false)} />
        ) : null}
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

  const showList = focused && (typed.trim() !== "" || picked.length === 0) && suggestions.length > 0;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((index) => Math.min(index + 1, Math.max(suggestions.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((index) => Math.max(index - 1, 0));
    } else if ((event.key === "Enter" || event.key === ",") && !event.metaKey && !event.ctrlKey && looksLikeEmail(typed)) {
      // An email: its person, or an address outside the workspace.
      event.preventDefault();
      const person = personForEmail(people.data ?? [], typed);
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
      toast.success(`Shared with ${picked.map((person) => firstName(person.name)).join(" and ")}`);
      close();
    } catch (error) {
      toast.error("Couldn't share the chat", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const checkFor = (userId: string) => check.data?.people.find((person) => person.userId === userId);
  const hiddenFor = (userId: string) => checkFor(userId)?.hidden ?? [];
  const dataSourcesFor = (userId: string) => checkFor(userId)?.dataSources ?? [];
  const pluginsFor = (userId: string) => checkFor(userId)?.plugins ?? [];
  const blocked = picked.filter(
    (person) => hiddenFor(person.userId).length > 0 || dataSourcesFor(person.userId).length > 0 || pluginsFor(person.userId).length > 0,
  );
  const canInvite = workspace.role === "owner" || workspace.role === "admin";

  return (
    <>
      <DialogHeader className="pt-4 pr-12 pl-4.5">
        <DialogTitle>Share this chat</DialogTitle>
        <DialogDescription className="truncate">{chatTitle}</DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3.5 px-4.5 pt-3.5 pb-4.5">
        {isCreator ? (
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <div
                className="flex min-h-7 flex-wrap items-center gap-1 rounded-md border border-input bg-field py-[3px] pr-2.5 pl-1 focus-within:border-border-focus"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) {
                    event.preventDefault();
                    input.current?.focus();
                  }
                }}
              >
                {picked.map((person) => (
                  <span
                    key={person.userId}
                    className="flex h-5 items-center gap-1 rounded-sm border border-border bg-muted pr-1.25 pl-0.75 text-xs text-foreground"
                  >
                    <PersonAvatar name={person.name} image={person.image} />
                    {person.name}
                    <button
                      type="button"
                      aria-label={`Remove ${person.name}`}
                      onClick={() => setPicked((previous) => previous.filter((item) => item.userId !== person.userId))}
                      className="flex size-3.5 items-center justify-center rounded-[3px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
                    >
                      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                    </button>
                  </span>
                ))}
                {outside.map((email) => (
                  <span key={email} className="flex h-5 items-center gap-1 rounded-sm border border-destructive pr-1.25 pl-1 text-xs text-destructive">
                    <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="size-3" />
                    {email}
                    <button
                      type="button"
                      aria-label={`Remove ${email}`}
                      onClick={() => setOutside((previous) => previous.filter((item) => item !== email))}
                      className="flex size-3.5 items-center justify-center rounded-[3px] outline-none hover:bg-destructive/10 focus-visible:bg-destructive/10"
                    >
                      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                    </button>
                  </span>
                ))}
                <input
                  ref={input}
                  autoFocus
                  value={typed}
                  aria-label="People to share with"
                  {...comboboxFieldProps(listId, showList, highlight, suggestions.length)}
                  placeholder={picked.length || outside.length ? "" : "Add people from the workspace, by name or email"}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setHighlight(0);
                  }}
                  onKeyDown={onKeyDown}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  className="h-5 min-w-24 flex-1 bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
              {showList ? (
                <div
                  id={listId}
                  role="listbox"
                  aria-label="People"
                  className="absolute top-full right-0 left-0 z-10 mt-1 flex flex-col rounded-lg border border-foreground/10 bg-popover p-1 shadow-popover"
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
                        "flex h-7 cursor-default items-center gap-2 rounded-sm px-1.5 text-left text-sm",
                        index === highlight ? "bg-accent" : "hover:bg-accent",
                      )}
                    >
                      <PersonAvatar name={person.name} image={person.image} size="xs" />
                      <span className="max-w-[55%] shrink-0 truncate">
                        <CommandHighlight text={person.name} ranges={ranges} />
                      </span>
                      <span className="ml-auto min-w-0 truncate pl-3 text-xs text-muted-foreground">{person.email}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            <Select value={access} onValueChange={(value) => setAccess(value as ChatAccess)} items={ACCESS}>
              <SelectTrigger aria-label="What they can do" className="shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="reply">Can reply</SelectItem>
                <SelectItem value="view">Can view</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {outside.map((email) => (
          <div key={email} className="flex items-start gap-1.5 pl-0.5" role="alert">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0 text-destructive" />
            <span className="flex min-w-0 flex-col gap-0.5 text-xs">
              <span className="font-medium text-destructive">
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

        {blocked.map((person) => {
          const hidden = [...hiddenFor(person.userId), ...dataSourcesFor(person.userId), ...pluginsFor(person.userId)];
          const items = hidden.reduce((sum, folder) => sum + folder.items, 0);
          const folders = hidden.map((folder) => folder.name);
          return (
            <div key={person.userId} className="flex flex-col gap-2">
              <div className="flex items-center gap-2.5 pt-1 pb-0.5">
                <span className="flex items-center gap-0.75" aria-hidden>
                  <PersonAvatar name={person.name} image={person.image} size="xs" />
                  <span className="h-px w-1.5 bg-border-focus" />
                  <span className="flex size-4.5 items-center justify-center rounded-full bg-warning/12">
                    <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2.25} className="size-[11px] text-warning" />
                  </span>
                  <span className="h-px w-1.5 bg-border-focus" />
                  <span className="flex size-5 items-center justify-center rounded-[5px] border border-border bg-muted">
                    <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} className="size-3 text-muted-foreground" />
                  </span>
                </span>
                <span className="text-sm font-semibold text-foreground">
                  {firstName(person.name)} can't see {folders.join(", ")}
                </span>
              </div>
              <div className="flex flex-col gap-0.5 rounded-xl border border-primary bg-tint px-3 py-2.5">
                <span className="text-sm font-medium text-foreground">Shared with those parts hidden</span>
                <span className="text-xs text-muted-foreground">
                  {firstName(person.name)} sees the answers, not the {plural(items, "item", "items")} from {folders.join(" and ")}
                </span>
              </div>
            </div>
          );
        })}

        {current ? <MemberList members={current} chatId={chatId} workspaceId={workspaceId} viewerId={viewerId} isCreator={isCreator} close={close} /> : null}

        {!available && !sharing.isLoading ? (
          <p id={sharingOffId} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            {SHARING_OFF}. Copy link opens it for you on another device.
          </p>
        ) : null}
      </div>

      <DialogFooter className="mx-0 mb-0 gap-2 rounded-b-xl bg-sidebar px-3.5 py-2.5 sm:justify-start">
        <Button variant="link" className="px-1" onClick={() => copyChatLink(workspace.slug, { id: chatId, title: queryClient.getQueryData(chatQuery(chatId).queryKey)?.title })}>
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} data-icon="inline-start" />
          Copy link
        </Button>
        <span className="flex-1" />
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        {/* Off until the API shares chats; the body says why, so there is no hidden reason to focus. */}
        <Button
          shortcut="mod+enter"
          loading={saving}
          disabled={!available || !isCreator || picked.length === 0 || outside.length > 0}
          aria-describedby={available ? undefined : sharingOffId}
          onClick={() => void share()}
        >
          Share
        </Button>
      </DialogFooter>
    </>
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
