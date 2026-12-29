import { useQuery } from "@tanstack/react-query";
import { CatchBoundary, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { composing } from "@otterflo/ui/lib/composing";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useOnline } from "@/lib/online";
import { momentTitle } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { chatsListQuery } from "@/features/chats/api";
import { usePageAbout, usePointedAt } from "@/features/chats/beside/about";
import { showChat } from "@/features/chats/beside/moves";
import { useChatBeside, useOwnChat } from "@/features/chats/beside/use-chat-beside";
import { isYoursAlone } from "@/features/chats/recent-chats";
import type { CardPart } from "@/features/chats/waiting-card";
import { InboxPicture } from "@/features/empty/pictures";
import { MissingPage } from "@/features/empty/missing-page";
import type { PluginApproval } from "@/features/plugins/types";
import { SidePanelControlContext } from "@/shell/window-chrome";
import { answeredItems } from "./answered";
import { approvalKeyOf } from "./approval-rows";
import { ChangedCardContext, PointingContext } from "./card-page";
import { changedWords, followed, sameAsBefore } from "./changed-card";
import { isControl, pressedOn } from "./inbox-keys";
import { doneShown, type InboxEntry } from "./inbox-list";
import { InboxHead, ItemHead } from "./item-head";
import { ItemStateProvider, type ItemEnd } from "./item-page";
import { ItemStage, useShown } from "./item-stage";
import { ItemLoading } from "./lazy-view";
import { cameAlong, focusItemPage, itemInAddress, itemToOpen, openItemClock } from "./open-item";
import { inboxKeyAction, moveSelection, READ_FIRST_MS, selectionAfter } from "./rows";
import type { InboxSearch } from "./search";
import { useInboxList, type InboxList } from "./use-inbox-list";
import { useLead } from "./use-lead";
import { useOpenEntry } from "./use-open-entry";

/*
 * The Inbox's page: the one open item, whole, with its answers. The list is in the side panel
 * (./side-panel.tsx), and both read the same one (./use-inbox-list.ts). The address says which item is
 * open, and only the person changes it (./open-item.ts): with a click there, with J and K, or by
 * answering, after which the next one opens. An item that came from a chat has that chat beside it. This
 * module loads when the page is first opened (./activity.tsx), and each kind's own page after it.
 */
