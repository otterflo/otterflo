import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { composing } from "@otterflo/ui/lib/composing";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Add01Icon, Cancel01Icon, HugeiconsIcon, UserAdd01Icon } from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut } from "@otterflo/ui/lib/shortcuts";
import { SessionMarkerView, useSession } from "@/features/sessions/session-marker";
import { markerOf } from "@/features/sessions/session-state";
import { AgentLogo } from "@/lib/agents";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { LeadingPanelToggle, useLeadingPadding, WindowControlsSlot, windowDragRegion } from "@/shell/window-chrome";
import { renameChange, type ChatMembers, type ChatPerson } from "./api";
import { CHAT_KEY } from "./beside/keys";
import { closeChat, showChat } from "./beside/moves";
import { NEW_CHAT } from "./beside/place";
import { firstName } from "./format";
import { useTitleMenu } from "./title-menu";

/*
 * The chat's top row, 48 high like the page's beside it: its title, which is the way to its menu and
 * the recent chats, who is in it, + for a new one and × to close it while a page is beside. At the
 * window's left edge it holds the side panel's button while that's hidden, and in the Otterflo app
 * it moves the window.
 */

/** Renaming, as the panel runs it: the title on its way to the API, if any, and the save itself. */
export interface ChatRename {
  /** The title being saved (null clears it); null while nothing is being saved. */
  saving: string | null;
  save: (title: string | null) => void;
}

export interface ChatHeaderProps {
  chatId: string | null;
  /** The chat, once it is here; null for a new one, or one that can't be opened. */
  chat: Chat | null;
  title: string;
  /** Renaming, for the chat's creator. */
  rename: ChatRename | null;
  owns: boolean;
  /** Who's in it besides the person; undefined until they load. */
  members: ChatMembers | null | undefined;
  /** Who shared it with the person: "Shared by Alex". Null for its creator. */
  sharedBy: string | null;
  /** Opens who's in it: the share dialog for its creator, the list for everyone else. */
  onPeople: () => void;
  /** The agent that answers in it. */
  agent: { id: string; name?: string } | null;
  /** An agent is at work, and what changes as a run starts or ends (the session is read again). */
  working: boolean;
  runActivity: string;
  /** The chat has the whole width: nothing to close it into. */
  alone: boolean;
}

export function ChatHeader({ chatId, chat, title, rename, owns, members, sharedBy, onPeople, agent, working, runActivity, alone }: ChatHeaderProps) {
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The person's own session in the chat: up here only while it wakes, for then it says why nothing happens yet.
  const session = useSession(chatId && chat ? { kind: "chat", chatId } : null, runActivity);
  const shared = Boolean(members?.members.length);
  const startRenaming = rename ? () => setEditing(true) : null;
  const menu = useTitleMenu({ chatId, chat, title, onRename: startRenaming, owns, shared, onPeople, session, working });
  const renaming = chatId && rename && (editing || rename.saving !== null) ? rename : null;

  return (
    <HeaderRow>
      <ColorIcon name="chats" size={16} />
      {renaming ? (
        <RenameField
          key={chatId}
          initial={renaming.saving ?? chat?.title ?? ""}
          saving={renaming.saving !== null}
          onCancel={() => setEditing(false)}
          onSave={(typed) => {
            setEditing(false);
            const change = renameChange(chat?.title, typed);
            if (change) renaming.save(change.title);
          }}
        />
      ) : (
        <h2 className="flex min-w-0 flex-1 items-center">
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              onDoubleClick={() => {
                if (!startRenaming) return;
                setMenuOpen(false);
                startRenaming();
              }}
              onPointerEnter={showCutText}
              aria-description="Chat menu"
              className="-mx-1.5 -my-1 flex min-w-0 items-center rounded-md px-1.5 py-1 text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:bg-accent aria-expanded:bg-accent"
            >
              <span {...CUT} className="min-w-0 truncate">
                {title || " "}
              </span>
            </DropdownMenuTrigger>
            {menu.items}
          </DropdownMenu>
        </h2>
      )}
      {markerOf(session, working) === "resuming" ? <SessionMarkerView session={session} working={working} compact /> : null}
      {shared && members ? <PeopleInChat members={members} agent={agent} sharedBy={sharedBy} canAdd={owns} onOpen={onPeople} /> : null}
      <HeaderButton label="New chat" icon={Add01Icon} onClick={() => showChat(NEW_CHAT)} />
      {alone ? null : <CloseButton />}
      <WindowControlsSlot />
      {menu.dialogs}
    </HeaderRow>
  );
}

/** The row itself, for the chat and for what stands in its place. */
export function HeaderRow({ children }: { children: ReactNode }) {
  const paddingLeft = useLeadingPadding(16);
  return (
    <header {...windowDragRegion()} className="flex h-(--top-row) shrink-0 items-center gap-2 pr-2.5" style={{ paddingLeft }}>
      <LeadingPanelToggle />
      {children}
    </header>
  );
}