export function InboxPage() {
  const { me, workspace } = useActiveWorkspace();
  const search = useSearch({ strict: false }) as InboxSearch;
  const navigate = useNavigate();
  const leads = useLead();
  const panel = useContext(SidePanelControlContext);
  const page = useRef<HTMLDivElement>(null);

  // One that is in no list is looked for among everything that was ever handled.
  const named = itemInAddress(search);
  const [sought, setSought] = useState<string | null>(null);
  const whole = sought !== null && sought === named;
  const list = useInboxList({ whole });
  const { waiting } = list;
  const chats = useQuery(chatsListQuery(workspace.id));
  const settled = useSettled(list, !chats.isPending);
  const openKey = itemToOpen(search, settled ? waiting : []);
  const { entry, left, missing, card, failed } = useOpenEntry(openKey, list, whole);
  const seek = named !== null && !entry && !whole && !card && list.loaded && list.handledLoaded;
  useEffect(() => {
    if (seek) setSought(named);
  }, [seek, named]);

  // The item's own chat, beside it.
  const { chat, visible } = useChatBeside();
  const ownChat = useOwnChat();
  const own = entry?.line.chatId ?? null;
  const withItsChat = own !== null && chat === own;
  useEffect(() => {
    if (withItsChat) cameAlong.chat = own;
  }, [withItsChat, own]);
  /** For an item that opens by itself: its chat comes too if nobody else is in it, and never in place of one the person brought. */
  const chatOfNext = (next: InboxEntry | null | undefined) => {
    if (chat !== null && chat !== cameAlong.chat) return {};
    const id = next?.line.chatId ?? null;
    return ownChat(chats.data?.some((each) => each.id === id && isYoursAlone(each, me.user.id)) ? id : null, cameAlong.chat);
  };

  /** Another item in the address. `byItself`: nobody picked it, nor its chat. */
  const go = (key: string | null, { picked, withChat = {}, byItself = false }: { picked: boolean; withChat?: { chat?: string }; byItself?: boolean }) => {
    openItemClock.ask(key, performance.now(), picked);
    void navigate({
      ...at.inbox(),
      search: (previous: Record<string, unknown>) => ({ ...previous, item: key ?? undefined, lead: undefined, ...withChat }),
      replace: true,
      state: byItself && withChat.chat ? { cameByItself: true } : true,
    });
  };
  // Without an item in the address the first one opens, and the address says so in the same step: Back still leaves the Inbox.
  useEffect(() => {
    if (!openKey || (named === openKey && !search.lead)) return;
    go(openKey, named ? { picked: false } : { picked: false, withChat: chatOfNext(entry), byItself: true });
  }, [openKey, named, search.lead]);

  /** The person answered it, so the next one that waits opens, unless they moved on while the answer was on its way. */
  const answered = (key: string) => {
    const now = latest.current;
    const next = selectionAfter(now.waiting, key);
    answeredItems.add(key, Date.now());
    if (now.openKey === key) now.go(next, { picked: false, withChat: now.chatOfNext(next ? now.find(next) : null), byItself: true });
  };

  // The agent changed what it wants to send while the person had it open: the new card takes its place, with what changed in it.
  const waited = useRef<string | null>(null);
  const [before, setBefore] = useState<{ key: string; plugin: PluginApproval } | null>(null);
  const newer = followed(card, waited.current === openKey);
  useEffect(() => {
    if (entry && !entry.handled && !left) waited.current = openKey;
    if (!newer || !card?.plugin) return;
    const key = approvalKeyOf({ id: newer });
    setBefore({ key, plugin: card.plugin });
    go(key, { picked: false });
  }, [entry, left, openKey, newer]);
  const plugin = card?.plugin;
  const changed = before?.key === openKey && plugin && card.status === "pending" ? { label: changedWords(before.plugin, plugin), same: sameAsBefore(before.plugin) } : null;

  // J and K go through what waits, then through what is done, as far as the panel shows it.
  const rows = useMemo(() => [...waiting, ...doneShown(list.handled, search)], [waiting, list.handled, search.done]);
  const passing = useRef(false);
  const move = (delta: number) => {
    const next = moveSelection(rows, openKey, delta);
    if (!next || next === openKey) return;
    passing.current = true;
    go(next, { picked: true });
  };
  // The chat follows once they stay on one for a moment, not for each that they pass by.
  useEffect(() => {
    if (!passing.current) return;
    const timer = window.setTimeout(() => {
      passing.current = false;
      const now = latest.current;
      const withChat = now.ownChat(now.own, cameAlong.chat);
      // They went on to write in the one that is there.
      if (!("chat" in withChat) || withChat.chat === now.chat || document.activeElement?.closest("[data-pane=chat]")) return;
      void navigate({ ...at.inbox(), search: (previous: Record<string, unknown>) => ({ ...previous, ...withChat }), replace: true, state: true });
    }, PASS_MS);
    return () => window.clearTimeout(timer);
  }, [openKey]);

  // Since when there is something to read, and whether anything may answer it yet.
  const byItself = useShown(openKey, Boolean(entry?.kind.goesOut?.(entry.item)));

  const narrowed = Boolean(search.show || search.from || search.team);
  const showEverything = () => void navigate({ ...at.inbox(), search: (previous: Record<string, unknown>) => ({ ...previous, show: undefined, from: undefined, team: undefined }), replace: true, state: true });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || composing(event)) return;
      const target = event.target instanceof Element ? event.target : null;
      const on = pressedOn(target, page.current);
      if (!on) return;
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      const letter = plain && (event.key === "j" || event.key === "k");
      if (!letter && (on !== "page" || isControl(target))) return;
      const action = inboxKeyAction(event);
      if (action === "next" || action === "previous") move(action === "next" ? 1 : -1);
      else if (action === "open") {
        const place = entry?.kind.place?.(entry.item);
        // The ↵ after an answer was for what was there before.
        const since = openItemClock.since(performance.now());
        if (!place || event.repeat || (byItself.current && since !== null && event.timeStamp - since < READ_FIRST_MS)) return;
        leads(place);
      } else if (plain && event.key === "Escape" && narrowed) showEverything();
      else if (plain && event.key === "Escape" && panel && !panel.open) panel.toggle();
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  // What the next message is about: the card, or the part of it that was pointed at, while its own chat is beside it.
  const [pointed, setPointed] = useState<{ key: string; part: CardPart | null } | null>(null);
  const here = pointed?.key === openKey ? pointed : null;
  const about = entry && !left && (!entry.kind.approval || withItsChat) ? (entry.kind.about?.(entry.item, entry.line) ?? null) : null;
  usePageAbout(about);
  usePointedAt(about && here ? { ...about, ...(here.part ? { label: here.part.label, parts: [asked(here.part)] } : {}), onClear: () => setPointed(null) } : null);
  const onAsk =
    entry && own && !left && entry.kind.approval
      ? () => {
          setPointed({ key: entry.key, part: null });
          showChat(own, { focus: true });
        }
      : null;

  const latest = useRef({ openKey, waiting, find: list.find, go, chatOfNext, ownChat, own, chat });
  useEffect(() => {
    latest.current = { openKey, waiting, find: list.find, go, chatOfNext, ownChat, own, chat };
  });

  const now = useNow();
  const online = useOnline();
  const place = entry?.kind.place?.(entry.item) ?? null;
  const index = waiting.findIndex((each) => each.key === openKey);
  const where = panel && !panel.open && index >= 0 && waiting.length > 1 ? `${index + 1} of ${waiting.length}` : null;

  let content: ReactNode;
  if (entry) {
    const { View } = entry.kind;
    const end: ItemEnd | null = left
      ? { words: "This isn't waiting anymore" }
      : entry.handled
        ? { words: entry.line.note || entry.line.tag?.label || "Done", note: entry.at ? momentTitle(entry.at, now) : null }
        : null;
    const open = own ? (withItsChat && visible ? null : { label: "Open its chat", onOpen: () => openItsChat(own) }) : place && { label: place.label, onOpen: () => leads(place) };
    content = (
      <PointingContext value={about && entry.kind.approval ? { part: here?.part ?? null, onPoint: (part) => setPointed(part && { key: entry.key, part }) } : null}>
        <ItemStateProvider value={{ end, offline: !online, open, changed: changed?.label }}>
          {/* One that can't be drawn leaves the panel, J and K as they are. */}
          <ChangedCardContext value={changed}>
            <CatchBoundary getResetKey={() => entry.key} errorComponent={({ reset }) => <NotHere title="This didn't load" retry={reset} />}>
              <View key={entry.key} item={entry.item} line={entry.line} handled={entry.handled || left} onAnswered={() => answered(entry.key)} />
            </CatchBoundary>
          </ChangedCardContext>
        </ItemStateProvider>
      </PointingContext>
    );
  } else if (missing) {
    content = (
      <MissingPage
        note="It was answered, it ended, or it isn't yours."
        action={
          <Button size="page" onClick={() => go(waiting[0]?.key ?? null, { picked: true })}>
            {waiting.length ? "See what waits" : "Open the Inbox"}
          </Button>
        }
      />
    );
  } else if (failed) content = <NotHere title="This didn't load" retry={failed} />;
  else if (openKey || !settled) content = <ItemLoading />;
  else content = <NothingWaits list={list} narrowed={narrowed} onEverything={showEverything} />;

  return (
    <ItemStage ref={page} label={entry?.line.title ?? "Inbox"}>
      {entry ? <ItemHead entry={entry} where={where} onAsk={onAsk} /> : <InboxHead />}
      {content}
    </ItemStage>
  );
}

/** The button that opened it goes away with that, so the page takes the cursor. */
function openItsChat(chatId: string): void {
  showChat(chatId);
  focusItemPage();
}

/** How long they stay on an item before its chat comes along. */
const PASS_MS = 350;
/** The first item is the newest one of every kind, so it waits for them all to come, but not for long. */
const FIRST_MS = 1_500;

/** The list stands: everything came, or what agents ask did a while ago. */
function useSettled({ came, loaded }: InboxList, chatsCame: boolean): boolean {
  const [waited, setWaited] = useState(false);
  const all = loaded && chatsCame;
  useEffect(() => {
    if (!came || all || waited) return;
    const timer = window.setTimeout(() => setWaited(true), FIRST_MS);
    return () => window.clearTimeout(timer);
  }, [came, all, waited]);
  return came && (all || waited);
}

/** What goes out with a message about a part of a card. */
const asked = ({ key: _key, ...part }: CardPart) => part;

/** Nothing is open because nothing waits, or because it isn't known whether something does. */
function NothingWaits({ list: { failed }, narrowed, onEverything }: { list: InboxList; narrowed: boolean; onEverything: () => void }) {
  // Never "all caught up" while something may wait that didn't come.
  if (failed.length) return <NotHere title={failed.length === 1 && failed[0] ? `${failed[0].what} didn't load` : "Some of the Inbox didn't load"} retry={() => failed.forEach(({ retry }) => retry())} />;
  if (narrowed) {
    return (
      <EmptyState
        as="h1"
        title="Nothing here for this filter"
        action={
          <Button size="page" variant="outline" onClick={onEverything}>
            Show everything
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      picture={<InboxPicture />}
      as="h1"
      title="You're all caught up"
      action={
        <Link {...at.history()} className={buttonVariants({ size: "page" })}>
          See what changed today
        </Link>
      }
    />
  );
}

const NotHere = ({ title, retry }: { title: string; retry: () => void }) => (
  <EmptyState
    as="h1"
    title={title}
    action={
      <Button size="page" variant="outline" onClick={retry}>
        Try again
      </Button>
    }
  />
);