/** × on the chat: the page gets the width, and the chat stays closed until the person opens one. */
export function CloseButton() {
  const platform = useKbdPlatform();
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon" aria-label="Close the chat" aria-keyshortcuts={ariaKeyShortcut(CHAT_KEY, platform)} data-header-button="" onClick={closeChat} className="ml-0.5" />}
      >
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        Close the chat
        <Kbd keys={CHAT_KEY} size="xs" variant="quiet" />
      </TooltipContent>
    </Tooltip>
  );
}

/** How many faces fit; the rest is a number. */
const FACES = 4;

/** Whose faces to show: the others in it, since you know that you are, and the agent last while everyone fits. */
export function facesIn(members: ChatMembers, viewerId: string, agent: boolean): { people: ChatPerson[]; more: number; agent: boolean } {
  const others = [members.creator, ...members.members].filter((person) => person.userId !== viewerId);
  const allFit = others.length + (agent ? 1 : 0) <= FACES;
  const people = allFit ? others : others.slice(0, FACES - 1);
  return { people, more: others.length - people.length, agent: agent && allFit };
}

const LIST = new Intl.ListFormat("en-US", { type: "conjunction" });

/** "Casey Reed, Riley Moore, and you": everyone in it, by name. */
export function namesIn(members: ChatMembers, viewerId: string): string {
  const everyone = [members.creator, ...members.members];
  const others = everyone.filter((person) => person.userId !== viewerId).map((person) => person.name);
  return LIST.format(others.length < everyone.length ? [...others, "you"] : others);
}

/** Who is in a shared chat, people first and then the agent; a click opens the list. Its creator adds someone right here. */
function PeopleInChat({
  members,
  agent,
  sharedBy,
  canAdd,
  onOpen,
}: {
  members: ChatMembers;
  agent: { id: string; name?: string } | null;
  sharedBy: string | null;
  canAdd: boolean;
  onOpen: () => void;
}) {
  const { me } = useActiveWorkspace();
  const shown = facesIn(members, me.user.id, Boolean(agent));
  const names = namesIn(members, me.user.id);
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={`${members.members.length + 1} people: ${names}`}
              onClick={onOpen}
              // The room around the faces is for the pointer: the title has its place up to the first face.
              className="-ml-0.5 flex h-7 items-center gap-1 rounded-md px-0.5 outline-none hover:bg-accent focus-visible:bg-accent"
            />
          }
        >
          {shown.people.map((person) => (
            <Face key={person.userId} name={person.name} picture={person.image} size={22} aria-hidden />
          ))}
          {shown.more > 0 ? <span className="px-0.5 text-xs text-muted-foreground tabular-nums">+{shown.more}</span> : null}
          {shown.agent && agent ? <AgentLogo agent={{ id: agent.id, logo: agent.id }} size={22} /> : null}
        </TooltipTrigger>
        <TooltipContent side="bottom" className="h-auto max-w-72 flex-col items-start gap-0.5 py-1.5 whitespace-normal">
          {sharedBy ? <span>Shared by {firstName(sharedBy)}</span> : null}
          <span className={sharedBy ? "opacity-70" : undefined}>{names}</span>
        </TooltipContent>
      </Tooltip>
      {canAdd ? (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Share" data-header-button="" onClick={onOpen} />}>
            <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} className="size-5" />
          </TooltipTrigger>
          <TooltipContent side="bottom">Share</TooltipContent>
        </Tooltip>
      ) : null}
    </span>
  );
}

/** The title as a field: ↵ and clicking away save, Esc keeps the old one; a spinner says it's saving. */
export function RenameField({ initial, saving, onSave, onCancel }: { initial: string; saving: boolean; onSave: (typed: string) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(initial);
  // ↵ or Esc settled it: the blur that follows as the field goes changes nothing.
  const settled = useRef(false);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (saving) return;
    // The key that ends a word of Japanese or Chinese, or takes it back, is the word's.
    if (composing(event.nativeEvent)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      settled.current = true;
      onSave(typed);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      settled.current = true;
      onCancel();
    }
  };
  return (
    <span className="-mx-1 flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md bg-field px-1 ring-1 ring-border-focus">
      <input
        autoFocus
        aria-label="Chat name"
        value={typed}
        maxLength={200}
        readOnly={saving}
        placeholder="New chat"
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (saving || settled.current) return;
          settled.current = true;
          onSave(typed);
        }}
        onFocus={(event) => event.currentTarget.select()}
        className="min-w-0 flex-1 bg-transparent text-sm font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground"
      />
      {saving ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <Spinner variant="current" className="size-3" />
          Saving
        </span>
      ) : null}
    </span>
  );
}
